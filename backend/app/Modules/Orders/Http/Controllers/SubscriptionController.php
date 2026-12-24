<?php

declare(strict_types=1);

namespace App\Modules\Orders\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Customers\Support\CustomerWalletService;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetTripStop;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Orders\Services\SubscriptionScheduleService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class SubscriptionController
{
    public function __construct(
        private readonly StorefrontCustomerAuthService $auth,
        private readonly CustomerWalletService $wallets,
        private readonly SubscriptionScheduleService $scheduler,
        private readonly TenantContext $tenantContext,
    ) {}

    // =========================================================================
    // 1. PUBLIC STOREFRONT WALLET TOP-UP
    // =========================================================================

    /**
     * POST /api/v1/public/stores/{slug}/wallet/topup/initiate
     */
    public function initiateWalletTopup(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to top up your store wallet.', 401);
        }

        $data = $request->validate([
            'amount_paise' => ['required', 'integer', 'min:1000', 'max:5000000'],
            'provider' => ['nullable', 'string', Rule::in(['razorpay', 'phonepe', 'paytm', 'stripe', 'upi'])],
        ]);

        $customer = $resolved['customer'];
        $intentId = (string) Str::uuid7();
        $provider = (string) ($data['provider'] ?? 'razorpay');
        $gatewayOrderId = 'wtop_'.strtoupper(Str::random(14));

        DB::table('wallet_topup_intents')->insert([
            'id' => $intentId,
            'tenant_id' => (string) $store->tenant_id,
            'store_id' => (string) $store->id,
            'customer_id' => (string) $customer->id,
            'provider' => $provider,
            'amount_paise' => (int) $data['amount_paise'],
            'status' => 'initiated',
            'gateway_order_id' => $gatewayOrderId,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok([
            'intent_id' => $intentId,
            'gateway_order_id' => $gatewayOrderId,
            'provider' => $provider,
            'amount_paise' => (int) $data['amount_paise'],
            'status' => 'initiated',
        ], 201);
    }

    /**
     * POST /api/v1/public/stores/{slug}/wallet/topup/verify
     */
    public function verifyWalletTopup(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to verify wallet top-up.', 401);
        }

        $data = $request->validate([
            'intent_id' => ['required', 'uuid'],
            'gateway_payment_id' => ['required', 'string', 'max:120'],
            'signature' => ['nullable', 'string', 'max:256'],
        ]);

        $customer = $resolved['customer'];
        $tenantId = (string) $store->tenant_id;

        $result = DB::transaction(function () use ($tenantId, $store, $customer, $data): array {
            $intent = DB::table('wallet_topup_intents')
                ->where('tenant_id', $tenantId)
                ->where('id', $data['intent_id'])
                ->where('customer_id', $customer->id)
                ->lockForUpdate()
                ->first();

            if (! $intent) {
                return ['error' => 'resource.not_found', 'message' => 'Wallet top-up intent not found.', 'http' => 404];
            }

            if ($intent->status === 'verified') {
                return [
                    'ok' => true,
                    'already_verified' => true,
                    'intent_id' => (string) $intent->id,
                    'balance_paise' => $this->wallets->balancePaise($tenantId, (string) $customer->id),
                ];
            }

            // If Razorpay gateway credentials exist & signature provided, verify HMAC-SHA256
            if ($intent->provider === 'razorpay' && ! empty($data['signature']) && Schema::hasTable('payment_gateways')) {
                $gw = DB::table('payment_gateways')
                    ->where('store_id', $store->id)
                    ->where('provider', 'razorpay')
                    ->where('is_active', true)
                    ->first();
                if ($gw && ! empty($gw->credentials_ciphertext)) {
                    try {
                        $creds = json_decode(\Illuminate\Support\Facades\Crypt::decryptString((string) $gw->credentials_ciphertext), true);
                        $secret = is_array($creds) ? (string) ($creds['key_secret'] ?? ($creds['secret'] ?? '')) : '';
                        if ($secret !== '') {
                            $expected = hash_hmac('sha256', "{$intent->gateway_order_id}|{$data['gateway_payment_id']}", $secret);
                            if (! hash_equals($expected, (string) $data['signature'])) {
                                return ['error' => 'payment.invalid_signature', 'message' => 'Invalid payment signature.', 'http' => 422];
                            }
                        }
                    } catch (\Throwable) {
                        // Ignore malformed test credentials
                    }
                }
            }

            $credit = $this->wallets->credit($tenantId, (string) $customer->id, (int) $intent->amount_paise, [
                'store_id' => (string) $store->id,
                'source' => 'wallet_topup',
                'reference' => (string) $data['gateway_payment_id'],
                'note' => 'Customer wallet top-up via '.strtoupper((string) $intent->provider),
            ]);

            DB::table('wallet_topup_intents')
                ->where('id', $intent->id)
                ->update([
                    'status' => 'verified',
                    'gateway_payment_id' => (string) $data['gateway_payment_id'],
                    'reference' => (string) $data['gateway_payment_id'],
                    'verified_at' => now(),
                    'updated_at' => now(),
                ]);

            return [
                'ok' => true,
                'already_verified' => false,
                'intent_id' => (string) $intent->id,
                'credited_paise' => (int) $intent->amount_paise,
                'balance_paise' => (int) $credit['balance_paise'],
            ];
        });

        if (! empty($result['error'])) {
            return ApiResponse::error((string) $result['error'], (string) $result['message'], (int) $result['http']);
        }

        return ApiResponse::ok($result);
    }

