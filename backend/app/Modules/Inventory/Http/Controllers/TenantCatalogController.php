<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Jobs\ProcessTenantCatalogImportJob;
use App\Modules\Catalog\Models\Identifier;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Integrations\TryOnCatalogSync;
use App\Modules\Inventory\Actions\AddStoreItems;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\BatchManagementService;
use App\Support\ActiveItemPrice;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\SettingsDiffHelper;
use App\Support\SimpleXlsx;
use App\Support\SpreadsheetSanitizer;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use InvalidArgumentException;
use RuntimeException;

class TenantCatalogController
{
    public function __construct(private AddStoreItems $items) {}

    public function categories(Request $request): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $tenant = Tenant::query()->find($tenantId);
        $hiddenCatIds = array_map('strval', (array) ($tenant?->settings['kiosk_hidden_category_ids'] ?? []));
        $activeStore = $this->store($request);
        $activeStoreId = $activeStore instanceof Store ? $activeStore->id : null;
        $rows = DB::table('tenant_categories')
            ->where('tenant_id', $tenantId)
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get();
        $counts = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->when($activeStoreId, fn ($q) => $q->where('store_id', $activeStoreId))
            ->whereNull('deleted_at')
            ->selectRaw('category_id, count(*) as total')
            ->groupBy('category_id')
            ->pluck('total', 'category_id');
        $subCounts = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->when($activeStoreId, fn ($q) => $q->where('store_id', $activeStoreId))
            ->whereNull('deleted_at')
            ->selectRaw('sub_category_id, count(*) as total')
            ->groupBy('sub_category_id')
            ->pluck('total', 'sub_category_id');

