<?php

namespace App\Modules\Orders\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Orders\Services\DeliveryPromiseService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * W4.3 (D7): Quick-commerce Delivery & Pickup scheduled time slots with per-day rules,
 * max_orders capacity, cutoff_minutes, min_lead_minutes, and holiday/override exceptions.
 */
class DeliveryTimeSlotController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $storeId = trim((string) ($request->query('store_id') ?: $request->session()->get('active_store_id') ?: ''));

        $slots = DB::table('delivery_time_slots')
            ->where('tenant_id', $tenantId)
            ->when($storeId !== '', fn ($q) => $q->where('store_id', $storeId))
            ->orderBy('sort_order')
            ->orderBy('start_time')
            ->get();

        $exceptions = DB::table('delivery_slot_exceptions')
            ->where('tenant_id', $tenantId)
            ->when($storeId !== '', fn ($q) => $q->where('store_id', $storeId))
            ->orderBy('exception_date')
            ->get();

        $resolvedStore = $storeId !== ''
            ? Store::query()->where('tenant_id', $tenantId)->find($storeId)
            : Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();

        $promise = $resolvedStore
            ? app(DeliveryPromiseService::class)->configForStore($resolvedStore)
            : null;

        return ApiResponse::ok([
            'slots' => $slots,
            'exceptions' => $exceptions,
            'delivery_promise' => $promise,
        ]);
    }

    public function updatePromise(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'mode' => ['required', 'in:minutes,days'],
            'min_minutes' => ['sometimes', 'integer', 'min:5', 'max:720'],
            'max_minutes' => ['sometimes', 'integer', 'min:5', 'max:720'],
            'min_days' => ['sometimes', 'integer', 'min:1', 'max:60'],
            'max_days' => ['sometimes', 'integer', 'min:1', 'max:60'],
            'cutoff_hour' => ['sometimes', 'integer', 'min:0', 'max:23'],
            'exclude_weekends' => ['sometimes', 'boolean'],
            'badge_label' => ['nullable', 'string', 'max:60'],
        ]);

        $storeId = (string) ($data['store_id'] ?? $request->session()->get('active_store_id') ?? '');
        if ($storeId === '') {
            $storeId = (string) DB::table('stores')->where('tenant_id', $tenantId)->orderByDesc('is_default')->value('id');
        }
        $store = Store::query()->where('tenant_id', $tenantId)->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $current = is_array($settings['delivery_promise'] ?? null) ? $settings['delivery_promise'] : [];

        $minMin = (int) ($data['min_minutes'] ?? $current['min_minutes'] ?? 20);
        $maxMin = max($minMin, (int) ($data['max_minutes'] ?? $current['max_minutes'] ?? 35));
        $minDays = (int) ($data['min_days'] ?? $current['min_days'] ?? 2);
        $maxDays = max($minDays, (int) ($data['max_days'] ?? $current['max_days'] ?? 4));

        $settings['delivery_promise'] = [
            'mode' => $data['mode'],
            'min_minutes' => $minMin,
            'max_minutes' => $maxMin,
            'min_days' => $minDays,
            'max_days' => $maxDays,
            'cutoff_hour' => (int) ($data['cutoff_hour'] ?? $current['cutoff_hour'] ?? 18),
            'exclude_weekends' => array_key_exists('exclude_weekends', $data)
                ? (bool) $data['exclude_weekends']
                : (bool) ($current['exclude_weekends'] ?? false),
            'badge_label' => isset($data['badge_label']) && trim((string) $data['badge_label']) !== ''
                ? trim((string) $data['badge_label'])
                : ($data['mode'] === 'minutes' ? 'Express Delivery' : 'Standard Delivery'),
        ];

        $store->settings = $settings;
        $store->save();

        $promise = app(DeliveryPromiseService::class)->configForStore($store);

        return ApiResponse::ok(['delivery_promise' => $promise]);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'fulfillment_type' => ['sometimes', 'in:delivery'],
            'label' => ['required', 'string', 'max:100'],
            'day_of_week' => ['nullable', 'integer', 'min:0', 'max:6'],
            'start_time' => ['required', 'regex:/^\d{2}:\d{2}$/'],
            'end_time' => ['required', 'regex:/^\d{2}:\d{2}$/'],
            'max_orders' => ['required', 'integer', 'min:1', 'max:5000'],
            'cutoff_minutes' => ['sometimes', 'integer', 'min:0', 'max:1440'],
            'min_lead_minutes' => ['sometimes', 'integer', 'min:0', 'max:1440'],
            'is_active' => ['sometimes', 'boolean'],
            'sort_order' => ['sometimes', 'integer', 'min:0', 'max:999'],
        ]);

        $storeId = (string) ($data['store_id'] ?? $request->session()->get('active_store_id') ?? '');
        if ($storeId === '') {
            $storeId = (string) DB::table('stores')->where('tenant_id', $tenantId)->orderByDesc('is_default')->value('id');
        }
        $store = Store::query()->where('tenant_id', $tenantId)->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $id = (string) Str::uuid7();
        DB::table('delivery_time_slots')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'fulfillment_type' => 'delivery',
            'label' => trim($data['label']),
            'day_of_week' => array_key_exists('day_of_week', $data) ? $data['day_of_week'] : null,
            'start_time' => $data['start_time'],
            'end_time' => $data['end_time'],
            'max_orders' => (int) $data['max_orders'],
            'cutoff_minutes' => (int) ($data['cutoff_minutes'] ?? 30),
            'min_lead_minutes' => (int) ($data['min_lead_minutes'] ?? 30),
            'is_active' => array_key_exists('is_active', $data) ? (bool) $data['is_active'] : true,
            'sort_order' => (int) ($data['sort_order'] ?? 0),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('delivery_time_slots')->where('id', $id)->first(), 201);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $existing = DB::table('delivery_time_slots')->where('id', $id)->where('tenant_id', $tenantId)->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Delivery time slot not found.', 404);
        }

        $data = $request->validate([
            'fulfillment_type' => ['sometimes', 'in:delivery'],
            'label' => ['sometimes', 'string', 'max:100'],
            'day_of_week' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:6'],
            'start_time' => ['sometimes', 'regex:/^\d{2}:\d{2}$/'],
            'end_time' => ['sometimes', 'regex:/^\d{2}:\d{2}$/'],
            'max_orders' => ['sometimes', 'integer', 'min:1', 'max:5000'],
            'cutoff_minutes' => ['sometimes', 'integer', 'min:0', 'max:1440'],
            'min_lead_minutes' => ['sometimes', 'integer', 'min:0', 'max:1440'],
            'is_active' => ['sometimes', 'boolean'],
            'sort_order' => ['sometimes', 'integer', 'min:0', 'max:999'],
        ]);

        $update = array_merge($data, ['fulfillment_type' => 'delivery', 'updated_at' => now()]);
        if (isset($update['label'])) {
            $update['label'] = trim((string) $update['label']);
        }

        DB::table('delivery_time_slots')->where('id', $id)->update($update);

        return ApiResponse::ok(DB::table('delivery_time_slots')->where('id', $id)->first());
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $deleted = DB::table('delivery_time_slots')->where('id', $id)->where('tenant_id', $tenantId)->delete();
        if ($deleted === 0) {
            return ApiResponse::error('resource.not_found', 'Delivery time slot not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    public function storeException(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'slot_id' => ['nullable', 'uuid'],
            'exception_date' => ['required', 'date_format:Y-m-d'],
            'action' => ['required', 'in:close,override_capacity'],
            'override_max_orders' => ['nullable', 'integer', 'min:0', 'max:5000'],
            'reason' => ['nullable', 'string', 'max:200'],
        ]);

        $storeId = (string) ($data['store_id'] ?? $request->session()->get('active_store_id') ?? '');
        if ($storeId === '') {
            $storeId = (string) DB::table('stores')->where('tenant_id', $tenantId)->orderByDesc('is_default')->value('id');
        }
        $store = Store::query()->where('tenant_id', $tenantId)->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $id = (string) Str::uuid7();
        DB::table('delivery_slot_exceptions')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'slot_id' => $data['slot_id'] ?? null,
            'exception_date' => $data['exception_date'],
            'action' => $data['action'],
            'override_max_orders' => $data['action'] === 'override_capacity'
                ? (int) ($data['override_max_orders'] ?? 0)
                : null,
            'reason' => $data['reason'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('delivery_slot_exceptions')->where('id', $id)->first(), 201);
    }

    public function destroyException(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $deleted = DB::table('delivery_slot_exceptions')->where('id', $id)->where('tenant_id', $tenantId)->delete();
        if ($deleted === 0) {
            return ApiResponse::error('resource.not_found', 'Slot exception not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    /**
     * Public Storefront & POS endpoint returning live bookable slots for a given date & fulfillment type,
     * applying holiday closures, capacity overrides, cutoff/lead-time rules, and booked counts.
     */
    public function publicAvailable(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $tz = $this->cleanTimezone((string) ($store->timezone ?: 'Asia/Kolkata'));
        $nowStore = Carbon::now($tz);
        $requestedDate = trim((string) $request->query('date', $nowStore->toDateString()));
        if (! preg_match('/^\d{4}-\d{2}-\d{2}$/', $requestedDate)) {
            return ApiResponse::error('validation.failed', 'Date must be YYYY-MM-DD.', 422);
        }

        // Online storefront supports doorstep delivery only
        $fulfillment = 'delivery';

        $targetDay = Carbon::createFromFormat('Y-m-d', $requestedDate, $tz);
        $dow = (int) $targetDay->dayOfWeek;

        $exceptions = DB::table('delivery_slot_exceptions')
            ->where('store_id', $store->id)
            ->where('exception_date', $requestedDate)
            ->get();

        // Store-wide closure for the day
        $storeClosed = $exceptions->first(fn ($e) => empty($e->slot_id) && $e->action === 'close');
        if ($storeClosed) {
            return ApiResponse::ok([
                'date' => $requestedDate,
                'fulfillment' => $fulfillment,
                'closed_for_date' => true,
                'closed_reason' => $storeClosed->reason ?: 'Closed for holiday',
                'slots' => [],
            ]);
        }

        $slots = DB::table('delivery_time_slots')
            ->where('store_id', $store->id)
            ->where('is_active', true)
            ->whereIn('fulfillment_type', [$fulfillment, 'both'])
            ->where(function ($q) use ($dow): void {
                $q->whereNull('day_of_week')->orWhere('day_of_week', $dow);
            })
            ->orderBy('sort_order')
            ->orderBy('start_time')
            ->get();

        $bookedCounts = DB::table('orders')
            ->where('store_id', $store->id)
            ->where('delivery_slot_date', $requestedDate)
            ->whereNotNull('delivery_slot_id')
            ->whereNotIn('status', ['cancelled', 'rejected'])
            ->groupBy('delivery_slot_id')
            ->selectRaw('delivery_slot_id, COUNT(*) as cnt')
            ->pluck('cnt', 'delivery_slot_id')
            ->all();

        $out = [];
        foreach ($slots as $slot) {
            $slotEx = $exceptions->firstWhere('slot_id', $slot->id);
            if ($slotEx && $slotEx->action === 'close') {
                continue;
            }

            $maxOrders = ($slotEx && $slotEx->action === 'override_capacity' && $slotEx->override_max_orders !== null)
                ? (int) $slotEx->override_max_orders
                : (int) $slot->max_orders;

            $slotStart = Carbon::createFromFormat('Y-m-d H:i', "{$requestedDate} {$slot->start_time}", $tz);
            $cutoffAt = $slotStart->copy()->subMinutes(max((int) $slot->cutoff_minutes, (int) $slot->min_lead_minutes));
            $pastCutoff = $nowStore->greaterThan($cutoffAt);

            $booked = (int) ($bookedCounts[$slot->id] ?? 0);
            $remaining = max(0, $maxOrders - $booked);

            $out[] = [
                'id' => (string) $slot->id,
                'label' => (string) $slot->label,
                'fulfillment_type' => (string) $slot->fulfillment_type,
                'start_time' => (string) $slot->start_time,
                'end_time' => (string) $slot->end_time,
                'date' => $requestedDate,
                'max_orders' => $maxOrders,
                'booked_count' => $booked,
                'remaining_capacity' => $remaining,
                'is_full' => $remaining <= 0,
                'is_cutoff_passed' => $pastCutoff,
                'available' => ! $pastCutoff && $remaining > 0,
            ];
        }

        $promiseSvc = app(DeliveryPromiseService::class);
        $promiseCfg = $promiseSvc->configForStore($store);
        $computedPromise = $promiseSvc->computeForOrder($store, $requestedDate);

        return ApiResponse::ok([
            'date' => $requestedDate,
            'fulfillment' => $fulfillment,
            'closed_for_date' => false,
            'slots' => $out,
            'delivery_promise' => array_merge($promiseCfg, $computedPromise),
        ]);
    }

    private function cleanTimezone(string $raw): string
    {
        $clean = trim(explode(' ', $raw)[0] ?: 'Asia/Kolkata');

        return in_array($clean, timezone_identifiers_list(), true) ? $clean : 'Asia/Kolkata';
    }
}