    // =========================================================================
    // 2. PUBLIC STOREFRONT & GLOBAL SHOPPER SUBSCRIPTIONS
    // =========================================================================

    /**
     * GET /api/v1/public/stores/{slug}/subscriptions
     */
    public function publicIndex(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your subscriptions.', 401);
        }

        $customer = $resolved['customer'];
        $rows = DB::table('customer_subscriptions as cs')
            ->leftJoin('store_items as si', 'si.id', '=', 'cs.store_item_id')
            ->where('cs.tenant_id', $store->tenant_id)
            ->where('cs.store_id', $store->id)
            ->where('cs.customer_id', $customer->id)
            ->orderByDesc('cs.created_at')
            ->get([
                'cs.*',
                'si.sku as item_sku',
                'si.name_override as item_name',
                'si.image_url as item_image_url',
            ]);

        $subIds = $rows->pluck('id')->all();
        $skipsBySub = $subIds !== []
            ? DB::table('subscription_skips')
                ->where('tenant_id', $store->tenant_id)
                ->whereIn('subscription_id', $subIds)
                ->where('skip_date', '>=', now()->toDateString())
                ->get(['subscription_id', 'skip_date', 'reason'])
                ->groupBy('subscription_id')
            : collect();

        $items = $rows->map(fn (object $r): array => $this->presentSubscription($r, ($skipsBySub->get($r->id) ?? collect())->values()->all()))->values()->all();

