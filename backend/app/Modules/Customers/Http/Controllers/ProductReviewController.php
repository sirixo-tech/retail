<?php

declare(strict_types=1);

namespace App\Modules\Customers\Http\Controllers;

use App\Modules\Customers\Models\ProductReview;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class ProductReviewController
{
    public function __construct(
        private readonly StorefrontCustomerAuthService $auth,
    ) {}

    /**
     * GET /api/v1/public/stores/{slug}/products/{item}/reviews
     */
    public function publicIndex(Request $request, string $slug, string $item): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        app(TenantContext::class)->setTenantId((string) $store->tenant_id);

        if (! Str::isUuid($item)) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        $storeItem = DB::table('store_items')
            ->where('id', $item)
            ->where('tenant_id', $store->tenant_id)
            ->whereNull('deleted_at')
            ->first(['id', 'avg_rating', 'review_count']);
        if (! $storeItem) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        $page = max(1, (int) $request->query('page', 1));
        $perPage = max(1, min(50, (int) $request->query('per_page', 10)));

        $base = DB::table('product_reviews as pr')
            ->leftJoin('customers as c', 'c.id', '=', 'pr.customer_id')
            ->where('pr.tenant_id', $store->tenant_id)
            ->where('pr.store_item_id', $storeItem->id)
            ->where('pr.status', 'published');

        $total = (clone $base)->count();
        $rows = (clone $base)
            ->orderByDesc('pr.is_verified_purchase')
            ->orderByDesc('pr.created_at')
            ->forPage($page, $perPage)
            ->get([
                'pr.*',
                'c.name as customer_name',
            ]);

        // Star histogram (1..5)
        $histRaw = DB::table('product_reviews')
            ->where('tenant_id', $store->tenant_id)
            ->where('store_item_id', $storeItem->id)
            ->where('status', 'published')
            ->groupBy('rating')
            ->selectRaw('rating, COUNT(*) as cnt')
            ->pluck('cnt', 'rating')
            ->all();

        $histogram = [];
        for ($s = 5; $s >= 1; $s--) {
            $histogram[(string) $s] = (int) ($histRaw[$s] ?? 0);
        }

        $items = $rows->map(static fn (object $r): array => [
            'id' => (string) $r->id,
            'store_item_id' => (string) $r->store_item_id,
            'reviewer_name' => ! empty($r->customer_name) ? (string) $r->customer_name : 'Verified Shopper',
            'is_verified_purchase' => (bool) $r->is_verified_purchase,
            'rating' => (int) $r->rating,
            'title' => $r->title,
            'body' => $r->body,
            'photo_urls' => is_string($r->photo_urls) ? (json_decode($r->photo_urls, true) ?: []) : (is_array($r->photo_urls) ? $r->photo_urls : []),
            'merchant_reply' => $r->merchant_reply,
            'merchant_replied_at' => $r->merchant_replied_at,
            'helpful_count' => (int) ($r->helpful_count ?? 0),
            'created_at' => $r->created_at,
        ])->values()->all();

        return ApiResponse::ok([
            'avg_rating' => round((float) ($storeItem->avg_rating ?? 0), 2),
            'review_count' => (int) ($storeItem->review_count ?? $total),
            'histogram' => $histogram,
            'reviews' => $items,
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
        ]);
    }

    /**
     * POST /api/v1/public/stores/{slug}/products/{item}/reviews
     */
    public function publicStore(Request $request, string $slug, string $item): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        app(TenantContext::class)->setTenantId((string) $store->tenant_id);

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to submit a product review.', 401);
        }

        if (! Str::isUuid($item)) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        $storeItem = DB::table('store_items')
            ->where('id', $item)
            ->where('tenant_id', $store->tenant_id)
            ->whereNull('deleted_at')
            ->first(['id', 'store_id']);
        if (! $storeItem) {
            return ApiResponse::error('resource.not_found', 'Product not found.', 404);
        }

        $data = $request->validate([
            'rating' => ['required', 'integer', 'min:1', 'max:5'],
            'title' => ['nullable', 'string', 'max:160'],
            'body' => ['nullable', 'string', 'max:2000'],
            'photo_urls' => ['nullable', 'array', 'max:5'],
            'photo_urls.*' => ['string', 'max:500'],
            'order_id' => ['nullable', 'uuid'],
        ]);

        $customer = $resolved['customer'];
        $globalShopper = $resolved['global_shopper'] ?? null;
        $tenantId = (string) $store->tenant_id;

        // Auto-check delivered / completed orders containing this item for verified purchase badge
        $tenDigits = $this->auth->normalizePhone10((string) ($customer->phone_e164 ?? ''));
        $verifiedOrderId = DB::table('orders as o')
            ->join('order_lines as ol', 'ol.order_id', '=', 'o.id')
            ->where('o.tenant_id', $tenantId)
            ->where('ol.store_item_id', $storeItem->id)
            ->whereIn('o.status', ['delivered', 'picked_up', 'completed'])
            ->where(function ($q) use ($customer, $tenDigits): void {
                $q->where('o.customer_id', $customer->id);
                if (strlen($tenDigits) === 10) {
                    $q->orWhere('o.customer_phone', 'like', '%'.$tenDigits);
                }
            })
            ->orderByDesc('o.created_at')
            ->value('o.id');

        $isVerified = $verifiedOrderId !== null;

        $review = DB::transaction(function () use ($tenantId, $store, $storeItem, $customer, $globalShopper, $data, $verifiedOrderId, $isVerified): ProductReview {
            $existing = ProductReview::query()
                ->where('tenant_id', $tenantId)
                ->where('store_item_id', $storeItem->id)
                ->where('customer_id', $customer->id)
                ->first();

            $attrs = [
                'tenant_id' => $tenantId,
                'store_id' => (string) $store->id,
                'store_item_id' => (string) $storeItem->id,
                'customer_id' => (string) $customer->id,
                'global_shopper_id' => $globalShopper ? (string) $globalShopper->id : null,
                'order_id' => $verifiedOrderId ? (string) $verifiedOrderId : ($data['order_id'] ?? null),
                'is_verified_purchase' => $isVerified,
                'rating' => (int) $data['rating'],
                'title' => isset($data['title']) ? trim((string) $data['title']) : null,
                'body' => isset($data['body']) ? trim((string) $data['body']) : null,
                'photo_urls' => $data['photo_urls'] ?? null,
                'status' => 'published',
            ];

            if ($existing) {
                $existing->fill($attrs);
                $existing->save();
                $saved = $existing;
            } else {
                $saved = ProductReview::query()->create($attrs);
            }

            $this->recalculateItemRating($tenantId, (string) $storeItem->id);

            return $saved;
        });

        return ApiResponse::ok($review, 201);
    }

    /**
     * GET /api/v1/reviews
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $page = max(1, (int) $request->query('page', 1));
        $perPage = max(1, min(100, (int) $request->query('per_page', 25)));

        $query = DB::table('product_reviews as pr')
            ->leftJoin('store_items as si', 'si.id', '=', 'pr.store_item_id')
            ->leftJoin('customers as c', 'c.id', '=', 'pr.customer_id')
            ->where('pr.tenant_id', $tenantId)
            ->orderByDesc('pr.created_at');

        if ($status = trim((string) $request->query('status', ''))) {
            $query->where('pr.status', $status);
        }
        if ($request->filled('rating')) {
            $query->where('pr.rating', (int) $request->query('rating'));
        }
        if ($itemId = trim((string) $request->query('store_item_id', ''))) {
            if (Str::isUuid($itemId)) {
                $query->where('pr.store_item_id', $itemId);
            }
        }
        if ($request->boolean('verified_only')) {
            $query->where('pr.is_verified_purchase', true);
        }

        $total = (clone $query)->count();
        $rows = $query->forPage($page, $perPage)->get([
            'pr.*',
            'si.sku as item_sku',
            'si.name_override as item_name',
            'c.name as customer_name',
            'c.phone_e164 as customer_phone',
        ]);

        return ApiResponse::paginated($rows, $total, $page, $perPage);
    }

    /**
     * PATCH /api/v1/reviews/{review}
     */
    public function update(Request $request, string $review): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = ProductReview::query()->where('tenant_id', $tenantId)->where('id', $review)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Review not found.', 404);
        }

        $data = $request->validate([
            'status' => ['sometimes', 'string', Rule::in(ProductReview::STATUSES)],
            'merchant_reply' => ['sometimes', 'nullable', 'string', 'max:1500'],
        ]);

        if (array_key_exists('status', $data)) {
            $model->status = (string) $data['status'];
        }
        if (array_key_exists('merchant_reply', $data)) {
            $reply = $data['merchant_reply'] !== null ? trim((string) $data['merchant_reply']) : null;
            $model->merchant_reply = $reply !== '' ? $reply : null;
            $model->merchant_replied_at = $model->merchant_reply !== null ? now() : null;
        }
        $model->save();

        $this->recalculateItemRating($tenantId, (string) $model->store_item_id);

        return ApiResponse::ok($model);
    }

    /**
     * DELETE /api/v1/reviews/{review}
     */
    public function destroy(Request $request, string $review): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $model = ProductReview::query()->where('tenant_id', $tenantId)->where('id', $review)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Review not found.', 404);
        }

        $itemId = (string) $model->store_item_id;
        $model->delete();
        $this->recalculateItemRating($tenantId, $itemId);

        return ApiResponse::ok(['deleted' => true, 'id' => $review]);
    }

    /**
     * GET /api/v1/reviews/delivery
     * Order & Delivery Ratings submitted from Online Storefront & User App (customer_feedback).
     */
    public function deliveryIndex(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        if (! Schema::hasTable('customer_feedback')) {
            return ApiResponse::paginated([], 0, 1, 25);
        }

        $page = max(1, (int) $request->query('page', 1));
        $perPage = max(1, min(100, (int) $request->query('per_page', 25)));
        $hasOrderId = Schema::hasColumn('customer_feedback', 'order_id');
        $hasTags = Schema::hasColumn('customer_feedback', 'tags');
        $hasDeliveryRating = Schema::hasColumn('customer_feedback', 'delivery_rating');
        $hasReply = Schema::hasColumn('customer_feedback', 'merchant_reply');
        $hasRepliedAt = Schema::hasColumn('customer_feedback', 'merchant_replied_at');
        $hasUpdatedAt = Schema::hasColumn('customer_feedback', 'updated_at');

        $query = DB::table('customer_feedback as cf')
            ->leftJoin('customers as c', 'c.id', '=', 'cf.customer_id')
            ->where('cf.tenant_id', $tenantId)
            ->orderByDesc('cf.created_at');

        if ($hasOrderId) {
            $query->leftJoin('orders as o', 'o.id', '=', 'cf.order_id')
                ->leftJoin('stores as st', 'st.id', '=', 'o.store_id');
        }

        if ($request->filled('rating')) {
            $star = (int) $request->query('rating');
            $query->where(function ($q) use ($star, $hasDeliveryRating): void {
                $q->where('cf.rating', $star);
                if ($hasDeliveryRating) {
                    $q->orWhere('cf.delivery_rating', $star);
                }
            });
        }

        if ($search = trim((string) $request->query('q', ''))) {
            $like = '%'.strtolower($search).'%';
            $query->where(function ($q) use ($like, $hasOrderId): void {
                $q->whereRaw('LOWER(COALESCE(cf.comment, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(c.name, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(c.phone_e164, \'\')) LIKE ?', [$like]);
                if ($hasOrderId) {
                    $q->orWhereRaw('LOWER(COALESCE(o.number, \'\')) LIKE ?', [$like])
                        ->orWhereRaw('LOWER(COALESCE(o.delivery_staff_name, \'\')) LIKE ?', [$like]);
                }
            });
        }

        $total = (clone $query)->count();
        $select = [
            'cf.id',
            'cf.customer_id',
            'cf.rating',
            'cf.comment',
            'cf.created_at',
            'c.name as customer_name',
            'c.phone_e164 as customer_phone',
        ];
        if ($hasOrderId) {
            $select[] = 'cf.order_id';
            $select[] = 'o.number as order_number';
            $select[] = 'o.total_paise as order_total_paise';
            $select[] = 'o.status as order_status';
            $select[] = 'o.fulfillment as order_fulfillment';
            $select[] = 'o.delivery_staff_name as driver_name';
            $select[] = 'o.delivered_at';
            $select[] = 'st.name as store_name';
        }
        if ($hasTags) {
            $select[] = 'cf.tags';
        }
        if ($hasDeliveryRating) {
            $select[] = 'cf.delivery_rating';
        }
        if ($hasReply) {
            $select[] = 'cf.merchant_reply';
        }
        if ($hasRepliedAt) {
            $select[] = 'cf.merchant_replied_at';
        }
        if ($hasUpdatedAt) {
            $select[] = 'cf.updated_at';
        }

        $rows = $query->forPage($page, $perPage)->get($select)->map(static function (object $r): array {
            $rawTags = property_exists($r, 'tags') ? $r->tags : null;
            $tags = [];
            if (is_string($rawTags) && $rawTags !== '') {
                $decoded = json_decode($rawTags, true);
                if (is_array($decoded)) {
                    $tags = array_values(array_filter(array_map('strval', $decoded), static fn (string $v): bool => trim($v) !== ''));
                }
            } elseif (is_array($rawTags)) {
                $tags = array_values(array_filter(array_map('strval', $rawTags), static fn (string $v): bool => trim($v) !== ''));
            }

            return [
                'id' => (string) $r->id,
                'order_id' => property_exists($r, 'order_id') && $r->order_id ? (string) $r->order_id : null,
                'order_number' => property_exists($r, 'order_number') ? $r->order_number : null,
                'order_total_paise' => property_exists($r, 'order_total_paise') && $r->order_total_paise !== null ? (int) $r->order_total_paise : null,
                'order_status' => property_exists($r, 'order_status') ? $r->order_status : null,
                'store_name' => property_exists($r, 'store_name') ? $r->store_name : null,
                'customer_id' => $r->customer_id ? (string) $r->customer_id : null,
                'customer_name' => $r->customer_name ?? null,
                'customer_phone' => $r->customer_phone ?? null,
                'driver_name' => property_exists($r, 'driver_name') ? $r->driver_name : null,
                'rating' => (int) $r->rating,
                'delivery_rating' => property_exists($r, 'delivery_rating') && $r->delivery_rating !== null ? (int) $r->delivery_rating : null,
                'tags' => $tags,
                'comment' => $r->comment !== null ? (string) $r->comment : null,
                'merchant_reply' => property_exists($r, 'merchant_reply') && $r->merchant_reply !== null ? (string) $r->merchant_reply : null,
                'merchant_replied_at' => property_exists($r, 'merchant_replied_at') ? $r->merchant_replied_at : null,
                'created_at' => $r->created_at,
            ];
        })->values()->all();

        return ApiResponse::paginated($rows, $total, $page, $perPage);
    }

    /**
     * PATCH /api/v1/reviews/delivery/{feedback}
     */
    public function deliveryUpdate(Request $request, string $feedback): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        if (! Schema::hasTable('customer_feedback') || ! Str::isUuid($feedback)) {
            return ApiResponse::error('resource.not_found', 'Delivery rating not found.', 404);
        }

        $row = DB::table('customer_feedback')->where('tenant_id', $tenantId)->where('id', $feedback)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Delivery rating not found.', 404);
        }

        $data = $request->validate([
            'merchant_reply' => ['nullable', 'string', 'max:1500'],
        ]);

        $reply = isset($data['merchant_reply']) && trim((string) $data['merchant_reply']) !== ''
            ? trim((string) $data['merchant_reply'])
            : null;
        $repliedAt = $reply !== null ? now() : null;

        $update = [];
        if (Schema::hasColumn('customer_feedback', 'merchant_reply')) {
            $update['merchant_reply'] = $reply;
        }
        if (Schema::hasColumn('customer_feedback', 'merchant_replied_at')) {
            $update['merchant_replied_at'] = $repliedAt;
        }
        if (Schema::hasColumn('customer_feedback', 'updated_at')) {
            $update['updated_at'] = now();
        }
        if ($update !== []) {
            DB::table('customer_feedback')->where('id', $feedback)->update($update);
        }

        return ApiResponse::ok([
            'id' => $feedback,
            'merchant_reply' => $reply,
            'merchant_replied_at' => $repliedAt?->toIso8601String(),
        ]);
    }

    /**
     * DELETE /api/v1/reviews/delivery/{feedback}
     */
    public function deliveryDestroy(Request $request, string $feedback): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        if (! Schema::hasTable('customer_feedback') || ! Str::isUuid($feedback)) {
            return ApiResponse::error('resource.not_found', 'Delivery rating not found.', 404);
        }

        $deleted = DB::table('customer_feedback')->where('tenant_id', $tenantId)->where('id', $feedback)->delete();
        if ($deleted === 0) {
            return ApiResponse::error('resource.not_found', 'Delivery rating not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true, 'id' => $feedback]);
    }

    private function recalculateItemRating(string $tenantId, string $storeItemId): void
    {
        if (! Schema::hasColumn('store_items', 'avg_rating') || ! Schema::hasColumn('store_items', 'review_count')) {
            return;
        }

        $agg = DB::table('product_reviews')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $storeItemId)
            ->where('status', 'published')
            ->selectRaw('COUNT(*) as cnt, COALESCE(AVG(rating), 0) as avg_r')
            ->first();

        DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('id', $storeItemId)
            ->update([
                'avg_rating' => round((float) ($agg->avg_r ?? 0), 2),
                'review_count' => (int) ($agg->cnt ?? 0),
                'updated_at' => now(),
            ]);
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