        return ApiResponse::ok($rows->map(function ($row) use ($counts, $subCounts, $hiddenCatIds) {
            $item = (array) $row;
            $status = (string) ($row->status ?? 'active');
            $onlineVisible = (bool) ($row->online_visible ?? true);
            $item['status'] = $status;
            $item['online_visible'] = $onlineVisible;
            $item['kiosk_visible'] = ! in_array((string) $row->id, $hiddenCatIds, true);
            $item['is_available'] = ($status !== 'inactive') && $onlineVisible;
            $item['products_count'] = (int) (($counts[$row->id] ?? 0) + ($subCounts[$row->id] ?? 0));
            $rawTrans = $row->translations ?? null;
            $decodedTrans = is_string($rawTrans)
                ? (json_decode($rawTrans, true) ?: [])
                : (is_array($rawTrans) ? $rawTrans : []);
            $item['translations'] = $decodedTrans === [] ? (object) [] : $decodedTrans;

            return $item;
        }));
    }

    public function storeCategory(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'code' => ['nullable', 'string', 'max:32'],
            'parent_id' => ['nullable', 'uuid'],
            'online_visible' => ['nullable', 'boolean'],
            'kiosk_visible' => ['nullable', 'boolean'],
            'is_available' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:240'],
            'image' => ['nullable', 'string', 'max:200000'],
            'image_url' => ['nullable', 'string', 'max:200000'],
            'status' => ['nullable', 'string', 'max:24'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
            'translations' => ['nullable', 'array'],
        ]);
        $tenantId = $this->tenant($request);
        if (! empty($data['parent_id'])) {
            if (! DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('id', $data['parent_id'])->exists()) {
                return ApiResponse::error('resource.not_found', 'Parent category not found.', 404);
            }
            if ($this->categoryDepth($tenantId, (string) $data['parent_id']) >= 3) {
                return ApiResponse::error('validation.failed', 'Maximum category nesting depth (3 levels) exceeded.', 422);
            }
        }
        $code = trim((string) ($data['code'] ?? ''));
        if ($code !== '') {
            if (DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
                return ApiResponse::error('conflict.duplicate', 'That category code is already used.', 422);
            }
        } else {
            $base = Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $data['name']) ?: 'CAT', 0, 8));
            $code = $base;
            $suffix = 1;
            while (DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
                $code = $base.'-'.$suffix++;
            }
        }
        $id = (string) Str::uuid7();
        $resolvedImage = $data['image'] ?? ($data['image_url'] ?? null);
        $hasIsAvailable = array_key_exists('is_available', $data) && $data['is_available'] !== null;
        $resolvedStatus = $hasIsAvailable
            ? ((bool) $data['is_available'] ? 'active' : 'inactive')
            : ($data['status'] ?? 'active');
        $resolvedOnlineVisible = $hasIsAvailable
            ? (bool) $data['is_available']
            : (bool) ($data['online_visible'] ?? true);
        $resolvedKioskVisible = $hasIsAvailable
            ? (bool) $data['is_available']
            : (bool) ($data['kiosk_visible'] ?? true);

        $insertRow = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'parent_id' => $data['parent_id'] ?? null,
            'code' => $code,
            'name' => $data['name'],
            'online_visible' => $resolvedOnlineVisible,
            'description' => $data['description'] ?? null,
            'image' => $resolvedImage,
            'status' => $resolvedStatus,
            'sort_order' => (int) ($data['sort_order'] ?? 0),
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('tenant_categories', 'kiosk_visible')) {
            $insertRow['kiosk_visible'] = $resolvedKioskVisible;
        }
        if (Schema::hasColumn('tenant_categories', 'translations') && array_key_exists('translations', $data)) {
            $insertRow['translations'] = $data['translations'] !== null ? json_encode($data['translations']) : null;
        }
        DB::transaction(function () use ($insertRow, $tenantId, $id, $resolvedKioskVisible): void {
            DB::table('tenant_categories')->insert($insertRow);
            if (! $resolvedKioskVisible) {
                $this->setCategoryKioskVisible($tenantId, $id, false);
            }
        });

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.category_created',
            entityType: 'category',
            entityId: $id,
            entityLabel: (string) $data['name'],
            after: [
                'name' => $data['name'],
                'code' => $code,
                'status' => $resolvedStatus,
                'online_visible' => $resolvedOnlineVisible,
                'kiosk_visible' => $resolvedKioskVisible,
            ],
            request: $request,
        );

        return ApiResponse::ok([
            'id' => $id,
            'code' => $code,
            'name' => $data['name'],
            'status' => $resolvedStatus,
            'online_visible' => $resolvedOnlineVisible,
            'kiosk_visible' => $resolvedKioskVisible,
            'is_available' => ($resolvedStatus !== 'inactive') && $resolvedOnlineVisible,
            'translations' => is_array($data['translations'] ?? null) && $data['translations'] !== [] ? $data['translations'] : (object) [],
        ], 201);
    }

    public function updateCategory(Request $request, string $category): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $row = DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('id', $category)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Category not found.', 404);
        }
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:80'],
            'code' => ['nullable', 'string', 'max:32'],
            'parent_id' => ['nullable', 'uuid'],
            'online_visible' => ['nullable', 'boolean'],
            'kiosk_visible' => ['nullable', 'boolean'],
            'is_available' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:240'],
            'image' => ['nullable', 'string', 'max:200000'],
            'image_url' => ['nullable', 'string', 'max:200000'],
            'status' => ['nullable', 'string', 'max:24'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
            'translations' => ['nullable', 'array'],
        ]);
        if (array_key_exists('parent_id', $data) && ! empty($data['parent_id'])) {
            $parentId = (string) $data['parent_id'];
            if ($parentId === $category) {
                return ApiResponse::error('validation.failed', 'A category cannot be its own parent.', 422);
            }
            if (! DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('id', $parentId)->exists()) {
                return ApiResponse::error('resource.not_found', 'Parent category not found.', 404);
            }
            if ($this->wouldCreateCategoryCycle($tenantId, $category, $parentId)) {
                return ApiResponse::error('validation.failed', 'Cyclic category hierarchy is not allowed.', 422);
            }
        }
        $code = trim((string) ($data['code'] ?? $row->code));
        if ($code !== $row->code && DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('code', $code)->where('id', '!=', $category)->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That category code is already used.', 422);
        }
        $hasImageKey = array_key_exists('image', $data) || array_key_exists('image_url', $data);
        $nextImage = array_key_exists('image', $data)
            ? $data['image']
            : (array_key_exists('image_url', $data) ? $data['image_url'] : ($row->image ?? null));

        $hasIsAvailable = array_key_exists('is_available', $data) && $data['is_available'] !== null;
        $nextStatus = $hasIsAvailable
            ? ((bool) $data['is_available'] ? 'active' : 'inactive')
            : ($data['status'] ?? ($row->status ?? 'active'));
        $nextOnlineVisible = $hasIsAvailable
            ? (bool) $data['is_available']
            : (array_key_exists('online_visible', $data) && $data['online_visible'] !== null
                ? (bool) $data['online_visible']
                : (bool) $row->online_visible);
        $syncKioskVisible = $hasIsAvailable
            ? (bool) $data['is_available']
            : (array_key_exists('kiosk_visible', $data) && $data['kiosk_visible'] !== null
                ? (bool) $data['kiosk_visible']
                : null);

        $updateRow = [
            'name' => $data['name'] ?? $row->name,
            'code' => $code,
            'parent_id' => array_key_exists('parent_id', $data) ? $data['parent_id'] : $row->parent_id,
            'online_visible' => $nextOnlineVisible,
            'description' => array_key_exists('description', $data) ? $data['description'] : ($row->description ?? null),
            'image' => $hasImageKey ? $nextImage : ($row->image ?? null),
            'status' => $nextStatus,
            'sort_order' => isset($data['sort_order']) ? (int) $data['sort_order'] : (int) ($row->sort_order ?? 0),
            'updated_at' => now(),
        ];
        if ($syncKioskVisible !== null && Schema::hasColumn('tenant_categories', 'kiosk_visible')) {
            $updateRow['kiosk_visible'] = $syncKioskVisible;
        }
        if (Schema::hasColumn('tenant_categories', 'translations') && array_key_exists('translations', $data)) {
            $updateRow['translations'] = $data['translations'] !== null ? json_encode($data['translations']) : null;
        }

        $beforeCat = [
            'name' => $row->name,
            'code' => $row->code,
            'parent_id' => $row->parent_id,
            'status' => $row->status ?? 'active',
            'online_visible' => (bool) ($row->online_visible ?? true),
            'sort_order' => (int) ($row->sort_order ?? 0),
        ];
        DB::transaction(function () use ($category, $updateRow, $tenantId, $syncKioskVisible): void {
            DB::table('tenant_categories')->where('id', $category)->update($updateRow);
            if ($syncKioskVisible !== null) {
                $this->setCategoryKioskVisible($tenantId, $category, $syncKioskVisible);
            }
        });

        $afterCat = [
            'name' => $updateRow['name'],
            'code' => $updateRow['code'],
            'parent_id' => $updateRow['parent_id'],
            'status' => $nextStatus,
            'online_visible' => $nextOnlineVisible,
            'sort_order' => $updateRow['sort_order'],
        ];
        $catDiff = SettingsDiffHelper::diff($beforeCat, $afterCat);
        if ($catDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'catalog',
                action: 'catalog.category_updated',
                entityType: 'category',
                entityId: $category,
                entityLabel: (string) $updateRow['name'],
                before: $catDiff['before'],
                after: $catDiff['after'],
                request: $request,
            );
        }

        RealtimeBroker::publish($tenantId, 'catalog.updated', [
            'entity' => 'category',
            'category_id' => $category,
            'status' => $nextStatus,
            'is_available' => ($nextStatus !== 'inactive') && $nextOnlineVisible,
        ]);

        return ApiResponse::ok([
            'id' => $category,
            'status' => $nextStatus,
            'online_visible' => $nextOnlineVisible,
            'kiosk_visible' => $this->isCategoryKioskVisible($tenantId, $category),
            'is_available' => ($nextStatus !== 'inactive') && $nextOnlineVisible,
        ]);
    }

    public function destroyCategory(Request $request, string $category): JsonResponse
    {
        $row = DB::table('tenant_categories')->where('tenant_id', $this->tenant($request))->where('id', $category)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Category not found.', 404);
        }
        if (
            DB::table('tenant_categories')->where('parent_id', $category)->exists()
            || DB::table('store_items')
                ->where(fn ($q) => $q->where('category_id', $category)->orWhere('sub_category_id', $category))
                ->whereNull('deleted_at')
                ->exists()
        ) {
            return ApiResponse::error('conflict.in_use', 'Cannot delete this category while products or sub-categories are attached to it.', 409);
        }
        DB::table('tenant_categories')->where('id', $category)->delete();

        ActivityLogger::record(
            tenantId: $this->tenant($request),
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.category_deleted',
            entityType: 'category',
            entityId: $category,
            entityLabel: (string) ($row->name ?? $category),
            before: ['name' => $row->name ?? null, 'code' => $row->code ?? null],
            severity: 'warning',
            request: $request,
        );

        return ApiResponse::ok(['id' => $category]);
    }

    public function brands(Request $request): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $activeStore = $this->store($request);
        $activeStoreId = $activeStore instanceof Store ? $activeStore->id : null;
        $rows = DB::table('tenant_brands')->where('tenant_id', $tenantId)->orderBy('name')->get();
        $counts = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->when($activeStoreId, fn ($q) => $q->where('store_id', $activeStoreId))
            ->whereNull('deleted_at')
            ->selectRaw('brand_id, count(*) as total')
            ->groupBy('brand_id')
            ->pluck('total', 'brand_id');

        return ApiResponse::ok($rows->map(function ($row) use ($counts) {
            $item = (array) $row;
            $status = (string) ($row->status ?? 'active');
            $item['status'] = $status;
            $item['is_available'] = $status !== 'inactive';
            $item['is_featured'] = (bool) ($row->is_featured ?? false);
            $item['products_count'] = (int) ($counts[$row->id] ?? 0);

            return $item;
        }));
    }

    public function storeBrand(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'code' => ['nullable', 'string', 'max:32'],
            'description' => ['nullable', 'string', 'max:240'],
            'image' => ['nullable', 'string', 'max:200000'],
            'image_url' => ['nullable', 'string', 'max:200000'],
            'logo_url' => ['nullable', 'string', 'max:200000'],
            'website' => ['nullable', 'string', 'max:180'],
            'status' => ['nullable', 'string', 'max:24'],
            'is_available' => ['nullable', 'boolean'],
            'online_visible' => ['nullable', 'boolean'],
            'kiosk_visible' => ['nullable', 'boolean'],
            'is_featured' => ['nullable', 'boolean'],
        ]);
        $tenantId = $this->tenant($request);
        if (DB::table('tenant_brands')->where('tenant_id', $tenantId)->where('name', $data['name'])->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That brand already exists.', 422);
        }
        $id = (string) Str::uuid7();
        $code = trim((string) ($data['code'] ?? '')) ?: Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $data['name']) ?: 'BRD', 0, 8));
        $brandImage = $data['image'] ?? ($data['logo_url'] ?? ($data['image_url'] ?? null));
        $hasIsAvailable = array_key_exists('is_available', $data) && $data['is_available'] !== null;
        $resolvedStatus = $hasIsAvailable
            ? ((bool) $data['is_available'] ? 'active' : 'inactive')
            : ($data['status'] ?? 'active');
        $isAvailable = $resolvedStatus !== 'inactive';

        $insertRow = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $data['name'],
            'code' => $code,
            'description' => $data['description'] ?? null,
            'image' => $brandImage,
            'website' => $data['website'] ?? null,
            'status' => $resolvedStatus,
            'is_featured' => (bool) ($data['is_featured'] ?? false),
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('tenant_brands', 'online_visible')) {
            $insertRow['online_visible'] = $hasIsAvailable ? $isAvailable : (bool) ($data['online_visible'] ?? $isAvailable);
        }
        if (Schema::hasColumn('tenant_brands', 'kiosk_visible')) {
            $insertRow['kiosk_visible'] = $hasIsAvailable ? $isAvailable : (bool) ($data['kiosk_visible'] ?? $isAvailable);
        }
        DB::table('tenant_brands')->insert($insertRow);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.brand_created',
            entityType: 'brand',
            entityId: $id,
            entityLabel: (string) $data['name'],
            after: [
                'name' => $data['name'],
                'code' => $code,
                'status' => $resolvedStatus,
                'is_featured' => (bool) ($data['is_featured'] ?? false),
            ],
            request: $request,
        );

        return ApiResponse::ok([
            'id' => $id,
            'name' => $data['name'],
            'code' => $code,
            'status' => $resolvedStatus,
            'is_available' => $isAvailable,
        ], 201);
    }

    public function updateBrand(Request $request, string $brand): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $row = DB::table('tenant_brands')->where('tenant_id', $tenantId)->where('id', $brand)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Brand not found.', 404);
        }
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:80'],
            'code' => ['nullable', 'string', 'max:32'],
            'description' => ['nullable', 'string', 'max:240'],
            'image' => ['nullable', 'string', 'max:200000'],
            'image_url' => ['nullable', 'string', 'max:200000'],
            'logo_url' => ['nullable', 'string', 'max:200000'],
            'website' => ['nullable', 'string', 'max:180'],
            'status' => ['nullable', 'string', 'max:24'],
            'is_available' => ['nullable', 'boolean'],
            'online_visible' => ['nullable', 'boolean'],
            'kiosk_visible' => ['nullable', 'boolean'],
            'is_featured' => ['nullable', 'boolean'],
        ]);
        $nextName = $data['name'] ?? $row->name;
        if ($nextName !== $row->name && DB::table('tenant_brands')->where('tenant_id', $tenantId)->where('name', $nextName)->where('id', '!=', $brand)->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That brand already exists.', 422);
        }
        $hasBrandImg = array_key_exists('image', $data) || array_key_exists('logo_url', $data) || array_key_exists('image_url', $data);
        $nextBrandImg = array_key_exists('image', $data)
            ? $data['image']
            : (array_key_exists('logo_url', $data) ? $data['logo_url'] : (array_key_exists('image_url', $data) ? $data['image_url'] : ($row->image ?? null)));

        $hasIsAvailable = array_key_exists('is_available', $data) && $data['is_available'] !== null;
        $nextStatus = $hasIsAvailable
            ? ((bool) $data['is_available'] ? 'active' : 'inactive')
            : ($data['status'] ?? ($row->status ?? 'active'));
        $isAvailable = $nextStatus !== 'inactive';

        $updateRow = [
            'name' => $nextName,
            'code' => $data['code'] ?? ($row->code ?? null),
            'description' => array_key_exists('description', $data) ? $data['description'] : $row->description,
            'image' => $hasBrandImg ? $nextBrandImg : ($row->image ?? null),
            'website' => array_key_exists('website', $data) ? $data['website'] : ($row->website ?? null),
            'status' => $nextStatus,
            'is_featured' => isset($data['is_featured']) ? (bool) $data['is_featured'] : (bool) ($row->is_featured ?? false),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('tenant_brands', 'online_visible')) {
            if ($hasIsAvailable) {
                $updateRow['online_visible'] = $isAvailable;
            } elseif (array_key_exists('online_visible', $data) && $data['online_visible'] !== null) {
                $updateRow['online_visible'] = (bool) $data['online_visible'];
            }
        }
        if (Schema::hasColumn('tenant_brands', 'kiosk_visible')) {
            if ($hasIsAvailable) {
                $updateRow['kiosk_visible'] = $isAvailable;
            } elseif (array_key_exists('kiosk_visible', $data) && $data['kiosk_visible'] !== null) {
                $updateRow['kiosk_visible'] = (bool) $data['kiosk_visible'];
            }
        }
        $beforeBrand = [
            'name' => $row->name,
            'code' => $row->code ?? null,
            'status' => $row->status ?? 'active',
            'is_featured' => (bool) ($row->is_featured ?? false),
            'website' => $row->website ?? null,
        ];
        DB::table('tenant_brands')->where('id', $brand)->update($updateRow);

        $afterBrand = [
            'name' => $updateRow['name'],
            'code' => $updateRow['code'],
            'status' => $nextStatus,
            'is_featured' => $updateRow['is_featured'],
            'website' => $updateRow['website'],
        ];
        $brandDiff = SettingsDiffHelper::diff($beforeBrand, $afterBrand);
        if ($brandDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'catalog',
                action: 'catalog.brand_updated',
                entityType: 'brand',
                entityId: $brand,
                entityLabel: (string) $updateRow['name'],
                before: $brandDiff['before'],
                after: $brandDiff['after'],
                request: $request,
            );
        }

        RealtimeBroker::publish($tenantId, 'catalog.updated', [
            'entity' => 'brand',
            'brand_id' => $brand,
            'status' => $nextStatus,
            'is_available' => $isAvailable,
        ]);

        return ApiResponse::ok([
            'id' => $brand,
            'status' => $nextStatus,
            'is_available' => $isAvailable,
        ]);
    }

    public function destroyBrand(Request $request, string $brand): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $brandRow = DB::table('tenant_brands')->where('tenant_id', $tenantId)->where('id', $brand)->first();
        if (! $brandRow) {
            return ApiResponse::error('resource.not_found', 'Brand not found.', 404);
        }
        if (DB::table('store_items')->where('brand_id', $brand)->whereNull('deleted_at')->exists()) {
            return ApiResponse::error('conflict.in_use', 'Cannot delete this brand while products are attached to it.', 409);
        }
        DB::table('tenant_brands')->where('id', $brand)->delete();

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.brand_deleted',
            entityType: 'brand',
            entityId: $brand,
            entityLabel: (string) ($brandRow->name ?? $brand),
            before: ['name' => $brandRow->name ?? null, 'code' => $brandRow->code ?? null],
            severity: 'warning',
            request: $request,
        );

        return ApiResponse::ok(['id' => $brand]);
    }

    public function units(Request $request): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $activeStore = $this->store($request);
        $activeStoreId = $activeStore instanceof Store ? $activeStore->id : null;
        $rows = DB::table('tenant_units')->where('tenant_id', $tenantId)->orderBy('name')->get();
        $counts = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->when($activeStoreId, fn ($q) => $q->where('store_id', $activeStoreId))
            ->whereNull('deleted_at')
            ->selectRaw('unit_id, count(*) as total')
            ->groupBy('unit_id')
            ->pluck('total', 'unit_id');

        return ApiResponse::ok($rows->map(function ($row) use ($counts) {
            $item = (array) $row;
            $item['allow_decimal'] = (bool) ($row->allow_decimal ?? false);
            $item['products_count'] = (int) ($counts[$row->id] ?? 0);

            return $item;
        }));
    }

    public function storeUnit(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:40'],
            'short_name' => ['required', 'string', 'max:16'],
            'base_unit_id' => ['nullable', 'uuid'],
            'operator' => ['nullable', 'in:*,/'],
            'operation_value' => ['nullable', 'numeric', 'gt:0'],
            'allow_decimal' => ['nullable', 'boolean'],
            'status' => ['nullable', 'string', 'max:24'],
        ]);
        $tenantId = $this->tenant($request);
        if (! empty($data['base_unit_id']) && ! DB::table('tenant_units')->where('tenant_id', $tenantId)->where('id', $data['base_unit_id'])->exists()) {
            return ApiResponse::error('resource.not_found', 'Base unit not found.', 404);
        }
        if (DB::table('tenant_units')->where('tenant_id', $tenantId)->where('short_name', $data['short_name'])->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That unit short name is already used.', 422);
        }
        $id = (string) Str::uuid7();
        DB::table('tenant_units')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $data['name'],
            'short_name' => $data['short_name'],
            'base_unit_id' => $data['base_unit_id'] ?? null,
            'operator' => $data['operator'] ?? '*',
            'operation_value' => $data['operation_value'] ?? 1,
            'allow_decimal' => (bool) ($data['allow_decimal'] ?? false),
            'status' => $data['status'] ?? 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.unit_created',
            entityType: 'unit',
            entityId: $id,
            entityLabel: $data['name'].' ('.$data['short_name'].')',
            after: [
                'name' => $data['name'],
                'short_name' => $data['short_name'],
                'allow_decimal' => (bool) ($data['allow_decimal'] ?? false),
            ],
            request: $request,
        );

        return ApiResponse::ok(['id' => $id, 'name' => $data['name'], 'short_name' => $data['short_name']], 201);
    }

    public function updateUnit(Request $request, string $unit): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $row = DB::table('tenant_units')->where('tenant_id', $tenantId)->where('id', $unit)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Unit not found.', 404);
        }
        $data = $request->validate([
            'name' => ['required', 'string', 'max:40'],
            'short_name' => ['required', 'string', 'max:16'],
            'base_unit_id' => ['nullable', 'uuid'],
            'operator' => ['nullable', 'in:*,/'],
            'operation_value' => ['nullable', 'numeric', 'gt:0'],
            'allow_decimal' => ['nullable', 'boolean'],
            'status' => ['nullable', 'string', 'max:24'],
        ]);
        if (array_key_exists('base_unit_id', $data) && ! empty($data['base_unit_id'])) {
            $baseId = (string) $data['base_unit_id'];
            if ($baseId === $unit) {
                return ApiResponse::error('validation.failed', 'A unit cannot be its own base unit.', 422);
            }
            if (! DB::table('tenant_units')->where('tenant_id', $tenantId)->where('id', $baseId)->exists()) {
                return ApiResponse::error('resource.not_found', 'Base unit not found.', 404);
            }
            if ($this->wouldCreateUnitCycle($tenantId, $unit, $baseId)) {
                return ApiResponse::error('validation.failed', 'Cyclic base unit conversion chain is not allowed.', 422);
            }
        }
        if ($data['short_name'] !== $row->short_name && DB::table('tenant_units')->where('tenant_id', $tenantId)->where('short_name', $data['short_name'])->where('id', '!=', $unit)->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That unit short name is already used.', 422);
        }
        $beforeUnit = [
            'name' => $row->name,
            'short_name' => $row->short_name,
            'base_unit_id' => $row->base_unit_id,
            'operator' => $row->operator,
            'operation_value' => $row->operation_value,
            'allow_decimal' => (bool) ($row->allow_decimal ?? false),
            'status' => $row->status ?? 'active',
        ];
        $unitUpdates = [
            'name' => $data['name'],
            'short_name' => $data['short_name'],
            'base_unit_id' => array_key_exists('base_unit_id', $data) ? $data['base_unit_id'] : $row->base_unit_id,
            'operator' => $data['operator'] ?? $row->operator,
            'operation_value' => $data['operation_value'] ?? $row->operation_value,
            'allow_decimal' => isset($data['allow_decimal']) ? (bool) $data['allow_decimal'] : (bool) ($row->allow_decimal ?? false),
            'status' => $data['status'] ?? ($row->status ?? 'active'),
            'updated_at' => now(),
        ];
        DB::table('tenant_units')->where('id', $unit)->update($unitUpdates);

        $unitDiff = SettingsDiffHelper::diff($beforeUnit, array_diff_key($unitUpdates, ['updated_at' => true]));
        if ($unitDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'catalog',
                action: 'catalog.unit_updated',
                entityType: 'unit',
                entityId: $unit,
                entityLabel: $data['name'].' ('.$data['short_name'].')',
                before: $unitDiff['before'],
                after: $unitDiff['after'],
                request: $request,
            );
        }

        return ApiResponse::ok(['id' => $unit]);
    }

    public function destroyUnit(Request $request, string $unit): JsonResponse
    {
        $tenantId = $this->tenant($request);
        $unitRow = DB::table('tenant_units')->where('tenant_id', $tenantId)->where('id', $unit)->first();
        if (! $unitRow) {
            return ApiResponse::error('resource.not_found', 'Unit not found.', 404);
        }
        if (DB::table('tenant_units')->where('base_unit_id', $unit)->exists() || DB::table('store_items')->where('unit_id', $unit)->whereNull('deleted_at')->exists()) {
            return ApiResponse::error('conflict.in_use', 'Cannot delete this unit while child units or products are attached to it.', 409);
        }
        DB::table('tenant_units')->where('id', $unit)->delete();

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.unit_deleted',
            entityType: 'unit',
            entityId: $unit,
            entityLabel: (string) ($unitRow->name ?? $unit),
            before: ['name' => $unitRow->name ?? null, 'short_name' => $unitRow->short_name ?? null],
            severity: 'warning',
            request: $request,
        );

        return ApiResponse::ok(['id' => $unit]);
    }

    public function storeProduct(Request $request): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $data = $request->validate([
            'name' => ['required', 'string', 'max:180'],
            'sku' => ['required', 'string', 'max:64'],
            'barcode' => ['nullable', 'string', 'max:64'],
            'barcode_symbology' => ['nullable', 'string', 'max:24'],
            'barcodes' => ['nullable', 'array', 'max:20'],
            'barcodes.*.barcode' => ['required_with:barcodes', 'string', 'max:64'],
            'barcodes.*.symbology' => ['nullable', 'string', 'max:24'],
            'barcodes.*.pack_qty' => ['nullable', 'numeric', 'gt:0'],
            'plu_code' => ['nullable', 'regex:/^\d{3,6}$/'],
            'hsn_code' => ['nullable', 'regex:/^\d{4,8}$/'],
            'size_guide_id' => ['nullable', 'uuid'],
            'cess_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'reorder_qty' => ['nullable', 'numeric', 'min:0'],
            'max_stock' => ['nullable', 'numeric', 'min:0'],
            'food_meta' => ['nullable', 'array'],
            'selling_price_paise' => ['required', 'integer', 'min:1'],
            'mrp_paise' => ['nullable', 'integer', 'min:1'],
            'cost_paise' => ['nullable', 'integer', 'min:0'],
            'gst_bps' => ['nullable', 'integer', 'min:0', 'max:4000'],
            'tax_rate_bps' => ['nullable', 'integer', 'min:0', 'max:4000'],
            'opening_qty' => ['nullable', 'numeric', 'min:0'],
            'opening_stock' => ['nullable', 'numeric', 'min:0'],
            'batch_number' => ['nullable', 'string', 'max:100'],
            'manufacturing_date' => ['nullable', 'date'],
            'expiry_date' => ['nullable', 'date'],
            'inventory_classification' => ['nullable', 'string', 'in:company_perishable,company_non_food'],
            'inventory_type' => ['nullable', 'string', 'max:32'],
            'manufacturer' => ['nullable', 'string', 'max:191'],
            'fssai_license_no' => ['nullable', 'string', 'max:64'],
            'pack_size' => ['nullable', 'string', 'max:64'],
            'pack_config_units' => ['nullable', 'string', 'max:64'],
            'packaging_type' => ['nullable', 'string', 'max:64'],
            'product_form' => ['nullable', 'string', 'max:64'],
            'selling_format' => ['nullable', 'string', 'max:64'],
            'shelf_life_value' => ['nullable', 'integer', 'min:1', 'max:36500'],
            'shelf_life_unit' => ['nullable', 'string', 'in:days,weeks,months,years'],
            'storage_type' => ['nullable', 'string', 'max:64'],
            'preferred_supplier_id' => ['nullable', 'uuid'],
            'opening_allocations' => ['nullable', 'array', 'max:50'],
            'opening_allocations.*.store_id' => ['required_with:opening_allocations', 'uuid'],
            'opening_allocations.*.qty' => ['required_with:opening_allocations', 'numeric', 'min:0'],
            'opening_allocations.*.batch_number' => ['nullable', 'string', 'max:100'],
            'opening_allocations.*.expiry_date' => ['nullable', 'date'],
            'opening_allocations.*.manufacturing_date' => ['nullable', 'date'],
            'category_id' => ['nullable', 'uuid'],
            'sub_category_id' => ['nullable', 'uuid'],
            'brand_id' => ['nullable', 'uuid'],
            'unit_id' => ['nullable', 'uuid'],
            'online_visible' => ['nullable', 'boolean'],
            'is_available' => ['nullable', 'boolean'],
            'is_returnable' => ['nullable', 'boolean'],
            'returnable' => ['nullable', 'boolean'],
            'return_window_days' => ['nullable', 'integer', 'min:1', 'max:90'],
            'track_expiry' => ['nullable', 'boolean'],
            'enable_batch_tracking' => ['nullable', 'boolean'],
            'sold_by' => ['nullable', 'string', 'in:unit,weight'],
            'kiosk_visible' => ['nullable', 'boolean'],
            'is_popular' => ['nullable', 'boolean'],
            'fashion_enabled' => ['nullable', 'boolean'],
            'track_stock' => ['nullable', 'boolean'],
            'status' => ['nullable', 'string', 'max:24'],
            'reorder_point' => ['nullable', 'numeric', 'min:0'],
            'image' => ['nullable', 'string', 'max:300000'],
            'details' => ['nullable', 'array'],
            'translations' => ['nullable', 'array'],
            'effective_from' => ['sometimes', 'nullable', 'string', 'max:40'],
            'starts_at' => ['sometimes', 'nullable', 'string', 'max:40'],
            'variants' => ['nullable', 'array', 'min:1'],
            'variants.*.name' => ['required_with:variants', 'string', 'max:80'],
            'variants.*.sku' => ['required_with:variants', 'string', 'max:64'],
            'variants.*.barcode' => ['nullable', 'string', 'max:64'],
            'variants.*.selling_price_paise' => ['required_with:variants', 'integer', 'min:1'],
            'variants.*.mrp_paise' => ['nullable', 'integer', 'min:1'],
            'variants.*.cost_paise' => ['nullable', 'integer', 'min:0'],
            'variants.*.opening_qty' => ['nullable', 'numeric', 'min:0'],
            'variants.*.opening_stock' => ['nullable', 'numeric', 'min:0'],
            'variants.*.batch_number' => ['nullable', 'string', 'max:100'],
            'variants.*.manufacturing_date' => ['nullable', 'date'],
            'variants.*.expiry_date' => ['nullable', 'date'],
            'variants.*.opening_allocations' => ['nullable', 'array', 'max:50'],
            'variants.*.opening_allocations.*.store_id' => ['required_with:variants.*.opening_allocations', 'uuid'],
            'variants.*.opening_allocations.*.qty' => ['required_with:variants.*.opening_allocations', 'numeric', 'min:0'],
            'variants.*.opening_allocations.*.batch_number' => ['nullable', 'string', 'max:100'],
            'variants.*.opening_allocations.*.expiry_date' => ['nullable', 'date'],
            'variants.*.opening_allocations.*.manufacturing_date' => ['nullable', 'date'],
        ]);
        $details = isset($data['details']) && is_array($data['details']) ? $data['details'] : [];

        // Normalize alias fields: tax_rate_bps -> gst_bps, returnable -> is_returnable, track_expiry -> enable_batch_tracking, sold_by
        if (! array_key_exists('gst_bps', $data) && array_key_exists('tax_rate_bps', $data) && $data['tax_rate_bps'] !== null) {
            $data['gst_bps'] = (int) $data['tax_rate_bps'];
        }
        if (isset($data['gst_bps']) && $data['gst_bps'] !== null) {
            $details['tax_rate_bps'] = (int) $data['gst_bps'];
        }
        if ((! array_key_exists('is_returnable', $data) || $data['is_returnable'] === null) && array_key_exists('returnable', $data) && $data['returnable'] !== null) {
            $data['is_returnable'] = (bool) $data['returnable'];
        }
        $invClassification = strtolower(trim((string) ($data['inventory_classification'] ?? ($details['inventory_classification'] ?? 'company_non_food'))));
        if (! in_array($invClassification, ['company_perishable', 'company_non_food'], true)) {
            $invClassification = 'company_non_food';
        }
        $data['inventory_classification'] = $invClassification;
        $isPerishable = $invClassification === 'company_perishable';

        $trackExpiry = $isPerishable || (bool) (
            $data['track_expiry']
            ?? ($data['enable_batch_tracking']
            ?? ($details['track_expiry']
            ?? ($details['pharmacy_batch_mode'] ?? false)))
        );
        if ($isPerishable || array_key_exists('track_expiry', $data) || $trackExpiry) {
            $details['track_expiry'] = $trackExpiry;
            $data['track_expiry'] = $trackExpiry;
            $data['enable_batch_tracking'] = $isPerishable || $trackExpiry || ! empty($data['enable_batch_tracking']) || ! empty($details['pharmacy_batch_mode']);
        }
        if (empty($data['expiry_date']) && ! empty($data['manufacturing_date'])) {
            $computedExpiry = BatchManagementService::computeExpiryDate(
                (string) $data['manufacturing_date'],
                $data['shelf_life_value'] ?? ($details['shelf_life_value'] ?? null),
                $data['shelf_life_unit'] ?? ($details['shelf_life_unit'] ?? null),
            );
            if ($computedExpiry !== null) {
                $data['expiry_date'] = $computedExpiry;
            }
        }
        $soldBy = strtolower(trim((string) ($data['sold_by'] ?? ($details['sold_by'] ?? ''))));
        if ($soldBy === '' && in_array(strtolower(trim((string) ($details['product_type'] ?? $details['type'] ?? ''))), ['weighted', 'loose', 'weight'], true)) {
            $soldBy = 'weight';
        }
        $soldBy = $soldBy === 'weight' ? 'weight' : 'unit';
        $details['sold_by'] = $soldBy;
        $data['sold_by'] = $soldBy;

        // W5.1: Indian Legal Metrology rule — MRP cannot be lower than selling price
        if (isset($data['mrp_paise']) && $data['mrp_paise'] !== null && (int) $data['mrp_paise'] < (int) $data['selling_price_paise']) {
            return ApiResponse::error('validation.mrp_below_selling', 'MRP cannot be lower than the selling price.', 422);
        }
        if (! empty($data['variants']) && is_array($data['variants'])) {
            foreach ($data['variants'] as $vRow) {
                if (isset($vRow['mrp_paise']) && $vRow['mrp_paise'] !== null && (int) $vRow['mrp_paise'] < (int) $vRow['selling_price_paise']) {
                    return ApiResponse::error('validation.mrp_below_selling', 'Variant MRP cannot be lower than its selling price.', 422);
                }
            }
        }

        // W5.1: Validate barcode Mod-10 checksum when symbology or 13-digit EAN is supplied
        $symbology = (string) ($data['barcode_symbology'] ?? ($details['barcode_symbology'] ?? ''));
        if (! empty($data['barcode'])) {
            $bcErr = Gtin::validateForSymbology((string) $data['barcode'], $symbology ?: null);
            if ($bcErr !== null) {
                return ApiResponse::error('validation.invalid_barcode', $bcErr, 422);
            }
        }
        if (! empty($data['variants']) && is_array($data['variants'])) {
            foreach ($data['variants'] as $vRow) {
                if (! empty($vRow['barcode'])) {
                    $bcErr = Gtin::validateForSymbology((string) $vRow['barcode'], $symbology ?: null);
                    if ($bcErr !== null) {
                        return ApiResponse::error('validation.invalid_barcode', $bcErr, 422);
                    }
                }
            }
        }
        if (! empty($data['barcodes']) && is_array($data['barcodes'])) {
            foreach ($data['barcodes'] as $bcRow) {
                $bcErr = Gtin::validateForSymbology((string) ($bcRow['barcode'] ?? ''), $bcRow['symbology'] ?? null);
                if ($bcErr !== null) {
                    return ApiResponse::error('validation.invalid_barcode', $bcErr, 422);
                }
            }
        }

        // Pre-validate all store_ids in opening_allocations (top-level & per-variant) belong to tenant and are authorized
        /** @var array<string, Store> $allocationStores */
        $allocationStores = [];
        $allAllocStoreIds = [];
        if (! empty($data['opening_allocations']) && is_array($data['opening_allocations'])) {
            foreach ($data['opening_allocations'] as $alloc) {
                if (! empty($alloc['store_id'])) {
                    $allAllocStoreIds[] = (string) $alloc['store_id'];
                }
            }
        }
        if (! empty($data['variants']) && is_array($data['variants'])) {
            foreach ($data['variants'] as $vRow) {
                if (! empty($vRow['opening_allocations']) && is_array($vRow['opening_allocations'])) {
                    foreach ($vRow['opening_allocations'] as $alloc) {
                        if (! empty($alloc['store_id'])) {
                            $allAllocStoreIds[] = (string) $alloc['store_id'];
                        }
                    }
                }
            }
        }
        $allAllocStoreIds = array_values(array_unique($allAllocStoreIds));
        if ($allAllocStoreIds !== []) {
            $permResolver = app(PermissionResolver::class);
            $foundStores = Store::query()
                ->where('tenant_id', $store->tenant_id)
                ->whereIn('id', $allAllocStoreIds)
                ->get()
                ->keyBy('id');
            foreach ($allAllocStoreIds as $allocStoreId) {
                $allocStore = $foundStores->get($allocStoreId);
                if (! $allocStore) {
                    return ApiResponse::error('validation.invalid_store', "Target store/warehouse {$allocStoreId} does not belong to this business.", 422);
                }
                if ($denied = $permResolver->assertStoreAllowed($request, $allocStoreId, (string) $store->tenant_id)) {
                    return $denied;
                }
                $allocationStores[$allocStoreId] = $allocStore;
            }
        }

        // W5.1: Validate unique PLU per tenant/store
        $pluCode = isset($data['plu_code']) ? trim((string) $data['plu_code']) : trim((string) ($details['plu'] ?? ''));
        if ($pluCode !== '') {
            if (! preg_match('/^\d{3,6}$/', $pluCode)) {
                return ApiResponse::error('validation.invalid_plu', 'PLU code must be 3 to 6 numeric digits.', 422);
            }
            if (Schema::hasColumn('store_items', 'plu_code')) {
                $pluDup = DB::table('store_items')
                    ->where('tenant_id', $store->tenant_id)
                    ->where('store_id', $store->id)
                    ->whereNull('deleted_at')
                    ->where('plu_code', $pluCode)
                    ->exists();
                if ($pluDup) {
                    return ApiResponse::error('validation.duplicate_plu', "PLU code '{$pluCode}' is already assigned to another weighed item.", 422);
                }
            }
            $details['plu'] = $pluCode;
        }
        if ($symbology !== '') {
            $details['barcode_symbology'] = strtoupper($symbology);
        }
        if (array_key_exists('kiosk_visible', $data)) {
            $details['kiosk_visible'] = (bool) $data['kiosk_visible'];
        }
        if (array_key_exists('is_available', $data)) {
            $details['is_available'] = (bool) $data['is_available'];
        }
        if (array_key_exists('is_popular', $data)) {
            $details['is_popular'] = (bool) $data['is_popular'];
            $details['featured'] = (bool) $data['is_popular'];
        } elseif (array_key_exists('featured', $details)) {
            $details['is_popular'] = ! empty($details['featured']);
        }
        $sgId = $data['size_guide_id'] ?? ($request->input('size_guide_id') ?? ($details['size_guide_id'] ?? null));
        if ($sgId !== null && $sgId !== '') {
            $details['size_guide_id'] = (string) $sgId;
        }
        $hsnVal = $data['hsn_code'] ?? ($details['hsn'] ?? null);
        if ($hsnVal !== null && $hsnVal !== '') {
            $details['hsn'] = (string) $hsnVal;
        }
        $normalizedTranslations = ! empty($data['translations']) && is_array($data['translations'])
            ? $this->normalizeTranslations([], $data['translations'])
            : [];
        if ($normalizedTranslations !== []) {
            $details['translations'] = $normalizedTranslations;
            $data['translations'] = $normalizedTranslations;
        }
        $details = $this->syncFashionDetails($details, $data);
        if (empty($data['category_id']) && (! empty($details['fashion_enabled']) || ! empty($details['is_fashion_item'])) && ! empty($details['fashion_category'])) {
            $data['category_id'] = $this->ensureCategory($store->tenant_id, (string) $details['fashion_category'], '');
        }
        if ($details !== []) {
            $data['details'] = $details;
        }
        if ($denied = $this->rejectBlankEffectiveFrom($data)) {
            return $denied;
        }
        $data['starts_at'] = $this->submittedPriceStart($data);
        if ($data['starts_at'] !== null) {
            try {
                Carbon::parse($data['starts_at']);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid effective_from or starts_at date format.', 422);
            }
        }

        // Capture opening_allocations and avoid double-posting with scalar opening_qty/opening_stock
        $topAllocations = ! empty($data['opening_allocations']) && is_array($data['opening_allocations'])
            ? $data['opening_allocations']
            : [];
        /** @var array<int, list<array<string, mixed>>> $variantAllocationsByIndex */
        $variantAllocationsByIndex = [];
        $hasVariants = ! empty($data['variants']) && is_array($data['variants']);
        if ($hasVariants) {
            foreach ($data['variants'] as $vIdx => $vRow) {
                if (! empty($vRow['opening_allocations']) && is_array($vRow['opening_allocations'])) {
                    $variantAllocationsByIndex[$vIdx] = $vRow['opening_allocations'];
                    $data['variants'][$vIdx]['opening_qty'] = 0;
                    $data['variants'][$vIdx]['opening_stock'] = 0;
                }
            }
        } elseif ($topAllocations !== []) {
            $data['opening_qty'] = 0;
            $data['opening_stock'] = 0;
        } elseif (! array_key_exists('opening_qty', $data) && array_key_exists('opening_stock', $data) && $data['opening_stock'] !== null) {
            $data['opening_qty'] = $data['opening_stock'];
        }

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;

        try {
            $created = DB::transaction(function () use (
                $store,
                $data,
                $sgId,
                $pluCode,
                $hsnVal,
                $trackExpiry,
                $soldBy,
                $hasVariants,
                $topAllocations,
                $variantAllocationsByIndex,
                $allocationStores,
                $actorId,
            ): array {
                $created = $this->items->manual($store, $data);

                /** @var list<string> $createdIds */
                $createdIds = ! empty($created['created_ids']) && is_array($created['created_ids'])
                    ? array_values(array_map('strval', $created['created_ids']))
                    : (! empty($created['id']) ? [(string) $created['id']] : []);

                if ($createdIds === []) {
                    return $created;
                }

                // Propagate ALL shared metadata columns to EVERY created store_item (Variant #1 .. Variant #N!)
                $extraUpdate = [];
                if ($sgId !== null && Schema::hasColumn('store_items', 'size_guide_id')) {
                    $extraUpdate['size_guide_id'] = $sgId ?: null;
                }
                if ($pluCode !== '' && Schema::hasColumn('store_items', 'plu_code')) {
                    $extraUpdate['plu_code'] = $pluCode;
                }
                if ($hsnVal !== null && $hsnVal !== '' && Schema::hasColumn('store_items', 'hsn_code')) {
                    $extraUpdate['hsn_code'] = (string) $hsnVal;
                }
                if (array_key_exists('cess_bps', $data) && Schema::hasColumn('store_items', 'cess_bps')) {
                    $extraUpdate['cess_bps'] = (int) ($data['cess_bps'] ?? 0);
                }
                if (array_key_exists('reorder_qty', $data) && Schema::hasColumn('store_items', 'reorder_qty')) {
                    $extraUpdate['reorder_qty'] = $data['reorder_qty'];
                }
                if (array_key_exists('max_stock', $data) && Schema::hasColumn('store_items', 'max_stock')) {
                    $extraUpdate['max_stock'] = $data['max_stock'];
                }
                if (array_key_exists('food_meta', $data) && Schema::hasColumn('store_items', 'food_meta')) {
                    $extraUpdate['food_meta'] = $data['food_meta'] !== null ? json_encode($data['food_meta']) : null;
                }
                if (isset($data['gst_bps']) && $data['gst_bps'] !== null && Schema::hasColumn('store_items', 'gst_bps')) {
                    $extraUpdate['gst_bps'] = (int) $data['gst_bps'];
                }
                if (Schema::hasColumn('store_items', 'enable_batch_tracking') && (array_key_exists('track_expiry', $data) || array_key_exists('enable_batch_tracking', $data) || ($data['inventory_classification'] ?? '') === 'company_perishable')) {
                    $extraUpdate['enable_batch_tracking'] = $trackExpiry || ! empty($data['enable_batch_tracking']) || ($data['inventory_classification'] ?? '') === 'company_perishable';
                }
                foreach ([
                    'inventory_classification',
                    'inventory_type',
                    'manufacturer',
                    'fssai_license_no',
                    'pack_size',
                    'pack_config_units',
                    'packaging_type',
                    'product_form',
                    'selling_format',
                    'shelf_life_value',
                    'shelf_life_unit',
                    'storage_type',
                    'preferred_supplier_id',
                ] as $pmCol) {
                    if (array_key_exists($pmCol, $data) && Schema::hasColumn('store_items', $pmCol)) {
                        $extraUpdate[$pmCol] = $data[$pmCol];
                    }
                }
                $isReturnableInput = array_key_exists('is_returnable', $data) && $data['is_returnable'] !== null
                    ? (bool) $data['is_returnable']
                    : true;
                if (array_key_exists('is_returnable', $data) && $data['is_returnable'] !== null && Schema::hasColumn('store_items', 'is_returnable')) {
                    $extraUpdate['is_returnable'] = $isReturnableInput;
                    $created['is_returnable'] = $isReturnableInput;
                    $created['returnable'] = $isReturnableInput;
                }
                if (Schema::hasColumn('store_items', 'return_window_days')) {
                    if (! $isReturnableInput) {
                        $extraUpdate['return_window_days'] = null;
                        $created['return_window_days'] = null;
                    } elseif (array_key_exists('return_window_days', $data)) {
                        $extraUpdate['return_window_days'] = $data['return_window_days'] !== null ? (int) $data['return_window_days'] : null;
                        $created['return_window_days'] = $extraUpdate['return_window_days'];
                    }
                }
                if ($extraUpdate !== []) {
                    DB::table('store_items')->whereIn('id', $createdIds)->update($extraUpdate);
                }

                if (! empty($data['preferred_supplier_id'])) {
                    foreach ($createdIds as $cid) {
                        $this->syncPreferredSupplier(
                            (string) $store->tenant_id,
                            (string) $cid,
                            (string) $data['preferred_supplier_id'],
                            (int) ($data['cost_paise'] ?? 0) ?: null,
                        );
                    }
                }

                // Persist extra multi-barcodes (pack_qty / symbology) on primary item (or single product)
                if (! empty($data['barcodes']) && is_array($data['barcodes'])) {
                    $hasBarcodeStoreId = Schema::hasColumn('store_item_barcodes', 'store_id');
                    $hasSymbology = Schema::hasColumn('store_item_barcodes', 'symbology');
                    foreach ($data['barcodes'] as $bcRow) {
                        $codeVal = trim((string) ($bcRow['barcode'] ?? ''));
                        if ($codeVal === '') {
                            continue;
                        }
                        $bcInsert = [
                            'id' => (string) Str::uuid7(),
                            'store_item_id' => (string) $created['id'],
                            'tenant_id' => $store->tenant_id,
                            'value_normalised' => $codeVal,
                            'type' => 'gtin',
                            'created_at' => now(),
                            'updated_at' => now(),
                        ];
                        if ($hasBarcodeStoreId) {
                            $bcInsert['store_id'] = $store->id;
                        }
                        if ($hasSymbology) {
                            $bcInsert['symbology'] = strtoupper((string) ($bcRow['symbology'] ?? 'EAN13'));
                            $bcInsert['pack_qty'] = (float) ($bcRow['pack_qty'] ?? 1);
                        }
                        DB::table('store_item_barcodes')->insertOrIgnore($bcInsert);
                    }
                }

                // Atomic multi-location opening stock allocations (single product + per-variant matrix)
                $provisioner = app(OpeningStockService::class);
                $postStock = app(PostStock::class);
                $hasBatchesTable = Schema::hasTable('stock_batches');

                $applyAllocations = function (StoreItem $primaryItem, array $allocations) use (
                    $allocationStores,
                    $provisioner,
                    $postStock,
                    $hasBatchesTable,
                    $trackExpiry,
                    $actorId,
                    $data,
                ): void {
                    foreach ($allocations as $alloc) {
                        $allocQty = (float) ($alloc['qty'] ?? 0);
                        if ($allocQty <= 0.0001) {
                            continue;
                        }
                        $allocStoreId = (string) ($alloc['store_id'] ?? '');
                        $targetStore = $allocationStores[$allocStoreId] ?? null;
                        if (! $targetStore) {
                            continue;
                        }

                        $targetItem = $provisioner->resolveOrProvisionItem($targetStore, $primaryItem);
                        $unitCost = $targetItem->cost_paise ? (int) $targetItem->cost_paise : null;
                        $warehouseHubId = in_array((string) ($targetStore->location_role ?? 'store'), ['warehouse', 'dark_store'], true)
                            ? (string) $targetStore->id
                            : null;

                        $postStock->post(
                            item: $targetItem,
                            qtyDelta: $allocQty,
                            reason: 'opening_stock',
                            unitCostPaise: $unitCost,
                            allowNegative: false,
                            referenceType: 'opening_stock',
                            referenceId: (string) $targetItem->id,
                            actorId: $actorId,
                            warehouseHubId: $warehouseHubId,
                            reasonCode: 'opening_stock',
                            notes: 'Opening stock allocation on product creation',
                        );

                        $batchNum = trim((string) ($alloc['batch_number'] ?? ''));
                        $mfgDate = ! empty($alloc['manufacturing_date']) ? (string) $alloc['manufacturing_date'] : null;
                        $expiryDate = ! empty($alloc['expiry_date']) ? (string) $alloc['expiry_date'] : null;
                        if ($expiryDate === null && $mfgDate !== null) {
                            $expiryDate = BatchManagementService::computeExpiryDate(
                                $mfgDate,
                                $primaryItem->shelf_life_value ?? ($data['shelf_life_value'] ?? null),
                                $primaryItem->shelf_life_unit ?? ($data['shelf_life_unit'] ?? null),
                            );
                        }

                        if ($hasBatchesTable && ($trackExpiry || $batchNum !== '' || $expiryDate !== null || $mfgDate !== null)) {
                            $resolvedBatch = $batchNum !== ''
                                ? $batchNum
                                : BatchManagementService::generateBatchNumber($mfgDate);
                            BatchManagementService::upsertBatch(
                                tenantId: (string) $targetStore->tenant_id,
                                storeItemId: (string) $targetItem->id,
                                batchNumber: $resolvedBatch,
                                qty: $allocQty,
                                manufacturingDate: $mfgDate,
                                expiryDate: $expiryDate,
                                costPaise: (int) ($targetItem->cost_paise ?? 0),
                            );
                        }
                    }
                };

                if ($hasVariants && ! empty($created['created_items']) && is_array($created['created_items'])) {
                    foreach ($created['created_items'] as $idx => $cItem) {
                        $vIdx = (int) ($cItem['variant_index'] ?? $idx);
                        $vAllocs = $variantAllocationsByIndex[$vIdx] ?? [];
                        if ($vAllocs !== []) {
                            $primaryModel = StoreItem::query()->find((string) $cItem['id']);
                            if ($primaryModel) {
                                $applyAllocations($primaryModel, $vAllocs);
                            }
                        }
                    }
                } elseif ($topAllocations !== []) {
                    $primaryModel = StoreItem::query()->find((string) $created['id']);
                    if ($primaryModel) {
                        $applyAllocations($primaryModel, $topAllocations);
                    }
                } elseif (
                    $hasBatchesTable
                    && ((float) ($data['opening_qty'] ?? 0) > 0.0001)
                    && ($trackExpiry || ! empty($data['batch_number']) || ! empty($data['expiry_date']) || ! empty($data['manufacturing_date']))
                ) {
                    $primaryModel = StoreItem::query()->find((string) $created['id']);
                    if ($primaryModel) {
                        $alreadyHasBatch = DB::table('stock_batches')
                            ->where('tenant_id', $store->tenant_id)
                            ->where('store_item_id', $primaryModel->id)
                            ->exists();
                        if (! $alreadyHasBatch) {
                            $scalarQty = (float) ($data['opening_qty'] ?? 0);
                            $batchNum = trim((string) ($data['batch_number'] ?? ''));
                            $mfgDate = ! empty($data['manufacturing_date']) ? (string) $data['manufacturing_date'] : null;
                            $expiryDate = ! empty($data['expiry_date']) ? (string) $data['expiry_date'] : null;
                            if ($expiryDate === null && $mfgDate !== null) {
                                $expiryDate = BatchManagementService::computeExpiryDate(
                                    $mfgDate,
                                    $primaryModel->shelf_life_value ?? ($data['shelf_life_value'] ?? null),
                                    $primaryModel->shelf_life_unit ?? ($data['shelf_life_unit'] ?? null),
                                );
                            }
                            $resolvedBatch = $batchNum !== ''
                                ? $batchNum
                                : BatchManagementService::generateBatchNumber($mfgDate);
                            BatchManagementService::upsertBatch(
                                tenantId: (string) $store->tenant_id,
                                storeItemId: (string) $primaryModel->id,
                                batchNumber: $resolvedBatch,
                                qty: $scalarQty,
                                manufacturingDate: $mfgDate,
                                expiryDate: $expiryDate,
                                costPaise: (int) ($primaryModel->cost_paise ?? 0),
                            );
                        }
                    }
                }

                // Refresh primary & variant metadata + balances on response payload
                $freshBalances = DB::table('stock_balances')
                    ->where('store_id', $store->id)
                    ->whereIn('store_item_id', $createdIds)
                    ->pluck('on_hand', 'store_item_id');

                $created['on_hand'] = isset($freshBalances[$created['id']]) ? (string) $freshBalances[$created['id']] : ($created['on_hand'] ?? '0.000');
                $created['hsn_code'] = $hsnVal !== null && $hsnVal !== '' ? (string) $hsnVal : ($created['hsn_code'] ?? null);
                $created['size_guide_id'] = $sgId ? (string) $sgId : ($created['size_guide_id'] ?? null);
                $created['track_expiry'] = $trackExpiry;
                $created['sold_by'] = $soldBy;
                $created['tax_rate_bps'] = (int) ($data['gst_bps'] ?? ($created['gst_bps'] ?? 0));

                if (! empty($created['created_items']) && is_array($created['created_items'])) {
                    foreach ($created['created_items'] as &$ci) {
                        $cid = (string) ($ci['id'] ?? '');
                        if ($cid !== '' && isset($freshBalances[$cid])) {
                            $ci['on_hand'] = (string) $freshBalances[$cid];
                        }
                        $ci['hsn_code'] = $created['hsn_code'];
                        $ci['size_guide_id'] = $created['size_guide_id'];
                        $ci['is_returnable'] = $isReturnableInput;
                        $ci['returnable'] = $isReturnableInput;
                        $ci['return_window_days'] = $created['return_window_days'] ?? null;
                        $ci['track_expiry'] = $trackExpiry;
                        $ci['sold_by'] = $soldBy;
                        $ci['gst_bps'] = $created['tax_rate_bps'];
                        $ci['tax_rate_bps'] = $created['tax_rate_bps'];
                    }
                    unset($ci);
                    if (isset($created['variants'])) {
                        $created['variants'] = $created['created_items'];
                    }
                }

                return $created;
            });
        } catch (InvalidArgumentException $e) {
            $message = $e->getMessage() === 'limit.products' ? 'The plan has no room for another product.' : 'That code is already used.';

            return ApiResponse::error($e->getMessage() === 'limit.products' ? 'entitlement.limit_exceeded' : 'conflict.duplicate', $message, 422);
        }

        $syncIds = ! empty($created['created_ids']) && is_array($created['created_ids'])
            ? $created['created_ids']
            : (! empty($created['id']) ? [(string) $created['id']] : []);
        foreach ($syncIds as $syncId) {
            try {
                app(TryOnCatalogSync::class)->pushItemIfAuto($store, (string) $syncId);
            } catch (\Throwable) {
            }
        }

        ActivityLogger::record(
            tenantId: (string) $store->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.product_created',
            entityType: 'store_item',
            entityId: ! empty($created['id']) ? (string) $created['id'] : null,
            entityLabel: (string) ($data['name'].' ('.$data['sku'].')'),
            after: [
                'name' => $data['name'],
                'sku' => $data['sku'],
                'selling_price_paise' => (int) $data['selling_price_paise'],
                'mrp_paise' => isset($data['mrp_paise']) ? (int) $data['mrp_paise'] : null,
                'cost_paise' => isset($data['cost_paise']) ? (int) $data['cost_paise'] : null,
                'gst_bps' => isset($data['gst_bps']) ? (int) $data['gst_bps'] : null,
                'online_visible' => (bool) ($data['online_visible'] ?? true),
                'is_available' => (bool) ($data['is_available'] ?? true),
            ],
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok($created, 201);
    }

    public function updateProduct(Request $request, string $item): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $row = StoreItem::query()->where('store_id', $store->id)->find($item);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }
        $beforeActivePrice = ActiveItemPrice::forItem((string) $row->id);
        $beforeProduct = [
            'name' => $row->name_override ?: $row->sku,
            'sku' => $row->sku,
            'category_id' => $row->category_id,
            'brand_id' => $row->brand_id,
            'unit_id' => $row->unit_id,
            'status' => $row->status,
            'online_visible' => (bool) $row->online_visible,
            'is_available' => (bool) ($row->is_available ?? true),
            'is_returnable' => (bool) ($row->is_returnable ?? true),
            'cost_paise' => (int) ($row->cost_paise ?? 0),
            'gst_bps' => (int) ($row->gst_bps ?? 0),
            'hsn_code' => $row->hsn_code,
            'reorder_point' => (float) ($row->reorder_point ?? 0),
            'selling_price_paise' => $beforeActivePrice ? (int) $beforeActivePrice->selling_price_paise : null,
            'mrp_paise' => $beforeActivePrice ? (int) $beforeActivePrice->mrp_paise : null,
        ];
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:180'],
            'sku' => ['sometimes', 'required', 'string', 'max:64'],
            'barcode' => ['nullable', 'string', 'max:64'],
            'barcode_symbology' => ['nullable', 'string', 'max:24'],
            'barcodes' => ['nullable', 'array', 'max:20'],
            'barcodes.*.barcode' => ['required_with:barcodes', 'string', 'max:64'],
            'barcodes.*.symbology' => ['nullable', 'string', 'max:24'],
            'barcodes.*.pack_qty' => ['nullable', 'numeric', 'gt:0'],
            'plu_code' => ['nullable', 'regex:/^\d{3,6}$/'],
            'hsn_code' => ['nullable', 'regex:/^\d{4,8}$/'],
            'cess_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'reorder_qty' => ['nullable', 'numeric', 'min:0'],
            'max_stock' => ['nullable', 'numeric', 'min:0'],
            'food_meta' => ['nullable', 'array'],
            'enable_batch_tracking' => ['nullable', 'boolean'],
            'track_expiry' => ['nullable', 'boolean'],
            'inventory_classification' => ['nullable', 'string', 'in:company_perishable,company_non_food'],
            'inventory_type' => ['nullable', 'string', 'max:32'],
            'manufacturer' => ['nullable', 'string', 'max:191'],
            'fssai_license_no' => ['nullable', 'string', 'max:64'],
            'pack_size' => ['nullable', 'string', 'max:64'],
            'pack_config_units' => ['nullable', 'string', 'max:64'],
            'packaging_type' => ['nullable', 'string', 'max:64'],
            'product_form' => ['nullable', 'string', 'max:64'],
            'selling_format' => ['nullable', 'string', 'max:64'],
            'shelf_life_value' => ['nullable', 'integer', 'min:1', 'max:36500'],
            'shelf_life_unit' => ['nullable', 'string', 'in:days,weeks,months,years'],
            'storage_type' => ['nullable', 'string', 'max:64'],
            'preferred_supplier_id' => ['nullable', 'uuid'],
            'batch_number' => ['nullable', 'string', 'max:100'],
            'manufacturing_date' => ['nullable', 'date'],
            'expiry_date' => ['nullable', 'date'],
            'batch_qty' => ['nullable', 'numeric', 'min:0'],
            'selling_price_paise' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'mrp_paise' => ['nullable', 'integer', 'min:0'],
            'cost_paise' => ['nullable', 'integer', 'min:0'],
            'gst_bps' => ['nullable', 'integer', 'min:0', 'max:4000'],
            'category_id' => ['nullable', 'uuid'],
            'sub_category_id' => ['nullable', 'uuid'],
            'brand_id' => ['nullable', 'uuid'],
            'unit_id' => ['nullable', 'uuid'],
            'online_visible' => ['nullable', 'boolean'],
            'is_available' => ['nullable', 'boolean'],
            'is_returnable' => ['nullable', 'boolean'],
            'return_window_days' => ['nullable', 'integer', 'min:1', 'max:90'],
            'kiosk_visible' => ['nullable', 'boolean'],
            'is_popular' => ['nullable', 'boolean'],
            'fashion_enabled' => ['nullable', 'boolean'],
            'track_stock' => ['nullable', 'boolean'],
            'status' => ['nullable', 'string', 'max:24'],
            'reorder_point' => ['nullable', 'numeric', 'min:0'],
            'image' => ['nullable', 'string', 'max:300000'],
            'details' => ['nullable', 'array'],
            'translations' => ['nullable', 'array'],
            'effective_from' => ['sometimes', 'nullable', 'string', 'max:40'],
            'starts_at' => ['sometimes', 'nullable', 'string', 'max:40'],
            'variants' => ['nullable', 'array', 'min:1'],
            'variants.*.name' => ['required_with:variants', 'string', 'max:80'],
            'variants.*.sku' => ['required_with:variants', 'string', 'max:64'],
            'variants.*.barcode' => ['nullable', 'string', 'max:64'],
            'variants.*.selling_price_paise' => ['required_with:variants', 'integer', 'min:1'],
            'variants.*.mrp_paise' => ['nullable', 'integer', 'min:1'],
            'variants.*.cost_paise' => ['nullable', 'integer', 'min:0'],
            'variants.*.opening_qty' => ['nullable', 'numeric', 'min:0'],
            'variants.*.opening_stock' => ['nullable', 'numeric', 'min:0'],
            'variants.*.batch_number' => ['nullable', 'string', 'max:100'],
            'variants.*.manufacturing_date' => ['nullable', 'date'],
            'variants.*.expiry_date' => ['nullable', 'date'],
        ]);

        // INV-09: Enforce MRP >= selling_price_paise (Legal Metrology Act)
        $currentActivePrice = ActiveItemPrice::forItem((string) $row->id);
        $effectiveSelling = (isset($data['selling_price_paise']) && (int) $data['selling_price_paise'] > 0)
            ? (int) $data['selling_price_paise']
            : (int) ($currentActivePrice?->selling_price_paise ?? 0);
        if (isset($data['mrp_paise']) && (int) $data['mrp_paise'] > 0 && $effectiveSelling > 0 && (int) $data['mrp_paise'] < $effectiveSelling) {
            return ApiResponse::error('validation.mrp_below_selling', 'MRP cannot be lower than the selling price.', 422);
        }

        // INV-09: Validate barcode check digits / symbology on update
        $submittedSymbology = isset($data['barcode_symbology']) ? trim((string) $data['barcode_symbology']) : null;
        if (array_key_exists('barcode', $data) && trim((string) ($data['barcode'] ?? '')) !== '') {
            if ($bcErr = Gtin::validateForSymbology(trim((string) $data['barcode']), $submittedSymbology)) {
                return ApiResponse::error('validation.invalid_barcode', $bcErr, 422);
            }
        }
        if (! empty($data['barcodes']) && is_array($data['barcodes'])) {
            foreach ($data['barcodes'] as $bcRow) {
                $bcVal = trim((string) ($bcRow['barcode'] ?? ''));
                if ($bcVal !== '') {
                    if ($bcErr = Gtin::validateForSymbology($bcVal, isset($bcRow['symbology']) ? (string) $bcRow['symbology'] : null)) {
                        return ApiResponse::error('validation.invalid_barcode', $bcErr, 422);
                    }
                }
            }
        }
        $sku = isset($data['sku']) ? trim($data['sku']) : $row->sku;
        if ($sku !== $row->sku && StoreItem::query()->where('store_id', $store->id)->where('sku', $sku)->where('id', '!=', $row->id)->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That code is already used.', 422);
        }
        $oldSku = $row->sku;
        $mergedDetails = is_array($row->details) ? $row->details : [];
        if (isset($data['details']) && is_array($data['details'])) {
            $mergedDetails = array_merge($mergedDetails, $data['details']);
        }

        // R2-M06: Validate PLU uniqueness per (store_id, plu_code) excluding current item & soft-deleted items
        $hasSubmittedPlu = array_key_exists('plu_code', $data)
            || (isset($data['details']) && is_array($data['details']) && array_key_exists('plu', $data['details']));
        if ($hasSubmittedPlu) {
            $pluCode = array_key_exists('plu_code', $data)
                ? trim((string) ($data['plu_code'] ?? ''))
                : trim((string) ($data['details']['plu'] ?? ''));
            if ($pluCode !== '') {
                if (! preg_match('/^\d{3,6}$/', $pluCode)) {
                    return ApiResponse::error('validation.invalid_plu', 'PLU code must be 3 to 6 numeric digits.', 422);
                }
                if (Schema::hasColumn('store_items', 'plu_code')) {
                    $pluDup = DB::table('store_items')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('store_id', $store->id)
                        ->where('id', '!=', $row->id)
                        ->whereNull('deleted_at')
                        ->where('plu_code', $pluCode)
                        ->exists();
                    if ($pluDup) {
                        return ApiResponse::error('validation.duplicate_plu', "PLU code '{$pluCode}' is already assigned to another weighed item.", 422);
                    }
                }
                $data['plu_code'] = $pluCode;
                $mergedDetails['plu'] = $pluCode;
            } else {
                $data['plu_code'] = null;
                unset($mergedDetails['plu']);
            }
        }

        // R2-M09: Guard malformed effective_from / starts_at before mutating item
        $submittedStartPrecheck = $this->submittedPriceStart($data);
        if ($submittedStartPrecheck !== null) {
            try {
                Carbon::parse($submittedStartPrecheck);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', 'Invalid effective_from or starts_at date format.', 422);
            }
        }
        if (array_key_exists('kiosk_visible', $data)) {
            $mergedDetails['kiosk_visible'] = (bool) $data['kiosk_visible'];
        }
        if (array_key_exists('is_available', $data)) {
            $mergedDetails['is_available'] = (bool) $data['is_available'];
        }
        if (array_key_exists('is_popular', $data)) {
            $mergedDetails['is_popular'] = (bool) $data['is_popular'];
            $mergedDetails['featured'] = (bool) $data['is_popular'];
        } elseif (isset($data['details']) && is_array($data['details']) && array_key_exists('featured', $data['details'])) {
            $mergedDetails['is_popular'] = ! empty($data['details']['featured']);
        }
        $existingTranslations = is_array($row->translations)
            ? $row->translations
            : (is_array($mergedDetails['translations'] ?? null) ? $mergedDetails['translations'] : []);
        $nextTranslations = isset($data['translations']) && is_array($data['translations'])
            ? $this->normalizeTranslations($existingTranslations, $data['translations'])
            : $existingTranslations;
        if ($nextTranslations !== []) {
            $mergedDetails['translations'] = $nextTranslations;
        }
        $mergedDetails = $this->syncFashionDetails($mergedDetails, $data);
        $originalCategoryId = $row->category_id ? (string) $row->category_id : null;
        $resolvedCategoryId = array_key_exists('category_id', $data) ? $data['category_id'] : $row->category_id;
        if (empty($resolvedCategoryId) && (! empty($mergedDetails['fashion_enabled']) || ! empty($mergedDetails['is_fashion_item'])) && ! empty($mergedDetails['fashion_category'])) {
            $resolvedCategoryId = $this->ensureCategory($store->tenant_id, (string) $mergedDetails['fashion_category'], '');
        }

        // Guard price lock BEFORE mutating category_id or item fields so changing category cannot bypass an organization price lock.
        if (isset($data['selling_price_paise']) && (int) $data['selling_price_paise'] > 0) {
            $existingPriceRow = ActiveItemPrice::forItem((string) $row->id);
            if ((int) $data['selling_price_paise'] !== (int) ($existingPriceRow?->selling_price_paise ?? 0)) {
                $lockedOld = $this->isPriceLockedByOrganization($request, $store, (string) $row->id, $originalCategoryId);
                $lockedNew = $this->isPriceLockedByOrganization($request, $store, (string) $row->id, $resolvedCategoryId ? (string) $resolvedCategoryId : null);
                if ($lockedOld || $lockedNew) {
                    return ApiResponse::error('price.locked', 'This item selling price is locked by your organization.', 422);
                }
            }
        }

        $nextIsReturnable = array_key_exists('is_returnable', $data) && $data['is_returnable'] !== null
            ? (bool) $data['is_returnable']
            : (bool) ($row->is_returnable ?? true);
        $nextReturnWindowDays = ! $nextIsReturnable
            ? null
            : (array_key_exists('return_window_days', $data)
                ? ($data['return_window_days'] !== null ? (int) $data['return_window_days'] : null)
                : $row->return_window_days);

        $nextInvClass = array_key_exists('inventory_classification', $data) && $data['inventory_classification'] !== null
            ? (string) $data['inventory_classification']
            : (string) ($row->inventory_classification ?? 'company_non_food');
        $nextBatchTracking = $nextInvClass === 'company_perishable'
            ? true
            : (array_key_exists('enable_batch_tracking', $data) && $data['enable_batch_tracking'] !== null
                ? (bool) $data['enable_batch_tracking']
                : (array_key_exists('track_expiry', $data) && $data['track_expiry'] !== null
                    ? (bool) $data['track_expiry']
                    : (bool) ($row->enable_batch_tracking ?? false)));

        $row->update([
            'name_override' => $data['name'] ?? $row->name_override,
            'sku' => $sku,
            'cost_paise' => (int) ($data['cost_paise'] ?? $row->cost_paise),
            'gst_bps' => (int) ($data['gst_bps'] ?? $row->gst_bps),
            'category_id' => $resolvedCategoryId,
            'sub_category_id' => array_key_exists('sub_category_id', $data) ? $data['sub_category_id'] : $row->sub_category_id,
            'brand_id' => array_key_exists('brand_id', $data) ? $data['brand_id'] : $row->brand_id,
            'unit_id' => array_key_exists('unit_id', $data) ? $data['unit_id'] : $row->unit_id,
            'online_visible' => isset($data['online_visible']) ? (bool) $data['online_visible'] : $row->online_visible,
            'is_available' => array_key_exists('is_available', $data) ? (bool) $data['is_available'] : (bool) ($row->is_available ?? true),
            'is_returnable' => $nextIsReturnable,
            'return_window_days' => $nextReturnWindowDays,
            'track_stock' => isset($data['track_stock']) ? (bool) $data['track_stock'] : $row->track_stock,
            'enable_batch_tracking' => $nextBatchTracking,
            'status' => $data['status'] ?? $row->status,
            'reorder_point' => $data['reorder_point'] ?? $row->reorder_point,
            'image' => array_key_exists('image', $data) ? $data['image'] : $row->image,
            'details' => ! empty($mergedDetails) ? $mergedDetails : $row->details,
            'translations' => $nextTranslations !== [] ? $nextTranslations : $row->translations,
        ]);

        // INV-09 & 33-Field Product Master: Persist extended columns when provided
        $extraCols = [];
        foreach ([
            'plu_code',
            'hsn_code',
            'cess_bps',
            'reorder_qty',
            'max_stock',
            'food_meta',
            'inventory_classification',
            'inventory_type',
            'manufacturer',
            'fssai_license_no',
            'pack_size',
            'pack_config_units',
            'packaging_type',
            'product_form',
            'selling_format',
            'shelf_life_value',
            'shelf_life_unit',
            'storage_type',
            'preferred_supplier_id',
        ] as $col) {
            if (array_key_exists($col, $data) && Schema::hasColumn('store_items', $col)) {
                $extraCols[$col] = $col === 'food_meta'
                    ? (is_array($data[$col]) ? json_encode($data[$col]) : null)
                    : $data[$col];
            }
        }
        if ($extraCols !== []) {
            DB::table('store_items')->where('id', $row->id)->update($extraCols);
        }

        if (array_key_exists('preferred_supplier_id', $data)) {
            $this->syncPreferredSupplier(
                (string) $store->tenant_id,
                (string) $row->id,
                ! empty($data['preferred_supplier_id']) ? (string) $data['preferred_supplier_id'] : null,
                (int) ($data['cost_paise'] ?? $row->cost_paise ?? 0) ?: null,
            );
        }

        if (Schema::hasColumn('store_items', 'size_guide_id') && ($request->has('size_guide_id') || array_key_exists('size_guide_id', $mergedDetails))) {
            $sgId = $request->has('size_guide_id') ? $request->input('size_guide_id') : ($mergedDetails['size_guide_id'] ?? null);
            DB::table('store_items')->where('id', $row->id)->update(['size_guide_id' => $sgId ?: null]);
        }

        $hasBarcodeStoreId = Schema::hasColumn('store_item_barcodes', 'store_id');
        $hasSymbology = Schema::hasColumn('store_item_barcodes', 'symbology');

        if ($sku !== $oldSku) {
            $barcodeExists = DB::table('store_item_barcodes')
                ->where('store_item_id', $row->id)
                ->where('type', 'store')
                ->exists();
            if ($barcodeExists) {
                $upd = ['value_normalised' => $sku, 'updated_at' => now()];
                if ($hasBarcodeStoreId) {
                    $upd['store_id'] = $store->id;
                }
                DB::table('store_item_barcodes')
                    ->where('store_item_id', $row->id)
                    ->where('type', 'store')
                    ->update($upd);
            } else {
                $skuBc = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $row->id,
                    'tenant_id' => $store->tenant_id,
                    'value_normalised' => $sku,
                    'type' => 'store',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasBarcodeStoreId) {
                    $skuBc['store_id'] = $store->id;
                }
                DB::table('store_item_barcodes')->insertOrIgnore($skuBc);
            }
        }

        // INV-09: Only update barcodes when `barcode` or `barcodes` is explicitly submitted (never wipe multi-barcodes when omitted)
        if (array_key_exists('barcode', $data)) {
            $predefinedBarcode = trim((string) ($data['barcode'] ?? ''));
            if ($predefinedBarcode !== '' && $predefinedBarcode !== $sku) {
                try {
                    $normBarcode = Gtin::normalise($predefinedBarcode);
                } catch (InvalidArgumentException) {
                    $normBarcode = preg_replace('/\D+/', '', $predefinedBarcode) ?: $predefinedBarcode;
                }
                // Only replace primary GTIN if `barcodes[]` wasn't supplied alongside
                if (! array_key_exists('barcodes', $data)) {
                    $delQ = DB::table('store_item_barcodes')->where('store_item_id', $row->id)->where('type', 'gtin');
                    if ($hasSymbology) {
                        $delQ->where(function ($q): void {
                            $q->whereNull('pack_qty')->orWhere('pack_qty', '<=', 1);
                        });
                    }
                    $delQ->delete();
                }
                $bcInsert = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $row->id,
                    'tenant_id' => $store->tenant_id,
                    'value_normalised' => $normBarcode,
                    'type' => 'gtin',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasBarcodeStoreId) {
                    $bcInsert['store_id'] = $store->id;
                }
                if ($hasSymbology && $submittedSymbology) {
                    $bcInsert['symbology'] = strtoupper($submittedSymbology);
                    $bcInsert['pack_qty'] = 1;
                }
                DB::table('store_item_barcodes')->insertOrIgnore($bcInsert);
                if ($normBarcode !== $predefinedBarcode) {
                    $rawInsert = $bcInsert;
                    $rawInsert['id'] = (string) Str::uuid7();
                    $rawInsert['value_normalised'] = $predefinedBarcode;
                    DB::table('store_item_barcodes')->insertOrIgnore($rawInsert);
                }
            } elseif ($predefinedBarcode === '' && ! array_key_exists('barcodes', $data)) {
                DB::table('store_item_barcodes')->where('store_item_id', $row->id)->where('type', 'gtin')->delete();
            }
        }

        if (array_key_exists('barcodes', $data) && is_array($data['barcodes'])) {
            DB::table('store_item_barcodes')->where('store_item_id', $row->id)->where('type', 'gtin')->delete();
            foreach ($data['barcodes'] as $bcRow) {
                $codeVal = trim((string) ($bcRow['barcode'] ?? ''));
                if ($codeVal === '') {
                    continue;
                }
                $bcInsert = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $row->id,
                    'tenant_id' => $store->tenant_id,
                    'value_normalised' => $codeVal,
                    'type' => 'gtin',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasBarcodeStoreId) {
                    $bcInsert['store_id'] = $store->id;
                }
                if ($hasSymbology) {
                    $bcInsert['symbology'] = strtoupper((string) ($bcRow['symbology'] ?? 'EAN13'));
                    $bcInsert['pack_qty'] = (float) ($bcRow['pack_qty'] ?? 1);
                }
                DB::table('store_item_barcodes')->insertOrIgnore($bcInsert);
            }
        }

        if ((isset($data['selling_price_paise']) && (int) $data['selling_price_paise'] > 0) || (isset($data['mrp_paise']) && (int) $data['mrp_paise'] > 0)) {
            $currentPrice = ActiveItemPrice::forItem((string) $row->id);
            if (isset($data['selling_price_paise']) && (int) $data['selling_price_paise'] > 0
                && (int) $data['selling_price_paise'] !== (int) ($currentPrice?->selling_price_paise ?? 0)
                && $this->isPriceLockedByOrganization($request, $store, (string) $row->id, $resolvedCategoryId ? (string) $resolvedCategoryId : null)
            ) {
                return ApiResponse::error('price.locked', 'This item selling price is locked by your organization.', 422);
            }
            $selling = isset($data['selling_price_paise']) && (int) $data['selling_price_paise'] > 0
                ? (int) $data['selling_price_paise']
                : (int) ($currentPrice?->selling_price_paise ?? $data['mrp_paise']);
            $mrp = isset($data['mrp_paise']) && (int) $data['mrp_paise'] > 0
                ? (int) $data['mrp_paise']
                : max($selling, (int) ($currentPrice?->mrp_paise ?? $selling));

            if ($denied = $this->rejectBlankEffectiveFrom($data)) {
                return $denied;
            }
            $priceListId = DB::table('price_lists')->where('tenant_id', $store->tenant_id)->where('is_default', true)->value('id');
            if ($priceListId) {
                $submittedStart = $this->submittedPriceStart($data);
                try {
                    $effectiveAt = $submittedStart ? Carbon::parse($submittedStart) : now();
                } catch (\Throwable) {
                    return ApiResponse::error('validation.invalid_date', 'Invalid effective_from or starts_at date format.', 422);
                }
                $expireQuery = DB::table('store_item_prices')
                    ->where('store_item_id', $row->id)
                    ->where(function ($q) use ($priceListId): void {
                        $q->where('price_list_id', $priceListId)->orWhereNull('price_list_id');
                    })
                    ->whereNull('ends_at');
                if (Schema::hasColumn('store_item_prices', 'min_qty')) {
                    $expireQuery->where(function ($q): void {
                        $q->where('min_qty', '<=', 1)->orWhereNull('min_qty');
                    });
                }
                $expireQuery->update(['ends_at' => $effectiveAt->toDateTimeString(), 'updated_at' => now()]);

                DB::table('store_item_prices')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $row->id,
                    'price_list_id' => $priceListId,
                    'mrp_paise' => $mrp,
                    'selling_price_paise' => $selling,
                    'starts_at' => $effectiveAt->toDateTimeString(),
                    'ends_at' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
                AuditLog::write($store->tenant_id, $request->user()?->id, 'price.updated', (string) $row->id, [
                    'mrp_paise' => $mrp,
                    'selling_price_paise' => $selling,
                    'starts_at' => $effectiveAt->toIso8601String(),
                ]);
            }
        }

        $row->refresh();

        // Optionally create/update an initial batch on product edit
        $hasBatchInput = ! empty($data['batch_number']) || ! empty($data['manufacturing_date']) || ! empty($data['expiry_date']);
        if ($hasBatchInput && Schema::hasTable('stock_batches')) {
            $batchNum = trim((string) ($data['batch_number'] ?? ''));
            $mfgDate = ! empty($data['manufacturing_date']) ? (string) $data['manufacturing_date'] : null;
            $expiryDate = ! empty($data['expiry_date']) ? (string) $data['expiry_date'] : null;
            if ($expiryDate === null && $mfgDate !== null) {
                $expiryDate = BatchManagementService::computeExpiryDate(
                    $mfgDate,
                    $row->shelf_life_value ?? null,
                    $row->shelf_life_unit ?? null,
                );
            }
            $resolvedBatch = $batchNum !== '' ? $batchNum : BatchManagementService::generateBatchNumber($mfgDate);
            $batchQty = array_key_exists('batch_qty', $data) && $data['batch_qty'] !== null
                ? (float) $data['batch_qty']
                : (float) (DB::table('stock_balances')->where('store_item_id', $row->id)->value('on_hand') ?? 0);
            $existingBatch = DB::table('stock_batches')
                ->where('tenant_id', $store->tenant_id)
                ->where('store_item_id', $row->id)
                ->where('batch_number', $resolvedBatch)
                ->first();
            if ($existingBatch) {
                DB::table('stock_batches')->where('id', $existingBatch->id)->update([
                    'manufacturing_date' => $mfgDate ?: $existingBatch->manufacturing_date,
                    'expiry_date' => $expiryDate ?: $existingBatch->expiry_date,
                    'cost_paise' => (int) ($row->cost_paise ?? $existingBatch->cost_paise),
                    'updated_at' => now(),
                ]);
            } else {
                BatchManagementService::upsertBatch(
                    tenantId: (string) $store->tenant_id,
                    storeItemId: (string) $row->id,
                    batchNumber: $resolvedBatch,
                    qty: $batchQty,
                    manufacturingDate: $mfgDate,
                    expiryDate: $expiryDate,
                    costPaise: (int) ($row->cost_paise ?? 0),
                );
            }
        }

        // Support adding new variant rows on product edit
        $addedVariants = [];
        if (! empty($data['variants']) && is_array($data['variants'])) {
            $existingDetails = is_array($row->details) ? $row->details : [];
            $groupId = (string) ($existingDetails['variant_group_id'] ?? '');
            if ($groupId === '') {
                $groupId = (string) Str::uuid7();
                $existingDetails['variant_group_id'] = $groupId;
                $existingDetails['variant_parent_name'] = $existingDetails['variant_parent_name'] ?? $row->name_override;
                $row->update(['details' => $existingDetails]);
            }
            $parentBaseName = (string) ($existingDetails['variant_parent_name'] ?? $row->name_override ?? $row->sku);

            foreach ($data['variants'] as $vRow) {
                $vSku = trim((string) ($vRow['sku'] ?? ''));
                if ($vSku === '' || StoreItem::query()->where('store_id', $store->id)->where('sku', $vSku)->exists()) {
                    continue;
                }
                $vLabel = trim((string) ($vRow['name'] ?? ''));
                $vName = $vLabel !== '' ? "{$parentBaseName} ({$vLabel})" : $parentBaseName;
                $vDetails = array_merge($existingDetails, [
                    'variant_group_id' => $groupId,
                    'variant_label' => $vLabel,
                    'variant_parent_name' => $parentBaseName,
                ]);
                $vCreated = $this->items->manual($store, [
                    'name' => $vName,
                    'sku' => $vSku,
                    'barcode' => ! empty($vRow['barcode']) ? (string) $vRow['barcode'] : null,
                    'selling_price_paise' => (int) $vRow['selling_price_paise'],
                    'mrp_paise' => isset($vRow['mrp_paise']) ? (int) $vRow['mrp_paise'] : (int) $vRow['selling_price_paise'],
                    'cost_paise' => isset($vRow['cost_paise']) ? (int) $vRow['cost_paise'] : (int) ($row->cost_paise ?? 0),
                    'opening_qty' => (float) ($vRow['opening_qty'] ?? ($vRow['opening_stock'] ?? 0)),
                    'gst_bps' => (int) ($row->gst_bps ?? 0),
                    'category_id' => $row->category_id,
                    'sub_category_id' => $row->sub_category_id,
                    'brand_id' => $row->brand_id,
                    'unit_id' => $row->unit_id,
                    'online_visible' => (bool) ($row->online_visible ?? true),
                    'is_available' => (bool) ($row->is_available ?? true),
                    'is_returnable' => (bool) ($row->is_returnable ?? true),
                    'return_window_days' => $row->return_window_days,
                    'track_stock' => (bool) ($row->track_stock ?? true),
                    'enable_batch_tracking' => (bool) ($row->enable_batch_tracking ?? false),
                    'inventory_classification' => $row->inventory_classification ?? 'company_non_food',
                    'inventory_type' => $row->inventory_type,
                    'manufacturer' => $row->manufacturer,
                    'fssai_license_no' => $row->fssai_license_no,
                    'pack_size' => $row->pack_size,
                    'pack_config_units' => $row->pack_config_units,
                    'packaging_type' => $row->packaging_type,
                    'product_form' => $row->product_form,
                    'selling_format' => $row->selling_format,
                    'shelf_life_value' => $row->shelf_life_value,
                    'shelf_life_unit' => $row->shelf_life_unit,
                    'storage_type' => $row->storage_type,
                    'preferred_supplier_id' => $row->preferred_supplier_id,
                    'max_stock' => $row->max_stock,
                    'reorder_qty' => $row->reorder_qty,
                    'reorder_point' => $row->reorder_point,
                    'batch_number' => $vRow['batch_number'] ?? null,
                    'manufacturing_date' => $vRow['manufacturing_date'] ?? null,
                    'expiry_date' => $vRow['expiry_date'] ?? null,
                    'details' => $vDetails,
                ]);
                if (! empty($vCreated['id']) && ! empty($row->preferred_supplier_id)) {
                    $this->syncPreferredSupplier(
                        (string) $store->tenant_id,
                        (string) $vCreated['id'],
                        (string) $row->preferred_supplier_id,
                        isset($vRow['cost_paise']) ? (int) $vRow['cost_paise'] : ((int) ($row->cost_paise ?? 0) ?: null),
                    );
                }
                $addedVariants[] = $vCreated;
            }
        }

        try {
            app(TryOnCatalogSync::class)->pushItemIfAuto($store, (string) $row->id);
        } catch (\Throwable) {
        }

        $afterActivePrice = ActiveItemPrice::forItem((string) $row->id);
        $afterProduct = [
            'name' => $row->name_override ?: $row->sku,
            'sku' => $row->sku,
            'category_id' => $row->category_id,
            'brand_id' => $row->brand_id,
            'unit_id' => $row->unit_id,
            'status' => $row->status,
            'online_visible' => (bool) $row->online_visible,
            'is_available' => (bool) ($row->is_available ?? true),
            'is_returnable' => (bool) ($row->is_returnable ?? true),
            'cost_paise' => (int) ($row->cost_paise ?? 0),
            'gst_bps' => (int) ($row->gst_bps ?? 0),
            'hsn_code' => $row->hsn_code,
            'reorder_point' => (float) ($row->reorder_point ?? 0),
            'selling_price_paise' => $afterActivePrice ? (int) $afterActivePrice->selling_price_paise : null,
            'mrp_paise' => $afterActivePrice ? (int) $afterActivePrice->mrp_paise : null,
        ];
        $prodDiff = SettingsDiffHelper::diff($beforeProduct, $afterProduct);
        if ($prodDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: (string) $store->tenant_id,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'catalog',
                action: 'catalog.product_updated',
                entityType: 'store_item',
                entityId: (string) $row->id,
                entityLabel: (string) (($row->name_override ?: $row->sku).' ('.$row->sku.')'),
                before: $prodDiff['before'],
                after: $prodDiff['after'],
                request: $request,
                storeId: (string) $store->id,
            );
        }

        return ApiResponse::ok([
            'id' => $row->id,
            'sku' => $row->sku,
            'is_returnable' => (bool) ($row->is_returnable ?? true),
            'return_window_days' => $row->return_window_days !== null ? (int) $row->return_window_days : null,
            'enable_batch_tracking' => (bool) ($row->enable_batch_tracking ?? false),
            'inventory_classification' => $row->inventory_classification ?? 'company_non_food',
            'inventory_type' => $row->inventory_type ?? null,
            'manufacturer' => $row->manufacturer ?? null,
            'fssai_license_no' => $row->fssai_license_no ?? null,
            'pack_size' => $row->pack_size ?? null,
            'pack_config_units' => $row->pack_config_units ?? null,
            'packaging_type' => $row->packaging_type ?? null,
            'product_form' => $row->product_form ?? null,
            'selling_format' => $row->selling_format ?? null,
            'shelf_life_value' => $row->shelf_life_value !== null ? (int) $row->shelf_life_value : null,
            'shelf_life_unit' => $row->shelf_life_unit ?? null,
            'storage_type' => $row->storage_type ?? null,
            'preferred_supplier_id' => $row->preferred_supplier_id ?? null,
            'max_stock' => $row->max_stock !== null ? (float) $row->max_stock : null,
            'reorder_qty' => $row->reorder_qty !== null ? (float) $row->reorder_qty : null,
            'added_variants' => $addedVariants,
        ]);
    }

    public function destroyProduct(Request $request, string $item): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $row = StoreItem::query()->where('store_id', $store->id)->find($item);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        // W5.1 / INV-12: Hard block deleting products with non-zero stock (positive or negative), reserved stock, open POs, open orders, or open transfers
        $stockRow = DB::table('stock_balances')
            ->where('store_item_id', $row->id)
            ->selectRaw('COALESCE(SUM(on_hand), 0) as total_on_hand, COALESCE(SUM(reserved), 0) as total_reserved')
            ->first();
        if ($stockRow && (abs((float) $stockRow->total_on_hand) > 0.0001 || (float) $stockRow->total_reserved > 0.0001)) {
            return ApiResponse::error(
                'conflict.in_use',
                'Cannot delete a product that still has non-zero on-hand or reserved stock. Clear or adjust stock to zero first, or archive it instead.',
                409
            );
        }

        $openPoCount = DB::table('purchase_order_lines as pol')
            ->join('purchase_orders as po', 'po.id', '=', 'pol.purchase_order_id')
            ->where('pol.store_item_id', $row->id)
            ->whereNotIn('po.status', ['received', 'fully_received', 'cancelled', 'closed', 'rejected'])
            ->count();
        if ($openPoCount > 0) {
            return ApiResponse::error(
                'conflict.in_use',
                'Cannot delete a product referenced by open purchase orders.',
                409
            );
        }

        $openOrderCount = DB::table('order_lines as ol')
            ->join('orders as o', 'o.id', '=', 'ol.order_id')
            ->where('ol.store_item_id', $row->id)
            ->whereNotIn('o.status', ['completed', 'delivered', 'cancelled', 'voided', 'rejected'])
            ->count();
        if ($openOrderCount > 0) {
            return ApiResponse::error(
                'conflict.in_use',
                'Cannot delete a product referenced by active customer orders.',
                409
            );
        }

        if (Schema::hasTable('stock_transfer_lines') && Schema::hasTable('stock_transfers')) {
            $openTransferCount = DB::table('stock_transfer_lines as stl')
                ->join('stock_transfers as st', 'st.id', '=', 'stl.transfer_id')
                ->where('stl.store_item_id', $row->id)
                ->whereNotIn('st.status', ['received', 'closed', 'cancelled', 'rejected'])
                ->count();
            if ($openTransferCount > 0) {
                return ApiResponse::error(
                    'conflict.in_use',
                    'Cannot delete a product referenced by open stock transfers.',
                    409
                );
            }
        }

        $sku = (string) $row->sku;
        $deletedName = (string) ($row->name_override ?: $row->sku);
        DB::transaction(function () use ($row): void {
            DB::table('store_item_barcodes')->where('store_item_id', $row->id)->delete();
            $row->delete();
        });
        try {
            app(TryOnCatalogSync::class)->deleteItemIfAuto($store, $sku);
        } catch (\Throwable) {
        }

        ActivityLogger::record(
            tenantId: (string) $store->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'catalog',
            action: 'catalog.product_deleted',
            entityType: 'store_item',
            entityId: $item,
            entityLabel: $deletedName.' ('.$sku.')',
            before: ['name' => $deletedName, 'sku' => $sku],
            severity: 'warning',
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok(['id' => $item]);
    }

    public function duplicateProduct(Request $request, string $item): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $source = StoreItem::query()->where('store_id', $store->id)->find($item);
        if (! $source) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        // INV-12: Enforce plan product limit on duplicate
        $productLimit = app(Entitlement::class)->value((string) $store->tenant_id, 'limit.products');
        if ($productLimit >= 0) {
            $currentCount = StoreItem::query()->where('tenant_id', $store->tenant_id)->count();
            if ($currentCount >= $productLimit) {
                return ApiResponse::error('limit.products', 'Product limit reached for this plan.', 422);
            }
        }

        $baseName = trim((string) ($source->name_override ?: $source->sku));
        $newName = str_ends_with($baseName, ' (Copy)') ? $baseName : "{$baseName} (Copy)";

        $newSku = Gtin::generateInternalEan13();
        $tries = 0;
        while (StoreItem::query()->where('store_id', $store->id)->where('sku', $newSku)->exists()) {
            $newSku = Gtin::generateInternalEan13();
            if (++$tries > 20) {
                $newSku = 'COPY-'.Str::upper(Str::random(6));
                break;
            }
        }

        $details = is_array($source->details) ? $source->details : [];
        unset($details['predefined_barcode'], $details['variant_group_id'], $details['plu']);

        $sourceIsReturnable = (bool) ($source->is_returnable ?? true);
        $sourceReturnWindow = $sourceIsReturnable && $source->return_window_days !== null
            ? (int) $source->return_window_days
            : null;

        $clone = DB::transaction(function () use ($store, $source, $newName, $newSku, $details, $sourceIsReturnable, $sourceReturnWindow) {
            $cloned = StoreItem::query()->create([
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'master_product_id' => $source->master_product_id,
                'sku' => $newSku,
                'name_override' => $newName,
                'online_visible' => (bool) $source->online_visible,
                'is_available' => (bool) ($source->is_available ?? true),
                'is_returnable' => $sourceIsReturnable,
                'return_window_days' => $sourceReturnWindow,
                'track_stock' => (bool) $source->track_stock,
                'enable_batch_tracking' => (bool) $source->enable_batch_tracking,
                'status' => (string) ($source->status ?: 'active'),
                'category_id' => $source->category_id,
                'sub_category_id' => $source->sub_category_id,
                'brand_id' => $source->brand_id,
                'unit_id' => $source->unit_id,
                'cost_paise' => (int) ($source->cost_paise ?? 0),
                'gst_bps' => (int) ($source->gst_bps ?? 0),
                'reorder_point' => $source->reorder_point ?? 0,
                'image' => $source->image,
                'image_url' => $source->image_url,
                'details' => $details !== [] ? $details : null,
                'translations' => is_array($source->translations) ? $source->translations : null,
            ]);

            $extraClone = [];
            foreach (['hsn_code', 'cess_bps', 'reorder_qty', 'max_stock', 'food_meta'] as $col) {
                if (Schema::hasColumn('store_items', $col) && isset($source->{$col})) {
                    $extraClone[$col] = is_array($source->{$col}) ? json_encode($source->{$col}) : $source->{$col};
                }
            }
            if (Schema::hasColumn('store_items', 'plu_code')) {
                $extraClone['plu_code'] = null;
            }
            if ($extraClone !== []) {
                DB::table('store_items')->where('id', $cloned->id)->update($extraClone);
            }

            $sourcePrice = ActiveItemPrice::forItem((string) $source->id);
            $priceListId = $sourcePrice?->price_list_id
                ?? DB::table('price_lists')->where('tenant_id', $store->tenant_id)->where('is_default', true)->value('id');
            if ($priceListId) {
                $selling = (int) ($sourcePrice?->selling_price_paise ?? 0);
                $mrp = (int) ($sourcePrice?->mrp_paise ?? $selling);
                DB::table('store_item_prices')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $cloned->id,
                    'price_list_id' => $priceListId,
                    'mrp_paise' => $mrp,
                    'selling_price_paise' => $selling,
                    'starts_at' => now(),
                    'ends_at' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            DB::table('stock_balances')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $cloned->id,
                'store_id' => $store->id,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $cloneBarcode = [
                'id' => (string) Str::uuid7(),
                'store_item_id' => $cloned->id,
                'tenant_id' => $store->tenant_id,
                'value_normalised' => $newSku,
                'type' => 'store',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('store_item_barcodes', 'store_id')) {
                $cloneBarcode['store_id'] = $store->id;
            }
            DB::table('store_item_barcodes')->insertOrIgnore($cloneBarcode);

            return $cloned;
        });

        return ApiResponse::ok([
            'id' => $clone->id,
            'sku' => $clone->sku,
            'name' => $clone->name_override,
            'is_returnable' => (bool) ($clone->is_returnable ?? true),
            'return_window_days' => $clone->return_window_days !== null ? (int) $clone->return_window_days : null,
        ], 201);
    }

    private const ASYNC_IMPORT_ROW_THRESHOLD = 500;

    public function importProducts(Request $request): JsonResponse
    {
        $store = $this->resolveImportStore($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }

        $data = $request->validate([
            'file' => ['nullable', 'file', 'max:10240'],
            'csv' => ['nullable', 'string', 'max:10485760'],
            'rows' => ['nullable', 'array'],
            'mapping' => ['nullable'],
            'duplicate_mode' => ['nullable', 'in:skip_existing,update_all,update_price_stock'],
            'store_id' => ['nullable', 'uuid'],
            'async' => ['nullable'],
        ]);

        $mapping = $this->parseMappingInput($request->input('mapping'));
        $duplicateMode = (string) ($data['duplicate_mode'] ?? 'skip_existing');

        try {
            [$rawRows, $originalFilename] = $this->extractSpreadsheetInput($request, $data);
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        if ($rawRows === []) {
            return ApiResponse::ok([
                'added' => 0,
                'updated' => 0,
                'skipped_count' => 0,
                'skipped' => [],
                'warnings' => ['No data rows found in the uploaded file.'],
                'total' => 0,
                'async' => false,
                'job_id' => null,
            ]);
        }

        $forceAsync = filter_var($request->input('async', false), FILTER_VALIDATE_BOOLEAN);
        if (count($rawRows) > self::ASYNC_IMPORT_ROW_THRESHOLD || $forceAsync) {
            $jobId = (string) Str::uuid7();
            $storagePath = "imports/{$jobId}.json";

            Storage::disk('local')->put($storagePath, (string) json_encode([
                'rows' => $rawRows,
                'mapping' => $mapping,
            ], JSON_UNESCAPED_UNICODE));

            DB::table('tenant_import_jobs')->insert([
                'id' => $jobId,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'user_id' => $request->user()?->id,
                'kind' => 'products',
                'duplicate_mode' => $duplicateMode,
                'status' => 'queued',
                'original_filename' => mb_substr($originalFilename, 0, 255),
                'storage_path' => $storagePath,
                'total_rows' => count($rawRows),
                'processed_rows' => 0,
                'added_count' => 0,
                'updated_count' => 0,
                'skipped_count' => 0,
                'errors_json' => null,
                'warnings_json' => null,
                'error_message' => null,
                'started_at' => null,
                'completed_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            ProcessTenantCatalogImportJob::dispatch($jobId, (string) $store->tenant_id);

            return ApiResponse::ok([
                'async' => true,
                'job_id' => $jobId,
                'status' => 'queued',
                'total_rows' => count($rawRows),
                'added' => 0,
                'updated' => 0,
                'skipped_count' => 0,
                'skipped' => [],
                'warnings' => [],
            ], 202);
        }

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $result = $this->processProductImportRows(
            $store,
            $rawRows,
            $mapping,
            $duplicateMode,
            $actorId,
            null,
            $request
        );

        return ApiResponse::ok([
            'added' => $result['added'],
            'updated' => $result['updated'],
            'skipped_count' => count($result['skipped']),
            'skipped' => $result['skipped'],
            'warnings' => $result['warnings'],
            'total' => count($rawRows),
            'async' => false,
            'job_id' => null,
        ]);
    }

    public function importStatus(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->tenant($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $job = DB::table('tenant_import_jobs')
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->first();

        if (! $job) {
            return ApiResponse::error('resource.not_found', 'Import job not found.', 404);
        }

        $total = (int) ($job->total_rows ?? 0);
        $processed = (int) ($job->processed_rows ?? 0);
        $status = (string) ($job->status ?? 'queued');
        $progressPct = $total > 0
            ? min(100, (int) round(($processed / $total) * 100))
            : ($status === 'completed' ? 100 : 0);

        $skipped = is_string($job->errors_json) && $job->errors_json !== ''
            ? (json_decode($job->errors_json, true) ?: [])
            : [];
        $warnings = is_string($job->warnings_json) && $job->warnings_json !== ''
            ? (json_decode($job->warnings_json, true) ?: [])
            : [];

        return ApiResponse::ok([
            'id' => $job->id,
            'job_id' => $job->id,
            'kind' => $job->kind,
            'duplicate_mode' => $job->duplicate_mode,
            'status' => $status,
            'original_filename' => $job->original_filename,
            'total_rows' => $total,
            'processed_rows' => $processed,
            'progress_pct' => $progressPct,
            'added' => (int) ($job->added_count ?? 0),
            'updated' => (int) ($job->updated_count ?? 0),
            'skipped_count' => (int) ($job->skipped_count ?? count($skipped)),
            'skipped' => $skipped,
            'warnings' => $warnings,
            'error_message' => $job->error_message,
            'started_at' => $job->started_at,
            'completed_at' => $job->completed_at,
            'created_at' => $job->created_at,
        ]);
    }

    public function downloadImportTemplate(Request $request): Response
    {
        $bytes = SimpleXlsx::buildWorkbook([
            [
                'name' => 'Products',
                'headers' => [
                    'name',
                    'sku',
                    'barcode',
                    'selling_price',
                    'mrp',
                    'cost',
                    'category',
                    'sub_category',
                    'brand',
                    'unit',
                    'gst_rate',
                    'cgst_rate',
                    'sgst_rate',
                    'cess_rate',
                    'hsn',
                    'discount_pct',
                    'opening_stock',
                    'reorder_level',
                    'max_stock',
                    'reorder_qty',
                    'inventory_classification',
                    'inventory_type',
                    'manufacturer',
                    'fssai_license_no',
                    'pack_size',
                    'pack_config_units',
                    'packaging_type',
                    'product_form',
                    'selling_format',
                    'shelf_life_value',
                    'shelf_life_unit',
                    'storage_type',
                    'batch_number',
                    'manufacturing_date',
                    'expiry_date',
                    'supplier',
                    'active',
                    'online_visible',
                    'description',
                ],
                'rows' => [
                    [
                        'Amul Taaza Toned Milk 1L',
                        'AMUL-MLK-1L',
                        '8901262010016',
                        72,
                        74,
                        64,
                        'Dairy',
                        'Milk',
                        'Amul',
                        'pc',
                        0,
                        0,
                        0,
                        0,
                        '0401',
                        '',
                        48,
                        12,
                        120,
                        48,
                        'company_perishable',
                        'finished_good',
                        'GCMMF Ltd',
                        '10012021000071',
                        '1 L',
                        '12 pcs/case',
                        'Tetra Pack',
                        'Liquid',
                        'Single Unit',
                        180,
                        'days',
                        'Ambient',
                        'AMUL-2026-01',
                        '2026-01-10',
                        '2026-07-09',
                        'Amul Dairy Distributors',
                        'true',
                        'true',
                        'UHT Toned Milk Tetra Pack 1L',
                    ],
                    [
                        'Amul Butter, Salted 500g',
                        'AMUL-BTR-500',
                        '8901262010023',
                        285,
                        295,
                        252,
                        'Dairy',
                        'Butter & Cheese',
                        'Amul',
                        'pc',
                        12,
                        6,
                        6,
                        0,
                        '0405',
                        '',
                        24,
                        6,
                        60,
                        24,
                        'company_perishable',
                        'finished_good',
                        'GCMMF Ltd',
                        '10012021000071',
                        '500 g',
                        '20 pcs/case',
                        'Carton',
                        'Solid',
                        'Single Unit',
                        12,
                        'months',
                        'Chilled',
                        'BTR-2026-02',
                        '2026-02-01',
                        '2027-02-01',
                        'Amul Dairy Distributors',
                        'true',
                        'true',
                        'Pasteurised salted table butter',
                    ],
                    [
                        'Tata Salt Vacuum Evaporated 1kg',
                        'TATA-SLT-1KG',
                        '8904043901015',
                        28,
                        28,
                        22.5,
                        'Grocery',
                        'Salt & Sugar',
                        'Tata',
                        'pc',
                        0,
                        0,
                        0,
                        0,
                        '2501',
                        '',
                        100,
                        20,
                        300,
                        100,
                        'company_non_food',
                        'finished_good',
                        'Tata Consumer Products',
                        '10014031001025',
                        '1 kg',
                        '25 packs/bag',
                        'Pouch',
                        'Granular',
                        'Single Unit',
                        24,
                        'months',
                        'Ambient',
                        '',
                        '',
                        '',
                        'Tata Wholesale Supply',
                        'true',
                        'true',
                        'Iodised vacuum evaporated salt',
                    ],
                    [
                        'Maggi 2-Minute Masala Noodles 280g',
                        'MAG-NOO-280',
                        '0089010588514',
                        56,
                        60,
                        47,
                        'Snacks & Packaged Food',
                        'Instant Noodles',
                        'Nestle',
                        'pc',
                        18,
                        9,
                        9,
                        0,
                        '1902',
                        '',
                        60,
                        15,
                        180,
                        60,
                        'company_perishable',
                        'finished_good',
                        'Nestle India Ltd',
                        '10012011000168',
                        '280 g',
                        '24 packs/case',
                        'Pouch',
                        'Dry',
                        'Multipack',
                        9,
                        'months',
                        'Ambient',
                        'MAG-2026-03',
                        '2026-03-01',
                        '2026-12-01',
                        'Nestle Regional Agency',
                        'true',
                        'true',
                        '4-pack masala instant noodles',
                    ],
                ],
                // Format sku (1), barcode (2), hsn (14), fssai_license_no (23), batch_number (32) as Excel Text (@)
                'text_columns' => [1, 2, 14, 23, 32],
                'column_widths' => [
                    0 => 32,
                    1 => 18,
                    2 => 18,
                    3 => 14,
                    4 => 12,
                    5 => 12,
                    6 => 22,
                    7 => 20,
                    8 => 16,
                    9 => 10,
                    10 => 10,
                    11 => 10,
                    12 => 10,
                    13 => 10,
                    14 => 12,
                    15 => 12,
                    16 => 14,
                    17 => 14,
                    18 => 12,
                    19 => 12,
                    20 => 22,
                    21 => 16,
                    22 => 22,
                    23 => 18,
                    24 => 12,
                    25 => 16,
                    26 => 14,
                    27 => 14,
                    28 => 14,
                    29 => 14,
                    30 => 14,
                    31 => 14,
                    32 => 16,
                    33 => 16,
                    34 => 16,
                    35 => 22,
                    36 => 10,
                    37 => 14,
                    38 => 36,
                ],
            ],
            [
                'name' => 'Instructions',
                'headers' => ['Column', 'Required', 'Format / Allowed Values', 'Notes'],
                'rows' => [
                    ['name', 'Yes', 'Text (max 180 chars)', 'Product display name. Commas inside quotes are supported.'],
                    ['sku', 'Yes', 'Text (max 64 chars)', 'Unique item SKU/code per store. Column is Text-formatted so leading zeros stay intact.'],
                    ['barcode', 'No', 'Text (EAN-13 / UPC / Code128)', 'Keep column formatted as Text in Excel — scientific notation like 8.90E+12 is rejected.'],
                    ['selling_price', 'Yes', 'Number > 0 (INR)', 'Retail selling price in Rupees (or auto-computed from mrp - discount if omitted).'],
                    ['mrp', 'No', 'Number >= selling_price (INR)', 'Maximum Retail Price in Rupees. Defaults to selling_price when blank.'],
                    ['cost', 'No', 'Number >= 0 (INR)', 'Purchase / landing cost per unit in Rupees.'],
                    ['category', 'No', 'Text', 'Primary parent category. Auto-created if it does not exist yet.'],
                    ['sub_category', 'No', 'Text', 'Child subcategory automatically linked under category (parent_id).'],
                    ['brand', 'No', 'Text', 'Brand name. Auto-created if it does not exist yet.'],
                    ['unit', 'No', 'Text (pc, kg, g, ltr, box)', 'Unit of measure short code. Auto-created if missing.'],
                    ['gst_rate / cgst_rate + sgst_rate', 'No', 'Number 0 to 40 (%)', 'Provide total gst_rate OR separate cgst_rate + sgst_rate (auto-summed into gst_bps).'],
                    ['cess_rate', 'No', 'Number 0 to 100 (%)', 'Optional GST Compensation Cess percentage (e.g. 12 for aerated beverages, stored as cess_bps).'],
                    ['hsn', 'No', 'Text (4–8 digits)', 'HSN / SAC code for GST invoices.'],
                    ['discount_pct / discount_paise', 'No', 'Number >= 0', 'Optional discount percentage or paise off MRP.'],
                    ['opening_stock / reorder_level / max_stock / reorder_qty', 'No', 'Number >= 0', 'Stock levels, min/max caps, and preferred reorder quantity.'],
                    ['inventory_classification', 'No', 'company_perishable | company_non_food', 'Class #1 (company_perishable) auto-enables batch tracking & FEFO. Defaults to company_non_food.'],
                    ['manufacturer / fssai_license_no / pack_size / pack_config_units / packaging_type / product_form / selling_format / storage_type', 'No', 'Text', 'Standardized 33-field product master specifications exposed on Admin & Storefront.'],
                    ['shelf_life_value / shelf_life_unit', 'No', 'Integer + days|weeks|months|years', 'Used to auto-calculate expiry_date from manufacturing_date and cap perishable reorders.'],
                    ['batch_number / manufacturing_date / expiry_date', 'No', 'Text / YYYY-MM-DD', 'Creates/upserts stock batch; auto-generates BATCH-YYYYMMDD if expiry entered without batch number.'],
                    ['supplier', 'No', 'Text or UUID', 'Preferred supplier name (auto-created if missing) linked to supplier_products.'],
                    ['active / online_visible', 'No', 'true | false', 'Controls product active status and online storefront visibility.'],
                    ['Large Files (>500 rows)', 'Info', 'Automatic background queue', 'Files with more than 500 rows process asynchronously with live progress tracking.'],
                ],
                'column_widths' => [
                    0 => 32,
                    1 => 12,
                    2 => 34,
                    3 => 64,
                ],
            ],
        ]);

        return response($bytes, 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => 'attachment; filename="selfx-products-import-template.xlsx"',
            'Cache-Control' => 'no-store',
        ]);
    }

    public function importCategories(Request $request): JsonResponse
    {
        $tenantId = $this->tenant($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $request->validate([
            'file' => ['nullable', 'file', 'max:10240'],
            'csv' => ['nullable', 'string', 'max:10485760'],
            'rows' => ['nullable', 'array'],
            'duplicate_mode' => ['nullable', 'in:skip_existing,update_all'],
        ]);

        $duplicateMode = (string) ($data['duplicate_mode'] ?? 'skip_existing');

        try {
            [$rawRows] = $this->extractSpreadsheetInput($request, $data);
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        if ($rawRows === []) {
            return ApiResponse::ok([
                'added' => 0,
                'updated' => 0,
                'skipped_count' => 0,
                'skipped' => [],
                'warnings' => ['No data rows found in the uploaded file.'],
                'total' => 0,
            ]);
        }

        $result = $this->processCategoryImportRows($tenantId, $rawRows, $duplicateMode);

        return ApiResponse::ok([
            'added' => $result['added'],
            'updated' => $result['updated'],
            'skipped_count' => count($result['skipped']),
            'skipped' => $result['skipped'],
            'warnings' => $result['warnings'],
            'total' => count($rawRows),
        ]);
    }

    public function executeAsyncImportJob(string $jobId, string $tenantId): void
    {
        $job = DB::table('tenant_import_jobs')
            ->where('id', $jobId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $job || in_array((string) $job->status, ['completed', 'failed'], true)) {
            return;
        }

        DB::table('tenant_import_jobs')
            ->where('id', $jobId)
            ->where('tenant_id', $tenantId)
            ->update([
                'status' => 'processing',
                'started_at' => now(),
                'updated_at' => now(),
            ]);

        $storagePath = (string) ($job->storage_path ?? '');
        try {
            if ($storagePath === '' || ! str_starts_with($storagePath, 'imports/') || ! Storage::disk('local')->exists($storagePath)) {
                throw new RuntimeException('Queued import payload file could not be found.');
            }

            $payload = json_decode((string) Storage::disk('local')->get($storagePath), true);
            if (! is_array($payload) || ! isset($payload['rows']) || ! is_array($payload['rows'])) {
                throw new RuntimeException('Queued import payload is corrupted or unreadable.');
            }

            $rawRows = $payload['rows'];
            $mapping = is_array($payload['mapping'] ?? null) ? $payload['mapping'] : [];

            $onProgress = static function (int $processed, int $added, int $updated, int $skippedCount) use ($jobId, $tenantId): void {
                DB::table('tenant_import_jobs')
                    ->where('id', $jobId)
                    ->where('tenant_id', $tenantId)
                    ->update([
                        'processed_rows' => $processed,
                        'added_count' => $added,
                        'updated_count' => $updated,
                        'skipped_count' => $skippedCount,
                        'updated_at' => now(),
                    ]);
            };

            if ((string) $job->kind === 'categories') {
                $result = $this->processCategoryImportRows(
                    $tenantId,
                    $rawRows,
                    (string) ($job->duplicate_mode ?: 'skip_existing'),
                    $onProgress
                );
            } else {
                $store = Store::query()
                    ->where('tenant_id', $tenantId)
                    ->where('id', $job->store_id)
                    ->first();

                if (! $store) {
                    throw new RuntimeException('Target store for queued import no longer exists.');
                }

                $result = $this->processProductImportRows(
                    $store,
                    $rawRows,
                    $mapping,
                    (string) ($job->duplicate_mode ?: 'skip_existing'),
                    $job->user_id ? (string) $job->user_id : null,
                    $jobId,
                    null,
                    $onProgress
                );
            }

            DB::table('tenant_import_jobs')
                ->where('id', $jobId)
                ->where('tenant_id', $tenantId)
                ->update([
                    'status' => 'completed',
                    'processed_rows' => count($rawRows),
                    'added_count' => $result['added'],
                    'updated_count' => $result['updated'],
                    'skipped_count' => count($result['skipped']),
                    'errors_json' => json_encode($result['skipped'], JSON_UNESCAPED_UNICODE),
                    'warnings_json' => json_encode($result['warnings'], JSON_UNESCAPED_UNICODE),
                    'completed_at' => now(),
                    'updated_at' => now(),
                ]);

            Storage::disk('local')->delete($storagePath);
        } catch (\Throwable $e) {
            DB::table('tenant_import_jobs')
                ->where('id', $jobId)
                ->where('tenant_id', $tenantId)
                ->update([
                    'status' => 'failed',
                    'error_message' => mb_substr($e->getMessage(), 0, 1000),
                    'completed_at' => now(),
                    'updated_at' => now(),
                ]);

            throw $e;
        }
    }

    /**
     * @param  list<array<string, mixed>>  $rawRows
     * @param  array<string, string>  $mapping
     * @param  null|callable(int, int, int, int): void  $onProgress
     * @return array{added: int, updated: int, skipped: list<array{row: int, sku: string, name: string, reason: string}>, warnings: list<string>}
     */
    private function processProductImportRows(
        Store $store,
        array $rawRows,
        array $mapping,
        string $duplicateMode,
        ?string $actorId = null,
        ?string $jobId = null,
        ?Request $request = null,
        ?callable $onProgress = null,
    ): array {
        $added = 0;
        $updated = 0;
        $skipped = [];
        $warnings = [];
        $hasHsnCol = Schema::hasColumn('store_items', 'hsn_code');
        $hasBarcodeStoreId = Schema::hasColumn('store_item_barcodes', 'store_id');
        $postStock = app(PostStock::class);

        foreach ($rawRows as $index => $rawRow) {
            $rowNum = $index + 2;
            $row = $this->normaliseImportRow((array) $rawRow, $mapping);

            $rawName = trim((string) ($row['name'] ?? ''));
            $rawSku = trim((string) ($row['sku'] ?? ''));
            $rawBarcode = trim((string) ($row['barcode'] ?? ''));

            // If sku column is blank but barcode was supplied, use barcode as SKU (preserves leading zeros)
            $effectiveSkuRaw = $rawSku !== '' ? $rawSku : $rawBarcode;

            // Reject Excel scientific notation in SKU / Barcode before any coercion
            if (
                ($effectiveSkuRaw !== '' && $this->looksLikeScientificNotation($effectiveSkuRaw))
                || ($rawBarcode !== '' && $this->looksLikeScientificNotation($rawBarcode))
            ) {
                $skipped[] = [
                    'row' => $rowNum,
                    'sku' => $effectiveSkuRaw !== '' ? $effectiveSkuRaw : $rawBarcode,
                    'name' => $rawName,
                    'reason' => 'SKU/Barcode looks like Excel scientific notation (e.g. 8.90E+12). Format column as Text in Excel.',
                ];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            // Neutralize spreadsheet formula injection on all text fields
            $formulaNeutralized = false;
            $name = $this->sanitizeImportText($rawName, $formulaNeutralized);
            $sku = $this->sanitizeImportText($effectiveSkuRaw, $formulaNeutralized);
            $barcode = $rawBarcode !== '' ? $this->sanitizeImportText($rawBarcode, $formulaNeutralized) : '';
            $categoryName = $this->sanitizeImportText(trim((string) ($row['category'] ?? '')), $formulaNeutralized);
            $subCategoryName = $this->sanitizeImportText(trim((string) ($row['sub_category'] ?? '')), $formulaNeutralized);
            $brandName = $this->sanitizeImportText(trim((string) ($row['brand'] ?? '')), $formulaNeutralized);
            $unitName = $this->sanitizeImportText(trim((string) ($row['unit'] ?? '')), $formulaNeutralized);
            $hsn = $this->sanitizeImportText(trim((string) ($row['hsn'] ?? '')), $formulaNeutralized);
            $description = $this->sanitizeImportText(trim((string) ($row['description'] ?? '')), $formulaNeutralized);
            $invClassificationRaw = strtolower($this->sanitizeImportText(trim((string) ($row['inventory_classification'] ?? '')), $formulaNeutralized));
            $inventoryType = $this->sanitizeImportText(trim((string) ($row['inventory_type'] ?? '')), $formulaNeutralized);
            $manufacturer = $this->sanitizeImportText(trim((string) ($row['manufacturer'] ?? '')), $formulaNeutralized);
            $fssaiLicenseNo = $this->sanitizeImportText(trim((string) ($row['fssai_license_no'] ?? '')), $formulaNeutralized);
            $packSize = $this->sanitizeImportText(trim((string) ($row['pack_size'] ?? '')), $formulaNeutralized);
            $packConfigUnits = $this->sanitizeImportText(trim((string) ($row['pack_config_units'] ?? '')), $formulaNeutralized);
            $packagingType = $this->sanitizeImportText(trim((string) ($row['packaging_type'] ?? '')), $formulaNeutralized);
            $productForm = $this->sanitizeImportText(trim((string) ($row['product_form'] ?? '')), $formulaNeutralized);
            $sellingFormat = $this->sanitizeImportText(trim((string) ($row['selling_format'] ?? '')), $formulaNeutralized);
            $shelfLifeUnitRaw = strtolower($this->sanitizeImportText(trim((string) ($row['shelf_life_unit'] ?? '')), $formulaNeutralized));
            $storageType = $this->sanitizeImportText(trim((string) ($row['storage_type'] ?? '')), $formulaNeutralized);
            $batchNumber = $this->sanitizeImportText(trim((string) ($row['batch_number'] ?? '')), $formulaNeutralized);
            $mfgDateRaw = trim((string) ($row['manufacturing_date'] ?? ''));
            $expiryDateRaw = trim((string) ($row['expiry_date'] ?? ''));
            $supplierName = $this->sanitizeImportText(trim((string) ($row['supplier'] ?? '')), $formulaNeutralized);
            $activeRaw = strtolower(trim((string) ($row['active'] ?? '')));
            $onlineVisibleRaw = strtolower(trim((string) ($row['online_visible'] ?? '')));

            $invClassification = match (true) {
                in_array($invClassificationRaw, ['company_perishable', 'perishable', 'food', 'class_1', 'class 1', '1'], true) => 'company_perishable',
                in_array($invClassificationRaw, ['company_non_food', 'non_food', 'non-food', 'class_2', 'class 2', '2'], true) => 'company_non_food',
                default => null,
            };
            $shelfLifeUnit = in_array($shelfLifeUnitRaw, ['days', 'day', 'weeks', 'week', 'months', 'month', 'years', 'year'], true)
                ? (str_ends_with($shelfLifeUnitRaw, 's') ? $shelfLifeUnitRaw : $shelfLifeUnitRaw.'s')
                : null;

            if ($formulaNeutralized) {
                $warnings[] = "Row {$rowNum}: Neutralized leading spreadsheet formula character(s) in text field(s).";
            }

            if ($sku === '') {
                $skipped[] = [
                    'row' => $rowNum,
                    'sku' => '',
                    'name' => $name,
                    'reason' => $name === '' ? 'Product name and SKU are required.' : 'SKU / product code is required.',
                ];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            if (mb_strlen($sku) > 64) {
                $skipped[] = ['row' => $rowNum, 'sku' => mb_substr($sku, 0, 64), 'name' => $name, 'reason' => 'SKU must be 64 characters or fewer.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            if ($name !== '' && mb_strlen($name) > 180) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => mb_substr($name, 0, 180), 'reason' => 'Product name must be 180 characters or fewer.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            // Parse & validate numeric fields strictly
            $priceParsed = $this->parseDecimalField((string) ($row['retail_price'] ?? ''));
            $mrpParsed = $this->parseDecimalField((string) ($row['mrp'] ?? ''));
            $costParsed = $this->parseDecimalField((string) ($row['cost'] ?? ''));
            $openingParsed = $this->parseDecimalField((string) ($row['opening_qty'] ?? ''));
            $reorderParsed = $this->parseDecimalField((string) ($row['stock_alert'] ?? ''));
            $maxStockParsed = $this->parseDecimalField((string) ($row['max_stock'] ?? ''));
            $reorderQtyParsed = $this->parseDecimalField((string) ($row['reorder_qty'] ?? ''));
            $shelfLifeValParsed = $this->parseDecimalField((string) ($row['shelf_life_value'] ?? ''));
            $discountPctParsed = $this->parseDecimalField((string) ($row['discount_pct'] ?? ''));
            $discountPaiseParsed = $this->parseDecimalField((string) ($row['discount_paise'] ?? ''));
            $gstRateParsed = $this->parseDecimalField((string) ($row['gst_rate'] ?? ''));
            $cgstRateParsed = $this->parseDecimalField((string) ($row['cgst_rate'] ?? ''));
            $sgstRateParsed = $this->parseDecimalField((string) ($row['sgst_rate'] ?? ''));
            $gstBpsParsed = $this->parseDecimalField((string) ($row['gst_bps'] ?? ''));
            $cessBpsParsed = $this->parseDecimalField((string) ($row['cess_bps'] ?? ''));
            $cessRateParsed = $this->parseDecimalField((string) ($row['cess_rate'] ?? ''));

            if (! $priceParsed['valid']) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Selling price must be a valid number.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }
            if (! $priceParsed['empty'] && $priceParsed['value'] < 0) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Selling price cannot be negative.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            if (! $mrpParsed['valid']) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'MRP must be a valid number.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }
            if (! $mrpParsed['empty'] && $mrpParsed['value'] < 0) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'MRP cannot be negative.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            if (! $costParsed['valid']) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Cost price must be a valid number.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }
            if (! $costParsed['empty'] && $costParsed['value'] < 0) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Cost price cannot be negative.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            if (! $openingParsed['valid']) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Opening stock must be a valid number.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }
            if (! $openingParsed['empty'] && $openingParsed['value'] < 0) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Opening stock cannot be negative.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            if (! $reorderParsed['valid'] || (! $reorderParsed['empty'] && $reorderParsed['value'] < 0)) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Reorder level must be 0 or greater.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            // GST strict validation [0..40]% (0..4000 bps); supports separate cgst_rate + sgst_rate auto-summing into gst_bps
            $hasCgstSgst = ! $cgstRateParsed['empty'] || ! $sgstRateParsed['empty'];
            $hasGst = ! $gstBpsParsed['empty'] || ! $gstRateParsed['empty'] || $hasCgstSgst;
            $gstBps = 0;
            if (! $gstBpsParsed['empty']) {
                if (! $gstBpsParsed['valid'] || $gstBpsParsed['value'] < 0 || $gstBpsParsed['value'] > 4000) {
                    $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'GST rate must be between 0% and 40%.'];
                    $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                    continue;
                }
                $gstBps = (int) round($gstBpsParsed['value']);
            } elseif (! $gstRateParsed['empty']) {
                if (! $gstRateParsed['valid'] || $gstRateParsed['value'] < 0 || $gstRateParsed['value'] > 40) {
                    $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'GST rate must be between 0% and 40%.'];
                    $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                    continue;
                }
                $gstBps = (int) round($gstRateParsed['value'] * 100);
            } elseif ($hasCgstSgst) {
                if (! $cgstRateParsed['valid'] || ! $sgstRateParsed['valid']) {
                    $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'CGST/SGST rate must be a valid number.'];
                    $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                    continue;
                }
                $totalTaxPct = ($cgstRateParsed['empty'] ? 0.0 : $cgstRateParsed['value']) + ($sgstRateParsed['empty'] ? 0.0 : $sgstRateParsed['value']);
                if ($totalTaxPct < 0 || $totalTaxPct > 40) {
                    $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Combined CGST + SGST rate must be between 0% and 40%.'];
                    $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                    continue;
                }
                $gstBps = (int) round($totalTaxPct * 100);
            }

            // Decision D5: Optional Cess validation (0..10000 bps or 0..100%)
            $hasCess = ! $cessBpsParsed['empty'] || ! $cessRateParsed['empty'];
            $cessBps = 0;
            if (! $cessBpsParsed['empty']) {
                if (! $cessBpsParsed['valid'] || $cessBpsParsed['value'] < 0 || $cessBpsParsed['value'] > 10000) {
                    $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Cess (bps) must be between 0 and 10000.'];
                    $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                    continue;
                }
                $cessBps = (int) round($cessBpsParsed['value']);
            } elseif (! $cessRateParsed['empty']) {
                if (! $cessRateParsed['valid'] || $cessRateParsed['value'] < 0 || $cessRateParsed['value'] > 100) {
                    $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Cess rate must be between 0% and 100%.'];
                    $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                    continue;
                }
                $cessBps = (int) round($cessRateParsed['value'] * 100);
            }

            $pricePaise = ! $priceParsed['empty'] ? (int) round($priceParsed['value'] * 100) : 0;
            $mrpPaise = ! $mrpParsed['empty'] ? (int) round($mrpParsed['value'] * 100) : 0;
            $costPaise = ! $costParsed['empty'] ? (int) round($costParsed['value'] * 100) : 0;

            $discountPct = (! $discountPctParsed['empty'] && $discountPctParsed['valid'] && $discountPctParsed['value'] >= 0) ? (float) $discountPctParsed['value'] : null;
            $discountPaise = (! $discountPaiseParsed['empty'] && $discountPaiseParsed['valid'] && $discountPaiseParsed['value'] >= 0) ? (int) round($discountPaiseParsed['value']) : null;
            if ($pricePaise <= 0 && $mrpPaise > 0) {
                if ($discountPaise !== null && $discountPaise > 0) {
                    $pricePaise = max(1, $mrpPaise - $discountPaise);
                } elseif ($discountPct !== null && $discountPct > 0 && $discountPct < 100) {
                    $pricePaise = max(1, (int) round($mrpPaise * (1 - ($discountPct / 100))));
                }
            }

            $mfgDate = null;
            if ($mfgDateRaw !== '') {
                try {
                    $mfgDate = Carbon::parse($mfgDateRaw)->toDateString();
                } catch (\Throwable) {
                    $mfgDate = null;
                }
            }
            $expiryDate = null;
            if ($expiryDateRaw !== '') {
                try {
                    $expiryDate = Carbon::parse($expiryDateRaw)->toDateString();
                } catch (\Throwable) {
                    $expiryDate = null;
                }
            }
            $shelfLifeValue = (! $shelfLifeValParsed['empty'] && $shelfLifeValParsed['valid'] && $shelfLifeValParsed['value'] > 0)
                ? (int) round($shelfLifeValParsed['value'])
                : null;
            if ($expiryDate === null && $mfgDate !== null && $shelfLifeValue !== null) {
                $expiryDate = BatchManagementService::computeExpiryDate($mfgDate, $shelfLifeValue, $shelfLifeUnit);
            }

            $hasActive = $activeRaw !== '';
            $statusVal = 'active';
            if ($hasActive) {
                $statusVal = in_array($activeRaw, ['0', 'false', 'no', 'n', 'inactive'], true) ? 'inactive' : 'active';
            }
            $hasOnlineVisible = $onlineVisibleRaw !== '';
            $onlineVisibleVal = $hasOnlineVisible
                ? ! in_array($onlineVisibleRaw, ['0', 'false', 'no', 'n', 'hidden'], true)
                : true;

            $preferredSupplierId = $supplierName !== '' ? $this->ensureSupplier((string) $store->tenant_id, $supplierName) : null;

            if (! $priceParsed['empty'] && $pricePaise < 1) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Selling price must be greater than 0.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            if (! $mrpParsed['empty'] && $mrpPaise > 0 && $pricePaise > 0 && $mrpPaise < $pricePaise) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'MRP cannot be lower than selling price.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            $existing = StoreItem::query()
                ->where('store_id', $store->id)
                ->where('sku', $sku)
                ->first();

            if ($existing) {
                if ($duplicateMode === 'skip_existing') {
                    $skipped[] = [
                        'row' => $rowNum,
                        'sku' => $sku,
                        'name' => $name !== '' ? $name : (string) ($existing->name_override ?? ''),
                        'reason' => "SKU '{$sku}' already exists (skipped).",
                    ];
                    $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                    continue;
                }

                try {
                    $this->applyExistingProductImportUpdate(
                        $store,
                        $existing,
                        $duplicateMode,
                        [
                            'name' => $name,
                            'sku' => $sku,
                            'barcode' => $barcode,
                            'category' => $categoryName,
                            'sub_category' => $subCategoryName,
                            'brand' => $brandName,
                            'unit' => $unitName,
                            'hsn' => $hsn,
                            'description' => $description,
                            'has_price' => ! $priceParsed['empty'] || ($pricePaise > 0 && ($discountPct !== null || $discountPaise !== null)),
                            'price_paise' => $pricePaise,
                            'has_mrp' => ! $mrpParsed['empty'],
                            'mrp_paise' => $mrpPaise,
                            'has_cost' => ! $costParsed['empty'],
                            'cost_paise' => $costPaise,
                            'has_gst' => $hasGst,
                            'gst_bps' => $gstBps,
                            'has_cess' => $hasCess,
                            'cess_bps' => $cessBps,
                            'has_opening_stock' => ! $openingParsed['empty'],
                            'opening_qty' => $openingParsed['value'],
                            'has_reorder_level' => ! $reorderParsed['empty'],
                            'reorder_point' => $reorderParsed['value'],
                            'has_max_stock' => ! $maxStockParsed['empty'] && $maxStockParsed['valid'],
                            'max_stock' => $maxStockParsed['value'],
                            'has_reorder_qty' => ! $reorderQtyParsed['empty'] && $reorderQtyParsed['valid'],
                            'reorder_qty' => $reorderQtyParsed['value'],
                            'inventory_classification' => $invClassification,
                            'inventory_type' => $inventoryType,
                            'manufacturer' => $manufacturer,
                            'fssai_license_no' => $fssaiLicenseNo,
                            'pack_size' => $packSize,
                            'pack_config_units' => $packConfigUnits,
                            'packaging_type' => $packagingType,
                            'product_form' => $productForm,
                            'selling_format' => $sellingFormat,
                            'shelf_life_value' => $shelfLifeValue,
                            'shelf_life_unit' => $shelfLifeUnit,
                            'storage_type' => $storageType,
                            'preferred_supplier_id' => $preferredSupplierId,
                            'discount_pct' => $discountPct,
                            'discount_paise' => $discountPaise,
                            'has_active' => $hasActive,
                            'status' => $statusVal,
                            'has_online_visible' => $hasOnlineVisible,
                            'online_visible' => $onlineVisibleVal,
                            'batch_number' => $batchNumber,
                            'manufacturing_date' => $mfgDate,
                            'expiry_date' => $expiryDate,
                        ],
                        $postStock,
                        $hasHsnCol,
                        $hasBarcodeStoreId,
                        $actorId,
                        $jobId,
                        $request
                    );
                    $updated++;
                } catch (\Throwable $e) {
                    $skipped[] = [
                        'row' => $rowNum,
                        'sku' => $sku,
                        'name' => $name !== '' ? $name : (string) ($existing->name_override ?? ''),
                        'reason' => $this->friendlyImportError($e->getMessage(), $sku),
                    ];
                }

                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            // Creating a brand-new product requires name and selling price > 0
            if ($name === '') {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => '', 'reason' => 'Product name is required.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }
            if ($pricePaise < 1) {
                $skipped[] = ['row' => $rowNum, 'sku' => $sku, 'name' => $name, 'reason' => 'Selling price must be greater than 0.'];
                $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));

                continue;
            }

            $finalMrpPaise = $mrpPaise > 0 ? max($pricePaise, $mrpPaise) : $pricePaise;
            $catPair = $this->resolveCategoryPair((string) $store->tenant_id, $categoryName, $subCategoryName);

            try {
                $details = array_filter([
                    'hsn' => $hsn !== '' ? $hsn : null,
                    'description' => $description !== '' ? $description : null,
                    'barcode' => $barcode !== '' ? $barcode : null,
                    'discount_pct' => $discountPct,
                    'discount_paise' => $discountPaise,
                ], static fn ($v) => $v !== null);

                $created = $this->items->manual($store, [
                    'name' => $name,
                    'sku' => $sku,
                    'barcode' => $barcode !== '' ? $barcode : null,
                    'selling_price_paise' => $pricePaise,
                    'mrp_paise' => $finalMrpPaise,
                    'cost_paise' => $costPaise,
                    'gst_bps' => $gstBps,
                    'opening_qty' => ! $openingParsed['empty'] ? $openingParsed['value'] : 0.0,
                    'category_id' => $catPair['category_id'],
                    'sub_category_id' => $catPair['sub_category_id'],
                    'brand_id' => $this->ensureBrand((string) $store->tenant_id, $brandName),
                    'unit_id' => $this->ensureUnit((string) $store->tenant_id, $unitName),
                    'reorder_point' => ! $reorderParsed['empty'] ? $reorderParsed['value'] : 0.0,
                    'max_stock' => (! $maxStockParsed['empty'] && $maxStockParsed['valid']) ? $maxStockParsed['value'] : null,
                    'reorder_qty' => (! $reorderQtyParsed['empty'] && $reorderQtyParsed['valid']) ? $reorderQtyParsed['value'] : null,
                    'inventory_classification' => $invClassification ?? 'company_non_food',
                    'inventory_type' => $inventoryType !== '' ? $inventoryType : null,
                    'manufacturer' => $manufacturer !== '' ? $manufacturer : null,
                    'fssai_license_no' => $fssaiLicenseNo !== '' ? $fssaiLicenseNo : null,
                    'pack_size' => $packSize !== '' ? $packSize : null,
                    'pack_config_units' => $packConfigUnits !== '' ? $packConfigUnits : null,
                    'packaging_type' => $packagingType !== '' ? $packagingType : null,
                    'product_form' => $productForm !== '' ? $productForm : null,
                    'selling_format' => $sellingFormat !== '' ? $sellingFormat : null,
                    'shelf_life_value' => $shelfLifeValue,
                    'shelf_life_unit' => $shelfLifeUnit,
                    'storage_type' => $storageType !== '' ? $storageType : null,
                    'preferred_supplier_id' => $preferredSupplierId,
                    'batch_number' => $batchNumber !== '' ? $batchNumber : null,
                    'manufacturing_date' => $mfgDate,
                    'expiry_date' => $expiryDate,
                    'status' => $statusVal,
                    'online_visible' => $onlineVisibleVal,
                    'details' => $details,
                ]);

                if (! empty($created['id'])) {
                    $postUpdate = [];
                    if ($hasHsnCol && $hsn !== '') {
                        $postUpdate['hsn_code'] = $hsn;
                    }
                    if ($hasCess && Schema::hasColumn('store_items', 'cess_bps')) {
                        $postUpdate['cess_bps'] = $cessBps;
                    }

                    // Automatically link to published Global Catalog master product if barcode/SKU matches
                    $gtinCandidate = $barcode !== '' ? $barcode : $sku;
                    try {
                        $normGtin = Gtin::normalise($gtinCandidate);
                        $masterProductId = Identifier::query()
                            ->where('value_normalised', $normGtin)
                            ->value('product_id');
                        if ($masterProductId) {
                            $postUpdate['master_product_id'] = $masterProductId;
                        }
                    } catch (InvalidArgumentException) {
                        // Not a standard GTIN; keep as store-specific SKU
                    }

                    if ($postUpdate !== []) {
                        DB::table('store_items')->where('id', $created['id'])->update($postUpdate);
                    }
                    if ($preferredSupplierId !== null) {
                        $this->syncPreferredSupplier(
                            (string) $store->tenant_id,
                            (string) $created['id'],
                            $preferredSupplierId,
                            $costPaise > 0 ? $costPaise : null,
                        );
                    }
                }

                $added++;
            } catch (InvalidArgumentException $e) {
                $skipped[] = [
                    'row' => $rowNum,
                    'sku' => $sku,
                    'name' => $name,
                    'reason' => $this->friendlyImportError($e->getMessage(), $sku),
                ];
            } catch (\Throwable $e) {
                $skipped[] = [
                    'row' => $rowNum,
                    'sku' => $sku,
                    'name' => $name,
                    'reason' => $this->friendlyImportError($e->getMessage(), $sku),
                ];
            }

            $this->maybeReportProgress($onProgress, $index + 1, $added, $updated, count($skipped));
        }

        return [
            'added' => $added,
            'updated' => $updated,
            'skipped' => $skipped,
            'warnings' => $warnings,
        ];
    }

    /**
     * @param  array<string, mixed>  $fields
     */
    private function applyExistingProductImportUpdate(
        Store $store,
        StoreItem $existing,
        string $duplicateMode,
        array $fields,
        PostStock $postStock,
        bool $hasHsnCol,
        bool $hasBarcodeStoreId,
        ?string $actorId,
        ?string $jobId,
        ?Request $request,
    ): void {
        $currentPrice = ActiveItemPrice::forItem((string) $existing->id);
        $targetCategoryId = $existing->category_id ? (string) $existing->category_id : null;

        if ($duplicateMode === 'update_all') {
            $updateCols = [];
            if ($fields['name'] !== '') {
                $updateCols['name_override'] = $fields['name'];
            }
            if ($fields['category'] !== '' || $fields['sub_category'] !== '') {
                $catPair = $this->resolveCategoryPair(
                    (string) $store->tenant_id,
                    (string) $fields['category'],
                    (string) $fields['sub_category']
                );
                $updateCols['category_id'] = $catPair['category_id'];
                $updateCols['sub_category_id'] = $catPair['sub_category_id'];
                $targetCategoryId = $catPair['category_id'];
            }
            if ($fields['brand'] !== '') {
                $updateCols['brand_id'] = $this->ensureBrand((string) $store->tenant_id, (string) $fields['brand']);
            }
            if ($fields['unit'] !== '') {
                $updateCols['unit_id'] = $this->ensureUnit((string) $store->tenant_id, (string) $fields['unit']);
            }
            if ($fields['has_gst']) {
                $updateCols['gst_bps'] = (int) $fields['gst_bps'];
            }
            if (! empty($fields['has_cess']) && Schema::hasColumn('store_items', 'cess_bps')) {
                $updateCols['cess_bps'] = (int) $fields['cess_bps'];
            }
            if ($fields['has_cost']) {
                $updateCols['cost_paise'] = (int) $fields['cost_paise'];
            }
            if ($fields['has_reorder_level']) {
                $updateCols['reorder_point'] = (float) $fields['reorder_point'];
            }
            if (! empty($fields['has_max_stock']) && Schema::hasColumn('store_items', 'max_stock')) {
                $updateCols['max_stock'] = (float) $fields['max_stock'];
            }
            if (! empty($fields['has_reorder_qty']) && Schema::hasColumn('store_items', 'reorder_qty')) {
                $updateCols['reorder_qty'] = (float) $fields['reorder_qty'];
            }
            if (! empty($fields['has_active'])) {
                $updateCols['status'] = (string) $fields['status'];
            }
            if (! empty($fields['has_online_visible'])) {
                $updateCols['online_visible'] = (bool) $fields['online_visible'];
            }
            if (! empty($fields['inventory_classification']) && Schema::hasColumn('store_items', 'inventory_classification')) {
                $updateCols['inventory_classification'] = (string) $fields['inventory_classification'];
                if ($fields['inventory_classification'] === 'company_perishable') {
                    $updateCols['enable_batch_tracking'] = true;
                }
            }
            foreach ([
                'inventory_type',
                'manufacturer',
                'fssai_license_no',
                'pack_size',
                'pack_config_units',
                'packaging_type',
                'product_form',
                'selling_format',
                'shelf_life_unit',
                'storage_type',
            ] as $strCol) {
                if (! empty($fields[$strCol]) && Schema::hasColumn('store_items', $strCol)) {
                    $updateCols[$strCol] = (string) $fields[$strCol];
                }
            }
            if (! empty($fields['shelf_life_value']) && Schema::hasColumn('store_items', 'shelf_life_value')) {
                $updateCols['shelf_life_value'] = (int) $fields['shelf_life_value'];
            }
            if (! empty($fields['preferred_supplier_id']) && Schema::hasColumn('store_items', 'preferred_supplier_id')) {
                $updateCols['preferred_supplier_id'] = (string) $fields['preferred_supplier_id'];
            }

            $mergedDetails = is_array($existing->details) ? $existing->details : [];
            $detailsChanged = false;
            if ($fields['hsn'] !== '') {
                $mergedDetails['hsn'] = $fields['hsn'];
                $detailsChanged = true;
            }
            if ($fields['description'] !== '') {
                $mergedDetails['description'] = $fields['description'];
                $detailsChanged = true;
            }
            if ($fields['barcode'] !== '') {
                $mergedDetails['barcode'] = $fields['barcode'];
                $detailsChanged = true;
            }
            if (($fields['discount_pct'] ?? null) !== null) {
                $mergedDetails['discount_pct'] = $fields['discount_pct'];
                $detailsChanged = true;
            }
            if (($fields['discount_paise'] ?? null) !== null) {
                $mergedDetails['discount_paise'] = $fields['discount_paise'];
                $detailsChanged = true;
            }
            if ($detailsChanged) {
                $updateCols['details'] = $mergedDetails;
            }

            if ($updateCols !== []) {
                $existing->update($updateCols);
            }

            if (! empty($fields['preferred_supplier_id'])) {
                $this->syncPreferredSupplier(
                    (string) $store->tenant_id,
                    (string) $existing->id,
                    (string) $fields['preferred_supplier_id'],
                    $fields['has_cost'] ? (int) $fields['cost_paise'] : ((int) ($existing->cost_paise ?? 0) ?: null),
                );
            }

            if (
                Schema::hasTable('stock_batches')
                && (! empty($fields['batch_number']) || ! empty($fields['manufacturing_date']) || ! empty($fields['expiry_date']))
            ) {
                $batchQty = ! empty($fields['has_opening_stock']) ? (float) $fields['opening_qty'] : 0.0;
                $bNum = trim((string) ($fields['batch_number'] ?? ''));
                $resolvedBatch = $bNum !== '' ? $bNum : BatchManagementService::generateBatchNumber($fields['manufacturing_date'] ?? null);
                BatchManagementService::upsertBatch(
                    tenantId: (string) $store->tenant_id,
                    storeItemId: (string) $existing->id,
                    batchNumber: $resolvedBatch,
                    qty: $batchQty,
                    manufacturingDate: $fields['manufacturing_date'] ?? null,
                    expiryDate: $fields['expiry_date'] ?? null,
                    costPaise: $fields['has_cost'] ? (int) $fields['cost_paise'] : (int) ($existing->cost_paise ?? 0),
                );
            }

            if ($hasHsnCol && $fields['hsn'] !== '') {
                DB::table('store_items')->where('id', $existing->id)->update(['hsn_code' => $fields['hsn']]);
            }

            if ($fields['barcode'] !== '' && $fields['barcode'] !== $existing->sku) {
                $barcodeVal = (string) $fields['barcode'];
                try {
                    $normBarcode = Gtin::normalise($barcodeVal);
                } catch (InvalidArgumentException) {
                    $normBarcode = preg_replace('/\D+/', '', $barcodeVal) ?: $barcodeVal;
                }
                DB::table('store_item_barcodes')
                    ->where('store_item_id', $existing->id)
                    ->where('type', 'gtin')
                    ->delete();
                $bcInsert = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $existing->id,
                    'tenant_id' => $store->tenant_id,
                    'value_normalised' => $normBarcode,
                    'type' => 'gtin',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasBarcodeStoreId) {
                    $bcInsert['store_id'] = $store->id;
                }
                DB::table('store_item_barcodes')->insertOrIgnore($bcInsert);
                if ($normBarcode !== $barcodeVal) {
                    $rawInsert = $bcInsert;
                    $rawInsert['id'] = (string) Str::uuid7();
                    $rawInsert['value_normalised'] = $barcodeVal;
                    DB::table('store_item_barcodes')->insertOrIgnore($rawInsert);
                }
            }
        } else {
            // update_price_stock: update cost if supplied
            if ($fields['has_cost']) {
                $existing->update(['cost_paise' => (int) $fields['cost_paise']]);
            }
        }

        // Update active price / MRP if provided
        if ($fields['has_price'] || $fields['has_mrp']) {
            $nextSelling = $fields['has_price']
                ? (int) $fields['price_paise']
                : (int) ($currentPrice?->selling_price_paise ?? $fields['mrp_paise']);
            $nextMrp = $fields['has_mrp'] && (int) $fields['mrp_paise'] > 0
                ? (int) $fields['mrp_paise']
                : max($nextSelling, (int) ($currentPrice?->mrp_paise ?? $nextSelling));

            if ($nextSelling < 1) {
                throw new RuntimeException('Selling price must be greater than 0.');
            }
            if ($nextMrp < $nextSelling) {
                throw new RuntimeException('MRP cannot be lower than selling price.');
            }
            if (
                $fields['has_price']
                && $nextSelling !== (int) ($currentPrice?->selling_price_paise ?? 0)
                && $this->isPriceLockedForTenant($store, (string) $existing->id, $targetCategoryId, $request)
            ) {
                throw new RuntimeException('Selling price is locked by your organization.');
            }

            $priceListId = $this->defaultPriceListId((string) $store->tenant_id);
            $effectiveAt = now();
            $expireQuery = DB::table('store_item_prices')
                ->where('store_item_id', $existing->id)
                ->where(function ($q) use ($priceListId): void {
                    $q->where('price_list_id', $priceListId)->orWhereNull('price_list_id');
                })
                ->whereNull('ends_at');
            if (Schema::hasColumn('store_item_prices', 'min_qty')) {
                $expireQuery->where(function ($q): void {
                    $q->where('min_qty', '<=', 1)->orWhereNull('min_qty');
                });
            }
            $expireQuery->update(['ends_at' => $effectiveAt->toDateTimeString(), 'updated_at' => now()]);

            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $existing->id,
                'price_list_id' => $priceListId,
                'mrp_paise' => $nextMrp,
                'selling_price_paise' => $nextSelling,
                'starts_at' => $effectiveAt->toDateTimeString(),
                'ends_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // In update_price_stock mode, post an atomic stock adjustment delta when opening_stock is provided
        if ($duplicateMode === 'update_price_stock' && $fields['has_opening_stock']) {
            $unitCost = $fields['has_cost']
                ? (int) $fields['cost_paise']
                : ((int) ($existing->cost_paise ?? 0) ?: null);

            $postStock->setExactQty(
                $existing,
                (float) $fields['opening_qty'],
                'adjustment',
                $unitCost,
                'bulk_import',
                $jobId,
                $actorId
            );
        }
    }

    /**
     * @param  list<array<string, mixed>>  $rawRows
     * @param  null|callable(int, int, int, int): void  $onProgress
     * @return array{added: int, updated: int, skipped: list<array{row: int, name: string, reason: string}>, warnings: list<string>}
     */
    private function processCategoryImportRows(
        string $tenantId,
        array $rawRows,
        string $duplicateMode,
        ?callable $onProgress = null,
    ): array {
        $added = 0;
        $updated = 0;
        $skipped = [];
        $warnings = [];

        $parentsPass = [];
        $childrenPass = [];

        foreach ($rawRows as $index => $rawRow) {
            $rowNum = $index + 2;
            $lower = [];
            foreach ((array) $rawRow as $k => $v) {
                $normKey = preg_replace('/[^a-z0-9]+/', '_', strtolower(trim((string) preg_replace('/^\xEF\xBB\xBF/', '', (string) $k)))) ?? '';
                $lower[trim($normKey, '_')] = is_string($v) ? trim($v) : $v;
            }

            $rawName = trim((string) ($lower['name'] ?? $lower['category_name'] ?? $lower['category'] ?? $lower['title'] ?? ''));
            $rawParent = trim((string) ($lower['parent_category'] ?? $lower['parent'] ?? $lower['parent_name'] ?? ''));
            $rawCode = trim((string) ($lower['code'] ?? $lower['category_code'] ?? ''));
            $rawDesc = trim((string) ($lower['description'] ?? $lower['desc'] ?? $lower['notes'] ?? ''));
            $rawSort = trim((string) ($lower['sort_order'] ?? $lower['order'] ?? $lower['position'] ?? ''));
            $rawActive = trim((string) ($lower['is_active'] ?? $lower['active'] ?? $lower['status'] ?? ''));
            $rawOnline = trim((string) ($lower['online_visible'] ?? $lower['visible'] ?? ''));

            $entry = [
                'row' => $rowNum,
                'name' => $rawName,
                'parent' => $rawParent,
                'code' => $rawCode,
                'description' => $rawDesc,
                'sort_order' => $rawSort,
                'is_active' => $rawActive,
                'online_visible' => $rawOnline,
            ];

            if ($rawParent === '') {
                $parentsPass[] = $entry;
            } else {
                $childrenPass[] = $entry;
            }
        }

        $ordered = array_merge($parentsPass, $childrenPass);
        $processed = 0;

        foreach ($ordered as $entry) {
            $processed++;
            $rowNum = (int) $entry['row'];
            $formulaNeutralized = false;

            $name = $this->sanitizeImportText((string) $entry['name'], $formulaNeutralized);
            $parentName = $this->sanitizeImportText((string) $entry['parent'], $formulaNeutralized);
            $codeInput = $this->sanitizeImportText((string) $entry['code'], $formulaNeutralized);
            $description = $this->sanitizeImportText((string) $entry['description'], $formulaNeutralized);

            if ($formulaNeutralized) {
                $warnings[] = "Row {$rowNum}: Neutralized leading spreadsheet formula character(s) in category field(s).";
            }

            if ($name === '') {
                $skipped[] = ['row' => $rowNum, 'name' => '', 'reason' => 'Category name is required.'];
                $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                continue;
            }
            if (mb_strlen($name) > 80) {
                $skipped[] = ['row' => $rowNum, 'name' => mb_substr($name, 0, 80), 'reason' => 'Category name must be 80 characters or fewer.'];
                $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                continue;
            }
            if ($parentName !== '' && mb_strtolower($name) === mb_strtolower($parentName)) {
                $skipped[] = ['row' => $rowNum, 'name' => $name, 'reason' => 'A category cannot be its own parent.'];
                $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                continue;
            }

            // Validate sort_order
            $hasSortOrder = $entry['sort_order'] !== '';
            $sortOrder = 0;
            if ($hasSortOrder) {
                if (! preg_match('/^\d+$/', (string) $entry['sort_order'])) {
                    $skipped[] = ['row' => $rowNum, 'name' => $name, 'reason' => 'Sort order must be a non-negative integer.'];
                    $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                    continue;
                }
                $sortOrder = (int) $entry['sort_order'];
            }

            // Validate is_active / status
            $hasStatus = $entry['is_active'] !== '';
            $status = 'active';
            if ($hasStatus) {
                $normActive = strtolower((string) $entry['is_active']);
                if (in_array($normActive, ['1', 'true', 'yes', 'y', 'active'], true)) {
                    $status = 'active';
                } elseif (in_array($normActive, ['0', 'false', 'no', 'n', 'inactive'], true)) {
                    $status = 'inactive';
                } else {
                    $skipped[] = ['row' => $rowNum, 'name' => $name, 'reason' => 'is_active must be true/false (or active/inactive).'];
                    $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                    continue;
                }
            }

            $hasOnline = $entry['online_visible'] !== '';
            $onlineVisible = true;
            if ($hasOnline) {
                $normOnline = strtolower((string) $entry['online_visible']);
                $onlineVisible = ! in_array($normOnline, ['0', 'false', 'no', 'n', 'hidden'], true);
            }

            // Resolve or auto-create parent category first
            $parentId = null;
            if ($parentName !== '') {
                $parentRow = DB::table('tenant_categories')
                    ->where('tenant_id', $tenantId)
                    ->whereRaw('LOWER(name) = ?', [mb_strtolower($parentName)])
                    ->orderByRaw('CASE WHEN parent_id IS NULL THEN 0 ELSE 1 END')
                    ->first();

                if ($parentRow) {
                    $parentId = (string) $parentRow->id;
                } else {
                    $parentId = $this->findOrCreateCategory($tenantId, $parentName, null);
                }

                if ($this->categoryDepth($tenantId, $parentId) >= 3) {
                    $skipped[] = ['row' => $rowNum, 'name' => $name, 'reason' => 'Maximum category nesting depth (3 levels) exceeded.'];
                    $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                    continue;
                }
            }

            // Duplicate check: case-insensitive match within tenant + same parent_id
            $existingQuery = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)]);
            if ($parentId === null) {
                $existingQuery->whereNull('parent_id');
            } else {
                $existingQuery->where('parent_id', $parentId);
            }
            $existing = $existingQuery->first();

            if (! $existing && $codeInput !== '') {
                $existing = DB::table('tenant_categories')
                    ->where('tenant_id', $tenantId)
                    ->where('code', $codeInput)
                    ->first();
            }

            if ($existing) {
                if ($duplicateMode === 'skip_existing') {
                    $skipped[] = [
                        'row' => $rowNum,
                        'name' => $name,
                        'reason' => "Category '{$name}' already exists (skipped).",
                    ];
                    $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                    continue;
                }

                if ($parentId !== null && ($parentId === (string) $existing->id || $this->wouldCreateCategoryCycle($tenantId, (string) $existing->id, $parentId))) {
                    $skipped[] = ['row' => $rowNum, 'name' => $name, 'reason' => 'Cyclic category hierarchy is not allowed.'];
                    $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                    continue;
                }

                DB::table('tenant_categories')
                    ->where('id', $existing->id)
                    ->update([
                        'name' => $name,
                        'parent_id' => $parentId !== null ? $parentId : $existing->parent_id,
                        'description' => $description !== '' ? mb_substr($description, 0, 240) : ($existing->description ?? null),
                        'sort_order' => $hasSortOrder ? $sortOrder : (int) ($existing->sort_order ?? 0),
                        'status' => $hasStatus ? $status : ($existing->status ?? 'active'),
                        'online_visible' => $hasOnline ? $onlineVisible : (bool) ($existing->online_visible ?? true),
                        'updated_at' => now(),
                    ]);
                $updated++;
                $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                continue;
            }

            $code = $codeInput !== ''
                ? mb_substr($codeInput, 0, 32)
                : $this->generateUniqueCategoryCode($tenantId, $name);

            if ($codeInput !== '' && DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
                $skipped[] = ['row' => $rowNum, 'name' => $name, 'reason' => "Category code '{$code}' is already used."];
                $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));

                continue;
            }

            DB::table('tenant_categories')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'parent_id' => $parentId,
                'code' => $code,
                'name' => $name,
                'online_visible' => $onlineVisible,
                'description' => $description !== '' ? mb_substr($description, 0, 240) : null,
                'status' => $status,
                'sort_order' => $sortOrder,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $added++;
            $this->maybeReportProgress($onProgress, $processed, $added, $updated, count($skipped));
        }

        usort($skipped, static fn (array $a, array $b): int => $a['row'] <=> $b['row']);

        return [
            'added' => $added,
            'updated' => $updated,
            'skipped' => $skipped,
            'warnings' => $warnings,
        ];
    }

    private function resolveImportStore(Request $request): Store|JsonResponse
    {
        $tenantId = $this->tenant($request);
        $explicitId = trim((string) (
            $request->query('store_id')
            ?: $request->query('branch_id')
            ?: $request->input('store_id')
            ?: $request->input('branch_id')
            ?: ''
        ));

        if ($explicitId !== '') {
            $store = Store::query()->where('tenant_id', $tenantId)->where('id', $explicitId)->first();
            if (! $store) {
                return ApiResponse::error('resource.not_found', 'Target store not found.', 404);
            }
            if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
                return $denied;
            }

            return $store;
        }

        return $this->store($request);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array{0: list<array<string, mixed>>, 1: string}
     */
    private function extractSpreadsheetInput(Request $request, array $data): array
    {
        if ($request->hasFile('file')) {
            $file = $request->file('file');
            if (! $file || ! $file->isValid()) {
                throw new RuntimeException('Uploaded spreadsheet file is invalid.');
            }
            $ext = strtolower((string) $file->getClientOriginalExtension());
            if (! in_array($ext, ['xlsx', 'xls', 'csv', 'txt'], true)) {
                throw new RuntimeException('Upload an Excel (.xlsx / .xls) or CSV (.csv) file up to 10 MB.');
            }

            $parsed = SimpleXlsx::parseFile((string) $file->getRealPath(), $ext);

            return [$parsed['rows'], (string) $file->getClientOriginalName()];
        }

        if (! empty($data['rows']) && is_array($data['rows'])) {
            return [array_values($data['rows']), 'json-import.json'];
        }

        $csvText = (string) ($data['csv'] ?? '');
        if (trim($csvText) !== '') {
            $parsed = SimpleXlsx::parseCsvString($csvText);

            return [$parsed['rows'], 'pasted-import.csv'];
        }

        return [[], 'empty-import.csv'];
    }

    /**
     * @return array<string, string>
     */
    private function parseMappingInput(mixed $raw): array
    {
        if (is_string($raw) && trim($raw) !== '') {
            $decoded = json_decode($raw, true);
            $raw = is_array($decoded) ? $decoded : [];
        }
        if (! is_array($raw)) {
            return [];
        }

        $out = [];
        foreach ($raw as $k => $v) {
            if (is_string($k) && is_string($v) && trim($v) !== '') {
                $out[$k] = trim($v);
            }
        }

        return $out;
    }

    private function looksLikeScientificNotation(string $value): bool
    {
        return preg_match('/^\d+(\.\d+)?[eE][+-]?\d+$/', trim($value)) === 1;
    }

    private function sanitizeImportText(string $value, bool &$neutralized): string
    {
        if ($value === '') {
            return '';
        }
        $clean = SpreadsheetSanitizer::cell($value);
        if ($clean !== $value) {
            $neutralized = true;
        }

        return $clean;
    }

    /**
     * @return array{valid: bool, value: float, empty: bool}
     */
    private function parseDecimalField(string $raw): array
    {
        $clean = trim(str_replace([',', '₹', '%', 'INR', 'inr'], '', $raw));
        if ($clean === '') {
            return ['valid' => true, 'value' => 0.0, 'empty' => true];
        }
        if (preg_match('/^[+-]?\d+(\.\d+)?$/', $clean) !== 1) {
            return ['valid' => false, 'value' => 0.0, 'empty' => false];
        }

        return ['valid' => true, 'value' => (float) $clean, 'empty' => false];
    }

    private function friendlyImportError(string $message, string $sku): string
    {
        return match ($message) {
            'limit.products' => 'Plan product limit reached. Upgrade your plan to add more products.',
            'sku.taken' => "SKU '{$sku}' already exists.",
            'conflict.insufficient_stock' => 'Target stock cannot be set lower than currently reserved quantity.',
            default => $message,
        };
    }

    private function maybeReportProgress(?callable $onProgress, int $processed, int $added, int $updated, int $skippedCount): void
    {
        if ($onProgress !== null && ($processed % 50 === 0)) {
            $onProgress($processed, $added, $updated, $skippedCount);
        }
    }

    private function defaultPriceListId(string $tenantId): string
    {
        $existing = DB::table('price_lists')->where('tenant_id', $tenantId)->where('is_default', true)->value('id');
        if ($existing) {
            return (string) $existing;
        }

        $id = (string) Str::uuid7();
        DB::table('price_lists')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => 'Default',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function isPriceLockedForTenant(Store $store, string $itemId, ?string $categoryId, ?Request $request): bool
    {
        if ($request !== null) {
            return $this->isPriceLockedByOrganization($request, $store, $itemId, $categoryId);
        }

        $tenant = Tenant::query()->find($store->tenant_id);
        if (! $tenant || empty($tenant->organization_id)) {
            return false;
        }

        $settings = is_array($tenant->settings) ? $tenant->settings : [];
        $locks = is_array($settings['org_governance']['price_locks'] ?? null)
            ? $settings['org_governance']['price_locks']
            : [];

        $lockedItems = array_map('strval', (array) ($locks['item_ids'] ?? []));
        if (in_array($itemId, $lockedItems, true)) {
            return true;
        }

        $lockedCategories = array_map('strval', (array) ($locks['category_ids'] ?? []));

        return $categoryId !== null && $categoryId !== '' && in_array($categoryId, $lockedCategories, true);
    }

    public function updatePrices(Request $request): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $data = $request->validate([
            'csv' => ['nullable', 'string', 'max:500000'],
            'rows' => ['nullable', 'array'],
        ]);
        $rawRows = ! empty($data['rows']) && is_array($data['rows'])
            ? $data['rows']
            : $this->csv((string) ($data['csv'] ?? ''));

        $defaultPriceListId = $this->defaultPriceListId((string) $store->tenant_id);
        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');
        $updated = 0;
        $skipped = [];
        $priceErrors = [];
        $prepared = [];

        foreach ($rawRows as $index => $rawRow) {
            $lineNum = $index + 2;
            $row = $this->normaliseImportRow((array) $rawRow);
            $startsAt = trim((string) ($row['effective_from'] ?? $row['starts_at'] ?? ''));
            if ($startsAt === '') {
                return ApiResponse::error('validation.failed', 'Enter the date and time this price starts.', 422);
            }
            try {
                $effectiveAt = Carbon::parse($startsAt);
            } catch (\Throwable) {
                return ApiResponse::error('validation.invalid_date', "Invalid effective_from or starts_at date '{$startsAt}' on line {$lineNum}.", 422);
            }

            $rawPrice = trim((string) ($row['retail_price'] ?? $row['price'] ?? ''));
            $priceParsed = $this->parseDecimalField($rawPrice);
            if ($priceParsed['empty'] || ! $priceParsed['valid'] || $priceParsed['value'] <= 0) {
                $priceErrors[] = ['line' => $lineNum, 'sku' => trim((string) ($row['code'] ?? '')), 'error' => "Invalid or non-positive selling price '{$rawPrice}'."];

                continue;
            }
            $price = (int) round($priceParsed['value'] * 100);

            $rawMrp = trim((string) ($row['mrp'] ?? ''));
            $mrpParsed = $this->parseDecimalField($rawMrp);
            if (! $mrpParsed['empty'] && (! $mrpParsed['valid'] || $mrpParsed['value'] <= 0)) {
                $priceErrors[] = ['line' => $lineNum, 'sku' => trim((string) ($row['code'] ?? '')), 'error' => "Invalid or non-positive MRP '{$rawMrp}'."];

                continue;
            }
            $mrp = ! $mrpParsed['empty'] ? (int) round($mrpParsed['value'] * 100) : $price;

            $costPaise = null;
            if (isset($row['cost']) && trim((string) $row['cost']) !== '') {
                $costParsed = $this->parseDecimalField((string) $row['cost']);
                if (! $costParsed['valid'] || $costParsed['value'] < 0) {
                    $priceErrors[] = ['line' => $lineNum, 'sku' => trim((string) ($row['code'] ?? '')), 'error' => "Invalid or negative cost price '{$row['cost']}'."];

                    continue;
                }
                $costPaise = (int) round($costParsed['value'] * 100);
            }

            $item = DB::table('store_items')->where('store_id', $store->id)->where('sku', trim((string) ($row['code'] ?? '')))->first();
            if (! $item) {
                $skipped[] = ['line' => $lineNum, 'reason' => 'No matching product code.'];

                continue;
            }
            if ($this->isPriceLockedByOrganization($request, $store, (string) $item->id, $item->category_id ? (string) $item->category_id : null)) {
                $skipped[] = ['line' => $lineNum, 'reason' => 'Selling price is locked by your organization.'];

                continue;
            }

            $prepared[] = [
                'item' => $item,
                'price' => $price,
                'mrp' => max($price, $mrp),
                'cost_paise' => $costPaise,
                'effective_at' => $effectiveAt,
            ];
        }

        if ($priceErrors !== []) {
            return ApiResponse::error(
                'validation.invalid_price',
                'One or more rows contain non-numeric, zero, or negative prices.',
                422,
                ['errors' => $priceErrors],
            );
        }

        foreach ($prepared as $entry) {
            $item = $entry['item'];
            $price = $entry['price'];
            $mrp = $entry['mrp'];
            $effectiveAt = $entry['effective_at'];

            $expireQuery = DB::table('store_item_prices')
                ->where('store_item_id', $item->id)
                ->where(function ($q) use ($defaultPriceListId): void {
                    $q->where('price_list_id', $defaultPriceListId)->orWhereNull('price_list_id');
                })
                ->whereNull('ends_at');
            if ($hasMinQty) {
                $expireQuery->where(function ($q): void {
                    $q->where('min_qty', '<=', 1)->orWhereNull('min_qty');
                });
            }
            $expireQuery->update(['ends_at' => $effectiveAt->toDateTimeString(), 'updated_at' => now()]);

            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'price_list_id' => $defaultPriceListId,
                'mrp_paise' => $mrp,
                'selling_price_paise' => $price,
                'starts_at' => $effectiveAt->toDateTimeString(),
                'ends_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            AuditLog::write($store->tenant_id, $request->user()?->id, 'price.scheduled', (string) $item->id, [
                'mrp_paise' => $mrp,
                'selling_price_paise' => $price,
                'starts_at' => $effectiveAt->toIso8601String(),
            ]);
            if ($entry['cost_paise'] !== null) {
                DB::table('store_items')->where('id', $item->id)->update([
                    'cost_paise' => $entry['cost_paise'],
                    'updated_at' => now(),
                ]);
            }
            $updated++;
        }

        return ApiResponse::ok(['updated' => $updated, 'skipped' => $skipped]);
    }

    public function openingStock(Request $request): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $data = $request->validate([
            'csv' => ['nullable', 'string', 'max:500000'],
            'rows' => ['nullable', 'array'],
        ]);
        $rawRows = ! empty($data['rows']) && is_array($data['rows'])
            ? $data['rows']
            : $this->csv((string) ($data['csv'] ?? ''));

        $posted = 0;
        $skipped = [];
        foreach ($rawRows as $index => $rawRow) {
            $row = $this->normaliseImportRow((array) $rawRow);
            $code = trim((string) ($row['product_code'] ?? $row['code'] ?? ''));
            $qty = (float) ($row['qty'] ?? $row['opening_qty'] ?? 0);
            $item = DB::table('store_items')->where('store_id', $store->id)->where('sku', $code)->first();
            if (! $item || $qty <= 0) {
                $skipped[] = ['line' => $index + 2, 'reason' => 'Code and a positive quantity are required.'];

                continue;
            }
            $model = StoreItem::query()->find($item->id);
            app(PostStock::class)->post($model, $qty, 'opening', null);
            $posted++;
        }

        return ApiResponse::ok(['posted' => $posted, 'skipped' => $skipped]);
    }

    public function labels(Request $request): JsonResponse
    {
        $store = $this->store($request);
        if ($store instanceof JsonResponse) {
            return $store;
        }
        $items = StoreItem::query()
            ->where('store_id', $store->id)
            ->orderBy('sku')
            ->limit(250)
            ->get();

        $masterNames = Product::query()
            ->whereIn('id', $items->pluck('master_product_id')->filter())
            ->pluck('name', 'id');

        $categories = DB::table('tenant_categories')->where('tenant_id', $store->tenant_id)->pluck('name', 'id');
        $brands = DB::table('tenant_brands')->where('tenant_id', $store->tenant_id)->pluck('name', 'id');
        $pricesByItem = ActiveItemPrice::forItems($items->pluck('id')->all());

        return ApiResponse::ok($items->map(function ($item) use ($masterNames, $categories, $brands, $pricesByItem) {
            $price = $pricesByItem[(string) $item->id] ?? null;

            return [
                'id' => $item->id,
                'sku' => $item->sku,
                'name' => $item->name_override ?: ($masterNames[$item->master_product_id] ?? $item->sku),
                'selling_price_paise' => (int) ($price?->selling_price_paise ?? 0),
                'mrp_paise' => (int) ($price?->mrp_paise ?? ($price?->selling_price_paise ?? 0)),
                'category' => $item->category_id ? ($categories[$item->category_id] ?? null) : null,
                'brand' => $item->brand_id ? ($brands[$item->brand_id] ?? null) : null,
            ];
        })->values());
    }

    /**
     * @param  array<string, mixed>  $raw
     * @param  array<string, string>  $mapping
     * @return array<string, mixed>
     */
    private function rejectBlankEffectiveFrom(array $data): ?JsonResponse
    {
        // Part E2: Scheduled Price Effective From is optional; only required when a scheduled price is explicitly entered.
        $hasScheduledPrice = isset($data['scheduled_price_paise']) && (int) $data['scheduled_price_paise'] > 0;
        if (! $hasScheduledPrice) {
            return null;
        }
        $raw = trim((string) ($data['effective_from'] ?? $data['starts_at'] ?? ''));
        if ($raw === '') {
            return ApiResponse::error('validation.failed', 'Enter the date and time this scheduled price starts.', 422);
        }

        return null;
    }

    private function submittedPriceStart(array $data): ?string
    {
        if (! array_key_exists('effective_from', $data) && ! array_key_exists('starts_at', $data)) {
            return null;
        }
        $raw = trim((string) ($data['effective_from'] ?? $data['starts_at'] ?? ''));

        return $raw === '' ? null : $raw;
    }

    private function normaliseImportRow(array $raw, array $mapping = []): array
    {
        $lower = [];
        foreach ($raw as $k => $v) {
            $cleanKey = preg_replace('/^\xEF\xBB\xBF/', '', (string) $k) ?? (string) $k;
            $cleanKey = strtolower(trim($cleanKey));
            $cleanKey = rtrim($cleanKey, '*');
            $normKey = trim(preg_replace('/[^a-z0-9]+/', '_', $cleanKey) ?? $cleanKey, '_');
            $val = is_string($v) ? trim($v) : ($v === null ? '' : (string) $v);
            $lower[$cleanKey] = $val;
            if ($normKey !== '') {
                $lower[$normKey] = $val;
            }
        }
        foreach ($mapping as $target => $source) {
            if (! is_string($source) || trim($source) === '') {
                continue;
            }
            $sKey = strtolower(trim($source));
            $sNorm = trim(preg_replace('/[^a-z0-9]+/', '_', $sKey) ?? $sKey, '_');
            if (array_key_exists($sKey, $lower)) {
                $lower[$target] = $lower[$sKey];
            } elseif (array_key_exists($sNorm, $lower)) {
                $lower[$target] = $lower[$sNorm];
            } elseif (array_key_exists($source, $raw)) {
                $lower[$target] = is_string($raw[$source]) ? trim($raw[$source]) : (string) ($raw[$source] ?? '');
            }
        }

        $sku = $lower['sku'] ?? ($lower['code'] ?? ($lower['product_code'] ?? ($lower['item_code'] ?? '')));
        $barcode = $lower['barcode'] ?? ($lower['gtin'] ?? ($lower['ean'] ?? ''));

        return [
            'name' => $lower['name'] ?? ($lower['product_name'] ?? ($lower['title'] ?? ($lower['item_name'] ?? ''))),
            'sku' => $sku,
            'barcode' => $barcode,
            'code' => $sku !== '' ? $sku : $barcode,
            'product_code' => $lower['product_code'] ?? ($sku !== '' ? $sku : $barcode),
            'retail_price' => $lower['retail_price'] ?? ($lower['selling_price'] ?? ($lower['price'] ?? ($lower['sale_price'] ?? ($lower['mrp'] ?? '')))),
            'price' => $lower['price'] ?? ($lower['retail_price'] ?? ($lower['selling_price'] ?? ($lower['sale_price'] ?? ''))),
            'mrp' => $lower['mrp'] ?? ($lower['mrp_price'] ?? ($lower['max_retail_price'] ?? '')),
            'cost' => $lower['cost'] ?? ($lower['cost_price'] ?? ($lower['purchase_price'] ?? '')),
            'category' => $lower['category'] ?? ($lower['category_name'] ?? ''),
            'sub_category' => $lower['sub_category'] ?? ($lower['subcategory'] ?? ($lower['sub_category_name'] ?? '')),
            'brand' => $lower['brand'] ?? ($lower['brand_name'] ?? ''),
            'unit' => $lower['unit'] ?? ($lower['uom'] ?? ($lower['unit_name'] ?? '')),
            'stock_alert' => $lower['reorder_level'] ?? ($lower['stock_alert'] ?? ($lower['reorder_point'] ?? ($lower['min_stock'] ?? ''))),
            'max_stock' => $lower['max_stock'] ?? ($lower['maximum_stock'] ?? ($lower['max_level'] ?? '')),
            'reorder_qty' => $lower['reorder_qty'] ?? ($lower['reorder_quantity'] ?? ''),
            'opening_qty' => $lower['opening_stock'] ?? ($lower['opening_qty'] ?? ($lower['qty'] ?? ($lower['stock'] ?? ''))),
            'qty' => $lower['qty'] ?? ($lower['opening_stock'] ?? ($lower['opening_qty'] ?? ($lower['stock'] ?? ''))),
            'gst_rate' => $lower['gst_rate'] ?? ($lower['gst'] ?? ($lower['tax_rate'] ?? '')),
            'cgst_rate' => $lower['cgst_rate'] ?? ($lower['cgst'] ?? ''),
            'sgst_rate' => $lower['sgst_rate'] ?? ($lower['sgst'] ?? ''),
            'gst_bps' => $lower['gst_bps'] ?? '',
            'cess_bps' => $lower['cess_bps'] ?? '',
            'cess_rate' => $lower['cess_rate'] ?? ($lower['cess'] ?? ($lower['cess_pct'] ?? '')),
            'hsn' => $lower['hsn'] ?? ($lower['hsn_code'] ?? ''),
            'discount_pct' => $lower['discount_pct'] ?? ($lower['discount_percent'] ?? ($lower['discount'] ?? '')),
            'discount_paise' => $lower['discount_paise'] ?? '',
            'inventory_classification' => $lower['inventory_classification'] ?? ($lower['classification'] ?? ($lower['stock_class'] ?? '')),
            'inventory_type' => $lower['inventory_type'] ?? '',
            'manufacturer' => $lower['manufacturer'] ?? ($lower['manufacturer_name'] ?? ''),
            'fssai_license_no' => $lower['fssai_license_no'] ?? ($lower['fssai'] ?? ($lower['fssai_no'] ?? '')),
            'pack_size' => $lower['pack_size'] ?? ($lower['net_weight'] ?? ''),
            'pack_config_units' => $lower['pack_config_units'] ?? ($lower['pack_config'] ?? ''),
            'packaging_type' => $lower['packaging_type'] ?? '',
            'product_form' => $lower['product_form'] ?? '',
            'selling_format' => $lower['selling_format'] ?? '',
            'shelf_life_value' => $lower['shelf_life_value'] ?? ($lower['shelf_life'] ?? ''),
            'shelf_life_unit' => $lower['shelf_life_unit'] ?? '',
            'storage_type' => $lower['storage_type'] ?? ($lower['storage_condition'] ?? ''),
            'batch_number' => $lower['batch_number'] ?? ($lower['batch_no'] ?? ($lower['lot_number'] ?? '')),
            'manufacturing_date' => $lower['manufacturing_date'] ?? ($lower['mfg_date'] ?? ($lower['mfg'] ?? '')),
            'expiry_date' => $lower['expiry_date'] ?? ($lower['expires_on'] ?? ($lower['exp_date'] ?? '')),
            'supplier' => $lower['supplier'] ?? ($lower['preferred_supplier'] ?? ($lower['supplier_name'] ?? '')),
            'active' => $lower['active'] ?? ($lower['is_active'] ?? ($lower['status'] ?? '')),
            'online_visible' => $lower['online_visible'] ?? ($lower['show_online'] ?? ''),
            'description' => $lower['description'] ?? '',
            'effective_from' => $lower['effective_from'] ?? ($lower['starts_at'] ?? null),
            'starts_at' => $lower['starts_at'] ?? ($lower['effective_from'] ?? null),
        ];
    }

    private function tenant(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }

    private function store(Request $request): Store|JsonResponse
    {
        $tenantId = $this->tenant($request);
        $activeId = (string) (
            $request->query('store_id')
            ?: $request->query('branch_id')
            ?: $request->input('store_id')
            ?: $request->input('branch_id')
            ?: ($request->hasSession() ? ($request->session()->get('active_store_id') ?: $request->session()->get('store_id')) : '')
        );

        $store = null;
        if ($activeId !== '') {
            $store = Store::query()->where('tenant_id', $tenantId)->where('id', $activeId)->first();
        }
        if (! $store) {
            $store = Store::query()->where('tenant_id', $tenantId)->where('is_default', true)->first()
                ?? Store::query()->where('tenant_id', $tenantId)->first();
        }
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $denied;
        }

        return $store;
    }

    private function categoryDepth(string $tenantId, string $categoryId): int
    {
        $depth = 1;
        $cursor = $categoryId;
        $seen = [$cursor => true];
        while ($depth <= 10) {
            $parentId = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->where('id', $cursor)
                ->value('parent_id');
            if (! $parentId) {
                break;
            }
            $parentId = (string) $parentId;
            if (isset($seen[$parentId])) {
                return 99;
            }
            $seen[$parentId] = true;
            $cursor = $parentId;
            $depth++;
        }

        return $depth;
    }

    private function wouldCreateCategoryCycle(string $tenantId, string $categoryId, string $proposedParentId): bool
    {
        $cursor = $proposedParentId;
        $seen = [$categoryId => true];
        $steps = 0;
        while ($cursor !== '' && $steps < 20) {
            if (isset($seen[$cursor])) {
                return true;
            }
            $seen[$cursor] = true;
            $next = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->where('id', $cursor)
                ->value('parent_id');
            $cursor = $next ? (string) $next : '';
            $steps++;
        }

        return false;
    }

    private function wouldCreateUnitCycle(string $tenantId, string $unitId, string $proposedBaseId): bool
    {
        $cursor = $proposedBaseId;
        $seen = [$unitId => true];
        $steps = 0;
        while ($cursor !== '' && $steps < 20) {
            if (isset($seen[$cursor])) {
                return true;
            }
            $seen[$cursor] = true;
            $next = DB::table('tenant_units')
                ->where('tenant_id', $tenantId)
                ->where('id', $cursor)
                ->value('base_unit_id');
            $cursor = $next ? (string) $next : '';
            $steps++;
        }

        return false;
    }

    /**
     * @return list<array<string, string>>
     */
    private function csv(string $csv): array
    {
        return SimpleXlsx::parseCsvString($csv)['rows'];
    }

    private function rupees(string $value): int
    {
        $number = (float) str_replace([',', '₹'], '', $value);

        return (int) round($number * 100);
    }

    /**
     * Resolve parent category_id and optional child sub_category_id without ever overwriting category_id with sub_category.
     *
     * @return array{category_id: ?string, sub_category_id: ?string}
     */
    private function resolveCategoryPair(string $tenantId, string $category, string $subCategory): array
    {
        $catName = trim($category);
        $subName = trim($subCategory);

        if ($catName !== '' && $subName !== '') {
            $parentId = $this->findOrCreateCategory($tenantId, $catName, null);
            $childId = $this->findOrCreateCategory($tenantId, $subName, $parentId);

            return [
                'category_id' => $parentId,
                'sub_category_id' => $childId,
            ];
        }

        if ($catName !== '') {
            return [
                'category_id' => $this->findOrCreateCategory($tenantId, $catName, null),
                'sub_category_id' => null,
            ];
        }

        if ($subName !== '') {
            $existingSub = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->whereNotNull('parent_id')
                ->whereRaw('LOWER(name) = ?', [mb_strtolower($subName)])
                ->first(['id', 'parent_id']);

            if ($existingSub) {
                return [
                    'category_id' => (string) $existingSub->parent_id,
                    'sub_category_id' => (string) $existingSub->id,
                ];
            }

            return [
                'category_id' => $this->findOrCreateCategory($tenantId, $subName, null),
                'sub_category_id' => null,
            ];
        }

        return ['category_id' => null, 'sub_category_id' => null];
    }

    private function ensureCategory(string $tenantId, string $category, string $child): ?string
    {
        $pair = $this->resolveCategoryPair($tenantId, $category, $child);

        return $pair['sub_category_id'] ?? $pair['category_id'];
    }

    private function findOrCreateCategory(string $tenantId, string $name, ?string $parentId): string
    {
        $name = trim($name);
        $query = DB::table('tenant_categories')
            ->where('tenant_id', $tenantId)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)]);

        if ($parentId === null) {
            $query->whereNull('parent_id');
        } else {
            $query->where('parent_id', $parentId);
        }

        $existing = $query->value('id');
        if ($existing) {
            return (string) $existing;
        }

        $id = (string) Str::uuid7();
        DB::table('tenant_categories')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'parent_id' => $parentId,
            'code' => $this->generateUniqueCategoryCode($tenantId, $name),
            'name' => mb_substr($name, 0, 80),
            'online_visible' => true,
            'status' => 'active',
            'sort_order' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function generateUniqueCategoryCode(string $tenantId, string $name): string
    {
        $base = Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $name) ?: 'CAT', 0, 8));
        $code = $base;
        $suffix = 1;
        while (DB::table('tenant_categories')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
            $code = $base.'-'.$suffix++;
        }

        return $code;
    }

    private function categoryId(string $tenantId, string $name, ?string $parentId): string
    {
        return $this->findOrCreateCategory($tenantId, $name, $parentId);
    }

    private function ensureBrand(string $tenantId, string $name): ?string
    {
        $name = trim($name);
        if ($name === '') {
            return null;
        }
        $existing = DB::table('tenant_brands')
            ->where('tenant_id', $tenantId)
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($name)])
            ->value('id');
        if ($existing) {
            return (string) $existing;
        }
        $id = (string) Str::uuid7();
        DB::table('tenant_brands')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => mb_substr($name, 0, 80),
            'code' => Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $name) ?: 'BRD', 0, 8)),
            'description' => null,
            'status' => 'active',
            'is_featured' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function ensureUnit(string $tenantId, string $short): ?string
    {
        $short = trim($short);
        if ($short === '') {
            return null;
        }
        $existing = DB::table('tenant_units')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($short): void {
                $q->whereRaw('LOWER(short_name) = ?', [mb_strtolower($short)])
                    ->orWhereRaw('LOWER(name) = ?', [mb_strtolower($short)]);
            })
            ->value('id');
        if ($existing) {
            return (string) $existing;
        }
        $shortSafe = mb_substr($short, 0, 16);
        $id = (string) Str::uuid7();
        DB::table('tenant_units')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $shortSafe,
            'short_name' => $shortSafe,
            'base_unit_id' => null,
            'operator' => '*',
            'operation_value' => 1,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function isCategoryKioskVisible(string $tenantId, string $categoryId): bool
    {
        $tenant = Tenant::query()->find($tenantId);
        $hiddenCatIds = array_map('strval', (array) ($tenant?->settings['kiosk_hidden_category_ids'] ?? []));

        return ! in_array($categoryId, $hiddenCatIds, true);
    }

    private function setCategoryKioskVisible(string $tenantId, string $categoryId, bool $visible): void
    {
        $tenant = Tenant::query()->find($tenantId);
        if (! $tenant) {
            return;
        }
        $settings = is_array($tenant->settings) ? $tenant->settings : [];
        $hidden = array_values(array_unique(array_map('strval', (array) ($settings['kiosk_hidden_category_ids'] ?? []))));
        if ($visible) {
            $hidden = array_values(array_filter($hidden, fn (string $id) => $id !== $categoryId));
        } elseif (! in_array($categoryId, $hidden, true)) {
            $hidden[] = $categoryId;
        }
        $settings['kiosk_hidden_category_ids'] = $hidden;
        $tenant->settings = $settings;
        $tenant->save();
    }

    /**
     * Keep fashion_enabled, is_fashion_item, and tryon_enabled flags synchronized across product creates and edits.
     *
     * @param  array<string, mixed>  $details
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function syncFashionDetails(array $details, array $data): array
    {
        $hasTopLevel = array_key_exists('fashion_enabled', $data);
        $hasNested = isset($data['details']) && is_array($data['details']) && array_key_exists('fashion_enabled', $data['details']);
        if (! $hasTopLevel && ! $hasNested) {
            return $details;
        }

        $enabled = $hasTopLevel ? (bool) $data['fashion_enabled'] : (bool) ($data['details']['fashion_enabled'] ?? false);
        $details['fashion_enabled'] = $enabled;
        $details['is_fashion_item'] = $enabled;
        $details['tryon_enabled'] = $enabled;

        return $details;
    }

    /**
     * @param  array<string, mixed>  $existing
     * @param  array<string, mixed>  $incoming
     * @return array<string, array{name: string, description: string}>
     */
    private function normalizeTranslations(array $existing, array $incoming): array
    {
        $merged = [];
        foreach ($existing as $lang => $entry) {
            if (is_string($lang) && is_array($entry)) {
                $merged[strtolower(trim($lang))] = [
                    'name' => trim((string) ($entry['name'] ?? '')),
                    'description' => trim((string) ($entry['description'] ?? '')),
                ];
            }
        }
        foreach ($incoming as $lang => $entry) {
            $code = strtolower(trim((string) $lang));
            if ($code === '' || ! is_array($entry)) {
                continue;
            }
            $name = trim((string) ($entry['name'] ?? ''));
            $desc = trim((string) ($entry['description'] ?? ''));
            if ($name === '' && $desc === '') {
                unset($merged[$code]);

                continue;
            }
            $merged[$code] = [
                'name' => $name,
                'description' => $desc,
            ];
        }

        return $merged;
    }

    public function showProduct(Request $request, string $item): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $query = DB::table('store_items as si')
            ->where('si.id', $item)
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at');
        $select = ['si.*'];
        if (Schema::hasTable('tenant_categories')) {
            $query->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id');
            $select[] = 'tc.name as category_name';
            $query->leftJoin('tenant_categories as tsc', 'tsc.id', '=', 'si.sub_category_id');
            $select[] = 'tsc.name as sub_category_name';
        }
        if (Schema::hasTable('tenant_brands')) {
            $query->leftJoin('tenant_brands as tb', 'tb.id', '=', 'si.brand_id');
            $select[] = 'tb.name as brand_name';
        }
        if (Schema::hasTable('tenant_units')) {
            $query->leftJoin('tenant_units as tu', 'tu.id', '=', 'si.unit_id');
            $select[] = 'tu.name as unit_name';
            $select[] = 'tu.short_name as unit_short_name';
        }
        $row = $query->first($select);

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $row->store_id, $tenantId)) {
            return $denied;
        }

        $latestPrice = ActiveItemPrice::forItem((string) $row->id);

        $master = ! empty($row->master_product_id)
            ? Product::query()->where('id', $row->master_product_id)->first(['name', 'image_url', 'description', 'reference_mrp_paise'])
            : null;

        // Cross-location stock across all warehouses & stores in this tenant matching SKU or master_product_id
        $mirrorQuery = DB::table('store_items as mi')
            ->join('stores as st', 'st.id', '=', 'mi.store_id')
            ->leftJoin('stock_balances as sb', 'sb.store_item_id', '=', 'mi.id')
            ->where('mi.tenant_id', $tenantId)
            ->whereNull('mi.deleted_at');

        $mirrorQuery->where(function ($q) use ($row) {
            $q->where('mi.id', $row->id);
            if (! empty($row->sku)) {
                $q->orWhere('mi.sku', $row->sku);
            }
            if (! empty($row->master_product_id)) {
                $q->orWhere('mi.master_product_id', $row->master_product_id);
            }
        });

        $mirrors = $mirrorQuery->orderBy('st.name')->get([
            'mi.id as store_item_id',
            'st.id as store_id',
            'st.name as store_name',
            'st.code as store_code',
            'st.location_role',
            'sb.on_hand',
            'sb.reserved',
        ]);

        $mirrorItemIds = $mirrors->pluck('store_item_id')->all();
        $binsByStoreItem = (Schema::hasTable('warehouse_bin_balances') && Schema::hasTable('warehouse_bins') && ! empty($mirrorItemIds))
            ? DB::table('warehouse_bin_balances as wbb')
                ->join('warehouse_bins as wb', 'wb.id', '=', 'wbb.bin_id')
                ->whereIn('wbb.store_item_id', $mirrorItemIds)
                ->where('wbb.qty', '>', 0)
                ->get(['wbb.store_item_id', 'wb.bin_code', 'wbb.qty'])
                ->groupBy('store_item_id')
            : collect();

        $warehouseStock = $mirrors->map(function ($m) use ($binsByStoreItem) {
            $onHand = (float) ($m->on_hand ?? 0);
            $reserved = (float) ($m->reserved ?? 0);

            return [
                'store_id' => $m->store_id,
                'store_item_id' => $m->store_item_id,
                'store_name' => $m->store_name,
                'store_code' => $m->store_code,
                'location_role' => $m->location_role ?: 'store',
                'on_hand' => $onHand,
                'reserved' => $reserved,
                'available' => max(0.0, $onHand - $reserved),
                'bins' => ($binsByStoreItem->get($m->store_item_id) ?? collect())->values()->all(),
            ];
        })->values();

        $suppliers = Schema::hasTable('supplier_products')
            ? DB::table('supplier_products as sp')
                ->join('suppliers as s', 's.id', '=', 'sp.supplier_id')
                ->where('sp.tenant_id', $tenantId)
                ->whereIn('sp.store_item_id', $mirrorItemIds)
                ->whereNull('s.deleted_at')
                ->get([
                    'sp.id',
                    's.id as supplier_id',
                    's.name as supplier_name',
                    'sp.supplier_sku',
                    'sp.purchase_price_paise',
                    'sp.lead_time_days',
                    'sp.moq',
                    'sp.is_preferred',
                ])
            : collect();

        $history = DB::table('stock_ledger_entries as sle')
            ->leftJoin('stores as st', 'st.id', '=', 'sle.store_id')
            ->whereIn('sle.store_item_id', $mirrorItemIds)
            ->orderByDesc('sle.created_at')
            ->limit(25)
            ->get([
                'sle.id',
                'sle.store_id',
                'st.name as store_name',
                'sle.reason',
                'sle.qty_delta',
                'sle.unit_cost_paise',
                'sle.created_at',
            ]);

        $batchCols = ['id', 'batch_number', 'expiry_date', 'qty_purchased', 'qty_remaining', 'cost_paise', 'status'];
        if (Schema::hasTable('stock_batches')) {
            if (Schema::hasColumn('stock_batches', 'manufacturing_date')) {
                $batchCols[] = 'manufacturing_date';
            }
            if (Schema::hasColumn('stock_batches', 'markdown_price_paise')) {
                $batchCols[] = 'markdown_price_paise';
                $batchCols[] = 'markdown_pct';
                $batchCols[] = 'markdown_applied_at';
            }
        }
        $batches = Schema::hasTable('stock_batches')
            ? DB::table('stock_batches')
                ->whereIn('store_item_id', $mirrorItemIds)
                ->where('qty_remaining', '>', 0)
                ->orderBy('expiry_date')
                ->limit(20)
                ->get($batchCols)
            : collect();

        $sellingPaise = (int) ($latestPrice->selling_price_paise ?? 0);
        $mrpPaise = (int) ($latestPrice->mrp_paise ?? $master?->reference_mrp_paise ?? $sellingPaise);
        $costPaise = (int) ($row->cost_paise ?? 0);
        $details = is_string($row->details ?? null) ? (json_decode((string) $row->details, true) ?: []) : (is_array($row->details ?? null) ? $row->details : []);
        $storeGstMode = DB::table('stores')->where('id', $row->store_id)->value('gst_pricing_mode');
        $canonicalTaxMode = strtolower((string) $storeGstMode) === 'exclusive' ? 'Exclusive' : 'Inclusive';

        return ApiResponse::ok([
            'product' => [
                'id' => $row->id,
                'store_id' => $row->store_id,
                'sku' => $row->sku,
                'barcode' => $details['barcode'] ?? $row->sku,
                'barcode_symbology' => $details['barcode_symbology'] ?? 'CODE128',
                'name' => $row->name_override ?: ($master?->name ?: $row->sku),
                'image' => $row->image ?: ($master?->image_url ?? null),
                'type' => $details['product_type'] ?? 'Single',
                'brand' => ($row->brand_name ?? null) ?: null,
                'brand_id' => $row->brand_id ?? null,
                'category' => ($row->category_name ?? null) ?: null,
                'category_id' => $row->category_id ?? null,
                'sub_category' => ($row->sub_category_name ?? null) ?: null,
                'sub_category_id' => $row->sub_category_id ?? null,
                'unit' => ($row->unit_short_name ?? null) ?: (($row->unit_name ?? null) ?: 'pc'),
                'unit_id' => $row->unit_id ?? null,
                'cost_paise' => $costPaise,
                'selling_price_paise' => $sellingPaise,
                'mrp_paise' => $mrpPaise,
                'wholesale_price_paise' => (int) ($details['wholesale_price_paise'] ?? 0),
                'min_selling_price_paise' => (int) ($details['min_selling_price_paise'] ?? 0),
                'gst_bps' => (int) ($row->gst_bps ?? 0),
                'cess_bps' => property_exists($row, 'cess_bps') ? (int) ($row->cess_bps ?? 0) : 0,
                'hsn_code' => (property_exists($row, 'hsn_code') && $row->hsn_code) ? $row->hsn_code : ($details['hsn_code'] ?? ($details['hsn'] ?? null)),
                'plu_code' => property_exists($row, 'plu_code') ? ($row->plu_code ?: null) : ($details['plu'] ?? null),
                'tax_mode' => $canonicalTaxMode,
                'reorder_point' => (float) ($row->reorder_point ?? 0),
                'reorder_qty' => (property_exists($row, 'reorder_qty') && $row->reorder_qty !== null) ? (float) $row->reorder_qty : null,
                'max_stock' => (property_exists($row, 'max_stock') && $row->max_stock !== null) ? (float) $row->max_stock : null,
                'inventory_classification' => property_exists($row, 'inventory_classification') && $row->inventory_classification ? (string) $row->inventory_classification : 'company_non_food',
                'inventory_type' => property_exists($row, 'inventory_type') ? ($row->inventory_type ?: null) : null,
                'manufacturer' => property_exists($row, 'manufacturer') ? ($row->manufacturer ?: null) : null,
                'fssai_license_no' => property_exists($row, 'fssai_license_no') ? ($row->fssai_license_no ?: null) : null,
                'pack_size' => property_exists($row, 'pack_size') ? ($row->pack_size ?: null) : null,
                'pack_config_units' => property_exists($row, 'pack_config_units') ? ($row->pack_config_units ?: null) : null,
                'packaging_type' => property_exists($row, 'packaging_type') ? ($row->packaging_type ?: null) : null,
                'product_form' => property_exists($row, 'product_form') ? ($row->product_form ?: null) : null,
                'selling_format' => property_exists($row, 'selling_format') ? ($row->selling_format ?: null) : null,
                'shelf_life_value' => (property_exists($row, 'shelf_life_value') && $row->shelf_life_value !== null) ? (int) $row->shelf_life_value : null,
                'shelf_life_unit' => property_exists($row, 'shelf_life_unit') ? ($row->shelf_life_unit ?: null) : null,
                'storage_type' => property_exists($row, 'storage_type') ? ($row->storage_type ?: null) : null,
                'preferred_supplier_id' => property_exists($row, 'preferred_supplier_id') ? ($row->preferred_supplier_id ?: null) : null,
                'food_meta' => property_exists($row, 'food_meta') && $row->food_meta !== null
                    ? (is_string($row->food_meta) ? (json_decode($row->food_meta, true) ?: null) : $row->food_meta)
                    : null,
                'track_stock' => (bool) ($row->track_stock ?? true),
                'enable_batch_tracking' => (bool) ($row->enable_batch_tracking ?? false),
                'online_visible' => (bool) ($row->online_visible ?? true),
                'is_returnable' => property_exists($row, 'is_returnable') ? (bool) ($row->is_returnable ?? true) : true,
                'return_window_days' => (property_exists($row, 'return_window_days') && $row->return_window_days !== null)
                    ? (int) $row->return_window_days
                    : null,
                'status' => $row->status ?: 'active',
                'description' => $details['description'] ?? ($master?->description ?? null),
                'created_at' => $row->created_at,
                'updated_at' => $row->updated_at,
            ],
            'total_stock' => (float) $warehouseStock->sum('on_hand'),
            'warehouse_stock' => $warehouseStock,
            'suppliers' => $suppliers,
            'batches' => $batches,
            'history' => $history,
        ]);
    }

    private function syncPreferredSupplier(string $tenantId, string $storeItemId, ?string $supplierId, ?int $costPaise = null): void
    {
        if (! Schema::hasTable('supplier_products')) {
            return;
        }
        DB::table('supplier_products')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $storeItemId)
            ->update(['is_preferred' => false, 'updated_at' => now()]);

        if ($supplierId === null || trim($supplierId) === '' || ! Str::isUuid($supplierId)) {
            return;
        }
        if (! DB::table('suppliers')->where('tenant_id', $tenantId)->where('id', $supplierId)->exists()) {
            return;
        }

        $existing = DB::table('supplier_products')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplierId)
            ->where('store_item_id', $storeItemId)
            ->first();

        if ($existing) {
            $upd = ['is_preferred' => true, 'updated_at' => now()];
            if ($costPaise !== null && $costPaise > 0) {
                $upd['purchase_price_paise'] = $costPaise;
            }
            DB::table('supplier_products')->where('id', $existing->id)->update($upd);
        } else {
            DB::table('supplier_products')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'supplier_id' => $supplierId,
                'store_item_id' => $storeItemId,
                'purchase_price_paise' => $costPaise,
                'is_preferred' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function ensureSupplier(string $tenantId, string $nameOrId): ?string
    {
        $clean = trim($nameOrId);
        if ($clean === '' || ! Schema::hasTable('suppliers')) {
            return null;
        }
        if (Str::isUuid($clean)) {
            $byId = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('id', $clean)
                ->whereNull('deleted_at')
                ->value('id');
            if ($byId) {
                return (string) $byId;
            }
        }
        $existing = DB::table('suppliers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->whereRaw('LOWER(name) = ?', [mb_strtolower($clean)])
            ->value('id');
        if ($existing) {
            return (string) $existing;
        }
        $id = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => mb_substr($clean, 0, 160),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function isPriceLockedByOrganization(Request $request, Store $store, string $itemId, ?string $categoryId): bool
    {
        if (($request->hasSession() && $request->session()->get('impersonator_id')) || $request->user()?->kind === 'platform') {
            return false;
        }

        $tenant = Tenant::query()->find($store->tenant_id);
        if (! $tenant || empty($tenant->organization_id)) {
            return false;
        }

        $settings = is_array($tenant->settings) ? $tenant->settings : [];
        $locks = is_array($settings['org_governance']['price_locks'] ?? null)
            ? $settings['org_governance']['price_locks']
            : [];

        $lockedItems = array_map('strval', (array) ($locks['item_ids'] ?? []));
        if (in_array($itemId, $lockedItems, true)) {
            return true;
        }

        $lockedCategories = array_map('strval', (array) ($locks['category_ids'] ?? []));
        if ($categoryId !== null && $categoryId !== '' && in_array($categoryId, $lockedCategories, true)) {
            return true;
        }

        return false;
    }
}