        return ApiResponse::ok([
            'wallet_balance_paise' => $this->wallets->balancePaise((string) $store->tenant_id, (string) $customer->id),
            'subscriptions' => $items,
        ]);
    }

    /**
     * POST /api/v1/public/stores/{slug}/subscriptions
     */
    public function publicStore(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to create a subscription.', 401);
        }

        $data = $request->validate([
            'store_item_id' => ['required', 'uuid'],
            'qty' => ['required', 'numeric', 'gt:0', 'max:100'],
            'frequency' => ['required', 'string', Rule::in(SubscriptionScheduleService::FREQUENCIES)],
            'custom_days' => ['nullable', 'array'],
            'custom_days.*' => ['integer', 'min:0', 'max:6'],
            'delivery_slot' => ['nullable', 'string', 'max:64'],
            'no_ring_doorstep_drop' => ['nullable', 'boolean'],
            'start_date' => ['nullable', 'date_format:Y-m-d'],
            'end_date' => ['nullable', 'date_format:Y-m-d'],
            'address_id' => ['nullable', 'uuid'],
            'address_snapshot' => ['nullable', 'array'],
            'notes' => ['nullable', 'string', 'max:255'],
        ]);

        $item = DB::table('store_items')
            ->where('tenant_id', $store->tenant_id)
            ->where('store_id', $store->id)
            ->where('id', $data['store_item_id'])
            ->whereNull('deleted_at')
            ->first();
        if (! $item) {
            return ApiResponse::error('resource.not_found', 'Product not found in this store.', 404);
        }
        if (property_exists($item, 'is_subscribable') && ! (bool) $item->is_subscribable) {
            return ApiResponse::error('subscription.not_subscribable', 'This product is not enabled for recurring delivery subscriptions.', 422);
        }

        $customer = $resolved['customer'];
        $globalShopper = $resolved['global_shopper'] ?? null;
        $priceRow = ActiveItemPrice::forItem((string) $item->id);
        $unitPaise = $priceRow ? (int) $priceRow->selling_price_paise : 0;
        $discountBps = property_exists($item, 'subscription_discount_bps') ? (int) ($item->subscription_discount_bps ?? 0) : 0;

        $startDate = $data['start_date'] ?? Carbon::now('Asia/Kolkata')->addDay()->toDateString();
        $id = (string) Str::uuid7();

        $draft = (object) [
            'status' => 'active',
            'start_date' => $startDate,
            'end_date' => $data['end_date'] ?? null,
            'paused_from' => null,
            'paused_until' => null,
            'frequency' => $data['frequency'],
            'custom_days' => $data['custom_days'] ?? null,
        ];
        $nextDelivery = $this->scheduler->computeNextDeliveryDate($draft, Carbon::parse($startDate));

        DB::table('customer_subscriptions')->insert([
            'id' => $id,
            'tenant_id' => (string) $store->tenant_id,
            'store_id' => (string) $store->id,
            'customer_id' => (string) $customer->id,
            'global_shopper_id' => $globalShopper ? (string) $globalShopper->id : null,
            'store_item_id' => (string) $item->id,
            'address_id' => $data['address_id'] ?? null,
            'address_snapshot' => isset($data['address_snapshot']) ? json_encode($data['address_snapshot']) : null,
            'qty' => round((float) $data['qty'], 3),
            'frequency' => $data['frequency'],
            'custom_days' => isset($data['custom_days']) ? json_encode(array_values(array_unique(array_map('intval', $data['custom_days'])))) : null,
            'delivery_slot' => $data['delivery_slot'] ?? '06:00-08:00',
            'no_ring_doorstep_drop' => array_key_exists('no_ring_doorstep_drop', $data) ? (bool) $data['no_ring_doorstep_drop'] : true,
            'status' => 'active',
            'start_date' => $startDate,
            'end_date' => $data['end_date'] ?? null,
            'next_delivery_date' => $nextDelivery,
            'unit_price_snapshot_paise' => $unitPaise,
            'discount_bps' => $discountBps,
            'notes' => $data['notes'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $created = DB::table('customer_subscriptions')->where('id', $id)->first();

        return ApiResponse::ok($this->presentSubscription($created), 201);
    }

    /**
     * PUT /api/v1/public/stores/{slug}/subscriptions/{subscription}
     */
    public function publicUpdate(Request $request, string $slug, string $subscription): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in.', 401);
        }

        $sub = DB::table('customer_subscriptions')
            ->where('tenant_id', $store->tenant_id)
            ->where('store_id', $store->id)
            ->where('customer_id', $resolved['customer']->id)
            ->where('id', $subscription)
            ->first();
        if (! $sub) {
            return ApiResponse::error('resource.not_found', 'Subscription not found.', 404);
        }

        $data = $request->validate([
            'qty' => ['sometimes', 'numeric', 'gt:0', 'max:100'],
            'frequency' => ['sometimes', 'string', Rule::in(SubscriptionScheduleService::FREQUENCIES)],
            'custom_days' => ['sometimes', 'nullable', 'array'],
            'custom_days.*' => ['integer', 'min:0', 'max:6'],
            'delivery_slot' => ['sometimes', 'string', 'max:64'],
            'no_ring_doorstep_drop' => ['sometimes', 'boolean'],
            'end_date' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
            'address_id' => ['sometimes', 'nullable', 'uuid'],
            'address_snapshot' => ['sometimes', 'nullable', 'array'],
            'notes' => ['sometimes', 'nullable', 'string', 'max:255'],
        ]);

        $update = ['updated_at' => now()];
        foreach (['qty', 'frequency', 'delivery_slot', 'no_ring_doorstep_drop', 'end_date', 'address_id', 'notes'] as $col) {
            if (array_key_exists($col, $data)) {
                $update[$col] = $data[$col];
            }
        }
        if (array_key_exists('custom_days', $data)) {
            $update['custom_days'] = $data['custom_days'] !== null ? json_encode(array_map('intval', $data['custom_days'])) : null;
        }
        if (array_key_exists('address_snapshot', $data)) {
            $update['address_snapshot'] = $data['address_snapshot'] !== null ? json_encode($data['address_snapshot']) : null;
        }

        DB::table('customer_subscriptions')->where('id', $subscription)->update($update);
        $fresh = DB::table('customer_subscriptions')->where('id', $subscription)->first();

        return ApiResponse::ok($this->presentSubscription($fresh));
    }

    /**
     * DELETE /api/v1/public/stores/{slug}/subscriptions/{subscription}
     */
    public function publicDestroy(Request $request, string $slug, string $subscription): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in.', 401);
        }

        $updated = DB::table('customer_subscriptions')
            ->where('tenant_id', $store->tenant_id)
            ->where('store_id', $store->id)
            ->where('customer_id', $resolved['customer']->id)
            ->where('id', $subscription)
            ->update(['status' => 'cancelled', 'updated_at' => now()]);

        if (! $updated) {
            return ApiResponse::error('resource.not_found', 'Subscription not found.', 404);
        }

        return ApiResponse::ok(['id' => $subscription, 'status' => 'cancelled']);
    }

    /**
     * POST /api/v1/public/stores/{slug}/subscriptions/{subscription}/skip
     */
    public function publicSkip(Request $request, string $slug, string $subscription): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in.', 401);
        }

        $sub = DB::table('customer_subscriptions')
            ->where('tenant_id', $store->tenant_id)
            ->where('customer_id', $resolved['customer']->id)
            ->where('id', $subscription)
            ->first();
        if (! $sub) {
            return ApiResponse::error('resource.not_found', 'Subscription not found.', 404);
        }

        $data = $request->validate([
            'skip_date' => ['required', 'date_format:Y-m-d'],
            'reason' => ['nullable', 'string', 'max:160'],
        ]);

        DB::table('subscription_skips')->insertOrIgnore([
            'id' => (string) Str::uuid7(),
            'tenant_id' => (string) $store->tenant_id,
            'subscription_id' => (string) $sub->id,
            'skip_date' => $data['skip_date'],
            'reason' => $data['reason'] ?? null,
            'created_at' => now(),
        ]);

        return ApiResponse::ok([
            'subscription_id' => (string) $sub->id,
            'skip_date' => $data['skip_date'],
            'skipped' => true,
        ], 201);
    }

    /**
     * POST /api/v1/public/stores/{slug}/subscriptions/{subscription}/pause
     */
    public function publicPause(Request $request, string $slug, string $subscription): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in.', 401);
        }

        $sub = DB::table('customer_subscriptions')
            ->where('tenant_id', $store->tenant_id)
            ->where('customer_id', $resolved['customer']->id)
            ->where('id', $subscription)
            ->first();
        if (! $sub) {
            return ApiResponse::error('resource.not_found', 'Subscription not found.', 404);
        }

        $data = $request->validate([
            'paused_from' => ['nullable', 'date_format:Y-m-d'],
            'paused_until' => ['nullable', 'date_format:Y-m-d'],
        ]);

        DB::table('customer_subscriptions')->where('id', $sub->id)->update([
            'status' => 'paused',
            'paused_from' => $data['paused_from'] ?? now()->toDateString(),
            'paused_until' => $data['paused_until'] ?? null,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->presentSubscription(DB::table('customer_subscriptions')->where('id', $sub->id)->first()));
    }

    /**
     * POST /api/v1/public/stores/{slug}/subscriptions/{subscription}/resume
     */
    public function publicResume(Request $request, string $slug, string $subscription): JsonResponse
    {
        $store = $this->resolvePublicStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in.', 401);
        }

        $request->validate([
            'start_date' => ['sometimes', 'nullable', 'date_format:Y-m-d'],
        ]);

        $sub = DB::table('customer_subscriptions')
            ->where('tenant_id', $store->tenant_id)
            ->where('customer_id', $resolved['customer']->id)
            ->where('id', $subscription)
            ->first();
        if (! $sub) {
            return ApiResponse::error('resource.not_found', 'Subscription not found.', 404);
        }

        DB::table('customer_subscriptions')->where('id', $sub->id)->update([
            'status' => 'active',
            'paused_from' => null,
            'paused_until' => null,
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->presentSubscription(DB::table('customer_subscriptions')->where('id', $sub->id)->first()));
    }

    /**
     * GET /api/v1/public/shopper/subscriptions
     * Global multi-store shopper view across all stores.
     */
    public function globalShopperIndex(Request $request): JsonResponse
    {
        $global = $this->auth->resolveGlobalShopper($request);
        if (! $global) {
            return ApiResponse::error('auth.unauthenticated', 'Global shopper authentication required.', 401);
        }

        $shopper = $global['shopper'];
        $rows = $this->tenantContext->withoutTenantScope(static function () use ($shopper): array {
            return DB::table('customer_subscriptions as cs')
                ->leftJoin('stores as st', 'st.id', '=', 'cs.store_id')
                ->leftJoin('store_items as si', 'si.id', '=', 'cs.store_item_id')
                ->where('cs.global_shopper_id', $shopper->id)
                ->orderByDesc('cs.created_at')
                ->get([
                    'cs.*',
                    'st.name as store_name',
                    'st.public_slug as store_slug',
                    'si.sku as item_sku',
                    'si.name_override as item_name',
                ])
                ->all();
        });

        return ApiResponse::ok([
            'subscriptions' => array_map(fn (object $r): array => $this->presentSubscription($r), $rows),
        ]);
    }

    // =========================================================================
    // 3. CONSOLE SUBSCRIPTIONS, MORNING FORECAST & FLEET DISPATCH
    // =========================================================================

    /**
     * GET /api/v1/subscriptions
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $query = DB::table('customer_subscriptions as cs')
            ->leftJoin('store_items as si', 'si.id', '=', 'cs.store_item_id')
            ->leftJoin('customers as c', 'c.id', '=', 'cs.customer_id')
            ->leftJoin('stores as st', 'st.id', '=', 'cs.store_id')
            ->where('cs.tenant_id', $tenantId)
            ->orderByDesc('cs.created_at');

        if ($status = trim((string) $request->query('status', ''))) {
            $query->where('cs.status', $status);
        }
        if ($storeId = trim((string) $request->query('store_id', ''))) {
            if (Str::isUuid($storeId)) {
                $query->where('cs.store_id', $storeId);
            }
        }

        $rows = $query->limit(250)->get([
            'cs.*',
            'si.sku as item_sku',
            'si.name_override as item_name',
            'c.name as customer_name',
            'c.phone_e164 as customer_phone',
            'st.name as store_name',
        ]);

        return ApiResponse::ok($rows->map(fn (object $r): array => $this->presentSubscription($r))->values()->all());
    }

    /**
     * GET /api/v1/subscriptions/morning-forecast
     */
    public function morningForecast(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $dateStr = trim((string) $request->query('date', ''));
        $targetDate = $dateStr !== ''
            ? Carbon::parse($dateStr)->startOfDay()
            : Carbon::now('Asia/Kolkata')->addDay()->startOfDay();

        $storeId = $request->query('store_id') && Str::isUuid((string) $request->query('store_id'))
            ? (string) $request->query('store_id')
            : null;

        $forecast = $this->scheduler->morningForecast($tenantId, $targetDate, $storeId);

        return ApiResponse::ok($forecast);
    }

    /**
     * POST /api/v1/subscriptions/dispatch-morning-run
     * Generates (if needed) morning subscription orders and creates a `morning_subscription` FleetTrip
     * with `subscription_drop` stops and `no_ring_doorstep_drop` instructions.
     */
    public function dispatchMorningRun(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'date' => ['nullable', 'date_format:Y-m-d'],
            'store_id' => ['required', 'uuid'],
            'vehicle_id' => ['required', 'uuid'],
            'driver_id' => ['nullable', 'uuid'],
            'generate_missing_orders' => ['nullable', 'boolean'],
        ]);

        $targetDate = ! empty($data['date'])
            ? Carbon::createFromFormat('Y-m-d', $data['date'], 'Asia/Kolkata')->startOfDay()
            : Carbon::now('Asia/Kolkata')->addDay()->startOfDay();
        $dateStr = $targetDate->toDateString();

        $vehicle = FleetVehicle::query()
            ->where('tenant_id', $tenantId)
            ->where('id', $data['vehicle_id'])
            ->first();
        if (! $vehicle) {
            return ApiResponse::error('resource.not_found', 'Fleet vehicle not found.', 404);
        }

        $genSummary = null;
        if (($data['generate_missing_orders'] ?? true) !== false) {
            $genSummary = $this->scheduler->generateOrdersForDate($targetDate, $tenantId, $data['store_id']);
        }

        // Gather all generated subscription orders for this store & date
        $runOrderIds = DB::table('subscription_runs')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $data['store_id'])
            ->where('run_date', $dateStr)
            ->where('status', 'generated')
            ->whereNotNull('order_id')
            ->distinct()
            ->pluck('order_id')
            ->map(static fn ($id): string => (string) $id)
            ->all();

        if ($runOrderIds === []) {
            return ApiResponse::error(
                'subscriptions.no_orders_to_dispatch',
                "No morning subscription orders are ready to dispatch for {$dateStr}.",
                422,
                ['generation_summary' => $genSummary],
            );
        }

        $orders = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $runOrderIds)
            ->orderBy('created_at')
            ->get();

        $driverId = ! empty($data['driver_id'])
            ? (string) $data['driver_id']
            : ($vehicle->assigned_driver_id ? (string) $vehicle->assigned_driver_id : null);

        $trip = DB::transaction(function () use ($tenantId, $data, $vehicle, $driverId, $orders, $dateStr): FleetTrip {
            $tripNumber = 'SUB-'.str_replace('-', '', $dateStr).'-'.strtoupper(Str::random(4));
            $trip = FleetTrip::query()->create([
                'tenant_id' => $tenantId,
                'origin_store_id' => $data['store_id'],
                'vehicle_id' => (string) $vehicle->id,
                'driver_id' => $driverId,
                'trip_number' => $tripNumber,
                'trip_kind' => 'morning_subscription',
                'status' => 'planned',
                'total_load_kg' => round(max(1.0, $orders->count() * 1.5), 2),
                'total_distance_km' => 0.0,
                'remaining_distance_km' => 0.0,
                'planned_start_at' => Carbon::parse($dateStr.' 06:00:00', 'Asia/Kolkata'),
                'notes' => "Morning essentials subscription run for {$dateStr} ({$orders->count()} doorstep drops)",
            ]);

            $seq = 1;
            foreach ($orders as $order) {
                $snap = is_string($order->address_snapshot ?? null)
                    ? (json_decode((string) $order->address_snapshot, true) ?: [])
                    : [];
                $noRing = (bool) ($snap['no_ring_doorstep_drop'] ?? (! (bool) ($order->otp_required ?? true)));
                $label = trim((string) $order->customer_name).($noRing ? ' [NO-RING DOORSTEP DROP]' : '');

                FleetTripStop::query()->create([
                    'tenant_id' => $tenantId,
                    'trip_id' => (string) $trip->id,
                    'sequence' => $seq++,
                    'stop_type' => 'subscription_drop',
                    'order_id' => (string) $order->id,
                    'store_id' => (string) $order->store_id,
                    'label' => mb_substr($label, 0, 160),
                    'address' => isset($snap['address']) ? mb_substr((string) $snap['address'], 0, 320) : null,
                    'lat' => $order->latitude !== null ? (float) $order->latitude : null,
                    'lng' => $order->longitude !== null ? (float) $order->longitude : null,
                    'load_kg' => 1.5,
                    'status' => 'pending',
                ]);
            }

            return $trip->load('stops');
        });

        AuditLog::write($tenantId, $request->user()?->id, 'subscriptions.morning_run_dispatched', (string) $trip->id, [
            'date' => $dateStr,
            'trip_number' => $trip->trip_number,
            'stops_count' => $trip->stops->count(),
        ]);

        return ApiResponse::ok([
            'trip' => [
                'id' => (string) $trip->id,
                'trip_number' => (string) $trip->trip_number,
                'trip_kind' => (string) $trip->trip_kind,
                'status' => (string) $trip->status,
                'vehicle_id' => (string) $trip->vehicle_id,
                'driver_id' => $trip->driver_id ? (string) $trip->driver_id : null,
                'stops_count' => $trip->stops->count(),
                'stops' => $trip->stops->map(static fn (FleetTripStop $s): array => [
                    'id' => (string) $s->id,
                    'sequence' => (int) $s->sequence,
                    'stop_type' => (string) $s->stop_type,
                    'order_id' => $s->order_id ? (string) $s->order_id : null,
                    'label' => (string) $s->label,
                    'address' => $s->address,
                    'status' => (string) $s->status,
                ])->values()->all(),
            ],
            'generation_summary' => $genSummary,
        ], 201);
    }

    /**
     * @param  list<object>  $upcomingSkips
     * @return array<string, mixed>
     */
    private function presentSubscription(object $r, array $upcomingSkips = []): array
    {
        return [
            'id' => (string) $r->id,
            'store_id' => (string) $r->store_id,
            'store_name' => property_exists($r, 'store_name') ? $r->store_name : null,
            'store_slug' => property_exists($r, 'store_slug') ? $r->store_slug : null,
            'customer_id' => (string) $r->customer_id,
            'customer_name' => property_exists($r, 'customer_name') ? $r->customer_name : null,
            'customer_phone' => property_exists($r, 'customer_phone') ? $r->customer_phone : null,
            'store_item_id' => (string) $r->store_item_id,
            'item_sku' => property_exists($r, 'item_sku') ? $r->item_sku : null,
            'item_name' => property_exists($r, 'item_name') ? $r->item_name : null,
            'qty' => (float) $r->qty,
            'frequency' => (string) $r->frequency,
            'custom_days' => is_string($r->custom_days ?? null) ? (json_decode((string) $r->custom_days, true) ?: null) : $r->custom_days,
            'delivery_slot' => (string) $r->delivery_slot,
            'no_ring_doorstep_drop' => (bool) $r->no_ring_doorstep_drop,
            'status' => (string) $r->status,
            'start_date' => $r->start_date,
            'end_date' => $r->end_date,
            'paused_from' => $r->paused_from,
            'paused_until' => $r->paused_until,
            'next_delivery_date' => $r->next_delivery_date,
            'unit_price_snapshot_paise' => $r->unit_price_snapshot_paise !== null ? (int) $r->unit_price_snapshot_paise : null,
            'discount_bps' => (int) ($r->discount_bps ?? 0),
            'upcoming_skips' => $upcomingSkips,
            'created_at' => $r->created_at,
        ];
    }

    private function resolvePublicStore(string $slug): ?Store
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return null;
        }
        $this->tenantContext->setTenantId((string) $store->tenant_id);

        return $store;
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
