<?php

declare(strict_types=1);

namespace App\Modules\Catalog\Http\Controllers;

use App\Modules\Catalog\Models\RecommendationRule;
use App\Modules\Catalog\Services\RecommendationResolver;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class RecommendationRuleController
{
    public function __construct(private RecommendationResolver $resolver) {}

    public function index(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $rules = RecommendationRule::query()
            ->where('tenant_id', $storeModel->tenant_id)
            ->where('store_id', $storeModel->id)
            ->orderBy('priority')
            ->orderBy('created_at')
            ->get();

        $formatted = $this->hydrateRules((string) $storeModel->tenant_id, (string) $storeModel->id, $rules);

        $activeRules = 0;
        $pausedRules = 0;
        $totalSuggestions = 0;
        $alwaysOnRules = 0;
        $itemRules = 0;
        $categoryRules = 0;
        $cartValueRules = 0;

        $channelActiveCounts = ['online' => 0, 'pos' => 0, 'kiosk' => 0];
        $channelSkuSets = ['online' => [], 'pos' => [], 'kiosk' => []];

        foreach ($rules as $rule) {
            $suggested = is_array($rule->suggested_item_ids) ? $rule->suggested_item_ids : [];
            $totalSuggestions += count($suggested);

            if ($rule->is_active) {
                $activeRules++;
                $normChannels = $this->resolver->normalizeChannels(is_array($rule->channels) ? $rule->channels : null);
                foreach (RecommendationResolver::CHANNELS as $ch) {
                    if ($normChannels[$ch]) {
                        $channelActiveCounts[$ch]++;
                        foreach ($suggested as $sid) {
                            if (is_string($sid) && trim($sid) !== '') {
                                $channelSkuSets[$ch][trim($sid)] = true;
                            }
                        }
                    }
                }
            } else {
                $pausedRules++;
            }

            match ((string) $rule->trigger_type) {
                'item' => $itemRules++,
                'category' => $categoryRules++,
                'cart_value' => $cartValueRules++,
                default => $alwaysOnRules++,
            };
        }

        return ApiResponse::ok([
            'rules' => $formatted,
            'stats' => [
                'total_rules' => $rules->count(),
                'active_rules' => $activeRules,
                'total_suggestions' => $totalSuggestions,
                'always_on_rules' => $alwaysOnRules,
                'item_rules' => $itemRules,
                'category_rules' => $categoryRules,
                'cart_value_rules' => $cartValueRules,
                'paused_rules' => $pausedRules,
                'channels' => [
                    'online' => [
                        'active_rules' => $channelActiveCounts['online'],
                        'suggested_skus' => count($channelSkuSets['online']),
                    ],
                    'pos' => [
                        'active_rules' => $channelActiveCounts['pos'],
                        'suggested_skus' => count($channelSkuSets['pos']),
                    ],
                    'kiosk' => [
                        'active_rules' => $channelActiveCounts['kiosk'],
                        'suggested_skus' => count($channelSkuSets['kiosk']),
                    ],
                ],
            ],
        ]);
    }

    public function store(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $data = $request->validate([
            'title' => ['nullable', 'string', 'max:140'],
            'headline' => ['nullable', 'string', 'max:120'],
            'trigger_type' => ['required', 'string', 'in:item,category,cart_value,always'],
            'trigger_item_id' => ['required_if:trigger_type,item', 'nullable', 'uuid'],
            'trigger_category_id' => ['required_if:trigger_type,category', 'nullable', 'uuid'],
            'min_cart_paise' => ['required_if:trigger_type,cart_value', 'nullable', 'integer', 'min:100', 'max:100000000'],
            'rule_kind' => ['nullable', 'string', 'in:upsell,recommended,popular'],
            'suggested_item_ids' => ['required', 'array', 'min:1'],
            'suggested_item_ids.*' => ['required', 'uuid'],
            'channels' => ['nullable', 'array'],
            'channels.online' => ['nullable', 'boolean'],
            'channels.pos' => ['nullable', 'boolean'],
            'channels.kiosk' => ['nullable', 'boolean'],
            'hide_out_of_stock' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'priority' => ['nullable', 'integer', 'min:0', 'max:9999'],
        ]);

        $triggerType = (string) $data['trigger_type'];
        $triggerItemId = $triggerType === 'item' ? (string) ($data['trigger_item_id'] ?? '') : null;
        $triggerCategoryId = $triggerType === 'category' ? (string) ($data['trigger_category_id'] ?? '') : null;
        $minCartPaise = $triggerType === 'cart_value' ? (int) $data['min_cart_paise'] : null;
        $suggestedIds = array_values(array_unique(array_map('strval', $data['suggested_item_ids'])));

        if ($err = $this->validateScopeOwnership($storeModel, $triggerType, $triggerItemId, $triggerCategoryId, $suggestedIds)) {
            return $err;
        }

        $rule = RecommendationRule::query()->create([
            'tenant_id' => (string) $storeModel->tenant_id,
            'store_id' => (string) $storeModel->id,
            'title' => isset($data['title']) && trim((string) $data['title']) !== '' ? trim((string) $data['title']) : null,
            'headline' => isset($data['headline']) && trim((string) $data['headline']) !== '' ? trim((string) $data['headline']) : null,
            'trigger_type' => $triggerType,
            'trigger_item_id' => $triggerItemId !== '' ? $triggerItemId : null,
            'trigger_category_id' => $triggerCategoryId !== '' ? $triggerCategoryId : null,
            'min_cart_paise' => $minCartPaise,
            'rule_kind' => (string) ($data['rule_kind'] ?? 'upsell'),
            'suggested_item_ids' => $suggestedIds,
            'channels' => $this->resolver->normalizeChannels($data['channels'] ?? null),
            'hide_out_of_stock' => array_key_exists('hide_out_of_stock', $data) && $data['hide_out_of_stock'] !== null ? (bool) $data['hide_out_of_stock'] : true,
            'is_active' => array_key_exists('is_active', $data) && $data['is_active'] !== null ? (bool) $data['is_active'] : true,
            'priority' => isset($data['priority']) ? (int) $data['priority'] : 100,
        ]);

        $this->resolver->syncLegacyPopularFlags((string) $storeModel->tenant_id, (string) $storeModel->id);

        $hydrated = $this->hydrateRules((string) $storeModel->tenant_id, (string) $storeModel->id, collect([$rule]));

        return ApiResponse::ok($hydrated[0], 201);
    }

    public function update(Request $request, string $store, string $rule): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $ruleModel = $this->resolveRule($storeModel, $rule);
        if ($ruleModel instanceof JsonResponse) {
            return $ruleModel;
        }

        $data = $request->validate([
            'title' => ['nullable', 'string', 'max:140'],
            'headline' => ['nullable', 'string', 'max:120'],
            'trigger_type' => ['sometimes', 'required', 'string', 'in:item,category,cart_value,always'],
            'trigger_item_id' => ['required_if:trigger_type,item', 'nullable', 'uuid'],
            'trigger_category_id' => ['required_if:trigger_type,category', 'nullable', 'uuid'],
            'min_cart_paise' => ['required_if:trigger_type,cart_value', 'nullable', 'integer', 'min:100', 'max:100000000'],
            'rule_kind' => ['nullable', 'string', 'in:upsell,recommended,popular'],
            'suggested_item_ids' => ['sometimes', 'required', 'array', 'min:1'],
            'suggested_item_ids.*' => ['required', 'uuid'],
            'channels' => ['nullable', 'array'],
            'channels.online' => ['nullable', 'boolean'],
            'channels.pos' => ['nullable', 'boolean'],
            'channels.kiosk' => ['nullable', 'boolean'],
            'hide_out_of_stock' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'priority' => ['nullable', 'integer', 'min:0', 'max:9999'],
        ]);

        $triggerType = (string) ($data['trigger_type'] ?? $ruleModel->trigger_type);
        $triggerItemId = $triggerType === 'item'
            ? (string) (array_key_exists('trigger_item_id', $data) ? ($data['trigger_item_id'] ?? '') : ($ruleModel->trigger_item_id ?? ''))
            : null;
        $triggerCategoryId = $triggerType === 'category'
            ? (string) (array_key_exists('trigger_category_id', $data) ? ($data['trigger_category_id'] ?? '') : ($ruleModel->trigger_category_id ?? ''))
            : null;
        $minCartPaise = $triggerType === 'cart_value'
            ? (array_key_exists('min_cart_paise', $data)
                ? ($data['min_cart_paise'] !== null ? (int) $data['min_cart_paise'] : null)
                : ($ruleModel->min_cart_paise !== null ? (int) $ruleModel->min_cart_paise : null))
            : null;

        if ($triggerType === 'item' && ($triggerItemId === null || $triggerItemId === '')) {
            return ApiResponse::error('validation.failed', 'A trigger item is required when trigger_type is item.', 422);
        }
        if ($triggerType === 'category' && ($triggerCategoryId === null || $triggerCategoryId === '')) {
            return ApiResponse::error('validation.failed', 'A trigger category is required when trigger_type is category.', 422);
        }
        if ($triggerType === 'cart_value' && ($minCartPaise === null || $minCartPaise < 100)) {
            return ApiResponse::error('validation.failed', 'A minimum cart subtotal (min_cart_paise >= 100) is required when trigger_type is cart_value.', 422);
        }

        $suggestedIds = array_key_exists('suggested_item_ids', $data)
            ? array_values(array_unique(array_map('strval', $data['suggested_item_ids'])))
            : array_values(array_unique(array_map('strval', is_array($ruleModel->suggested_item_ids) ? $ruleModel->suggested_item_ids : [])));

        if ($suggestedIds === []) {
            return ApiResponse::error('validation.failed', 'Select at least one suggested product.', 422);
        }

        if ($err = $this->validateScopeOwnership($storeModel, $triggerType, $triggerItemId, $triggerCategoryId, $suggestedIds)) {
            return $err;
        }

        if (array_key_exists('title', $data)) {
            $ruleModel->title = $data['title'] !== null && trim((string) $data['title']) !== '' ? trim((string) $data['title']) : null;
        }
        if (array_key_exists('headline', $data)) {
            $ruleModel->headline = $data['headline'] !== null && trim((string) $data['headline']) !== '' ? trim((string) $data['headline']) : null;
        }
        $ruleModel->trigger_type = $triggerType;
        $ruleModel->trigger_item_id = $triggerItemId !== null && $triggerItemId !== '' ? $triggerItemId : null;
        $ruleModel->trigger_category_id = $triggerCategoryId !== null && $triggerCategoryId !== '' ? $triggerCategoryId : null;
        $ruleModel->min_cart_paise = $minCartPaise;
        if (! empty($data['rule_kind'])) {
            $ruleModel->rule_kind = (string) $data['rule_kind'];
        }
        $ruleModel->suggested_item_ids = $suggestedIds;
        if (array_key_exists('channels', $data) && is_array($data['channels'])) {
            $mergedChannels = array_merge(
                $this->resolver->normalizeChannels(is_array($ruleModel->channels) ? $ruleModel->channels : null),
                $data['channels']
            );
            $ruleModel->channels = $this->resolver->normalizeChannels($mergedChannels);
        }
        if (array_key_exists('hide_out_of_stock', $data) && $data['hide_out_of_stock'] !== null) {
            $ruleModel->hide_out_of_stock = (bool) $data['hide_out_of_stock'];
        }
        if (array_key_exists('is_active', $data) && $data['is_active'] !== null) {
            $ruleModel->is_active = (bool) $data['is_active'];
        }
        if (array_key_exists('priority', $data) && $data['priority'] !== null) {
            $ruleModel->priority = (int) $data['priority'];
        }
        $ruleModel->save();

        $this->resolver->syncLegacyPopularFlags((string) $storeModel->tenant_id, (string) $storeModel->id);

        $hydrated = $this->hydrateRules((string) $storeModel->tenant_id, (string) $storeModel->id, collect([$ruleModel]));

        return ApiResponse::ok($hydrated[0]);
    }

    public function duplicate(Request $request, string $store, string $rule): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $ruleModel = $this->resolveRule($storeModel, $rule);
        if ($ruleModel instanceof JsonResponse) {
            return $ruleModel;
        }

        $appendCopy = static function (?string $value, int $maxLength): ?string {
            if ($value === null || trim($value) === '') {
                return null;
            }
            $suffix = ' (Copy)';
            $trimmed = trim($value);
            $budget = max(1, $maxLength - mb_strlen($suffix));
            $base = mb_strlen($trimmed) > $budget ? rtrim(mb_substr($trimmed, 0, $budget)) : $trimmed;

            return $base.$suffix;
        };

        $clone = RecommendationRule::query()->create([
            'tenant_id' => (string) $storeModel->tenant_id,
            'store_id' => (string) $storeModel->id,
            'title' => $appendCopy($ruleModel->title !== null ? (string) $ruleModel->title : null, 140),
            'headline' => $appendCopy($ruleModel->headline !== null ? (string) $ruleModel->headline : null, 120),
            'trigger_type' => (string) $ruleModel->trigger_type,
            'trigger_item_id' => $ruleModel->trigger_item_id ? (string) $ruleModel->trigger_item_id : null,
            'trigger_category_id' => $ruleModel->trigger_category_id ? (string) $ruleModel->trigger_category_id : null,
            'min_cart_paise' => $ruleModel->min_cart_paise !== null ? (int) $ruleModel->min_cart_paise : null,
            'rule_kind' => (string) ($ruleModel->rule_kind ?: 'upsell'),
            'suggested_item_ids' => is_array($ruleModel->suggested_item_ids) ? array_values($ruleModel->suggested_item_ids) : [],
            'channels' => $this->resolver->normalizeChannels(is_array($ruleModel->channels) ? $ruleModel->channels : null),
            'hide_out_of_stock' => $ruleModel->hide_out_of_stock !== null ? (bool) $ruleModel->hide_out_of_stock : true,
            'is_active' => false,
            'priority' => (int) $ruleModel->priority,
        ]);

        $hydrated = $this->hydrateRules((string) $storeModel->tenant_id, (string) $storeModel->id, collect([$clone]));

        return ApiResponse::ok($hydrated[0], 201);
    }

    public function toggle(Request $request, string $store, string $rule): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $ruleModel = $this->resolveRule($storeModel, $rule);
        if ($ruleModel instanceof JsonResponse) {
            return $ruleModel;
        }

        $data = $request->validate([
            'is_active' => ['nullable', 'boolean'],
        ]);

        $next = array_key_exists('is_active', $data) && $data['is_active'] !== null
            ? (bool) $data['is_active']
            : ! (bool) $ruleModel->is_active;

        $ruleModel->is_active = $next;
        $ruleModel->save();

        $this->resolver->syncLegacyPopularFlags((string) $storeModel->tenant_id, (string) $storeModel->id);

        $hydrated = $this->hydrateRules((string) $storeModel->tenant_id, (string) $storeModel->id, collect([$ruleModel]));

        return ApiResponse::ok($hydrated[0]);
    }

    public function destroy(Request $request, string $store, string $rule): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $ruleModel = $this->resolveRule($storeModel, $rule);
        if ($ruleModel instanceof JsonResponse) {
            return $ruleModel;
        }

        $ruleId = (string) $ruleModel->id;
        $ruleModel->delete();

        $this->resolver->syncLegacyPopularFlags((string) $storeModel->tenant_id, (string) $storeModel->id);

        return ApiResponse::ok([
            'deleted' => true,
            'id' => $ruleId,
        ]);
    }

    public function resolve(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $data = $request->validate([
            'channel' => ['nullable', 'string', 'in:online,pos,kiosk,storefront,web'],
            'cart_item_ids' => ['nullable', 'array', 'max:100'],
            'cart_item_ids.*' => ['uuid'],
            'item_ids' => ['nullable', 'array', 'max:100'],
            'item_ids.*' => ['uuid'],
            'cart_subtotal_paise' => ['nullable', 'integer', 'min:0'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:24'],
        ]);

        $cartIds = is_array($data['cart_item_ids'] ?? null)
            ? $data['cart_item_ids']
            : (is_array($data['item_ids'] ?? null) ? $data['item_ids'] : []);

        $channel = (string) ($data['channel'] ?? 'pos');
        $limit = (int) ($data['limit'] ?? 8);
        $cartSubtotalPaise = (int) ($data['cart_subtotal_paise'] ?? 0);

        $result = $this->resolver->resolveForCart(
            (string) $storeModel->tenant_id,
            (string) $storeModel->id,
            $channel,
            $cartIds,
            $limit,
            $cartSubtotalPaise,
        );

        return ApiResponse::ok($result);
    }

    public function publicResolve(Request $request, string $slug): JsonResponse
    {
        $storeModel = Store::resolvePublic($slug);
        if (! $storeModel) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'channel' => ['nullable', 'string', 'in:online,pos,kiosk,storefront,web'],
            'cart_item_ids' => ['nullable', 'array', 'max:100'],
            'cart_item_ids.*' => ['uuid'],
            'item_ids' => ['nullable', 'array', 'max:100'],
            'item_ids.*' => ['uuid'],
            'cart_subtotal_paise' => ['nullable', 'integer', 'min:0'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:24'],
        ]);

        $cartIds = is_array($data['cart_item_ids'] ?? null)
            ? $data['cart_item_ids']
            : (is_array($data['item_ids'] ?? null) ? $data['item_ids'] : []);

        $channel = (string) ($data['channel'] ?? 'online');
        $limit = (int) ($data['limit'] ?? 8);
        $cartSubtotalPaise = (int) ($data['cart_subtotal_paise'] ?? 0);

        $result = $this->resolver->resolveForCart(
            (string) $storeModel->tenant_id,
            (string) $storeModel->id,
            $channel,
            $cartIds,
            $limit,
            $cartSubtotalPaise,
        );

        return ApiResponse::ok($result);
    }

    /**
     * @param  list<string>  $suggestedIds
     */
    private function validateScopeOwnership(
        Store $storeModel,
        string $triggerType,
        ?string $triggerItemId,
        ?string $triggerCategoryId,
        array $suggestedIds,
    ): ?JsonResponse {
        if ($triggerType === 'item') {
            $triggerOwned = $triggerItemId !== null && $triggerItemId !== '' && DB::table('store_items')
                ->where('tenant_id', $storeModel->tenant_id)
                ->where('store_id', $storeModel->id)
                ->where('id', $triggerItemId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $triggerOwned) {
                return ApiResponse::error('validation.failed', 'Selected trigger product does not belong to this store.', 422);
            }
        }

        if ($triggerType === 'category') {
            $catOwned = $triggerCategoryId !== null && $triggerCategoryId !== '' && DB::table('tenant_categories')
                ->where('tenant_id', $storeModel->tenant_id)
                ->where('id', $triggerCategoryId)
                ->exists();
            if (! $catOwned) {
                return ApiResponse::error('validation.failed', 'Selected trigger category does not belong to this business.', 422);
            }
        }

        $ownedSuggestedCount = DB::table('store_items')
            ->where('tenant_id', $storeModel->tenant_id)
            ->where('store_id', $storeModel->id)
            ->whereNull('deleted_at')
            ->whereIn('id', $suggestedIds)
            ->count();

        if ($ownedSuggestedCount !== count($suggestedIds)) {
            return ApiResponse::error('validation.failed', 'One or more suggested products do not belong to this store.', 422);
        }

        return null;
    }

    /**
     * @param  Collection<int, RecommendationRule>  $rules
     * @return list<array<string, mixed>>
     */
    private function hydrateRules(string $tenantId, string $storeId, Collection $rules): array
    {
        if ($rules->isEmpty()) {
            return [];
        }

        $allItemIds = [];
        $allCategoryIds = [];
        foreach ($rules as $rule) {
            if (! empty($rule->trigger_item_id)) {
                $allItemIds[] = (string) $rule->trigger_item_id;
            }
            if (! empty($rule->trigger_category_id)) {
                $allCategoryIds[] = (string) $rule->trigger_category_id;
            }
            foreach ((array) ($rule->suggested_item_ids ?? []) as $sid) {
                if (is_string($sid) && $sid !== '') {
                    $allItemIds[] = $sid;
                }
            }
        }

        $hydratedItems = $this->resolver->hydrateStoreItems($tenantId, $storeId, $allItemIds);

        $categoriesMap = $allCategoryIds === []
            ? collect()
            : DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->whereIn('id', array_values(array_unique($allCategoryIds)))
                ->get(['id', 'name', 'code', 'image'])
                ->keyBy('id');

        $out = [];
        foreach ($rules as $rule) {
            $suggestedIds = array_values(array_unique(array_filter(array_map(
                static fn (mixed $id): string => is_string($id) ? trim($id) : '',
                is_array($rule->suggested_item_ids) ? $rule->suggested_item_ids : []
            ))));

            $suggestedItems = [];
            $inStockCount = 0;
            $lowStockCount = 0;
            $outOfStockCount = 0;
            foreach ($suggestedIds as $sid) {
                if (isset($hydratedItems[$sid])) {
                    $item = $hydratedItems[$sid];
                    $suggestedItems[] = $item;

                    $isItemAvail = (bool) ($item['is_available'] ?? true);
                    $tracksStock = (bool) ($item['track_stock'] ?? true);
                    $availQty = (float) ($item['available_qty'] ?? 0.0);

                    if (! $isItemAvail) {
                        $outOfStockCount++;
                    } elseif (! $tracksStock) {
                        $inStockCount++;
                    } elseif ($availQty <= 0.0) {
                        $outOfStockCount++;
                    } else {
                        $inStockCount++;
                        if ($availQty <= 5.0) {
                            $lowStockCount++;
                        }
                    }
                }
            }

            $triggerCat = $rule->trigger_category_id ? ($categoriesMap[$rule->trigger_category_id] ?? null) : null;

            $out[] = [
                'id' => (string) $rule->id,
                'tenant_id' => (string) $rule->tenant_id,
                'store_id' => (string) $rule->store_id,
                'title' => $rule->title !== null ? (string) $rule->title : null,
                'headline' => $rule->headline !== null ? (string) $rule->headline : null,
                'trigger_type' => (string) $rule->trigger_type,
                'trigger_item_id' => $rule->trigger_item_id ? (string) $rule->trigger_item_id : null,
                'trigger_category_id' => $rule->trigger_category_id ? (string) $rule->trigger_category_id : null,
                'min_cart_paise' => $rule->min_cart_paise !== null ? (int) $rule->min_cart_paise : null,
                'rule_kind' => (string) ($rule->rule_kind ?: 'upsell'),
                'suggested_item_ids' => $suggestedIds,
                'channels' => $this->resolver->normalizeChannels(is_array($rule->channels) ? $rule->channels : null),
                'hide_out_of_stock' => $rule->hide_out_of_stock !== null ? (bool) $rule->hide_out_of_stock : true,
                'is_active' => (bool) $rule->is_active,
                'priority' => (int) $rule->priority,
                'stock_health' => [
                    'total' => count($suggestedItems),
                    'in_stock' => $inStockCount,
                    'low_stock' => $lowStockCount,
                    'out_of_stock' => $outOfStockCount,
                ],
                'trigger_item' => $rule->trigger_item_id ? ($hydratedItems[(string) $rule->trigger_item_id] ?? null) : null,
                'trigger_category' => $triggerCat ? [
                    'id' => (string) $triggerCat->id,
                    'name' => (string) $triggerCat->name,
                    'code' => (string) ($triggerCat->code ?? ''),
                    'image' => $triggerCat->image ?: null,
                ] : null,
                'suggested_items' => $suggestedItems,
                'created_at' => $rule->created_at?->toIso8601String(),
                'updated_at' => $rule->updated_at?->toIso8601String(),
            ];
        }

        return $out;
    }

    private function resolveRule(Store $storeModel, string $ruleId): RecommendationRule|JsonResponse
    {
        if (! Str::isUuid($ruleId)) {
            return ApiResponse::error('resource.not_found', 'Recommendation rule not found.', 404);
        }

        $rule = RecommendationRule::query()
            ->where('tenant_id', $storeModel->tenant_id)
            ->where('store_id', $storeModel->id)
            ->find($ruleId);

        if (! $rule) {
            return ApiResponse::error('resource.not_found', 'Recommendation rule not found.', 404);
        }

        return $rule;
    }

    private function resolveStore(Request $request, string $storeId): Store|JsonResponse
    {
        if (! Str::isUuid($storeId)) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $store = Store::query()->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()?->kind === 'platform') {
            if ($request->hasSession() && $request->session()->get('tenant_id') !== $store->tenant_id) {
                $request->session()->put('tenant_id', $store->tenant_id);
            }

            return $store;
        }

        $effectiveTenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: ''
        );

        if ((string) $store->tenant_id !== $effectiveTenantId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $effectiveTenantId)) {
            return $denied;
        }

        return $store;
    }
}
