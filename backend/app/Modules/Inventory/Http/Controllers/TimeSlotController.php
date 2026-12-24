<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Inventory\Models\TimeSlot;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class TimeSlotController
{
    private function tenant(Request $request): ?string
    {
        return (string) $request->session()->get('tenant_id') ?: null;
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->tenant($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $activeStoreId = (string) $request->session()->get('active_store_id');
        $query = TimeSlot::query()
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($activeStoreId) {
                $q->whereNull('store_id');
                if ($activeStoreId) {
                    $q->orWhere('store_id', $activeStoreId);
                }
            })
            ->orderBy('sort_order', 'asc')
            ->orderBy('start_time', 'asc');

        if ($channel = $request->query('channel')) {
            $query->whereJsonContains('channels', $channel);
        }

        $slots = $query->get();

        // Count linked items per time slot (filter non-UUID category ids cleanly for PostgreSQL uuid columns)
        $categoryIds = $slots->pluck('category_ids')->flatten()->filter()->unique()->values()->all();
        $uuidCategoryIds = array_values(array_filter(
            $categoryIds,
            static fn ($id): bool => is_string($id) && Str::isUuid($id),
        ));
        $counts = [];
        if (! empty($uuidCategoryIds)) {
            $counts = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereIn('category_id', $uuidCategoryIds)
                ->whereNull('deleted_at')
                ->groupBy('category_id')
                ->selectRaw('category_id, count(*) as total')
                ->pluck('total', 'category_id')
                ->all();
        }

        $rawTz = (string) (DB::table('tenants')->where('id', $tenantId)->value('timezone') ?: 'Asia/Kolkata');
        $candidateTz = trim(explode(' ', trim($rawTz))[0] ?: 'Asia/Kolkata');
        try {
            new \DateTimeZone($candidateTz);
            $tz = $candidateTz;
        } catch (\Throwable) {
            $tz = 'Asia/Kolkata';
        }
        $tenantNow = Carbon::now($tz);

        $data = $slots->map(function (TimeSlot $slot) use ($counts, $tenantNow) {
            $catIds = $slot->category_ids ?? [];
            $linkedItemsCount = 0;
            foreach ($catIds as $cid) {
                $linkedItemsCount += ($counts[$cid] ?? 0);
            }

            return array_merge($slot->toArray(), [
                'is_available_now' => $slot->isAvailableNow(null, $tenantNow),
                'linked_items_count' => $linkedItemsCount,
                'linked_categories_count' => count($catIds),
            ]);
        });

        return ApiResponse::ok($data);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = $this->tenant($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $validated = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'start_time' => ['required', 'string', 'regex:/^\d{1,2}:\d{2}$/'],
            'end_time' => ['required', 'string', 'regex:/^\d{1,2}:\d{2}$/'],
            'days_of_week' => ['nullable', 'array'],
            'channels' => ['nullable', 'array'],
            'category_ids' => ['nullable', 'array'],
            'sort_order' => ['nullable', 'integer'],
            'is_active' => ['nullable', 'boolean'],
        ]);

        $activeStoreId = (string) $request->session()->get('active_store_id') ?: null;

        $slot = TimeSlot::create([
            'tenant_id' => $tenantId,
            'store_id' => $activeStoreId,
            'name' => trim($validated['name']),
            'start_time' => $validated['start_time'],
            'end_time' => $validated['end_time'],
            'days_of_week' => $validated['days_of_week'] ?? ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'],
            'channels' => $validated['channels'] ?? ['pos', 'online'],
            'category_ids' => $validated['category_ids'] ?? [],
            'sort_order' => $validated['sort_order'] ?? 0,
            'is_active' => $validated['is_active'] ?? true,
        ]);

        return ApiResponse::ok($slot, 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->tenant($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $slot = TimeSlot::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->first();

        if (! $slot) {
            return ApiResponse::error('resource.not_found', 'Time slot not found.', 404);
        }

        $validated = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'start_time' => ['sometimes', 'required', 'string', 'regex:/^\d{1,2}:\d{2}$/'],
            'end_time' => ['sometimes', 'required', 'string', 'regex:/^\d{1,2}:\d{2}$/'],
            'days_of_week' => ['nullable', 'array'],
            'channels' => ['nullable', 'array'],
            'category_ids' => ['nullable', 'array'],
            'sort_order' => ['nullable', 'integer'],
            'is_active' => ['nullable', 'boolean'],
        ]);

        $slot->update($validated);

        return ApiResponse::ok($slot);
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->tenant($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $slot = TimeSlot::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->first();

        if (! $slot) {
            return ApiResponse::error('resource.not_found', 'Time slot not found.', 404);
        }

        $slot->delete();

        return ApiResponse::ok(['deleted' => true, 'id' => $id]);
    }

    /**
     * Public / POS endpoint to get active restricted categories right now
     */
    public function currentRestrictions(Request $request, ?string $slug = null): JsonResponse
    {
        $tenantId = $this->tenant($request) ?: (string) $request->query('tenant_id');
        $storeId = (string) $request->session()->get('active_store_id') ?: (string) $request->query('store_id');
        $channel = (string) $request->query('channel', $slug ? 'online' : 'pos');

        if ($slug) {
            $resolved = Store::resolvePublic($slug);
            if ($resolved) {
                $tenantId = (string) $resolved->tenant_id;
                $storeId = (string) $resolved->id;
            }
        }

        if (! $tenantId && $storeId) {
            $tenantId = (string) DB::table('stores')->where('id', $storeId)->value('tenant_id');
        }

        if (! $tenantId) {
            return ApiResponse::ok(['blocked_category_ids' => [], 'active_slot_names' => []]);
        }

        return ApiResponse::ok(
            TimeSlot::evaluateRestrictions($tenantId, $storeId ?: null, $channel)
        );
    }
}
