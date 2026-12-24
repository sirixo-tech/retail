<?php

declare(strict_types=1);

namespace App\Modules\Promotions\Http\Controllers;

use App\Modules\Promotions\Models\Promotion;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class PromotionController
{
    /**
     * GET /api/v1/promotions
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $query = Promotion::query()
            ->where('tenant_id', $tenantId)
            ->orderBy('priority')
            ->orderByDesc('created_at');

        if ($request->filled('promo_type')) {
            $query->where('promo_type', (string) $request->query('promo_type'));
        }
        if ($request->filled('status')) {
            $query->where('status', (string) $request->query('status'));
        }
        if ($request->filled('is_active')) {
            $query->where('is_active', $request->boolean('is_active'));
        }

        $rows = $query->get()->values()->all();

        return ApiResponse::ok($rows);
    }

    /**
     * GET /api/v1/promotions/{promotion}
     */
    public function show(Request $request, string $promotion): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = Promotion::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $promotion)
            ->first();

        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Promotion not found.', 404);
        }

        return ApiResponse::ok($model);
    }

    /**
     * POST /api/v1/promotions
     */
    public function store(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'description' => ['nullable', 'string', 'max:2000'],
            'code' => ['nullable', 'string', 'max:40'],
            'promo_type' => ['required', 'string', Rule::in(Promotion::PROMO_TYPES)],
            'status' => ['nullable', 'string', Rule::in(Promotion::STATUSES)],
            'discount_type' => ['nullable', 'string', Rule::in(Promotion::DISCOUNT_TYPES)],
            'discount_amount_paise' => ['nullable', 'integer', 'min:0'],
            'channels' => ['nullable', 'array'],
            'channels.*' => ['string', Rule::in(Promotion::CHANNELS)],
            'store_ids' => ['nullable', 'array'],
            'store_ids.*' => ['uuid'],
            'buy_scope' => ['nullable', 'string', Rule::in(Promotion::SCOPES)],
            'buy_target_ids' => ['nullable', 'array'],
            'buy_target_ids.*' => ['string', 'max:64'],
            'buy_qty' => ['nullable', 'numeric', 'gt:0'],
            'get_scope' => ['nullable', 'string', Rule::in(Promotion::SCOPES)],
            'get_target_ids' => ['nullable', 'array'],
            'get_target_ids.*' => ['string', 'max:64'],
            'get_qty' => ['nullable', 'numeric', 'gt:0'],
            'get_discount_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'slab_tiers_json' => ['nullable', 'array'],
            'min_cart_paise' => ['nullable', 'integer', 'min:0'],
            'min_item_count' => ['nullable', 'integer', 'min:1'],
            'max_discount_paise' => ['nullable', 'integer', 'min:0'],
            'max_redemptions' => ['nullable', 'integer', 'min:1'],
            'per_customer_limit' => ['nullable', 'integer', 'min:1'],
            'days_of_week' => ['nullable', 'array'],
            'days_of_week.*' => ['integer', 'min:0', 'max:6'],
            'start_time' => ['nullable', 'string', 'max:8'],
            'end_time' => ['nullable', 'string', 'max:8'],
            'starts_at' => ['nullable', 'date'],
            'ends_at' => ['nullable', 'date'],
            'priority' => ['nullable', 'integer', 'min:1', 'max:1000'],
            'stackable' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
        ]);

        $code = isset($data['code']) && trim((string) $data['code']) !== ''
            ? strtoupper(trim((string) $data['code']))
            : null;

        if ($code !== null && Promotion::query()->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
            return ApiResponse::error('conflict.duplicate_code', "Promotion code '{$code}' already exists.", 422);
        }

        if (isset($data['status']) && $data['status'] !== '') {
            $status = (string) $data['status'];
            $isActive = $status === 'active';
        } else {
            $isActive = (bool) ($data['is_active'] ?? true);
            $status = $isActive ? 'active' : 'paused';
        }

        $defaultBps = $data['promo_type'] === 'discount' && ($data['discount_type'] ?? null) === 'fixed' ? 0 : 10000;

        $promo = Promotion::query()->create([
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'description' => isset($data['description']) && trim((string) $data['description']) !== ''
                ? trim((string) $data['description'])
                : null,
            'code' => $code,
            'promo_type' => $data['promo_type'],
            'status' => $status,
            'discount_type' => $data['discount_type'] ?? null,
            'discount_amount_paise' => $data['discount_amount_paise'] ?? null,
            'channels' => $data['channels'] ?? ['all'],
            'store_ids' => $data['store_ids'] ?? null,
            'buy_scope' => $data['buy_scope'] ?? 'any',
            'buy_target_ids' => $data['buy_target_ids'] ?? null,
            'buy_qty' => (float) ($data['buy_qty'] ?? 1),
            'get_scope' => $data['get_scope'] ?? 'same',
            'get_target_ids' => $data['get_target_ids'] ?? null,
            'get_qty' => (float) ($data['get_qty'] ?? 1),
            'get_discount_bps' => (int) ($data['get_discount_bps'] ?? $defaultBps),
            'slab_tiers_json' => $data['slab_tiers_json'] ?? null,
            'min_cart_paise' => (int) ($data['min_cart_paise'] ?? 0),
            'min_item_count' => $data['min_item_count'] ?? null,
            'max_discount_paise' => $data['max_discount_paise'] ?? null,
            'max_redemptions' => $data['max_redemptions'] ?? null,
            'per_customer_limit' => $data['per_customer_limit'] ?? null,
            'days_of_week' => $data['days_of_week'] ?? null,
            'start_time' => $data['start_time'] ?? null,
            'end_time' => $data['end_time'] ?? null,
            'starts_at' => $data['starts_at'] ?? null,
            'ends_at' => $data['ends_at'] ?? null,
            'priority' => (int) ($data['priority'] ?? 10),
            'stackable' => (bool) ($data['stackable'] ?? false),
            'is_active' => $isActive,
            'redemption_count' => 0,
        ]);

        return ApiResponse::ok($promo, 201);
    }

    /**
     * PUT /api/v1/promotions/{promotion}
     */
    public function update(Request $request, string $promotion): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = Promotion::query()->where('tenant_id', $tenantId)->where('id', $promotion)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Promotion not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:160'],
            'description' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'code' => ['sometimes', 'nullable', 'string', 'max:40'],
            'promo_type' => ['sometimes', 'string', Rule::in(Promotion::PROMO_TYPES)],
            'status' => ['sometimes', 'nullable', 'string', Rule::in(Promotion::STATUSES)],
            'discount_type' => ['sometimes', 'nullable', 'string', Rule::in(Promotion::DISCOUNT_TYPES)],
            'discount_amount_paise' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'channels' => ['sometimes', 'nullable', 'array'],
            'channels.*' => ['string', Rule::in(Promotion::CHANNELS)],
            'store_ids' => ['sometimes', 'nullable', 'array'],
            'store_ids.*' => ['uuid'],
            'buy_scope' => ['sometimes', 'string', Rule::in(Promotion::SCOPES)],
            'buy_target_ids' => ['sometimes', 'nullable', 'array'],
            'buy_qty' => ['sometimes', 'numeric', 'gt:0'],
            'get_scope' => ['sometimes', 'string', Rule::in(Promotion::SCOPES)],
            'get_target_ids' => ['sometimes', 'nullable', 'array'],
            'get_qty' => ['sometimes', 'numeric', 'gt:0'],
            'get_discount_bps' => ['sometimes', 'integer', 'min:0', 'max:10000'],
            'slab_tiers_json' => ['sometimes', 'nullable', 'array'],
            'min_cart_paise' => ['sometimes', 'integer', 'min:0'],
            'min_item_count' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'max_discount_paise' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'max_redemptions' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'per_customer_limit' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'days_of_week' => ['sometimes', 'nullable', 'array'],
            'start_time' => ['sometimes', 'nullable', 'string', 'max:8'],
            'end_time' => ['sometimes', 'nullable', 'string', 'max:8'],
            'starts_at' => ['sometimes', 'nullable', 'date'],
            'ends_at' => ['sometimes', 'nullable', 'date'],
            'priority' => ['sometimes', 'integer', 'min:1', 'max:1000'],
            'stackable' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
        ]);

        if (array_key_exists('name', $data)) {
            $data['name'] = trim((string) $data['name']);
        }
        if (array_key_exists('description', $data)) {
            $data['description'] = $data['description'] !== null && trim((string) $data['description']) !== ''
                ? trim((string) $data['description'])
                : null;
        }
        if (array_key_exists('code', $data)) {
            $data['code'] = $data['code'] !== null && trim((string) $data['code']) !== ''
                ? strtoupper(trim((string) $data['code']))
                : null;

            if (
                $data['code'] !== null
                && Promotion::query()
                    ->where('tenant_id', $tenantId)
                    ->where('code', $data['code'])
                    ->where('id', '!=', $model->id)
                    ->exists()
            ) {
                return ApiResponse::error('conflict.duplicate_code', "Promotion code '{$data['code']}' already exists.", 422);
            }
        }

        if (array_key_exists('status', $data) && $data['status'] !== null && $data['status'] !== '') {
            $data['is_active'] = ($data['status'] === 'active');
        } elseif (array_key_exists('is_active', $data)) {
            $data['status'] = $data['is_active']
                ? 'active'
                : ($model->status === 'draft' ? 'draft' : 'paused');
        }

        $model->fill($data);
        $model->save();

        return ApiResponse::ok($model);
    }

    /**
     * POST /api/v1/promotions/{promotion}/toggle
     */
    public function toggle(Request $request, string $promotion): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $request->validate([
            'is_active' => ['sometimes', 'boolean'],
        ]);

        $model = Promotion::query()->where('tenant_id', $tenantId)->where('id', $promotion)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Promotion not found.', 404);
        }

        $nextActive = $request->has('is_active') ? $request->boolean('is_active') : ! $model->is_active;
        $model->is_active = $nextActive;
        $model->status = $nextActive ? 'active' : 'paused';
        $model->save();

        return ApiResponse::ok([
            'id' => (string) $model->id,
            'is_active' => (bool) $model->is_active,
            'status' => (string) $model->status,
        ]);
    }

    /**
     * DELETE /api/v1/promotions/{promotion}
     */
    public function destroy(Request $request, string $promotion): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $deleted = Promotion::query()->where('tenant_id', $tenantId)->where('id', $promotion)->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Promotion not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true, 'id' => $promotion]);
    }

    /**
     * GET /api/v1/public/stores/{slug}/promotions
     */
    public function publicIndex(string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        app(TenantContext::class)->setTenantId((string) $store->tenant_id);

        $now = now();
        $rows = Promotion::query()
            ->where('tenant_id', $store->tenant_id)
            ->where('is_active', true)
            ->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', 'active');
            })
            ->where(function ($q) use ($now): void {
                $q->whereNull('starts_at')->orWhere('starts_at', '<=', $now);
            })
            ->where(function ($q) use ($now): void {
                $q->whereNull('ends_at')->orWhere('ends_at', '>=', $now);
            })
            ->orderBy('priority')
            ->get()
            ->filter(function (Promotion $p) use ($store): bool {
                if ($p->max_redemptions !== null && (int) $p->max_redemptions > 0 && (int) $p->redemption_count >= (int) $p->max_redemptions) {
                    return false;
                }
                $channels = is_array($p->channels) && $p->channels !== [] ? $p->channels : ['all'];
                if (! in_array('all', $channels, true) && ! in_array('online', $channels, true)) {
                    return false;
                }
                $stores = is_array($p->store_ids) ? $p->store_ids : [];

                return $stores === [] || in_array((string) $store->id, $stores, true);
            })
            ->map(static fn (Promotion $p): array => [
                'id' => (string) $p->id,
                'name' => (string) $p->name,
                'description' => $p->description ? (string) $p->description : null,
                'code' => $p->code,
                'promo_type' => (string) $p->promo_type,
                'status' => (string) ($p->status ?? 'active'),
                'discount_type' => $p->discount_type ? (string) $p->discount_type : null,
                'discount_amount_paise' => $p->discount_amount_paise !== null ? (int) $p->discount_amount_paise : null,
                'auto_applied' => empty($p->code),
                'buy_scope' => (string) $p->buy_scope,
                'buy_target_ids' => $p->buy_target_ids,
                'buy_qty' => (float) $p->buy_qty,
                'get_scope' => (string) $p->get_scope,
                'get_target_ids' => $p->get_target_ids,
                'get_qty' => (float) $p->get_qty,
                'get_discount_bps' => (int) $p->get_discount_bps,
                'slab_tiers_json' => $p->slab_tiers_json,
                'min_cart_paise' => (int) $p->min_cart_paise,
                'min_item_count' => $p->min_item_count !== null ? (int) $p->min_item_count : null,
                'max_discount_paise' => $p->max_discount_paise,
                'days_of_week' => $p->days_of_week,
                'start_time' => $p->start_time,
                'end_time' => $p->end_time,
                'starts_at' => $p->starts_at?->toIso8601String(),
                'ends_at' => $p->ends_at?->toIso8601String(),
            ])
            ->values()
            ->all();

        return ApiResponse::ok(['promotions' => $rows]);
    }

    private function tenantId(Request $request): string
    {
        if ($request->hasSession()) {
            $sid = (string) ($request->session()->get('tenant_id') ?? '');
            if ($sid !== '') {
                return $sid;
            }
        }

        return (string) ($request->attributes->get('token_tenant_id') ?? '');
    }
}
