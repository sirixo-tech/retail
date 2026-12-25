<?php

namespace App\Modules\Customers\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Customers\Models\CustomerAddress;
use App\Modules\Customers\Services\CustomerAccountDeletionService;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Customers\Support\OrderFeedbackResolver;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Orders\Actions\StorefrontCartQuoteAction;
use App\Modules\Orders\Support\OnlineReturnPolicyService;
use App\Modules\Pos\Support\DriverTelemetryResolver;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class StorefrontCustomerController extends Controller
{
    public function __construct(
        private StorefrontCustomerAuthService $auth,
        private StorefrontCartQuoteAction $quoter,
        private LoyaltyProgramService $loyalty,
        private OnlineReturnPolicyService $returnPolicy,
        private CustomerAccountDeletionService $deletionService,
    ) {}

    public function me(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your account.', 401);
        }

        $customer = $resolved['customer'];
        $tenantId = (string) $store->tenant_id;

        return ApiResponse::ok([
            'customer' => $this->auth->sanitizeCustomer($customer),
            'addresses' => $this->auth->listAddresses($tenantId, (string) $customer->id),
            'loyalty' => $this->loyalty->customerLoyaltyProfile($tenantId, $customer, $store),
            'returns_policy' => $this->returnPolicy->forStore($store),
        ]);
    }

    public function loyaltyDetails(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your loyalty rewards.', 401);
        }

        $customer = $resolved['customer'];
        $tenantId = (string) $store->tenant_id;
        $profile = $this->loyalty->customerLoyaltyProfile($tenantId, $customer, $store, 50);

        return ApiResponse::ok($profile);
    }

    public function joinLoyalty(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to join the rewards program.', 401);
        }

        $effective = $this->loyalty->effectiveOnlineProgram($store);
        if (empty($effective['enabled']) || empty($effective['onlineEnabled'])) {
            return ApiResponse::error('loyalty.disabled', 'Loyalty rewards program is currently disabled for this store.', 422);
        }

        $customer = $resolved['customer'];
        $enrolled = $this->loyalty->enrollCustomer((string) $store->tenant_id, (string) $customer->id, $store, 'online');

        return ApiResponse::ok($enrolled);
    }

    public function updateProfile(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to update your profile.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['nullable', 'email', 'max:160'],
            'phone' => ['nullable', 'string', 'max:24'],
            'phone_otp' => ['nullable', 'string', 'max:12'],
            'otp' => ['nullable', 'string', 'max:12'],
            'gstin' => ['nullable', 'string', 'max:20'],
        ]);

        $customer = $resolved['customer'];
        $updates = [
            'name' => trim($data['name']),
            'email' => isset($data['email']) && trim((string) $data['email']) !== ''
                ? strtolower(trim((string) $data['email']))
                : null,
            'updated_at' => now(),
        ];

        if (array_key_exists('gstin', $data) && Schema::hasColumn('customers', 'gstin')) {
            $gst = strtoupper(trim((string) ($data['gstin'] ?? '')));
            if ($gst !== '' && ! preg_match('/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/', $gst)) {
                return ApiResponse::error('validation.failed', 'Please enter a valid 15-character GSTIN.', 422);
            }
            $updates['gstin'] = $gst !== '' ? $gst : null;
        }

        $phoneVerifiedThisRequest = false;
        if (! empty($data['phone'])) {
            $ten = $this->auth->normalizePhone10($data['phone']);
            if (strlen($ten) !== 10) {
                return ApiResponse::error('validation.failed', 'Please enter a valid 10-digit mobile number.', 422);
            }
            $currentTen = $this->auth->normalizePhone10((string) ($customer->phone_e164 ?? ''));
            if ($ten !== $currentTen) {
                // SEC-08 / FLOW-28: Changing phone number requires fresh OTP verification before updating or linking guest orders
                $otpCode = trim((string) ($data['phone_otp'] ?? $data['otp'] ?? ''));
                if ($otpCode === '') {
                    return ApiResponse::error(
                        'auth.otp_required',
                        'A fresh OTP sent to the new mobile number is required to change your phone number.',
                        422,
                    );
                }
                // HIGH-07 (B-HIGH-14): Verify OTP against customer_otps (where storefront OTPs are stored)
                // inside an atomic transaction with lockForUpdate to prevent OTP replay.
                $otpVerifyError = DB::transaction(function () use ($store, $ten, $otpCode): ?string {
                    $otpRow = DB::table('customer_otps')
                        ->where('store_id', $store->id)
                        ->whereIn('phone', [$ten, '+91'.$ten, '91'.$ten])
                        ->whereNull('verified_at')
                        ->where('expires_at', '>', now())
                        ->orderByDesc('created_at')
                        ->lockForUpdate()
                        ->first();
                    if (! $otpRow || (int) ($otpRow->attempts ?? 0) >= 5) {
                        return 'expired';
                    }
                    $expectedHash = hash_hmac('sha256', $otpCode, (string) config('app.key'));
                    if (! hash_equals((string) $otpRow->code_hash, $expectedHash)) {
                        DB::table('customer_otps')->where('id', $otpRow->id)->increment('attempts');

                        return 'invalid';
                    }
                    $consumed = DB::table('customer_otps')
                        ->where('id', $otpRow->id)
                        ->whereNull('verified_at')
                        ->update(['verified_at' => now()]);
                    if ($consumed !== 1) {
                        return 'expired';
                    }

                    return null;
                });

                if ($otpVerifyError === 'expired') {
                    return ApiResponse::error('auth.invalid_code', 'That verification code is invalid or has expired.', 422);
                }
                if ($otpVerifyError === 'invalid') {
                    return ApiResponse::error('auth.invalid_code', 'That verification code is invalid.', 422);
                }
                $phoneVerifiedThisRequest = true;

                $conflict = DB::table('customers')
                    ->where('tenant_id', $store->tenant_id)
                    ->whereNull('deleted_at')
                    ->where('id', '!=', $customer->id)
                    ->where(function ($q) use ($ten): void {
                        $q->where('phone_e164', $ten)
                            ->orWhere('phone_e164', '+91'.$ten)
                            ->orWhere('phone_e164', '91'.$ten);
                    })
                    ->exists();
                if ($conflict) {
                    return ApiResponse::error('conflict.phone_in_use', 'This mobile number is already registered with another account.', 409);
                }
                $updates['phone_e164'] = $ten;
            }
        }

        DB::table('customers')->where('id', $customer->id)->update($updates);
        $fresh = DB::table('customers')->where('id', $customer->id)->first();
        if ($phoneVerifiedThisRequest && $fresh && ! empty($fresh->phone_e164)) {
            $this->auth->linkGuestOrdersToCustomer((string) $store->tenant_id, $fresh);
        }

        return ApiResponse::ok([
            'customer' => $this->auth->sanitizeCustomer($fresh),
        ]);
    }

    public function logout(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $all = (bool) $request->boolean('all', false);
        $this->auth->revoke($request, $all, $store);

        return ApiResponse::ok(['logged_out' => true])
            ->withoutCookie(StorefrontCustomerAuthService::COOKIE_NAME);
    }

    public function getDeletionRequest(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view account deletion status.', 401);
        }

        $customer = $resolved['customer'];
        $tenantId = (string) $store->tenant_id;

        return ApiResponse::ok([
            'request' => $this->deletionService->getLatestRequest($tenantId, (string) $customer->id),
            'blockers' => $this->deletionService->evaluateBlockers($tenantId, $customer),
        ]);
    }

    public function submitDeletionRequest(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to request account deletion.', 401);
        }

        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:1000'],
            'requested_via' => ['nullable', 'in:storefront_account,user_app'],
        ]);

        $requestedVia = (string) ($data['requested_via'] ?? 'storefront_account');
        $res = $this->deletionService->submitRequest(
            (string) $store->tenant_id,
            $resolved['customer'],
            $requestedVia,
            $data['reason'] ?? null,
        );

        return ApiResponse::ok($res, ! empty($res['already_pending']) ? 200 : 201);
    }

    public function cancelDeletionRequest(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to cancel your account deletion request.', 401);
        }

        $cancelled = $this->deletionService->cancelRequest(
            (string) $store->tenant_id,
            (string) $resolved['customer']->id,
        );
        if (! $cancelled) {
            return ApiResponse::error('resource.not_found', 'No active deletion request found to cancel.', 404);
        }

        return ApiResponse::ok([
            'request' => $cancelled,
            'cancelled' => true,
        ]);
    }

    /**
     * POST /api/v1/public/stores/{slug}/customer/push-tokens
     * Register or update a push device token for the authenticated storefront customer.
     */
    public function registerPushToken(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to register push notifications.', 401);
        }

        $data = $request->validate([
            'token' => ['required', 'string', 'min:10', 'max:512'],
            'platform' => ['required', 'string', 'in:android,ios,web'],
            'topics' => ['nullable', 'array', 'max:20'],
            'topics.*' => ['string', 'max:64'],
        ]);

        $customer = $resolved['customer'];
        $tenantId = (string) $store->tenant_id;
        $token = trim($data['token']);
        $platform = $data['platform'];
        $topics = ! empty($data['topics'])
            ? array_values(array_unique(array_map('strval', $data['topics'])))
            : ['order_updates', 'promotions'];
        $now = now();

        $recordId = app(TenantContext::class)->withoutTenantScope(function () use ($tenantId, $store, $customer, $token, $platform, $topics, $now): string {
            $hasAppType = Schema::hasColumn('push_device_tokens', 'app_type');
            $hasStoreId = Schema::hasColumn('push_device_tokens', 'store_id');
            $existing = DB::table('push_device_tokens')->where('token', $token)->first();
            $attrs = [
                'tenant_id' => $tenantId,
                'user_id' => null,
                'customer_id' => (string) $customer->id,
                'platform' => $platform,
                'topics' => json_encode($topics),
                'is_active' => true,
                'last_seen_at' => $now,
                'updated_at' => $now,
            ];
            if ($hasAppType) {
                $attrs['app_type'] = 'customer';
            }
            if ($hasStoreId) {
                $attrs['store_id'] = (string) $store->id;
            }
            if ($existing) {
                DB::table('push_device_tokens')->where('id', $existing->id)->update($attrs);

                return (string) $existing->id;
            }

            $id = (string) Str::uuid7();
            DB::table('push_device_tokens')->insert(array_merge($attrs, [
                'id' => $id,
                'token' => $token,
                'created_at' => $now,
            ]));

            return $id;
        });

        return ApiResponse::ok([
            'id' => $recordId,
            'platform' => $platform,
            'topics' => $topics,
            'is_active' => true,
        ], 201);
    }

    /**
     * DELETE /api/v1/public/stores/{slug}/customer/push-tokens
     * Deactivate a push device token belonging to the authenticated storefront customer.
     */
    public function unregisterPushToken(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to manage push notifications.', 401);
        }

        $data = $request->validate([
            'token' => ['required', 'string', 'max:512'],
        ]);

        DB::table('push_device_tokens')
            ->where('tenant_id', (string) $store->tenant_id)
            ->where('customer_id', (string) $resolved['customer']->id)
            ->where('token', trim($data['token']))
            ->update([
                'is_active' => false,
                'updated_at' => now(),
            ]);

        return ApiResponse::ok(['unregistered' => true]);
    }

    public function listAddresses(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to manage saved addresses.', 401);
        }

        return ApiResponse::ok([
            'addresses' => $this->auth->listAddresses((string) $store->tenant_id, (string) $resolved['customer']->id),
        ]);
    }

    public function storeAddress(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to save addresses.', 401);
        }

        $data = $this->validateAddress($request);
        $customer = $resolved['customer'];

        $address = DB::transaction(function () use ($store, $customer, $data): CustomerAddress {
            $existingCount = CustomerAddress::query()
                ->withoutGlobalScopes()
                ->where('tenant_id', $store->tenant_id)
                ->where('customer_id', $customer->id)
                ->whereNull('deleted_at')
                ->count();

            $makeDefault = $existingCount === 0 || ! empty($data['is_default']);
            if ($makeDefault) {
                CustomerAddress::query()
                    ->withoutGlobalScopes()
                    ->where('tenant_id', $store->tenant_id)
                    ->where('customer_id', $customer->id)
                    ->whereNull('deleted_at')
                    ->update(['is_default' => false]);
            }

            return CustomerAddress::query()->create([
                'tenant_id' => $store->tenant_id,
                'customer_id' => $customer->id,
                'label' => $data['label'] ?? 'Home',
                'recipient_name' => $data['recipient_name'] ?? $customer->name,
                'recipient_phone' => $data['recipient_phone'] ?? $this->auth->normalizePhone10((string) ($customer->phone_e164 ?? '')),
                'line1' => $data['line1'],
                'line2' => $data['line2'] ?? null,
                'landmark' => $data['landmark'] ?? null,
                'city' => $data['city'] ?? null,
                'state' => $data['state'] ?? null,
                'pincode' => $data['pincode'] ?? null,
                'latitude' => $data['latitude'] ?? null,
                'longitude' => $data['longitude'] ?? null,
                'is_default' => $makeDefault,
            ]);
        });

        return ApiResponse::ok([
            'address' => $this->auth->formatAddress($address),
            'addresses' => $this->auth->listAddresses((string) $store->tenant_id, (string) $customer->id),
        ], 201);
    }

    public function updateAddress(Request $request, string $slug, string $id): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to update addresses.', 401);
        }

        $customer = $resolved['customer'];
        $address = CustomerAddress::query()
            ->withoutGlobalScopes()
            ->where('id', $id)
            ->where('tenant_id', $store->tenant_id)
            ->where('customer_id', $customer->id)
            ->whereNull('deleted_at')
            ->first();

        if (! $address) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        $data = $this->validateAddress($request, true);

        DB::transaction(function () use ($store, $customer, $address, $data): void {
            if (! empty($data['is_default'])) {
                CustomerAddress::query()
                    ->withoutGlobalScopes()
                    ->where('tenant_id', $store->tenant_id)
                    ->where('customer_id', $customer->id)
                    ->where('id', '!=', $address->id)
                    ->whereNull('deleted_at')
                    ->update(['is_default' => false]);
            }

            $address->fill($data);
            $address->save();
        });

        return ApiResponse::ok([
            'address' => $this->auth->formatAddress($address->fresh()),
            'addresses' => $this->auth->listAddresses((string) $store->tenant_id, (string) $customer->id),
        ]);
    }

    public function destroyAddress(Request $request, string $slug, string $id): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to delete addresses.', 401);
        }

        $customer = $resolved['customer'];
        $address = CustomerAddress::query()
            ->withoutGlobalScopes()
            ->where('id', $id)
            ->where('tenant_id', $store->tenant_id)
            ->where('customer_id', $customer->id)
            ->whereNull('deleted_at')
            ->first();

        if (! $address) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        DB::transaction(function () use ($store, $customer, $address): void {
            $wasDefault = (bool) $address->is_default;
            $address->delete();

            if ($wasDefault) {
                $next = CustomerAddress::query()
                    ->withoutGlobalScopes()
                    ->where('tenant_id', $store->tenant_id)
                    ->where('customer_id', $customer->id)
                    ->whereNull('deleted_at')
                    ->orderByDesc('updated_at')
                    ->first();
                if ($next) {
                    $next->is_default = true;
                    $next->save();
                }
            }
        });

        return ApiResponse::ok([
            'deleted' => true,
            'addresses' => $this->auth->listAddresses((string) $store->tenant_id, (string) $customer->id),
        ]);
    }

    public function listOrders(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to view your orders.', 401);
        }

        $customer = $resolved['customer'];
        $ten = $this->auth->normalizePhone10((string) ($customer->phone_e164 ?? ''));

        $orders = DB::table('orders')
            ->where('tenant_id', $store->tenant_id)
            ->where(function ($q) use ($customer, $ten): void {
                if (Schema::hasColumn('orders', 'customer_id')) {
                    $q->where('customer_id', $customer->id);
                    if (strlen($ten) === 10) {
                        $q->orWhere(function ($q2) use ($ten): void {
                            $q2->whereNull('customer_id')
                                ->where(function ($q3) use ($ten): void {
                                    $q3->where('customer_phone', $ten)
                                        ->orWhere('customer_phone', '+91'.$ten)
                                        ->orWhere('customer_phone', '91'.$ten);
                                });
                        });
                    }
                } elseif (strlen($ten) === 10) {
                    $q->where('customer_phone', $ten)
                        ->orWhere('customer_phone', '+91'.$ten)
                        ->orWhere('customer_phone', '91'.$ten);
                } else {
                    $q->whereRaw('1 = 0');
                }
            })
            ->orderByDesc('created_at')
            ->limit(50)
            ->get();

        $orderIds = $orders->pluck('id')->all();
        $allOrderLines = $orderIds === []
            ? collect()
            : DB::table('order_lines')->whereIn('order_id', $orderIds)->get();
        $linesByOrder = $allOrderLines->groupBy('order_id');

        $storeItemIds = $allOrderLines->pluck('store_item_id')->filter()->unique()->values()->all();
        $storeItemMeta = collect();
        if ($storeItemIds !== [] && Schema::hasTable('store_items')) {
            $siCols = ['id'];
            if (Schema::hasColumn('store_items', 'is_returnable')) {
                $siCols[] = 'is_returnable';
            }
            if (Schema::hasColumn('store_items', 'return_window_days')) {
                $siCols[] = 'return_window_days';
            }
            $storeItemMeta = DB::table('store_items')->whereIn('id', $storeItemIds)->get($siCols)->keyBy('id');
        }

        $allReturns = ($orderIds === [] || ! Schema::hasTable('order_returns'))
            ? collect()
            : DB::table('order_returns')->whereIn('order_id', $orderIds)->orderByDesc('created_at')->orderByDesc('id')->get();
        $returnsByOrder = $allReturns->groupBy('order_id');
        $returnIds = $allReturns->pluck('id')->all();
        $returnLinesByReturn = ($returnIds === [] || ! Schema::hasTable('order_return_lines'))
            ? collect()
            : DB::table('order_return_lines')->whereIn('order_return_id', $returnIds)->get()->groupBy('order_return_id');

        $returnsPolicy = $this->returnPolicy->forStore($store);
        $telemetryByOrder = DriverTelemetryResolver::forOrders($orders);
        $ratingsByOrder = OrderFeedbackResolver::forOrderIds($orderIds, (string) $store->tenant_id);

        $out = $orders->map(function ($order) use ($linesByOrder, $storeItemMeta, $returnsByOrder, $returnLinesByReturn, $returnsPolicy, $store, $telemetryByOrder, $ratingsByOrder): array {
            $snap = is_string($order->address_snapshot ?? null)
                ? (json_decode($order->address_snapshot, true) ?: [])
                : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);
            $driverMeta = $telemetryByOrder[(string) $order->id] ?? null;

            $lines = ($linesByOrder[$order->id] ?? collect())->map(function ($l) use ($storeItemMeta): array {
                $si = $storeItemMeta->get($l->store_item_id);

                return [
                    'id' => (string) $l->id,
                    'store_item_id' => (string) $l->store_item_id,
                    'name' => (string) $l->name_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'line_total_paise' => (int) round(((float) $l->qty) * ((int) $l->unit_price_paise)),
                    'is_returnable' => $si && property_exists($si, 'is_returnable') ? (bool) $si->is_returnable : true,
                    'return_window_days' => ($si && property_exists($si, 'return_window_days') && $si->return_window_days !== null)
                        ? (int) $si->return_window_days
                        : null,
                ];
            })->values()->all();

            $returns = ($returnsByOrder[$order->id] ?? collect())->map(function ($r) use ($returnLinesByReturn): array {
                $evidence = [];
                if (is_string($r->evidence_urls ?? null) && $r->evidence_urls !== '') {
                    $decoded = json_decode($r->evidence_urls, true);
                    if (is_array($decoded)) {
                        $evidence = array_values(array_filter($decoded, static fn ($u) => is_string($u) && trim($u) !== ''));
                    }
                } elseif (is_array($r->evidence_urls ?? null)) {
                    $evidence = array_values(array_filter($r->evidence_urls, static fn ($u) => is_string($u) && trim($u) !== ''));
                }

                $retLines = ($returnLinesByReturn[$r->id] ?? collect())->map(static fn ($rl): array => [
                    'id' => (string) $rl->id,
                    'store_item_id' => (string) $rl->store_item_id,
                    'name_snapshot' => (string) $rl->name_snapshot,
                    'qty_requested' => (float) $rl->qty_requested,
                    'qty_approved' => (float) $rl->qty_approved,
                    'qty_restocked' => (float) ($rl->qty_restocked ?? 0),
                    'qty_damaged' => (float) ($rl->qty_damaged ?? 0),
                    'line_refund_paise' => (int) ($rl->line_refund_paise ?? 0),
                ])->values()->all();

                $rmaNumber = (string) ($r->rma_number ?? '');
                $reasonCode = (string) ($r->reason_code ?? '');

                return [
                    'id' => (string) $r->id,
                    'rma_number' => $rmaNumber,
                    'return_number' => $rmaNumber,
                    'reason_code' => $reasonCode,
                    'reason' => $reasonCode,
                    'request_type' => (string) ($r->request_type ?? 'return_refund'),
                    'status' => (string) ($r->status ?? ''),
                    'refund_status' => (string) ($r->refund_status ?? 'pending'),
                    'refund_method' => (string) ($r->refund_method ?? 'original_gateway'),
                    'refund_amount_paise' => (int) ($r->refund_amount_paise ?? 0),
                    'refund_reference' => $r->refund_reference ?? null,
                    'review_notes' => $r->review_notes ?? null,
                    'customer_notes' => $r->customer_notes ?? null,
                    'evidence_urls' => $evidence,
                    'refunded_at' => $r->refunded_at ?? null,
                    'created_at' => $r->created_at,
                    'lines' => $retLines,
                ];
            })->values()->all();

            return [
                'id' => (string) $order->id,
                'number' => (string) $order->number,
                'token_number' => $order->token_number ?? null,
                'status' => (string) $order->status,
                'payment_method' => (string) ($order->payment_method ?? 'cod'),
                'payment_status' => (string) ($order->payment_status ?? 'unpaid'),
                'refund_status' => (string) ($order->refund_status ?? 'none'),
                'refunded_paise' => (int) ($order->refunded_paise ?? 0),
                'fulfillment' => (string) ($order->fulfillment ?? 'delivery'),
                'subtotal_paise' => (int) ($order->subtotal_paise ?? 0),
                'delivery_fee_paise' => (int) ($order->delivery_fee_paise ?? 0),
                'tip_paise' => (int) ($order->tip_paise ?? 0),
                'discount_paise' => (int) ($order->discount_paise ?? 0),
                'total_paise' => (int) ($order->total_paise ?? 0),
                'coupon_code' => $order->coupon_code ?? null,
                'address' => (string) ($snap['address'] ?? ''),
                'landmark' => (string) ($snap['landmark'] ?? ''),
                'pincode' => (string) ($snap['pincode'] ?? ''),
                'delivery_slot' => (string) ($snap['delivery_slot'] ?? ''),
                'delivery_promise_mode' => (string) ($order->delivery_promise_mode ?? 'minutes'),
                'estimated_delivery_start_date' => $order->estimated_delivery_start_date ?? null,
                'estimated_delivery_date' => $order->estimated_delivery_date ?? null,
                'estimated_delivery_label' => $order->estimated_delivery_label ?? null,
                'estimated_delivery_note' => $order->estimated_delivery_note ?? null,
                'delivered_at' => $order->delivered_at ?? null,
                'delivery_status' => $driverMeta['delivery_status'] ?? ($order->delivery_status ?? ($order->fulfillment === 'delivery' ? 'unassigned' : 'not_applicable')),
                'delivery_staff_name' => $driverMeta['delivery_staff_name'] ?? ($order->delivery_staff_name ?? null),
                'delivery_staff_phone' => $driverMeta ? $driverMeta['delivery_staff_phone'] : null,
                'masked_calling_enabled' => (bool) ($driverMeta['masked_calling_enabled'] ?? false),
                'can_call_driver' => (bool) ($driverMeta['can_call_driver'] ?? false),
                'brand_caller_id' => $driverMeta['brand_caller_id'] ?? null,
                'delivery_vehicle_type' => $driverMeta['delivery_vehicle_type'] ?? null,
                'delivery_vehicle_number' => $driverMeta['delivery_vehicle_number'] ?? null,
                'driver_lat' => $driverMeta['driver_lat'] ?? null,
                'driver_lng' => $driverMeta['driver_lng'] ?? null,
                'tracking_token' => $this->auth->makeOrderTrackingToken((string) $order->id, (string) $store->tenant_id),
                'return_eligibility' => $this->returnPolicy->eligibilityForOrder($order, $returnsPolicy, $lines),
                'delivery_rating' => $ratingsByOrder[(string) $order->id] ?? null,
                'lines' => $lines,
                'returns' => $returns,
                'created_at' => $order->created_at,
            ];
        })->values()->all();

        return ApiResponse::ok(['orders' => $out]);
    }

    public function submitOrderFeedback(Request $request, string $slug, string $order): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $resolved = $this->auth->resolve($request, $store);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthenticated', 'Please sign in to submit delivery feedback.', 401);
        }

        $data = $request->validate([
            'rating' => ['required_without:delivery_rating', 'nullable', 'integer', 'min:1', 'max:5'],
            'delivery_rating' => ['nullable', 'integer', 'min:1', 'max:5'],
            'tags' => ['nullable', 'array', 'max:8'],
            'tags.*' => ['string', 'max:40'],
            'comment' => ['nullable', 'string', 'max:500'],
        ]);

        $orderRef = trim($order);
        $orderRow = DB::table('orders')
            ->where('tenant_id', $store->tenant_id)
            ->where(function ($q) use ($orderRef): void {
                if (Str::isUuid($orderRef)) {
                    $q->where('id', $orderRef)->orWhere('number', $orderRef);
                } else {
                    $q->where('number', $orderRef);
                }
            })
            ->first();

        if (! $orderRow) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $customer = $resolved['customer'];
        $owned = false;
        if (! empty($orderRow->customer_id)) {
            $owned = (string) $orderRow->customer_id === (string) $customer->id;
        } else {
            $custPhone = $this->auth->normalizePhone10((string) ($customer->phone_e164 ?? ''));
            $orderPhone = $this->auth->normalizePhone10((string) ($orderRow->customer_phone ?? ''));
            $owned = strlen($custPhone) === 10 && $custPhone === $orderPhone;
        }

        if (! $owned) {
            return ApiResponse::error('auth.forbidden', 'You can only rate your own orders.', 403);
        }

        $isDelivered = in_array((string) $orderRow->status, ['delivered', 'picked_up', 'completed'], true)
            || (string) ($orderRow->delivery_status ?? '') === 'delivered';
        if (! $isDelivered) {
            return ApiResponse::error(
                'order.not_delivered',
                'You can rate your order after it has been delivered or picked up.',
                422
            );
        }

        $tags = [];
        if (isset($data['tags']) && is_array($data['tags'])) {
            $seen = [];
            foreach ($data['tags'] as $tag) {
                $clean = trim((string) $tag);
                if ($clean !== '' && ! isset($seen[strtolower($clean)])) {
                    $seen[strtolower($clean)] = true;
                    $tags[] = $clean;
                }
            }
        }
        $comment = isset($data['comment']) && trim((string) $data['comment']) !== ''
            ? trim((string) $data['comment'])
            : null;

        $saved = DB::transaction(function () use ($store, $customer, $orderRow, $data, $tags, $comment): object {
            $now = now();
            $existing = DB::table('customer_feedback')
                ->where('tenant_id', $store->tenant_id)
                ->where('order_id', $orderRow->id)
                ->lockForUpdate()
                ->first();

            $hasTagsCol = Schema::hasColumn('customer_feedback', 'tags');
            $hasUpdatedAtCol = Schema::hasColumn('customer_feedback', 'updated_at');
            $hasDeliveryRatingCol = Schema::hasColumn('customer_feedback', 'delivery_rating');

            $incomingRating = isset($data['rating']) && $data['rating'] !== null ? (int) $data['rating'] : null;
            $incomingDeliveryRating = isset($data['delivery_rating']) && $data['delivery_rating'] !== null
                ? (int) $data['delivery_rating']
                : null;

            if ($existing) {
                $update = [
                    'rating' => $incomingRating ?? (int) ($existing->rating ?? $incomingDeliveryRating ?? 5),
                    'comment' => array_key_exists('comment', $data) ? $comment : ($existing->comment ?? null),
                ];
                if ($hasDeliveryRatingCol && $incomingDeliveryRating !== null) {
                    $update['delivery_rating'] = $incomingDeliveryRating;
                }
                if ($hasTagsCol && array_key_exists('tags', $data)) {
                    $update['tags'] = json_encode($tags);
                }
                if ($hasUpdatedAtCol) {
                    $update['updated_at'] = $now;
                }
                DB::table('customer_feedback')->where('id', $existing->id)->update($update);

                return DB::table('customer_feedback')->where('id', $existing->id)->first();
            }

            $id = (string) Str::uuid7();
            $insert = [
                'id' => $id,
                'tenant_id' => (string) $store->tenant_id,
                'customer_id' => (string) $customer->id,
                'order_id' => (string) $orderRow->id,
                'rating' => $incomingRating ?? $incomingDeliveryRating ?? 5,
                'comment' => $comment,
                'created_at' => $now,
            ];
            if ($hasDeliveryRatingCol) {
                $insert['delivery_rating'] = $incomingDeliveryRating;
            }
            if ($hasTagsCol) {
                $insert['tags'] = json_encode($tags);
            }
            if ($hasUpdatedAtCol) {
                $insert['updated_at'] = $now;
            }
            DB::table('customer_feedback')->insert($insert);

            return DB::table('customer_feedback')->where('id', $id)->first();
        });

        $formatted = OrderFeedbackResolver::formatRow($saved);

        return ApiResponse::ok([
            'id' => $formatted['id'],
            'order_id' => (string) $orderRow->id,
            'rating' => $formatted['rating'],
            'delivery_rating' => $formatted['delivery_rating'],
            'tags' => $formatted['tags'],
            'comment' => $formatted['comment'],
            'merchant_reply' => $formatted['merchant_reply'],
            'merchant_replied_at' => $formatted['merchant_replied_at'],
            'created_at' => $formatted['created_at'],
            'updated_at' => $formatted['updated_at'],
        ]);
    }

    public function publicCoupons(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $today = now()->toDateString();
        $rows = DB::table('coupons')
            ->where('tenant_id', $store->tenant_id)
            ->where('status', 'active')
            ->where(function ($q) use ($today): void {
                $q->whereNull('expires_at')->orWhere('expires_at', '>=', $today);
            })
            ->where(function ($q): void {
                $q->whereNull('max_redemptions')
                    ->orWhereColumn('redeemed_count', '<', 'max_redemptions');
            })
            ->orderByDesc('created_at')
            ->limit(25)
            ->get();

        $coupons = $rows->map(fn ($c): array => [
            'id' => (string) $c->id,
            'code' => (string) $c->code,
            'kind' => (string) $c->kind,
            'value' => (int) $c->value,
            'description' => (string) ($c->description ?? ''),
            'min_order_paise' => (int) ($c->min_order_paise ?? 0),
            'min_order_rupees' => (int) round(((int) ($c->min_order_paise ?? 0)) / 100),
            'max_discount_paise' => (int) ($c->max_discount_paise ?? 0),
            'max_discount_rupees' => (int) round(((int) ($c->max_discount_paise ?? 0)) / 100),
            'per_customer_limit' => isset($c->per_customer_limit) ? (int) $c->per_customer_limit : null,
            'expires_at' => $c->expires_at,
        ])->values()->all();

        return ApiResponse::ok(['coupons' => $coupons]);
    }

    public function quoteCart(Request $request, string $slug): JsonResponse
    {
        $store = $this->resolveStore($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'lines' => ['required', 'array', 'max:100'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0', 'max:999'],
            'lines.*.size' => ['nullable', 'string', 'max:60'],
            'lines.*.color' => ['nullable', 'string', 'max:60'],
            'lines.*.note' => ['nullable', 'string', 'max:160'],
            'coupon_code' => ['nullable', 'string', 'max:40'],
            'gift_card_code' => ['nullable', 'string', 'max:32'],
            'gift_card_pin' => ['nullable', 'string', 'max:12'],
            'loyalty_points' => ['nullable', 'integer', 'min:0', 'max:1000000'],
            'redeem_points' => ['nullable', 'integer', 'min:0', 'max:1000000'],
            'delivery_slot_id' => ['nullable', 'uuid'],
            'delivery_slot_date' => ['nullable', 'date_format:Y-m-d'],
            'delivery_slot_label' => ['nullable', 'string', 'max:120'],
            'is_scheduled' => ['nullable', 'boolean'],
            'pincode' => ['nullable', 'string', 'max:12'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'state' => ['nullable', 'string', 'max:64'],
            'state_code' => ['nullable', 'string', 'max:16'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'customer_gstin' => ['nullable', 'string', 'max:20'],
            'fulfillment_type' => ['nullable', 'string', 'in:delivery,pickup,takeaway'],
            'fulfillment' => ['nullable', 'string', 'in:delivery,pickup,takeaway'],
            'tip_paise' => ['nullable', 'integer', 'min:0', 'max:50000'],
        ]);

        $resolved = $this->auth->resolve($request, $store);
        $customer = $resolved['customer'] ?? null;

        $lat = isset($data['latitude']) ? (float) $data['latitude'] : (isset($data['lat']) ? (float) $data['lat'] : null);
        $lng = isset($data['longitude']) ? (float) $data['longitude'] : (isset($data['lng']) ? (float) $data['lng'] : null);
        $isScheduled = ! empty($data['delivery_slot_id'])
            || ! empty($data['delivery_slot_date'])
            || ! empty($data['is_scheduled']);
        $fulfillmentType = strtolower(trim((string) ($data['fulfillment_type'] ?? ($data['fulfillment'] ?? 'delivery'))));
        $tipPaise = (int) ($data['tip_paise'] ?? 0);

        $quote = $this->quoter->quote(
            $store,
            $data['lines'],
            $data['coupon_code'] ?? null,
            (int) ($data['loyalty_points'] ?? ($data['redeem_points'] ?? 0)),
            $customer,
            $data['delivery_slot_date'] ?? null,
            $data['delivery_slot_label'] ?? null,
            $data['pincode'] ?? null,
            $data['state_code'] ?? ($data['state'] ?? null),
            $data['gstin'] ?? ($data['customer_gstin'] ?? null),
            $lat,
            $lng,
            $isScheduled,
            $tipPaise,
            $fulfillmentType,
            $data['gift_card_code'] ?? null,
            $data['gift_card_pin'] ?? null,
        );

        return ApiResponse::ok($quote);
    }

    /**
     * @return array<string, mixed>
     */
    private function validateAddress(Request $request, bool $partial = false): array
    {
        $req = $partial ? 'sometimes' : 'required';

        $data = $request->validate([
            'label' => ['sometimes', 'string', 'max:32'],
            'recipient_name' => ['nullable', 'string', 'max:120'],
            'recipient_phone' => ['nullable', 'string', 'max:24'],
            'line1' => [$req, 'string', 'max:255'],
            'line2' => ['nullable', 'string', 'max:255'],
            'landmark' => ['nullable', 'string', 'max:180'],
            'city' => ['nullable', 'string', 'max:100'],
            'state' => ['nullable', 'string', 'max:100'],
            'pincode' => ['nullable', 'string', 'max:12'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'is_default' => ['sometimes', 'boolean'],
        ]);

        if (isset($data['label'])) {
            $data['label'] = trim((string) $data['label']) ?: 'Home';
        }
        if (isset($data['line1'])) {
            $data['line1'] = trim((string) $data['line1']);
        }
        if (isset($data['recipient_phone']) && $data['recipient_phone'] !== null) {
            $data['recipient_phone'] = $this->auth->normalizePhone10($data['recipient_phone']);
        }

        return $data;
    }

    private function resolveStore(string $slug): ?Store
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return null;
        }
        app(TenantContext::class)->setTenantId((string) $store->tenant_id);

        return $store;
    }
}
