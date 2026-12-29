<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetTripStop;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Fleet\Services\FleetGoogleMapsService;
use App\Modules\Fleet\Services\FleetTelemetryProcessor;
use App\Modules\Identity\Http\Controllers\PortalAuthController;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Notifications\StoreOrderNotifier;
use App\Modules\Orders\Actions\InvoiceOrder;
use App\Modules\Orders\Actions\PlaceOrder;
use App\Modules\Orders\Services\OrderDeliveryPolicy;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Pos\Services\MaskedCallingService;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessModules;
use App\Support\IsoTime;
use App\Support\PlatformConfig;
use App\Support\PortalTokenRevocation;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use RuntimeException;

class DeliveryDeskController
{
    public function publicMessages(Request $request): JsonResponse
    {
        $data = $request->validate([
            'number' => ['required_without:order_id', 'nullable', 'string', 'max:64'],
            'order_id' => ['nullable', 'uuid'],
            'store_slug' => ['nullable', 'string', 'max:120'],
            'slug' => ['nullable', 'string', 'max:120'],
            'tracking_token' => ['nullable', 'string', 'max:128'],
            'token' => ['nullable', 'string', 'max:128'],
        ]);
        $resolved = $this->resolveAndAuthorizePublicChatOrder($request, $data);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        $order = $resolved['order'];

        $messages = app(TenantContext::class)->actingAsTenant(
            (string) $order->tenant_id,
            fn () => $this->messagesFor((string) $order->id)
        );

        return ApiResponse::ok([
            'order_id' => $order->id,
            'partner_name' => $order->delivery_staff_name,
            'messages' => $messages,
        ]);
    }

    public function publicSend(Request $request): JsonResponse
    {
        $data = $request->validate([
            'number' => ['required_without:order_id', 'nullable', 'string', 'max:64'],
            'order_id' => ['nullable', 'uuid'],
            'store_slug' => ['nullable', 'string', 'max:120'],
            'slug' => ['nullable', 'string', 'max:120'],
            'body' => ['required', 'string', 'max:1000'],
            'tracking_token' => ['nullable', 'string', 'max:128'],
            'token' => ['nullable', 'string', 'max:128'],
        ]);
        $resolved = $this->resolveAndAuthorizePublicChatOrder($request, $data);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        $order = $resolved['order'];
        $actor = $resolved['actor'];

        $body = trim($data['body']);
        if ($body === '') {
            return ApiResponse::error('validation.failed', 'Write a message first.', 422);
        }

        $messages = app(TenantContext::class)->actingAsTenant((string) $order->tenant_id, function () use ($order, $actor, $body) {
            $sender = (string) ($actor['sender'] ?? 'customer');
            $senderName = trim((string) ($actor['sender_name'] ?? '')) ?: ($sender === 'partner' ? 'Delivery partner' : 'Customer');
            $this->insertMessage($order, $sender, $senderName, $body);

            if ($sender === 'customer' && ! empty($order->delivery_staff_id)) {
                try {
                    $driverUserId = DB::table('staff_profiles')
                        ->where('tenant_id', $order->tenant_id)
                        ->where('id', $order->delivery_staff_id)
                        ->value('user_id');
                    if ($driverUserId) {
                        app(StoreOrderNotifier::class)->sendDriverPush(
                            (string) $order->tenant_id,
                            [(string) $driverUserId],
                            'driver_chat',
                            "New message on Order #{$order->number}",
                            mb_substr("{$senderName}: {$body}", 0, 140),
                            [
                                'type' => 'delivery.chat',
                                'order_id' => (string) $order->id,
                                'order_number' => (string) $order->number,
                            ],
                        );
                    }
                } catch (\Throwable) {
                }
            }

            return $this->messagesFor((string) $order->id);
        });

        return ApiResponse::ok(['messages' => $messages]);
    }

    /**
     * CRIT-14: Tenant-scoped & collision-proof order lookup + authorization for public delivery chat.
     *
     * @param  array<string, mixed>  $data
     * @return array{order: object, actor: array{sender: string, sender_name: string}}|JsonResponse
     */
    private function resolveAndAuthorizePublicChatOrder(Request $request, array $data): array|JsonResponse
    {
        $storeSlug = trim((string) ($data['store_slug'] ?? $data['slug'] ?? ''));
        $orderId = isset($data['order_id']) ? trim((string) $data['order_id']) : '';
        $number = isset($data['number']) ? trim((string) $data['number']) : '';
        $inputToken = $data['tracking_token'] ?? $data['token'] ?? null;

        $candidates = app(TenantContext::class)->withoutTenantScope(function () use ($storeSlug, $orderId, $number) {
            $scopedTenantId = null;
            if ($storeSlug !== '') {
                $store = Store::resolvePublic($storeSlug);
                if (! $store) {
                    return collect();
                }
                $scopedTenantId = (string) $store->tenant_id;
            }

            $query = DB::table('orders');
            if ($scopedTenantId !== null) {
                $query->where('tenant_id', $scopedTenantId);
            }
            if ($orderId !== '' && Str::isUuid($orderId)) {
                $query->where('id', $orderId);
            } elseif ($number !== '') {
                $query->where(function ($q) use ($number): void {
                    $q->where('number', $number);
                    if (Str::isUuid($number)) {
                        $q->orWhere('id', $number);
                    }
                });
            } else {
                return collect();
            }

            return $query->orderByDesc('created_at')->limit(25)->get();
        });

        if ($candidates->isEmpty()) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        foreach ($candidates as $candidate) {
            $actor = $this->authorizePublicOrderChatActor($request, $candidate, $inputToken);
            if ($actor !== null) {
                return ['order' => $candidate, 'actor' => $actor];
            }
        }

        return ApiResponse::error(
            'auth.unauthorized',
            'A valid order tracking token or authenticated customer/driver session is required.',
            401,
        );
    }

    /**
     * Authorize public order chat via HMAC tracking_token, authenticated customer session owning the order,
     * or authenticated driver session assigned to the order (SEC-18 / CRIT-14).
     *
     * @return array{sender: string, sender_name: string}|null
     */
    private function authorizePublicOrderChatActor(Request $request, object $order, ?string $inputToken = null): ?array
    {
        $customerAuth = app(StorefrontCustomerAuthService::class);
        $presentedToken = trim((string) (
            $inputToken
            ?? $request->query('tracking_token')
            ?? $request->query('token')
            ?? $request->header('X-Order-Tracking-Token')
            ?? $request->header('X-Order-Token')
            ?? ''
        ));

        if ($presentedToken !== '' && $customerAuth->verifyOrderTrackingToken((string) $order->id, (string) $order->tenant_id, $presentedToken)) {
            return [
                'sender' => 'customer',
                'sender_name' => (string) ($order->customer_name ?: 'Customer'),
            ];
        }

        $resolvedCustomer = app(TenantContext::class)->actingAsTenant(
            (string) $order->tenant_id,
            fn () => $customerAuth->resolveForTenant($request, (string) $order->tenant_id, (string) ($order->store_id ?? ''))
        );
        if ($resolvedCustomer && (string) $resolvedCustomer['session']->tenant_id === (string) $order->tenant_id) {
            $customer = $resolvedCustomer['customer'];
            if (! empty($order->customer_id) && (string) $order->customer_id === (string) $customer->id) {
                return [
                    'sender' => 'customer',
                    'sender_name' => (string) ($customer->name ?: ($order->customer_name ?: 'Customer')),
                ];
            }
            $custPhone = $customerAuth->normalizePhone10((string) ($customer->phone_e164 ?? ''));
            $orderPhone = $customerAuth->normalizePhone10((string) ($order->customer_phone ?? ''));
            if (strlen($custPhone) === 10 && $custPhone === $orderPhone) {
                return [
                    'sender' => 'customer',
                    'sender_name' => (string) ($customer->name ?: ($order->customer_name ?: 'Customer')),
                ];
            }
        }

        $resolvedDriver = $this->resolveDriverContext($request);
        if ($resolvedDriver) {
            [$driverTenantId, $driverProfile] = $resolvedDriver;
            if ((string) $driverTenantId === (string) $order->tenant_id
                && ! empty($order->delivery_staff_id)
                && (string) $order->delivery_staff_id === (string) $driverProfile->id) {
                return [
                    'sender' => 'partner',
                    'sender_name' => (string) ($driverProfile->display_name ?: ($order->delivery_staff_name ?: 'Delivery partner')),
                ];
            }
        }

        return null;
    }

    public function dashboard(Request $request): JsonResponse
    {
        $scope = $this->scope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        [$tenantId, $staffId, $mineOnly] = $scope;
        $orders = $this->deliveryQuery($tenantId, $mineOnly ? $staffId : null)->get();
        $start = now()->startOfDay();
        $mine = fn ($order) => ! $mineOnly || $this->assignedTo($order, $staffId);

        $assigned = $orders->filter(fn ($order) => $mine($order) && ! in_array($order->status, ['delivered', 'picked_up', 'cancelled', 'rejected'], true));
        $onRoad = $assigned->filter(fn ($order) => $order->delivery_status === 'out_for_delivery' || $order->status === 'out_for_delivery');
        $deliveredToday = $orders->filter(function ($order) use ($mine, $start) {
            return $mine($order)
                && in_array($order->status, ['delivered', 'picked_up'], true)
                && $order->updated_at >= $start;
        });
        $collect = $assigned->filter(fn ($order) => in_array($order->payment_method, ['cod', 'pay_at_store'], true) && $order->payment_status !== 'captured')
            ->sum(fn ($order) => $this->codDuePaise($order));

        return ApiResponse::ok([
            'mine_only' => $mineOnly,
            'assigned' => $assigned->count(),
            'on_road' => $onRoad->count(),
            'delivered_today' => $deliveredToday->count(),
            'collect_paise' => (int) $collect,
            'orders' => $assigned->sortByDesc('created_at')->take(12)->map(
                fn ($order) => $this->orderCard($order, $this->shouldRedactCustomerPhoneForOrder($order, (string) $tenantId))
            )->values(),
        ]);
    }

    public function inbox(Request $request): JsonResponse
    {
        $scope = $this->scope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        [$tenantId, $staffId, $mineOnly] = $scope;
        $orders = $this->deliveryQuery($tenantId, $mineOnly ? $staffId : null)
            ->where('fulfillment', 'delivery')
            ->orderByDesc('updated_at')
            ->limit(50)
            ->get();
        $ids = $orders->pluck('id');
        $latest = DB::table('delivery_messages')
            ->whereIn('order_id', $ids)
            ->orderByDesc('created_at')
            ->get()
            ->unique('order_id')
            ->keyBy('order_id');

        $threads = $orders->map(function ($order) use ($latest, $tenantId) {
            $message = $latest->get($order->id);
            $redactPhone = $this->shouldRedactCustomerPhoneForOrder($order, (string) $tenantId);

            return [
                'order_id' => (string) $order->id,
                'number' => (string) $order->number,
                'customer_name' => $order->customer_name ?: 'Customer',
                'customer_phone' => $redactPhone ? '' : (string) ($order->customer_phone ?: ''),
                'masked_calling_enabled' => $redactPhone,
                'status' => $order->status,
                'delivery_status' => $order->delivery_status,
                'total_paise' => (int) $order->total_paise,
                'payment_method' => $order->payment_method,
                'has_messages' => $message !== null,
                'last_message' => $message->body ?? null,
                'last_sender' => $message->sender ?? null,
                'last_at' => $message->created_at ?? null,
            ];
        })->sortByDesc(function ($row) {
            $hasMsg = ! empty($row['has_messages']) ? '1' : '0';
            $isLive = in_array($row['status'], ['out_for_delivery', 'ready', 'packing', 'placed'], true) ? '1' : '0';

            return $hasMsg.'_'.$isLive.'_'.($row['last_at'] ?? $row['number'] ?? '');
        })->values();

        return ApiResponse::ok($threads);
    }

    public function thread(Request $request, string $order): JsonResponse
    {
        $row = $this->staffOrder($request, $order);
        if ($row instanceof JsonResponse) {
            return $row;
        }
        $redactPhone = $this->shouldRedactCustomerPhoneForOrder($row, (string) ($row->tenant_id ?? ''));

        return ApiResponse::ok([
            'order' => $this->orderCard($row, $redactPhone),
            'messages' => $this->messagesFor((string) $row->id),
        ]);
    }

    public function reply(Request $request, string $order): JsonResponse
    {
        $row = $this->staffOrder($request, $order);
        if ($row instanceof JsonResponse) {
            return $row;
        }
        $data = $request->validate(['body' => ['required', 'string', 'max:1000']]);
        $body = trim($data['body']);
        if ($body === '') {
            return ApiResponse::error('validation.failed', 'Write a message first.', 422);
        }
        $name = (string) ($request->user()?->name ?: ($row->delivery_staff_name ?: 'Delivery partner'));
        $this->insertMessage($row, 'partner', $name, $body);

        return ApiResponse::ok(['messages' => $this->messagesFor((string) $row->id)]);
    }

    public function settings(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId || ! $request->user()) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $store = $this->resolveActiveStore($request, $tenantId);
        $storeSettings = $store && ! empty($store->settings)
            ? (is_string($store->settings) ? (json_decode($store->settings, true) ?: []) : (array) $store->settings)
            : [];
        $storePrefs = is_array($storeSettings['delivery_preferences'] ?? null) ? $storeSettings['delivery_preferences'] : null;

        $row = DB::table('delivery_partner_settings')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $request->user()->id)
            ->first();
        $maskedCallingEnabled = $storePrefs !== null && array_key_exists('masked_calling_enabled', $storePrefs)
            ? (bool) $storePrefs['masked_calling_enabled']
            : false;
        $payload = $storePrefs !== null
            ? [
                'share_phone' => (bool) ($storePrefs['share_phone'] ?? ($row->share_phone ?? true)),
                'masked_calling_enabled' => $maskedCallingEnabled,
                'notify_new_order' => (bool) ($storePrefs['notify_new_order'] ?? ($row->notify_new_order ?? true)),
                'notify_chat' => (bool) ($storePrefs['notify_chat'] ?? ($row->notify_chat ?? true)),
                'vehicle' => (string) ($storePrefs['vehicle'] ?? ($row->vehicle ?? '')),
                'note' => $this->sanitizeNote((string) ($storePrefs['note'] ?? ($row->note ?? ''))),
            ]
            : array_merge($this->settingsPayload($row), [
                'masked_calling_enabled' => false,
            ]);

        return ApiResponse::ok($payload);
    }

    public function updateSettings(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId || ! $request->user()) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $data = $request->validate([
            'share_phone' => ['required', 'boolean'],
            'masked_calling_enabled' => ['sometimes', 'boolean'],
            'notify_new_order' => ['required', 'boolean'],
            'notify_chat' => ['required', 'boolean'],
            'vehicle' => ['nullable', 'string', 'max:40'],
            'note' => ['nullable', 'string', 'max:240'],
        ]);
        $now = now();
        $cleanNote = isset($data['note']) ? $this->sanitizeNote((string) $data['note']) : null;

        $store = $this->resolveActiveStore($request, $tenantId);
        $existingStoreSettings = $store && ! empty($store->settings)
            ? (is_string($store->settings) ? (json_decode($store->settings, true) ?: []) : (array) $store->settings)
            : [];
        $existingPrefs = is_array($existingStoreSettings['delivery_preferences'] ?? null)
            ? $existingStoreSettings['delivery_preferences']
            : [];
        $maskedCallingEnabled = array_key_exists('masked_calling_enabled', $data)
            ? (bool) $data['masked_calling_enabled']
            : (bool) ($existingPrefs['masked_calling_enabled'] ?? false);

        $storePrefs = [
            'share_phone' => (bool) $data['share_phone'],
            'masked_calling_enabled' => $maskedCallingEnabled,
            'notify_new_order' => (bool) $data['notify_new_order'],
            'notify_chat' => (bool) $data['notify_chat'],
            'vehicle' => $data['vehicle'] ?? null,
            'note' => $cleanNote !== '' ? $cleanNote : null,
        ];

        // Persist store-wide delivery preferences inside stores.settings['delivery_preferences']
        if ($store) {
            $existingStoreSettings['delivery_preferences'] = $storePrefs;
            DB::table('stores')->where('id', $store->id)->update([
                'settings' => json_encode($existingStoreSettings),
                'updated_at' => $now,
            ]);
        }

        DB::table('delivery_partner_settings')->updateOrInsert(
            ['user_id' => $request->user()->id],
            [
                'tenant_id' => $tenantId,
                'share_phone' => (bool) $data['share_phone'],
                'notify_new_order' => (bool) $data['notify_new_order'],
                'notify_chat' => (bool) $data['notify_chat'],
                'vehicle' => $data['vehicle'] ?? null,
                'note' => $cleanNote !== '' ? $cleanNote : null,
                'updated_at' => $now,
                'created_at' => $now,
            ],
        );

        $payload = [
            'share_phone' => (bool) $storePrefs['share_phone'],
            'masked_calling_enabled' => (bool) $storePrefs['masked_calling_enabled'],
            'notify_new_order' => (bool) $storePrefs['notify_new_order'],
            'notify_chat' => (bool) $storePrefs['notify_chat'],
            'vehicle' => (string) ($storePrefs['vehicle'] ?? ''),
            'note' => (string) ($storePrefs['note'] ?? ''),
        ];

        return ApiResponse::ok($payload);
    }

    /**
     * List all store delivery drivers & their credentials/telemetry.
     */
    public function driversList(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        return ApiResponse::ok([
            'drivers' => $this->buildDriversForTenant($tenantId),
        ]);
    }

    /**
     * Create or update a delivery driver profile & credentials for the Driver PWA.
     */
    public function createDriver(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'phone' => ['required', 'string', 'max:32'],
            'email' => ['nullable', 'email', 'max:160'],
            'pin' => ['required', 'string', 'min:4', 'max:32'],
            'vehicle' => ['nullable', 'string', 'max:40'],
            'vehicle_type' => ['nullable', 'string', 'max:40'],
            'vehicle_number' => ['nullable', 'string', 'max:40'],
            'license_number' => ['nullable', 'string', 'max:60'],
            'note' => ['nullable', 'string', 'max:240'],
        ]);

        $vehicleType = trim((string) ($data['vehicle_type'] ?? $data['vehicle'] ?? 'Motorcycle')) ?: 'Motorcycle';
        $vehicleNumber = ! empty($data['vehicle_number']) ? strtoupper(trim((string) $data['vehicle_number'])) : null;
        $licenseNumber = ! empty($data['license_number']) ? trim((string) $data['license_number']) : null;
        $cleanNote = ! empty($data['note']) ? $this->sanitizeNote((string) $data['note']) : null;

        $phone = trim($data['phone']);
        $email = ! empty($data['email']) ? strtolower(trim($data['email'])) : null;
        if (! $email) {
            $cleanPhone = preg_replace('/\D+/', '', $phone) ?: Str::random(6);
            $email = "driver.{$cleanPhone}.".substr($tenantId, 0, 6).'@driver.selfx.local';
        }

        $now = now();
        $normalizedPhoneDigits = preg_replace('/\D+/', '', $phone) ?? '';
        $existingUser = app(TenantContext::class)->withoutTenantScope(function () use ($email, $phone, $normalizedPhoneDigits) {
            return DB::table('users')
                ->whereRaw('LOWER(email) = ?', [$email])
                ->orWhere(function ($q) use ($phone, $normalizedPhoneDigits) {
                    if ($phone !== '') {
                        $q->where('phone_e164', $phone);
                        if (strlen($normalizedPhoneDigits) === 10) {
                            $q->orWhere('phone_e164', '+91'.$normalizedPhoneDigits)
                                ->orWhere('phone_e164', $normalizedPhoneDigits);
                        }
                    }
                })
                ->first();
        });

        if ($existingUser) {
            // SEC-01: Never overwrite credentials of a platform user or a user belonging to another tenant.
            if (($existingUser->kind ?? '') === 'platform') {
                return ApiResponse::error(
                    'conflict.account_collision',
                    'This email or phone number is already registered and cannot be modified.',
                    409,
                );
            }

            $userTenantIds = app(TenantContext::class)->withoutTenantScope(function () use ($existingUser): array {
                return DB::table('staff_profiles')
                    ->where('user_id', $existingUser->id)
                    ->pluck('tenant_id')
                    ->map(static fn ($t) => (string) $t)
                    ->unique()
                    ->values()
                    ->all();
            });

            $belongsToOtherTenant = collect($userTenantIds)->contains(fn (string $t) => $t !== (string) $tenantId);
            $belongsToThisTenant = in_array((string) $tenantId, $userTenantIds, true);

            if ($belongsToOtherTenant || ! $belongsToThisTenant) {
                return ApiResponse::error(
                    'conflict.account_collision',
                    'This email or phone number belongs to an account outside your store.',
                    409,
                );
            }

            // SEC-06: Prevent subordinate staff from overwriting a Tenant Owner's credentials via driver provisioning.
            $resolver = app(PermissionResolver::class);
            $targetRole = $resolver->roleForUser((string) $existingUser->id, (string) $tenantId);
            $actorRole = $request->user() ? $resolver->roleForUser((string) $request->user()->id, (string) $tenantId) : null;
            if ($targetRole === 'owner' && $actorRole !== 'owner' && ! ($request->user()?->isPlatform())) {
                return ApiResponse::error(
                    'permission.denied',
                    'Only a store owner can modify an owner account.',
                    403,
                );
            }
        }

        $vehicleCols = [];
        if (Schema::hasColumn('staff_profiles', 'driver_vehicle_type')) {
            $vehicleCols['driver_vehicle_type'] = $vehicleType;
        }
        if (Schema::hasColumn('staff_profiles', 'driver_vehicle_number')) {
            $vehicleCols['driver_vehicle_number'] = $vehicleNumber;
        }
        if (Schema::hasColumn('staff_profiles', 'driver_license_number')) {
            $vehicleCols['driver_license_number'] = $licenseNumber;
        }

        $actorId = $request->user()?->id;
        $txResult = DB::transaction(function () use (
            $tenantId,
            $existingUser,
            $data,
            $email,
            $phone,
            $vehicleType,
            $cleanNote,
            $vehicleCols,
            $now,
            $actorId
        ): array {
            DB::table('tenants')->where('id', $tenantId)->lockForUpdate()->first();

            $existingProfile = $existingUser
                ? DB::table('staff_profiles')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', (string) $existingUser->id)
                    ->first()
                : null;

            if (! $existingProfile) {
                $limit = app(Entitlement::class)->enforcedLimit((string) $tenantId, 'limit.staff');
                if ($limit !== null) {
                    $count = DB::table('staff_profiles')->where('tenant_id', $tenantId)->count();
                    if ($count >= $limit) {
                        return [
                            'error' => 'entitlement.limit_exceeded',
                            'message' => 'The plan has no room for another staff member.',
                            'status' => 422,
                            'meta' => [
                                'feature' => 'limit.staff',
                                'limit' => $limit,
                            ],
                        ];
                    }
                }
            }

            if ($existingUser) {
                $userId = (string) $existingUser->id;
                DB::table('users')->where('id', $userId)->update([
                    'name' => trim($data['name']),
                    'phone_e164' => $phone,
                    'password' => Hash::make($data['pin']),
                    'status' => 'active',
                    'updated_at' => $now,
                ]);
                AuditLog::write((string) $tenantId, $actorId, 'driver.credentials_updated', $userId);
            } else {
                $userId = (string) Str::uuid7();
                DB::table('users')->insert([
                    'id' => $userId,
                    'kind' => 'staff',
                    'name' => trim($data['name']),
                    'email' => $email,
                    'phone_e164' => $phone,
                    'password' => Hash::make($data['pin']),
                    'must_change_password' => false,
                    'locale' => 'en',
                    'theme' => 'light',
                    'status' => 'active',
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
                AuditLog::write((string) $tenantId, $actorId, 'driver.created', $userId);
            }

            if ($existingProfile) {
                $staffId = (string) $existingProfile->id;
                DB::table('staff_profiles')->where('id', $staffId)->update(array_merge([
                    'display_name' => trim($data['name']),
                    'status' => 'active',
                    'pin_hash' => Hash::make($data['pin']),
                    'updated_at' => $now,
                ], $vehicleCols));
            } else {
                $staffId = (string) Str::uuid7();
                DB::table('staff_profiles')->insert(array_merge([
                    'id' => $staffId,
                    'user_id' => $userId,
                    'tenant_id' => $tenantId,
                    'display_name' => trim($data['name']),
                    'status' => 'active',
                    'pin_hash' => Hash::make($data['pin']),
                    'created_at' => $now,
                    'updated_at' => $now,
                ], $vehicleCols));
            }

            DB::table('delivery_partner_settings')->updateOrInsert(
                ['user_id' => $userId],
                [
                    'tenant_id' => $tenantId,
                    'share_phone' => true,
                    'notify_new_order' => true,
                    'notify_chat' => true,
                    'vehicle' => $vehicleType,
                    'note' => $cleanNote !== '' ? $cleanNote : null,
                    'updated_at' => $now,
                    'created_at' => $now,
                ],
            );

            $hasRole = DB::table('model_has_roles')
                ->where('tenant_id', $tenantId)
                ->where('model_id', $userId)
                ->exists();
            if (! $hasRole) {
                $deliveryRoleId = DB::table('roles')
                    ->where('tenant_id', $tenantId)
                    ->where('name', 'delivery')
                    ->value('id');
                if (! $deliveryRoleId) {
                    $deliveryRoleId = (string) Str::uuid7();
                    DB::table('roles')->insert([
                        'id' => $deliveryRoleId,
                        'tenant_id' => $tenantId,
                        'name' => 'delivery',
                        'guard_name' => 'web',
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
                DB::table('model_has_roles')->insert([
                    'id' => (string) Str::uuid7(),
                    'role_id' => $deliveryRoleId,
                    'model_id' => $userId,
                    'model_type' => User::class,
                    'tenant_id' => $tenantId,
                    'store_id' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }

            return ['staff_id' => $staffId, 'user_id' => $userId];
        });

        if (isset($txResult['error'])) {
            return ApiResponse::error(
                (string) $txResult['error'],
                (string) $txResult['message'],
                (int) $txResult['status'],
                $txResult['meta'] ?? [],
            );
        }

        $staffId = (string) $txResult['staff_id'];
        $userId = (string) $txResult['user_id'];

        return ApiResponse::ok([
            'id' => $staffId,
            'user_id' => $userId,
            'name' => trim($data['name']),
            'phone' => $phone,
            'email' => $email,
            'vehicle' => $vehicleType,
            'vehicle_type' => $vehicleType,
            'vehicle_number' => $vehicleNumber,
            'license_number' => $licenseNumber,
            'drivers' => $this->buildDriversForTenant($tenantId),
        ], 201);
    }

    /**
     * PUT /api/v1/delivery/drivers/{id}
     * Update a delivery driver's vehicle type, vehicle number, license, and notification preferences.
     */
    public function updateDriver(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $profile = DB::table('staff_profiles')
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->first();
        if (! $profile) {
            return ApiResponse::error('resource.not_found', 'Delivery driver not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'phone' => ['sometimes', 'string', 'max:32'],
            'vehicle_type' => ['nullable', 'string', 'max:40'],
            'vehicle' => ['nullable', 'string', 'max:40'],
            'vehicle_number' => ['nullable', 'string', 'max:40'],
            'license_number' => ['nullable', 'string', 'max:60'],
            'share_phone' => ['nullable', 'boolean'],
            'notify_new_order' => ['nullable', 'boolean'],
            'notify_chat' => ['nullable', 'boolean'],
            'note' => ['nullable', 'string', 'max:240'],
        ]);

        $now = now();
        $profileUpdate = ['updated_at' => $now];
        if (! empty($data['name'])) {
            $profileUpdate['display_name'] = trim((string) $data['name']);
        }
        $resolvedVehicleType = null;
        if (array_key_exists('vehicle_type', $data) || array_key_exists('vehicle', $data)) {
            $resolvedVehicleType = trim((string) ($data['vehicle_type'] ?? $data['vehicle'] ?? '')) ?: null;
            if (Schema::hasColumn('staff_profiles', 'driver_vehicle_type')) {
                $profileUpdate['driver_vehicle_type'] = $resolvedVehicleType;
            }
        }
        if (array_key_exists('vehicle_number', $data) && Schema::hasColumn('staff_profiles', 'driver_vehicle_number')) {
            $profileUpdate['driver_vehicle_number'] = trim((string) ($data['vehicle_number'] ?? '')) !== ''
                ? strtoupper(trim((string) $data['vehicle_number']))
                : null;
        }
        if (array_key_exists('license_number', $data) && Schema::hasColumn('staff_profiles', 'driver_license_number')) {
            $profileUpdate['driver_license_number'] = trim((string) ($data['license_number'] ?? '')) !== ''
                ? trim((string) $data['license_number'])
                : null;
        }
        DB::table('staff_profiles')->where('id', $profile->id)->update($profileUpdate);

        $userUpdate = [];
        if (! empty($data['name'])) {
            $userUpdate['name'] = trim((string) $data['name']);
        }
        if (! empty($data['phone'])) {
            $userUpdate['phone_e164'] = trim((string) $data['phone']);
        }
        if ($userUpdate !== []) {
            $userUpdate['updated_at'] = $now;
            DB::table('users')->where('id', $profile->user_id)->update($userUpdate);
        }

        $existingSettings = DB::table('delivery_partner_settings')
            ->where('tenant_id', $tenantId)
            ->where('user_id', $profile->user_id)
            ->first();
        $nextNote = array_key_exists('note', $data)
            ? ($this->sanitizeNote((string) ($data['note'] ?? '')) ?: null)
            : ($existingSettings ? ($this->sanitizeNote((string) ($existingSettings->note ?? '')) ?: null) : null);

        DB::table('delivery_partner_settings')->updateOrInsert(
            ['user_id' => $profile->user_id],
            [
                'tenant_id' => $tenantId,
                'share_phone' => array_key_exists('share_phone', $data) ? (bool) $data['share_phone'] : (bool) ($existingSettings->share_phone ?? true),
                'notify_new_order' => array_key_exists('notify_new_order', $data) ? (bool) $data['notify_new_order'] : (bool) ($existingSettings->notify_new_order ?? true),
                'notify_chat' => array_key_exists('notify_chat', $data) ? (bool) $data['notify_chat'] : (bool) ($existingSettings->notify_chat ?? true),
                'vehicle' => $resolvedVehicleType !== null
                    ? $resolvedVehicleType
                    : ($existingSettings->vehicle ?? ($profile->driver_vehicle_type ?? 'Motorcycle')),
                'note' => $nextNote,
                'updated_at' => $now,
                'created_at' => $existingSettings->created_at ?? $now,
            ],
        );

        $drivers = $this->buildDriversForTenant($tenantId);
        $updatedDriver = collect($drivers)->firstWhere('id', (string) $profile->id);

        return ApiResponse::ok([
            'driver' => $updatedDriver,
            'drivers' => $drivers,
        ]);
    }

    /**
     * Remove/deactivate a delivery driver profile.
     */
    public function deleteDriver(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $profile = DB::table('staff_profiles')
            ->where('tenant_id', $tenantId)
            ->where('id', $id)
            ->first();

        if (! $profile) {
            return ApiResponse::error('resource.not_found', 'Delivery driver not found.', 404);
        }

        if ($request->user() && (string) $profile->user_id === (string) $request->user()->id) {
            return ApiResponse::error('validation.failed', 'You cannot deactivate your own account.', 422);
        }

        // R2-H08: Never allow deactivating Tenant Owner or Platform Admin via Delivery Desk (matches StaffController::destroy)
        $targetUser = DB::table('users')->where('id', $profile->user_id)->first(['id', 'kind']);
        $targetRole = app(PermissionResolver::class)->roleForUser((string) $profile->user_id, $tenantId);
        $isTenantOwner = $targetRole === 'owner'
            || ($targetUser && (string) ($targetUser->kind ?? '') === 'platform');
        if (! $isTenantOwner && Schema::hasColumn('tenants', 'owner_user_id')) {
            $ownerUserId = DB::table('tenants')->where('id', $tenantId)->value('owner_user_id');
            if ($ownerUserId && (string) $ownerUserId === (string) $profile->user_id) {
                $isTenantOwner = true;
            }
        }
        if ($isTenantOwner) {
            return ApiResponse::error(
                'permission.denied',
                'The tenant owner account cannot be deactivated as a delivery driver.',
                403,
            );
        }

        // R2-H08: Verify target staff profile is actually a delivery driver (has delivery_partner_settings or driver role)
        $hasPartnerSettings = Schema::hasTable('delivery_partner_settings')
            && DB::table('delivery_partner_settings')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $profile->user_id)
                ->exists();
        $isDriverRole = in_array(strtolower((string) ($targetRole ?? '')), ['delivery', 'driver', 'delivery_partner', 'rider'], true);
        if (! $hasPartnerSettings && ! $isDriverRole) {
            return ApiResponse::error(
                'validation.not_a_driver',
                'Only delivery driver accounts can be deactivated from Delivery Desk.',
                422,
            );
        }

        DB::transaction(function () use ($tenantId, $id, $profile): void {
            $now = now();
            DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->where('id', $id)
                ->update(['status' => 'inactive', 'updated_at' => $now]);

            $hasOtherActiveProfile = DB::table('staff_profiles')
                ->where('user_id', $profile->user_id)
                ->where('status', 'active')
                ->exists();
            if (! $hasOtherActiveProfile) {
                DB::table('users')
                    ->where('id', $profile->user_id)
                    ->update(['status' => 'inactive', 'updated_at' => $now]);
            }

            if (Schema::hasTable('hrm_employees')) {
                DB::table('hrm_employees')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $profile->user_id)
                    ->update(['status' => 'terminated', 'updated_at' => $now]);
            }

            if (Schema::hasTable('personal_access_tokens')) {
                DB::table('personal_access_tokens')
                    ->where('tokenable_id', $profile->user_id)
                    ->delete();
            }

            if (Schema::hasTable('sessions')) {
                DB::table('sessions')
                    ->where('user_id', $profile->user_id)
                    ->delete();
            }
        });

        AuditLog::write($tenantId, $request->user()?->id, 'delivery_driver.deactivated', $id, [
            'user_id' => (string) $profile->user_id,
            'role' => $targetRole,
        ]);

        return ApiResponse::ok([
            'deleted' => true,
            'drivers' => $this->buildDriversForTenant($tenantId),
        ]);
    }

    /**
     * Authenticate a delivery driver into the Driver PWA strictly using staff email + password,
     * requiring an active staff profile with Delivery permissions in an active store.
     */
    public function driverPwaAuth(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['nullable', 'string', 'max:180'],
            'password' => ['nullable', 'string', 'max:160'],
            'identifier' => ['nullable', 'string', 'max:180'],
            'secret' => ['nullable', 'string', 'max:160'],
            'store_slug' => ['nullable', 'string', 'max:120'],
        ]);

        $email = strtolower(trim((string) ($data['email'] ?? $data['identifier'] ?? '')));
        $password = (string) ($data['password'] ?? $data['secret'] ?? '');

        if ($email === '' || $password === '' || ! filter_var($email, FILTER_VALIDATE_EMAIL)) {
            return ApiResponse::error(
                'validation.failed',
                'Enter a valid staff email address and password.',
                422
            );
        }

        // SEC-29: Per-identifier lockout (5 failed attempts -> 15 min cooldown)
        $lockIdentifier = hash('sha256', $email.'|'.(string) $request->ip());
        $lockKey = "driver_pwa_lock:{$lockIdentifier}";
        $failKey = "driver_pwa_fail:{$lockIdentifier}";
        if (Cache::has($lockKey)) {
            return ApiResponse::error(
                'auth.locked',
                'Too many failed login attempts. Try again in 15 minutes.',
                429
            );
        }

        $recordFailure = static function () use ($lockKey, $failKey): void {
            $attempts = (int) Cache::get($failKey, 0) + 1;
            Cache::put($failKey, $attempts, now()->addMinutes(15));
            if ($attempts >= 5) {
                Cache::put($lockKey, true, now()->addMinutes(15));
            }
        };

        $user = DB::table('users')
            ->whereRaw('LOWER(email) = ?', [$email])
            ->first();

        if (! $user || empty($user->password) || ! Hash::check($password, (string) $user->password)) {
            $recordFailure();

            return ApiResponse::error(
                'auth.invalid_credentials',
                'Invalid email or password. Please check your staff credentials.',
                401
            );
        }

        if ($user->status !== 'active') {
            $recordFailure();

            return ApiResponse::error(
                'auth.disabled',
                'This staff account is suspended or inactive.',
                403
            );
        }

        // ARCH-001: Pre-auth lookup across tenant-scoped tables must bypass RLS, then bind tenant context after auth
        [$profiles, $authorizedProfile] = app(TenantContext::class)->withoutTenantScope(function () use ($user, $data): array {
            $profiles = DB::table('staff_profiles')
                ->join('tenants', 'tenants.id', '=', 'staff_profiles.tenant_id')
                ->where('staff_profiles.user_id', $user->id)
                ->where('staff_profiles.status', 'active')
                ->whereNull('tenants.deleted_at')
                ->where('tenants.status', '!=', 'suspended')
                ->select([
                    'staff_profiles.id as staff_id',
                    'staff_profiles.tenant_id',
                    'staff_profiles.user_id',
                    'staff_profiles.display_name',
                ])
                ->get();

            if (! empty($data['store_slug'])) {
                $slug = strtolower(trim((string) $data['store_slug']));
                $matchedTenantIds = collect();

                $storeTenantId = DB::table('stores')
                    ->whereRaw('LOWER(public_slug) = ?', [$slug])
                    ->whereNull('deleted_at')
                    ->value('tenant_id');
                if ($storeTenantId) {
                    $matchedTenantIds->push((string) $storeTenantId);
                }

                $directTenantId = DB::table('tenants')
                    ->whereRaw('LOWER(slug) = ?', [$slug])
                    ->whereNull('deleted_at')
                    ->value('id');
                if ($directTenantId) {
                    $matchedTenantIds->push((string) $directTenantId);
                }

                $profiles = $profiles->filter(
                    fn ($p) => $matchedTenantIds->contains((string) $p->tenant_id)
                )->values();
            }

            $resolver = app(PermissionResolver::class);
            $authorizedProfile = null;
            foreach ($profiles as $profile) {
                if ($resolver->hasDeliveryDriverAccess((string) $user->id, (string) $profile->tenant_id)) {
                    $authorizedProfile = $profile;
                    break;
                }
            }

            return [$profiles, $authorizedProfile];
        });

        if ($profiles->isEmpty()) {
            return ApiResponse::error(
                'auth.unauthorized',
                'No active store staff profile found for this email.',
                403
            );
        }

        if (! $authorizedProfile) {
            return ApiResponse::error(
                'permission.denied',
                'Access denied: your staff account does not have Delivery permissions. Ask your store administrator to assign the Delivery role or enable Delivery permissions in Team > Staff & Roles.',
                403
            );
        }

        app(TenantContext::class)->setTenantId((string) $authorizedProfile->tenant_id);

        if (! BusinessModules::isEnabledForTenant((string) $authorizedProfile->tenant_id, 'delivery')) {
            return ApiResponse::error(
                'module.disabled',
                'Delivery & Driver App module is disabled for this store.',
                403
            );
        }

        if (! PortalAuthController::isMethodEnabled((string) $authorizedProfile->tenant_id, 'driver', 'email_password')) {
            return ApiResponse::error(
                'auth.method_disabled',
                'Email & Password login is disabled for the Driver App.',
                403
            );
        }

        Cache::forget($failKey);
        Cache::forget($lockKey);

        $lifetime = $this->driverTokenLifetimeMinutes();

        $token = $this->issueDriverToken(
            (string) $authorizedProfile->tenant_id,
            (string) $authorizedProfile->staff_id,
            (string) $user->id,
            $lifetime,
        );

        if ($request->hasSession()) {
            $request->session()->put('driver_pwa_tenant_id', (string) $authorizedProfile->tenant_id);
            $request->session()->put('driver_pwa_staff_id', (string) $authorizedProfile->staff_id);
        }

        return ApiResponse::ok([
            'driver_token' => $token,
            'token' => $token,
            'expires_at' => now()->addMinutes($lifetime)->utc()->toIso8601String(),
            'staff_id' => (string) $authorizedProfile->staff_id,
            'tenant_id' => (string) $authorizedProfile->tenant_id,
            'name' => (string) ($authorizedProfile->display_name ?: $user->name),
            'email' => (string) $user->email,
        ]);
    }

    public function driverPwaLogout(Request $request): JsonResponse
    {
        $token = $this->presentedDriverToken($request);
        if (is_string($token) && $token !== '') {
            PortalTokenRevocation::revoke('driver', $token, now()->addDays(30));
        }
        if ($request->hasSession()) {
            $request->session()->forget(['driver_pwa_tenant_id', 'driver_pwa_staff_id']);
        }

        return ApiResponse::ok(['logged_out' => true]);
    }

    /**
     * GET /api/v1/driver-pwa/me
     * Lightweight driver profile + default store coords + duty status without loading 100 orders.
     */
    public function driverPwaMe(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver sign-in is required.', 401);
        }
        [$tenantId, $staffProfile, $user, $partnerSettings] = $resolved;
        $staffId = (string) $staffProfile->id;

        $defaultStore = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
        $storeMeta = $this->extractDriverStoreMeta($defaultStore);

        $driverGps = Cache::get("driver_gps:{$staffId}");
        $resolvedVehicleType = (property_exists($staffProfile, 'driver_vehicle_type') && ! empty($staffProfile->driver_vehicle_type))
            ? (string) $staffProfile->driver_vehicle_type
            : (string) ($partnerSettings->vehicle ?? 'Motorcycle');
        $resolvedVehicleNumber = (property_exists($staffProfile, 'driver_vehicle_number') && ! empty($staffProfile->driver_vehicle_number))
            ? (string) $staffProfile->driver_vehicle_number
            : null;
        $resolvedLicenseNumber = (property_exists($staffProfile, 'driver_license_number') && ! empty($staffProfile->driver_license_number))
            ? (string) $staffProfile->driver_license_number
            : null;
        $isOnline = property_exists($staffProfile, 'driver_is_online') && $staffProfile->driver_is_online !== null
            ? (bool) $staffProfile->driver_is_online
            : true;

        return ApiResponse::ok([
            'authenticated' => true,
            'driver' => [
                'id' => $staffId,
                'tenant_id' => $tenantId,
                'user_id' => (string) $staffProfile->user_id,
                'name' => (string) $staffProfile->display_name,
                'phone' => (string) ($user->phone_e164 ?? ''),
                'email' => (string) ($user->email ?? ''),
                'vehicle' => $resolvedVehicleType,
                'vehicle_type' => $resolvedVehicleType,
                'vehicle_number' => $resolvedVehicleNumber,
                'license_number' => $resolvedLicenseNumber,
                'is_online' => $isOnline,
                'driver_lat' => is_array($driverGps) && isset($driverGps['lat']) ? (float) $driverGps['lat'] : null,
                'driver_lng' => is_array($driverGps) && isset($driverGps['lng']) ? (float) $driverGps['lng'] : null,
                'battery_pct' => is_array($driverGps) && isset($driverGps['battery_pct']) ? (float) $driverGps['battery_pct'] : null,
                'share_phone' => (bool) ($partnerSettings->share_phone ?? true),
                'notify_new_order' => (bool) ($partnerSettings->notify_new_order ?? true),
                'notify_chat' => (bool) ($partnerSettings->notify_chat ?? true),
                'note' => $this->sanitizeNote((string) ($partnerSettings->note ?? '')),
                'store_name' => $storeMeta['name'],
                'store_address' => $storeMeta['address'],
                'store_city' => $storeMeta['city'],
                'store_lat' => $storeMeta['lat'],
                'store_lng' => $storeMeta['lng'],
                'store_has_coordinates' => $storeMeta['has_coords'],
            ],
        ]);
    }

    /**
     * POST /api/v1/driver-pwa/token/refresh
     * Rotates an active driver token to a fresh token with full TTL and revokes the previous token.
     */
    public function driverPwaRefreshToken(Request $request): JsonResponse
    {
        $oldToken = $this->presentedDriverToken($request);
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved || ! is_string($oldToken) || $oldToken === '') {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile, $user] = $resolved;

        if (! BusinessModules::isEnabledForTenant($tenantId, 'delivery')) {
            return ApiResponse::error(
                'module.disabled',
                'Delivery & Driver App module is disabled for this store.',
                403
            );
        }

        // F-18: Atomic cache lock + 60-second grace window on superseded driver token so concurrent
        // 10s/15s polling requests never trigger spurious 401 logouts mid-delivery.
        $oldHash = hash('sha256', $oldToken);
        $rotatedCacheKey = "driver_token_rotated:{$oldHash}";
        $lifetime = $this->driverTokenLifetimeMinutes();

        $payload = Cache::lock("driver_token_refresh:{$oldHash}", 10)->block(5, function () use ($tenantId, $staffProfile, $user, $oldToken, $rotatedCacheKey, $lifetime): array {
            $cached = Cache::get($rotatedCacheKey);
            if (is_array($cached) && ! empty($cached['token'])) {
                return $cached;
            }

            $newToken = $this->issueDriverToken(
                $tenantId,
                (string) $staffProfile->id,
                (string) $user->id,
                $lifetime,
            );
            PortalTokenRevocation::revoke('driver', $oldToken, now()->addDays(30), graceSeconds: 60);

            $result = [
                'token' => $newToken,
                'driver_token' => $newToken,
                'expires_at' => now()->addMinutes($lifetime)->utc()->toIso8601String(),
                'grace_seconds' => 60,
            ];
            Cache::put($rotatedCacheKey, $result, now()->addSeconds(60));

            return $result;
        });

        return ApiResponse::ok($payload);
    }

    /**
     * Real-time Driver PWA feed: returns driver profile, incoming offers, active routes,
     * completed deliveries, and driver performance statistics.
     */
    public function driverPwaFeed(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver sign-in is required.', 401);
        }

        [$tenantId, $staffProfile, $user, $partnerSettings] = $resolved;
        $staffId = (string) $staffProfile->id;

        $storesById = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->get()
            ->keyBy('id');
        $defaultStore = $storesById->first();

        $extractStoreMeta = static function (?object $storeObj): array {
            if (! $storeObj) {
                return [
                    'name' => 'Retail Store',
                    'address' => 'Storefront Pickup',
                    'city' => '',
                    'lat' => null,
                    'lng' => null,
                    'has_coords' => false,
                ];
            }
            $sSettings = ! empty($storeObj->settings)
                ? (is_string($storeObj->settings) ? json_decode($storeObj->settings, true) : (array) $storeObj->settings)
                : [];
            $onlineCfg = is_array($sSettings['online_store'] ?? null)
                ? $sSettings['online_store']
                : (is_array($sSettings['online_store_settings'] ?? null) ? $sSettings['online_store_settings'] : []);
            $contactCfg = is_array($onlineCfg['contact'] ?? null) ? $onlineCfg['contact'] : [];

            $sName = (string) ($storeObj->name ?? 'Retail Store');
            $sCity = (string) ($storeObj->city ?? ($contactCfg['city'] ?? ''));
            $sAddr = trim((string) (($storeObj->address_line ?? ($contactCfg['storeAddress'] ?? ($contactCfg['address'] ?? ''))).($sCity ? ", {$sCity}" : ''))) ?: $sName;

            $rawLat = isset($storeObj->lat) && is_numeric($storeObj->lat)
                ? (float) $storeObj->lat
                : (isset($contactCfg['storeLatitude']) && is_numeric($contactCfg['storeLatitude']) ? (float) $contactCfg['storeLatitude'] : null);
            $rawLng = isset($storeObj->lng) && is_numeric($storeObj->lng)
                ? (float) $storeObj->lng
                : (isset($contactCfg['storeLongitude']) && is_numeric($contactCfg['storeLongitude']) ? (float) $contactCfg['storeLongitude'] : null);

            $hasCoords = $rawLat !== null && $rawLng !== null;

            return [
                'name' => $sName,
                'address' => $sAddr,
                'city' => $sCity,
                'lat' => $hasCoords ? $rawLat : null,
                'lng' => $hasCoords ? $rawLng : null,
                'has_coords' => $hasCoords,
            ];
        };

        $defaultMeta = $extractStoreMeta($defaultStore);
        $storeName = $defaultMeta['name'];
        $storeCity = $defaultMeta['city'];
        $storeAddress = $defaultMeta['address'];
        $storeLat = $defaultMeta['lat'];
        $storeLng = $defaultMeta['lng'];
        $storeHasCoords = $defaultMeta['has_coords'];

        $rawStoreTz = trim((string) ($defaultStore->timezone ?? ''));
        $storeTz = ($rawStoreTz !== '' && in_array($rawStoreTz, timezone_identifiers_list(), true))
            ? $rawStoreTz
            : 'Asia/Kolkata';

        // F-40: Filter by driver (own assigned/completed orders OR unassigned 'ready' offers) BEFORE applying limit()
        // so high-volume tenants with many other drivers never push this driver's active orders out of the feed.
        $orders = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where('fulfillment', 'delivery')
            ->whereNotIn('status', ['awaiting_payment', 'cancelled', 'rejected', 'voided'])
            ->where(function ($q) use ($staffId): void {
                $q->where('delivery_staff_id', $staffId)
                    ->orWhere(function ($offer): void {
                        $offer->where('status', 'ready')
                            ->whereNotIn('delivery_status', ['delivered', 'failed'])
                            ->where(function ($unassigned): void {
                                $unassigned->whereNull('delivery_staff_id')
                                    ->orWhere('delivery_status', 'unassigned');
                            });
                    });
            })
            ->orderByDesc('created_at')
            ->limit(150)
            ->get();

        $orderIds = $orders->pluck('id');
        $linesByOrder = DB::table('order_lines')
            ->whereIn('order_id', $orderIds)
            ->get(['order_id', 'name_snapshot', 'qty', 'unit_price_paise'])
            ->groupBy('order_id');

        $deliveriesByOrder = collect();
        if ($orderIds->isNotEmpty() && Schema::hasTable('deliveries')) {
            $delCols = ['order_id'];
            if (Schema::hasColumn('deliveries', 'proof_photo_url')) {
                $delCols[] = 'proof_photo_url';
            }
            if (Schema::hasColumn('deliveries', 'proof_note')) {
                $delCols[] = 'proof_note';
            }
            if (count($delCols) > 1) {
                $deliveriesByOrder = DB::table('deliveries')
                    ->whereIn('order_id', $orderIds)
                    ->get($delCols)
                    ->keyBy('order_id');
            }
        }

        $maskedCallingService = app(MaskedCallingService::class);
        $voiceCfg = $maskedCallingService->getConfig((string) $tenantId);
        $brandCallerId = $maskedCallingService->brandCallerId($voiceCfg);
        $voiceCredsReady = $maskedCallingService->hasConfiguredCredentials($voiceCfg);
        $hasValidDriverPhone = $maskedCallingService->normalizePhoneE164((string) ($user->phone_e164 ?? '')) !== '';

        $enriched = $orders->map(function ($order) use ($linesByOrder, $deliveriesByOrder, $storesById, $defaultStore, $extractStoreMeta, $storeTz, $staffId, $maskedCallingService, $voiceCfg, $brandCallerId, $voiceCredsReady, $hasValidDriverPhone, $tenantId) {
            $orderLines = collect($linesByOrder->get($order->id, []));
            $deliveryMeta = $deliveriesByOrder->get($order->id);
            $proofPhotoUrl = ($deliveryMeta && property_exists($deliveryMeta, 'proof_photo_url') && ! empty($deliveryMeta->proof_photo_url))
                ? (string) $deliveryMeta->proof_photo_url
                : null;
            $failureNote = ($deliveryMeta && property_exists($deliveryMeta, 'proof_note') && ! empty($deliveryMeta->proof_note))
                ? (string) $deliveryMeta->proof_note
                : null;
            $address = $order->address_snapshot
                ? (is_string($order->address_snapshot) ? json_decode($order->address_snapshot, true) : (array) $order->address_snapshot)
                : [];

            $orderStore = ($order->store_id && $storesById->has($order->store_id))
                ? $storesById->get($order->store_id)
                : $defaultStore;
            $sMeta = $extractStoreMeta($orderStore);
            $orderStoreSettings = $orderStore && ! empty($orderStore->settings)
                ? (is_string($orderStore->settings) ? (json_decode($orderStore->settings, true) ?: []) : (array) $orderStore->settings)
                : [];
            $orderMaskedCalling = $maskedCallingService->isEnabledForStoreSettings($orderStoreSettings, $voiceCfg, (string) $tenantId);

            $rawCustLat = isset($order->latitude) && is_numeric($order->latitude)
                ? (float) $order->latitude
                : (isset($address['latitude']) && is_numeric($address['latitude']) ? (float) $address['latitude'] : null);
            $rawCustLng = isset($order->longitude) && is_numeric($order->longitude)
                ? (float) $order->longitude
                : (isset($address['longitude']) && is_numeric($address['longitude']) ? (float) $address['longitude'] : null);
            $hasCustomerCoords = $rawCustLat !== null && $rawCustLng !== null;

            $addrText = (string) (
                $address['address']
                ?? ($address['address_line']
                ?? ($address['formatted_address']
                ?? ($address['line1']
                ?? ($order->address_line ?? ''))))
            );
            $cityText = (string) ($address['city'] ?? $sMeta['city']);
            $pincodeText = (string) ($address['pincode'] ?? '');
            $landmark = (string) ($address['landmark'] ?? '');
            $fullDestText = trim(implode(', ', array_filter([$addrText, $cityText, $pincodeText]))) ?: 'Customer Location';

            $distanceKm = null;
            $etaMinutes = null;
            if ($hasCustomerCoords && $sMeta['has_coords']) {
                $distanceKm = $this->calculateDistanceKm($sMeta['lat'], $sMeta['lng'], $rawCustLat, $rawCustLng);
                $etaMinutes = max(5, min(90, (int) round($distanceKm * 3.8 + 4)));
            }

            $deliveryFeePaise = (int) ($order->delivery_fee_paise ?? 0);
            $tipPaise = (int) ($order->tip_paise ?? 0);
            $totalPaise = (int) ($order->total_paise ?? 0);
            $giftCardDiscountPaise = max(0, (int) ($order->gift_card_discount_paise ?? 0));
            $codDuePaise = (in_array(strtolower((string) ($order->payment_method ?? '')), ['cod', 'pay_at_store'], true)
                && ! in_array(strtolower((string) ($order->payment_status ?? '')), ['captured', 'paid', 'succeeded'], true))
                ? $this->codDuePaise($order)
                : 0;

            $createdAtUtc = $order->created_at
                ? Carbon::parse((string) $order->created_at, config('app.timezone', 'UTC'))->utc()
                : now()->utc();
            $updatedAtUtc = $order->updated_at
                ? Carbon::parse((string) $order->updated_at, config('app.timezone', 'UTC'))->utc()
                : $createdAtUtc;
            $deliveredAtUtc = ! empty($order->delivered_at)
                ? Carbon::parse((string) $order->delivered_at, config('app.timezone', 'UTC'))->utc()
                : null;
            $deliverByTime = $createdAtUtc->copy()->timezone($storeTz)->addMinutes($etaMinutes ?? 35)->format('H:i');

            $defaultNavUrl = $hasCustomerCoords
                ? ($sMeta['has_coords']
                    ? "https://www.google.com/maps/dir/?api=1&origin={$sMeta['lat']},{$sMeta['lng']}&destination={$rawCustLat},{$rawCustLng}&travelmode=driving"
                    : "https://www.google.com/maps/dir/?api=1&destination={$rawCustLat},{$rawCustLng}&travelmode=driving")
                : ('https://www.google.com/maps/dir/?api=1&destination='.rawurlencode($fullDestText).'&travelmode=driving');

            $statusStr = (string) ($order->status ?: 'placed');
            $deliveryStatusStr = (string) ($order->delivery_status ?: 'unassigned');
            $isAssignedToDriver = ! empty($order->delivery_staff_id) && (string) $order->delivery_staff_id === $staffId;
            $isFailedOrder = strtolower($statusStr) === 'delivery_failed' || strtolower($deliveryStatusStr) === 'failed';
            $isTerminalOrder = in_array(strtolower($statusStr), MaskedCallingService::TERMINAL_ORDER_STATUSES, true)
                || $isFailedOrder
                || strtolower($deliveryStatusStr) === 'delivered';
            $isActiveAssigned = $isAssignedToDriver && ! $isTerminalOrder && $deliveryStatusStr !== 'unassigned';
            $rawCustomerPhone = trim((string) ($order->customer_phone ?: ''));
            $hasValidCustomerPhone = $rawCustomerPhone !== '' && $maskedCallingService->normalizePhoneE164($rawCustomerPhone) !== '';

            // Privacy hardening: NEVER expose raw customer phone on unassigned incoming offers or completed/failed orders,
            // and hide raw phone on active orders whenever masked delivery calling is enabled.
            $exposedCustomerPhone = ($isActiveAssigned && ! $orderMaskedCalling) ? $rawCustomerPhone : '';
            // Allow calling on active assigned orders (when both phones valid) OR delivered orders within MaskedCallingService grace window
            // (when masked calling bridge is enabled + configured so raw customer phone stays redacted).
            $isWithinPostDeliveryGrace = $isAssignedToDriver
                && $isTerminalOrder
                && ! $isFailedOrder
                && $orderMaskedCalling
                && $voiceCredsReady
                && $maskedCallingService->isWithinPostDeliveryGraceWindow($order, $voiceCfg);
            $canCallCustomer = $hasValidCustomerPhone
                && $hasValidDriverPhone
                && ($isActiveAssigned || $isWithinPostDeliveryGrace);

            return [
                'id' => (string) $order->id,
                'number' => (string) $order->number,
                'status' => $statusStr,
                'delivery_status' => $deliveryStatusStr,
                'packing_ready' => in_array($statusStr, ['ready', 'partner_assigned', 'out_for_delivery', 'arrived'], true),
                'fulfillment' => (string) ($order->fulfillment ?: 'delivery'),
                'delivery_staff_id' => $order->delivery_staff_id ? (string) $order->delivery_staff_id : null,
                'delivery_staff_name' => $order->delivery_staff_name ? (string) $order->delivery_staff_name : null,
                'customer_name' => (string) ($order->customer_name ?: 'Online Customer'),
                'customer_phone' => $exposedCustomerPhone,
                'masked_calling_enabled' => $orderMaskedCalling,
                'can_call_customer' => $canCallCustomer,
                'brand_caller_id' => $brandCallerId,
                'address' => $addrText,
                'city' => $cityText,
                'pincode' => $pincodeText,
                'landmark' => $landmark ?: null,
                'order_notes' => (string) ($order->order_notes ?? ($address['special_instructions'] ?? '')),
                'has_coordinates' => $hasCustomerCoords,
                'latitude' => $hasCustomerCoords ? $rawCustLat : null,
                'longitude' => $hasCustomerCoords ? $rawCustLng : null,
                'live_location_url' => $order->live_location_url ?: ($address['live_location_url'] ?? $defaultNavUrl),
                'store_name' => $sMeta['name'],
                'store_address' => $sMeta['address'],
                'store_lat' => $sMeta['lat'],
                'store_lng' => $sMeta['lng'],
                'store_has_coordinates' => $sMeta['has_coords'],
                'total_paise' => $totalPaise,
                'gift_card_discount_paise' => $giftCardDiscountPaise,
                'cod_due_paise' => $codDuePaise,
                'delivery_fee_paise' => $deliveryFeePaise,
                'tip_paise' => $tipPaise,
                'earning_paise' => $deliveryFeePaise + $tipPaise,
                'payment_method' => (string) ($order->payment_method ?: 'cod'),
                'payment_status' => (string) ($order->payment_status ?: 'pending'),
                'distance_km' => $distanceKm,
                'eta_minutes' => $etaMinutes,
                'deliver_by_time' => $deliverByTime,
                'otp_required' => OrderDeliveryPolicy::orderRequiresDeliveryOtpForStoreRow($orderStore, $order),
                'proof_photo_url' => $proofPhotoUrl,
                'failure_note' => $failureNote,
                'items_count' => (float) $orderLines->sum('qty'),
                'lines' => $orderLines->map(fn ($l) => [
                    'name' => (string) $l->name_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'total_paise' => (int) round($l->qty * $l->unit_price_paise),
                ])->values()->all(),
                'created_at' => IsoTime::toIso($createdAtUtc),
                'updated_at' => IsoTime::toIso($updatedAtUtc),
                'delivered_at' => IsoTime::toIso($deliveredAtUtc),
                '_local_bucket_date' => ($deliveredAtUtc ?? $updatedAtUtc)->copy()->timezone($storeTz)->toDateString(),
            ];
        });

        // 1. Incoming offers: STRICTLY 'ready' unassigned online delivery orders (NEVER leak placed/accepted/packing/awaiting_payment!)
        $incomingOffers = $enriched->filter(function (array $o) {
            if ($o['status'] !== 'ready') {
                return false;
            }
            if (in_array($o['delivery_status'], ['delivered', 'failed'], true)) {
                return false;
            }

            return $o['delivery_status'] === 'unassigned' || empty($o['delivery_staff_id']);
        })->values();

        // 2. Active orders strictly assigned to this driver (exclude delivered & failed deliveries)
        $activeOrders = $enriched->filter(function (array $o) use ($staffId) {
            if (
                in_array($o['status'], ['delivered', 'picked_up', 'delivery_failed', 'cancelled', 'rejected', 'voided'], true)
                || in_array($o['delivery_status'], ['delivered', 'failed'], true)
            ) {
                return false;
            }

            return $o['delivery_staff_id'] === $staffId;
        })->values();

        // 3. Clean separation: completed_orders = strictly delivered/picked_up ONLY; failed_orders = strictly failed ONLY (never duplicated!)
        $failedOrders = $enriched->filter(function (array $o) use ($staffId) {
            $isFailed = $o['status'] === 'delivery_failed' || $o['delivery_status'] === 'failed';

            return $isFailed && $o['delivery_staff_id'] === $staffId;
        })->values();

        $deliveredOnlyOrders = $enriched->filter(function (array $o) use ($staffId) {
            if ($o['status'] === 'delivery_failed' || $o['delivery_status'] === 'failed') {
                return false;
            }
            $isDelivered = in_array($o['status'], ['delivered', 'picked_up'], true)
                || $o['delivery_status'] === 'delivered';

            return $isDelivered && $o['delivery_staff_id'] === $staffId;
        })->values();

        $completedOrders = $deliveredOnlyOrders;

        // 4. Real Platform Delivery Statistics (failed deliveries never count as completed earnings/COD)
        $totalDeliveries = $deliveredOnlyOrders->count();
        $failedCount = $failedOrders->count();
        $attemptTotal = $totalDeliveries + $failedCount;
        $onTimeRatePct = $attemptTotal > 0
            ? (int) round(($totalDeliveries / $attemptTotal) * 100)
            : 100;
        $deliveredOrderValuePaise = (int) $deliveredOnlyOrders->sum('total_paise');
        $deliveryFeesPaise = (int) $deliveredOnlyOrders->sum('delivery_fee_paise');
        $tipsPaise = (int) $deliveredOnlyOrders->sum('tip_paise');
        $totalDistanceKm = round((float) $deliveredOnlyOrders->sum(fn (array $o) => (float) ($o['distance_km'] ?? 0)) + (float) $activeOrders->sum(fn (array $o) => (float) ($o['distance_km'] ?? 0)), 1);
        $etaEntries = $deliveredOnlyOrders->concat($activeOrders)->filter(fn (array $o) => $o['eta_minutes'] !== null);
        $avgEta = $etaEntries->isNotEmpty()
            ? (int) round((float) $etaEntries->avg('eta_minutes'))
            : 0;

        $onRoadCount = $activeOrders->filter(fn (array $o) => in_array($o['delivery_status'], ['out_for_delivery', 'arrived'], true))->count();
        $assignedCount = $activeOrders->count();
        // F-30: Bucket "today" and 7-day chart in the store's local timezone (default Asia/Kolkata)
        $todayStr = now($storeTz)->toDateString();
        $deliveredTodayCount = $deliveredOnlyOrders->filter(fn (array $o) => ($o['_local_bucket_date'] ?? '') === $todayStr)->count();

        // Calculate real COD cash in hand: unsettled rider_earnings_ledger COD + today's unlogged delivered COD due (never raw total_paise)
        $ledgerCodCollectedPaise = 0;
        $ledgerCodRemittedPaise = 0;
        $ledgerCodOrderIds = [];
        if (Schema::hasTable('rider_earnings_ledger')) {
            $codLedgerRows = DB::table('rider_earnings_ledger')
                ->where('tenant_id', $tenantId)
                ->where('driver_user_id', (string) $user->id)
                ->whereIn('entry_type', ['cod_collected', 'cod_remitted'])
                ->get(['order_id', 'entry_type', 'amount_paise', 'status']);
            foreach ($codLedgerRows as $lRow) {
                if ($lRow->entry_type === 'cod_collected') {
                    if (! empty($lRow->order_id)) {
                        $ledgerCodOrderIds[(string) $lRow->order_id] = true;
                    }
                    if ($lRow->status === 'posted') {
                        $ledgerCodCollectedPaise += (int) $lRow->amount_paise;
                    }
                } elseif ($lRow->entry_type === 'cod_remitted' && $lRow->status === 'posted') {
                    $ledgerCodRemittedPaise += (int) $lRow->amount_paise;
                }
            }
        }
        $todayUnloggedDeliveredCodPaise = (int) $deliveredOnlyOrders
            ->filter(function (array $o) use ($todayStr, $ledgerCodOrderIds): bool {
                if (! in_array($o['payment_method'], ['cod', 'pay_at_store'], true)) {
                    return false;
                }
                if (isset($ledgerCodOrderIds[$o['id']])) {
                    return false;
                }

                return ($o['_local_bucket_date'] ?? '') === $todayStr;
            })
            ->sum('cod_due_paise');

        $codCashInHandPaise = max(0, $ledgerCodCollectedPaise - $ledgerCodRemittedPaise) + $todayUnloggedDeliveredCodPaise;

        $allTrackedOrders = $deliveredOnlyOrders->concat($activeOrders);
        $codOrdersCount = $allTrackedOrders->filter(fn (array $o) => in_array($o['payment_method'], ['cod', 'pay_at_store'], true))->count();
        $prepaidOrdersCount = $allTrackedOrders->count() - $codOrdersCount;

        // F-30: Build 7-day weekly bar & sparkline series in store local timezone (default Asia/Kolkata)
        $weeklyBars = [];
        $activeDaysCount = 0;
        for ($i = 6; $i >= 0; $i--) {
            $day = now($storeTz)->subDays($i);
            $dayStr = $day->toDateString();
            $dayOrders = $deliveredOnlyOrders->filter(fn (array $o) => ($o['_local_bucket_date'] ?? '') === $dayStr);
            $cnt = $dayOrders->count();
            $orderVal = (int) $dayOrders->sum('total_paise');
            $feesVal = (int) $dayOrders->sum('delivery_fee_paise') + (int) $dayOrders->sum('tip_paise');
            if ($cnt > 0) {
                $activeDaysCount++;
            }
            $weeklyBars[] = [
                'day' => $day->format('D'),
                'date' => $dayStr,
                'deliveries' => $cnt,
                'order_value_paise' => $orderVal,
                'earnings_paise' => $feesVal,
            ];
        }

        $stripInternal = static function (array $o): array {
            unset($o['_local_bucket_date']);

            return $o;
        };

        $driverGps = Cache::get("driver_gps:{$staffId}");
        $hardwareTelemetry = $this->resolveDriverHardwareTelemetry((string) $tenantId, $staffId);
        $resolvedVehicleType = (property_exists($staffProfile, 'driver_vehicle_type') && ! empty($staffProfile->driver_vehicle_type))
            ? (string) $staffProfile->driver_vehicle_type
            : (string) ($partnerSettings->vehicle ?? 'Motorcycle');
        $resolvedVehicleNumber = (property_exists($staffProfile, 'driver_vehicle_number') && ! empty($staffProfile->driver_vehicle_number))
            ? (string) $staffProfile->driver_vehicle_number
            : null;
        $resolvedLicenseNumber = (property_exists($staffProfile, 'driver_license_number') && ! empty($staffProfile->driver_license_number))
            ? (string) $staffProfile->driver_license_number
            : null;
        $isOnline = property_exists($staffProfile, 'driver_is_online') && $staffProfile->driver_is_online !== null
            ? (bool) $staffProfile->driver_is_online
            : true;

        return ApiResponse::ok([
            'authenticated' => true,
            'driver' => [
                'id' => $staffId,
                'user_id' => (string) $staffProfile->user_id,
                'name' => (string) $staffProfile->display_name,
                'phone' => (string) ($user->phone_e164 ?? ''),
                'email' => (string) ($user->email ?? ''),
                'vehicle' => $resolvedVehicleType,
                'vehicle_type' => $resolvedVehicleType,
                'vehicle_number' => $resolvedVehicleNumber,
                'license_number' => $resolvedLicenseNumber,
                'is_online' => $isOnline,
                'driver_lat' => is_array($driverGps) && isset($driverGps['lat']) ? (float) $driverGps['lat'] : null,
                'driver_lng' => is_array($driverGps) && isset($driverGps['lng']) ? (float) $driverGps['lng'] : null,
                'battery_pct' => is_array($driverGps) && isset($driverGps['battery_pct']) ? (float) $driverGps['battery_pct'] : null,
                'gps_source' => $hardwareTelemetry['gps_source'],
                'hardware_device_active' => $hardwareTelemetry['hardware_device_active'],
                'hardware_last_ping_at' => $hardwareTelemetry['hardware_last_ping_at'],
                'share_phone' => (bool) ($partnerSettings->share_phone ?? true),
                'notify_new_order' => (bool) ($partnerSettings->notify_new_order ?? true),
                'notify_chat' => (bool) ($partnerSettings->notify_chat ?? true),
                'note' => $this->sanitizeNote((string) ($partnerSettings->note ?? '')),
                'store_name' => $storeName,
                'store_address' => $storeAddress,
                'store_city' => $storeCity,
                'store_lat' => $storeLat,
                'store_lng' => $storeLng,
                'store_has_coordinates' => $storeHasCoords,
            ],
            'available_drivers' => [],
            'incoming_offers' => $incomingOffers->map($stripInternal)->values(),
            'active_orders' => $activeOrders->map($stripInternal)->values(),
            'completed_orders' => $completedOrders->take(25)->map($stripInternal)->values(),
            'delivered_orders' => $deliveredOnlyOrders->take(25)->map($stripInternal)->values(),
            'failed_orders' => $failedOrders->take(25)->map($stripInternal)->values(),
            'statistics' => [
                'avg_eta_minutes' => $avgEta,
                'total_deliveries' => $totalDeliveries,
                'failed_count' => $failedCount,
                'on_time_rate_pct' => $onTimeRatePct,
                'delivered_today_count' => $deliveredTodayCount,
                'assigned_count' => $assignedCount,
                'on_road_count' => $onRoadCount,
                'delivered_order_value_paise' => $deliveredOrderValuePaise,
                'delivery_fees_paise' => $deliveryFeesPaise,
                'tips_paise' => $tipsPaise,
                'earnings_paise' => $deliveryFeesPaise + $tipsPaise,
                'active_days' => $activeDaysCount,
                'total_distance_km' => $totalDistanceKm,
                'cod_cash_in_hand_paise' => $codCashInHandPaise,
                'cod_orders_count' => $codOrdersCount,
                'prepaid_orders_count' => $prepaidOrdersCount,
                'weekly_bars' => $weeklyBars,
            ],
        ]);
    }

    /**
     * Driver accepts an incoming online order offer from the Driver PWA.
     * Strictly requires status = 'ready' (or already assigned to this driver in ['partner_assigned', 'ready'])
     * and runs atomically inside DB::transaction + lockForUpdate().
     */
    public function driverPwaAccept(Request $request, string $orderId): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile, $user] = $resolved;

        $outcome = DB::transaction(function () use ($tenantId, $staffProfile, $user, $orderId): array {
            $order = DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($orderId) {
                    $q->where('id', $orderId)->orWhere('number', $orderId);
                })
                ->lockForUpdate()
                ->first();

            if (! $order) {
                return ['error' => 'resource.not_found', 'message' => 'Order not found.', 'http' => 404];
            }
            if ($order->fulfillment !== 'delivery') {
                return ['error' => 'order.invalid_fulfillment', 'message' => 'Only online delivery orders can be accepted in the Driver App.', 'http' => 422];
            }
            if (in_array((string) $order->status, ['delivered', 'picked_up', 'cancelled', 'rejected', 'voided'], true)) {
                return ['error' => 'order.already_closed', 'message' => 'This order is already completed or cancelled.', 'http' => 422];
            }
            if (! empty($order->delivery_staff_id) && (string) $order->delivery_staff_id !== (string) $staffProfile->id && $order->delivery_status !== 'unassigned') {
                return ['error' => 'order.already_assigned', 'message' => 'Another delivery partner has already claimed this order.', 'http' => 409];
            }

            $assignedToMe = ! empty($order->delivery_staff_id) && (string) $order->delivery_staff_id === (string) $staffProfile->id;
            $acceptableState = ((string) $order->status === 'ready')
                || ($assignedToMe && in_array((string) $order->status, ['partner_assigned', 'ready'], true));
            if (! $acceptableState) {
                return [
                    'error' => 'order.not_ready',
                    'message' => 'Only orders marked Ready for Dispatch can be accepted by a driver.',
                    'http' => 422,
                ];
            }

            $now = now();
            DB::table('orders')->where('id', $order->id)->update([
                'delivery_staff_id' => (string) $staffProfile->id,
                'delivery_staff_name' => (string) $staffProfile->display_name,
                'delivery_staff_phone' => (string) ($user->phone_e164 ?? ''),
                'delivery_status' => 'assigned',
                'status' => 'partner_assigned',
                'updated_at' => $now,
            ]);

            if (Schema::hasTable('deliveries')) {
                $existingDelivery = DB::table('deliveries')->where('order_id', $order->id)->first();
                if ($existingDelivery) {
                    DB::table('deliveries')->where('order_id', $order->id)->update([
                        'status' => 'assigned',
                        'updated_at' => $now,
                    ]);
                } else {
                    DB::table('deliveries')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'order_id' => $order->id,
                        'otp_hash' => '',
                        'otp_attempts' => 0,
                        'status' => 'assigned',
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }

            DB::table('order_status_events')->insert([
                'id' => (string) Str::uuid7(),
                'order_id' => $order->id,
                'from_status' => $order->status,
                'to_status' => 'partner_assigned',
                'actor_id' => $staffProfile->user_id,
                'note' => "Accepted in Driver PWA by {$staffProfile->display_name}",
                'created_at' => $now,
            ]);

            return [
                'ok' => true,
                'order' => DB::table('orders')->where('id', $order->id)->first(),
            ];
        });

        if (isset($outcome['error'])) {
            return ApiResponse::error($outcome['error'], $outcome['message'], $outcome['http']);
        }

        $freshOrder = $outcome['order'];
        try {
            $dispatchStoreId = (string) ($freshOrder->allocated_store_id ?: $freshOrder->store_id);
            $acceptPayload = [
                'order_id' => (string) $freshOrder->id,
                'order_number' => (string) ($freshOrder->number ?? ''),
                'status' => 'partner_assigned',
                'delivery_status' => 'assigned',
                'delivery_staff_id' => (string) $staffProfile->id,
                'delivery_staff_name' => (string) $staffProfile->display_name,
                'store_id' => (string) $freshOrder->store_id,
            ];
            InAppNotificationService::dispatch(
                tenantId: $tenantId,
                category: 'delivery',
                eventKey: 'delivery.assigned',
                title: "Driver Assigned: Order #{$freshOrder->number}",
                body: "{$staffProfile->display_name} accepted delivery order #{$freshOrder->number}.",
                actionUrl: '/delivery-desk',
                meta: $acceptPayload,
                storeId: $dispatchStoreId,
                audience: 'staff',
            );
            RealtimeBroker::publish($tenantId, 'delivery.updated', $acceptPayload, storeId: $dispatchStoreId, audience: 'staff');
            RealtimeBroker::publish($tenantId, 'order.updated', $acceptPayload, storeId: $dispatchStoreId, audience: 'staff');
            $trackingToken = app(StorefrontCustomerAuthService::class)
                ->makeOrderTrackingToken((string) $freshOrder->id, $tenantId);
            RealtimeBroker::registerPublicOrderToken($trackingToken, (string) $freshOrder->id, $tenantId);
            RealtimeBroker::publishPublicOrder($trackingToken, 'delivery.updated', $acceptPayload);

            app(StoreOrderNotifier::class)->onStatusChanged(
                $tenantId,
                $freshOrder,
                'partner_assigned'
            );
        } catch (\Throwable) {
        }

        return ApiResponse::ok([
            'accepted' => true,
            'order_id' => (string) $freshOrder->id,
            'status' => 'partner_assigned',
            'delivery_status' => 'assigned',
            'delivery_staff_name' => (string) $staffProfile->display_name,
        ]);
    }

    /**
     * Driver updates order status in the Driver PWA (out_for_delivery, arrived, delivered, failed, declined).
     */
    public function driverPwaStatus(Request $request, string $orderId): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile, $user] = $resolved;

        $data = $request->validate([
            'status' => ['required', 'in:assigned,out_for_delivery,arrived,delivered,failed,declined'],
            'otp' => ['nullable', 'string', 'max:12'],
            'note' => ['nullable', 'string', 'max:500'],
            'proof_photo_url' => ['nullable', 'string', 'max:512'],
            'cod_collected_paise' => ['nullable', 'integer', 'min:0'],
        ]);

        $now = now();
        $note = isset($data['note']) && trim((string) $data['note']) !== '' ? trim((string) $data['note']) : null;
        $providedOtp = trim((string) ($data['otp'] ?? ''));

        if ($data['status'] === 'declined') {
            $declineOutcome = DB::transaction(function () use ($tenantId, $staffProfile, $orderId, $note, $now): array {
                $order = DB::table('orders')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($q) use ($orderId) {
                        $q->where('id', $orderId)->orWhere('number', $orderId);
                    })
                    ->lockForUpdate()
                    ->first();

                if (! $order) {
                    return ['error' => 'resource.not_found', 'message' => 'Order not found.', 'http' => 404];
                }
                if ((string) ($order->fulfillment ?? '') !== 'delivery') {
                    return ['error' => 'conflict.not_delivery_order', 'message' => 'Delivery status updates are only permitted for delivery orders.', 'http' => 422];
                }
                if (in_array((string) $order->status, ['cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true) || (string) ($order->delivery_status ?? '') === 'delivered') {
                    return ['error' => 'conflict.terminal_order', 'message' => 'Cannot update delivery status on a terminal or already delivered order.', 'http' => 422];
                }
                if ((string) $order->status === 'awaiting_payment') {
                    return ['error' => 'conflict.unpaid_order', 'message' => 'Cannot dispatch or update delivery status for an order awaiting payment.', 'http' => 422];
                }
                if (empty($order->delivery_staff_id) || (string) $order->delivery_staff_id !== (string) $staffProfile->id) {
                    return ['error' => 'auth.forbidden', 'message' => 'This order is not assigned to you. Accept a ready offer first.', 'http' => 403];
                }
                if (in_array((string) $order->status, ['out_for_delivery', 'arrived'], true) || in_array((string) ($order->delivery_status ?? ''), ['out_for_delivery', 'arrived'], true)) {
                    return ['error' => 'conflict.cannot_decline_in_transit', 'message' => 'Cannot decline an order that is already out for delivery or arrived.', 'http' => 409];
                }

                $resetStatus = (string) $order->status === 'partner_assigned'
                    ? 'ready'
                    : (string) $order->status;

                DB::table('orders')->where('id', $order->id)->update([
                    'delivery_staff_id' => null,
                    'delivery_staff_name' => null,
                    'delivery_staff_phone' => null,
                    'delivery_status' => 'unassigned',
                    'status' => $resetStatus,
                    'updated_at' => $now,
                ]);
                if (Schema::hasTable('deliveries')) {
                    DB::table('deliveries')->where('order_id', $order->id)->update([
                        'status' => 'unassigned',
                        'updated_at' => $now,
                    ]);
                }
                DB::table('order_status_events')->insert([
                    'id' => (string) Str::uuid7(),
                    'order_id' => $order->id,
                    'from_status' => $order->status,
                    'to_status' => $resetStatus,
                    'actor_id' => $staffProfile->user_id,
                    'note' => $note ?? "Order declined in Driver PWA by {$staffProfile->display_name}; returned to Ready queue",
                    'created_at' => $now,
                ]);
                AuditLog::write($tenantId, (string) $staffProfile->user_id, 'delivery.declined', (string) $order->id, [
                    'from_status' => (string) $order->status,
                    'to_status' => $resetStatus,
                    'driver_staff_id' => (string) $staffProfile->id,
                    'note' => $note,
                ]);

                return [
                    'declined' => true,
                    'order_id' => (string) $order->id,
                    'status' => $resetStatus,
                    'delivery_status' => 'unassigned',
                ];
            });

            if (isset($declineOutcome['error'])) {
                return ApiResponse::error($declineOutcome['error'], $declineOutcome['message'], $declineOutcome['http']);
            }

            try {
                $declinedOrder = DB::table('orders')->where('id', $declineOutcome['order_id'])->first();
                if ($declinedOrder) {
                    $declinedStoreId = (string) ($declinedOrder->allocated_store_id ?: $declinedOrder->store_id);
                    $declinedPayload = [
                        'order_id' => (string) $declinedOrder->id,
                        'order_number' => (string) ($declinedOrder->number ?? ''),
                        'status' => (string) $declineOutcome['status'],
                        'delivery_status' => 'unassigned',
                        'store_id' => (string) $declinedOrder->store_id,
                    ];
                    RealtimeBroker::publish($tenantId, 'delivery.updated', $declinedPayload, storeId: $declinedStoreId, audience: 'staff');
                    RealtimeBroker::publish($tenantId, 'order.updated', $declinedPayload, storeId: $declinedStoreId, audience: 'staff');
                    $trackingToken = app(StorefrontCustomerAuthService::class)
                        ->makeOrderTrackingToken((string) $declinedOrder->id, $tenantId);
                    RealtimeBroker::registerPublicOrderToken($trackingToken, (string) $declinedOrder->id, $tenantId);
                    RealtimeBroker::publishPublicOrder($trackingToken, 'delivery.updated', $declinedPayload);
                }
            } catch (\Throwable) {
            }

            return ApiResponse::ok($declineOutcome);
        }

        $order = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($orderId) {
                $q->where('id', $orderId)->orWhere('number', $orderId);
            })
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        // R2-H08: Reject non-delivery, terminal, and unpaid orders.
        if ((string) ($order->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error('conflict.not_delivery_order', 'Delivery status updates are only permitted for delivery orders.', 422);
        }
        if (in_array((string) $order->status, ['cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true) || (string) ($order->delivery_status ?? '') === 'delivered') {
            return ApiResponse::error('conflict.terminal_order', 'Cannot update delivery status on a terminal or already delivered order.', 422);
        }
        if ((string) $order->status === 'awaiting_payment') {
            return ApiResponse::error('conflict.unpaid_order', 'Cannot dispatch or update delivery status for an order awaiting payment.', 422);
        }
        // SEC (F-05): Require explicit assignment to THIS driver for ALL status transitions (never hijack unassigned placed/accepted/packing/ready orders!)
        if (empty($order->delivery_staff_id) || (string) $order->delivery_staff_id !== (string) $staffProfile->id) {
            return ApiResponse::error('auth.forbidden', 'This order is not assigned to you. Accept a ready offer first.', 403);
        }

        // F-19: Enforce forward-only delivery stage progression so offline replay of 'assigned' / 'out_for_delivery' / 'arrived'
        // is strictly idempotent and NEVER regenerates/clobbers Delivery OTP or resends OTP SMS!
        $stageRank = [
            'assigned' => 1,
            'out_for_delivery' => 2,
            'arrived' => 3,
            'delivered' => 4,
            'failed' => 4,
        ];
        $currentStage = match (true) {
            (string) $order->status === 'arrived' || (string) ($order->delivery_status ?? '') === 'arrived' => 'arrived',
            (string) $order->status === 'out_for_delivery' || (string) ($order->delivery_status ?? '') === 'out_for_delivery' => 'out_for_delivery',
            (string) ($order->delivery_status ?? '') === 'assigned' || (string) $order->status === 'partner_assigned' => 'assigned',
            default => null,
        };
        $currentRank = $currentStage !== null ? ($stageRank[$currentStage] ?? 0) : 0;
        $targetRank = $stageRank[$data['status']] ?? 0;

        if (in_array($data['status'], ['assigned', 'out_for_delivery', 'arrived'], true) && $currentRank > 0 && $targetRank <= $currentRank) {
            $persistedProofUrl = ! empty($data['proof_photo_url'])
                ? trim((string) $data['proof_photo_url'])
                : (Schema::hasTable('deliveries') && Schema::hasColumn('deliveries', 'proof_photo_url')
                    ? DB::table('deliveries')->where('order_id', $order->id)->value('proof_photo_url')
                    : null);

            return ApiResponse::ok([
                'order_id' => (string) $order->id,
                'status' => (string) $order->status,
                'delivery_status' => (string) ($order->delivery_status ?: $currentStage),
                'payment_status' => (string) ($order->payment_status ?? 'unpaid'),
                'sale_id' => $order->sale_id ?? null,
                'proof_photo_url' => $persistedProofUrl ? (string) $persistedProofUrl : null,
                'cod_collected_paise' => null,
            ]);
        }

        // SSOT delivery OTP enforcement (DB-20: validate & persist failed attempts strictly OUTSIDE DB::transaction)
        $storeModel = Store::query()->withoutGlobalScopes()->find($order->store_id);
        $requiresDeliveryOtp = OrderDeliveryPolicy::orderRequiresDeliveryOtp($storeModel, $order);

        if ($data['status'] === 'delivered' && $requiresDeliveryOtp) {
            if ($providedOtp === '') {
                return ApiResponse::error('validation.invalid_otp', 'Enter the customer Delivery OTP.', 422);
            }

            $deliveryRow = Schema::hasTable('deliveries')
                ? DB::table('deliveries')->where('order_id', $order->id)->first()
                : null;

            // R2-H09: Strictly require a real CSPRNG OTP stored hashed in deliveries.otp_hash — no deterministicOtp() fallback!
            if (! $deliveryRow || empty($deliveryRow->otp_hash)) {
                return ApiResponse::error('validation.otp_not_issued', 'Delivery OTP has not been issued yet. Mark order Out for Delivery first.', 422);
            }
            if ((int) ($deliveryRow->otp_attempts ?? 0) >= 5) {
                return ApiResponse::error('auth.locked', 'Too many invalid OTP attempts. Contact store support.', 423);
            }
            $computedHash = hash_hmac('sha256', $providedOtp, (string) config('app.key'));
            if (! hash_equals((string) $deliveryRow->otp_hash, $computedHash)) {
                // F-49: Atomic SQL increment to prevent concurrent OTP guessing races
                DB::table('deliveries')
                    ->where('order_id', $order->id)
                    ->increment('otp_attempts', 1, ['updated_at' => $now]);

                return ApiResponse::error('validation.invalid_otp', 'The customer Delivery OTP does not match.', 422);
            }
        }

        // Capture pre-delivery payment status BEFORE PlaceOrder::transition() updates orders.payment_status = 'captured' (F-05 + M4 #3)
        $wasAlreadyPaid = in_array(strtolower((string) ($order->payment_status ?? '')), ['captured', 'paid', 'succeeded'], true);
        $isCodMethod = in_array(strtolower((string) ($order->payment_method ?? '')), ['cod', 'pay_at_store'], true);
        $serverCodPaise = ($data['status'] === 'delivered' && $isCodMethod && ! $wasAlreadyPaid)
            ? $this->codDuePaise($order)
            : 0;

        $targetOrderStatus = match ($data['status']) {
            'assigned' => 'partner_assigned',
            'out_for_delivery' => 'out_for_delivery',
            'arrived' => 'arrived',
            'delivered' => 'delivered',
            'failed' => 'delivery_failed',
        };

        $transitionNote = $note ?? ($data['status'] === 'failed'
            ? 'Delivery attempt failed'
            : "Driver PWA status updated to {$data['status']} by {$staffProfile->display_name}");

        // Unify all driver transitions through canonical PlaceOrder::transition() so EDGES, InvoiceOrder (COD + prepaid),
        // stock conversion, deferred COD loyalty settlement, deliveries.proof_note, order_fulfillments, SMS & Push stay in sync!
        try {
            app(TenantContext::class)->actingAsTenant($tenantId, function () use (
                $tenantId,
                $order,
                $targetOrderStatus,
                $staffProfile,
                $providedOtp,
                $transitionNote,
                $data,
            ): void {
                app(PlaceOrder::class)->transition(
                    $tenantId,
                    (string) $order->id,
                    $targetOrderStatus,
                    (string) $staffProfile->user_id,
                    $data['status'] === 'delivered' ? $providedOtp : null,
                    $transitionNote,
                    requireOtp: false,
                );
            });
        } catch (RuntimeException $e) {
            $code = $e->getMessage();
            $http = match ($code) {
                'resource.not_found' => 404,
                'auth.invalid_code' => 422,
                'auth.locked' => 423,
                default => 422,
            };
            $msg = match ($code) {
                'conflict.unpaid_order' => 'Cannot dispatch or update delivery status for an order awaiting payment.',
                'conflict.transition' => in_array((string) $order->status, ['accepted', 'packing'], true)
                    ? 'Order is still being packed by the store. Wait until it is Ready before dispatching.'
                    : "Invalid status transition to '{$targetOrderStatus}' from '{$order->status}'.",
                'conflict.insufficient_stock' => 'Not enough stock is available for this order.',
                default => 'Delivery status transition is not allowed.',
            };

            return ApiResponse::error($code, $msg, $http);
        }

        // Post-transition persistence: keep driver metadata stamped, store POD photo URL, and record immutable rider ledger
        DB::transaction(function () use ($tenantId, $order, $staffProfile, $user, $data, $serverCodPaise, $now): void {
            DB::table('orders')->where('id', $order->id)->update([
                'delivery_staff_id' => (string) $staffProfile->id,
                'delivery_staff_name' => (string) $staffProfile->display_name,
                'delivery_staff_phone' => (string) ($user->phone_e164 ?? ''),
                'updated_at' => $now,
            ]);

            if (! empty($data['proof_photo_url'])) {
                $cleanPhoto = trim((string) $data['proof_photo_url']);
                if (Schema::hasTable('deliveries') && Schema::hasColumn('deliveries', 'proof_photo_url')) {
                    DB::table('deliveries')
                        ->where('order_id', $order->id)
                        ->update([
                            'proof_photo_url' => $cleanPhoto,
                            'updated_at' => $now,
                        ]);
                }
                if (Schema::hasTable('fleet_trip_stops')) {
                    DB::table('fleet_trip_stops')
                        ->where('tenant_id', $tenantId)
                        ->where('order_id', $order->id)
                        ->update([
                            'pod_photo_url' => mb_substr($cleanPhoto, 0, 500),
                            'updated_at' => $now,
                        ]);
                }
            }

            if ($data['status'] === 'delivered') {
                $this->postDriverDeliveryLedger($tenantId, $order, (string) $user->id, $serverCodPaise, $now);
            }
        });

        $freshOrder = DB::table('orders')->where('id', $order->id)->first() ?? $order;

        // Note: `delivery.failed` in-app notification & SSE events are dispatched inside PlaceOrder::transition().

        $persistedProofUrl = ! empty($data['proof_photo_url'])
            ? trim((string) $data['proof_photo_url'])
            : (Schema::hasTable('deliveries') && Schema::hasColumn('deliveries', 'proof_photo_url')
                ? DB::table('deliveries')->where('order_id', $freshOrder->id)->value('proof_photo_url')
                : null);

        return ApiResponse::ok([
            'order_id' => (string) $freshOrder->id,
            'status' => (string) $freshOrder->status,
            'delivery_status' => (string) ($freshOrder->delivery_status ?? $data['status']),
            'payment_status' => (string) ($freshOrder->payment_status ?? 'unpaid'),
            'sale_id' => $freshOrder->sale_id ?? null,
            'proof_photo_url' => $persistedProofUrl ? (string) $persistedProofUrl : null,
            'cod_collected_paise' => $data['status'] === 'delivered' && $isCodMethod ? $serverCodPaise : null,
        ]);
    }

    /**
     * POST /api/v1/driver-pwa/availability
     * Driver toggles online/offline availability using X-Driver-Token.
     */
    public function driverPwaAvailability(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile] = $resolved;

        $data = $request->validate([
            'is_online' => ['required', 'boolean'],
        ]);

        if (Schema::hasColumn('staff_profiles', 'driver_is_online')) {
            DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->where('id', $staffProfile->id)
                ->update([
                    'driver_is_online' => (bool) $data['is_online'],
                    'updated_at' => now(),
                ]);
        }

        return ApiResponse::ok([
            'driver_id' => (string) $staffProfile->id,
            'is_online' => (bool) $data['is_online'],
        ]);
    }

    /**
     * POST /api/v1/driver-pwa/location
     * Record live driver GPS coordinates in cache (`driver_gps:{staffProfileId}`) and sync assigned
     * Fleet Management vehicle telemetry, breadcrumb log, remaining distance, and >15m ETA delay alerts.
     */
    public function driverPwaLocation(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile] = $resolved;

        $data = $request->validate([
            'lat' => ['required_without:latitude', 'nullable', 'numeric', 'between:-90,90'],
            'latitude' => ['required_without:lat', 'nullable', 'numeric', 'between:-90,90'],
            'lng' => ['required_without:longitude', 'nullable', 'numeric', 'between:-180,180'],
            'longitude' => ['required_without:lng', 'nullable', 'numeric', 'between:-180,180'],
            'order_id' => ['nullable', 'string', 'max:64'],
            'trip_id' => ['nullable', 'string', 'max:64'],
            'heading' => ['nullable', 'numeric', 'between:0,360'],
            'heading_deg' => ['nullable', 'numeric', 'between:0,360'],
            'speed' => ['nullable', 'numeric', 'min:0', 'max:300'],
            'speed_kmh' => ['nullable', 'numeric', 'min:0', 'max:300'],
            'fuel_level_pct' => ['nullable', 'integer', 'between:0,100'],
            'battery_pct' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'accuracy_m' => ['nullable', 'numeric', 'min:0', 'max:10000'],
        ]);

        $now = now();
        $nowIso = $now->toIso8601String();
        $lat = (float) ($data['lat'] ?? $data['latitude']);
        $lng = (float) ($data['lng'] ?? $data['longitude']);
        $heading = isset($data['heading_deg'])
            ? (float) $data['heading_deg']
            : (isset($data['heading']) ? (float) $data['heading'] : null);
        $speedKmh = isset($data['speed_kmh'])
            ? (float) $data['speed_kmh']
            : (isset($data['speed']) ? (float) $data['speed'] : null);
        $fuelLevelPct = isset($data['fuel_level_pct']) ? (int) $data['fuel_level_pct'] : null;
        $batteryPct = isset($data['battery_pct']) ? round((float) $data['battery_pct'], 1) : null;
        $requestedTripId = ! empty($data['trip_id']) && Str::isUuid((string) $data['trip_id'])
            ? (string) $data['trip_id']
            : null;
        $accuracyM = isset($data['accuracy_m']) ? (float) $data['accuracy_m'] : null;

        $coords = [
            'lat' => $lat,
            'lng' => $lng,
            'heading' => $heading,
            'speed' => $speedKmh,
            'battery_pct' => $batteryPct,
            'trip_id' => $requestedTripId,
            'updated_at' => $nowIso,
        ];
        Cache::put("driver_gps:{$staffProfile->id}", $coords, now()->addHours(2));

        $syncResult = app(FleetTelemetryProcessor::class)->processDriverAppPing(
            tenantId: (string) $tenantId,
            staffId: (string) $staffProfile->id,
            ping: [
                'lat' => $lat,
                'lng' => $lng,
                'heading_deg' => $heading,
                'speed_kmh' => $speedKmh,
                'fuel_level_pct' => $fuelLevelPct,
                'accuracy_m' => $accuracyM,
                'recorded_at' => $now,
            ],
            requestedTripId: $requestedTripId,
        );

        return ApiResponse::ok([
            'recorded' => true,
            'driver_id' => (string) $staffProfile->id,
            'driver_lat' => $coords['lat'],
            'driver_lng' => $coords['lng'],
            'battery_pct' => $batteryPct,
            'updated_at' => $nowIso,
            'fleet_synced' => $syncResult['fleet_synced'],
            'vehicle_id' => $syncResult['vehicle_id'],
            'trip_id' => $syncResult['trip_id'] ?? $requestedTripId,
            'trip_status' => $syncResult['trip_status'],
            'remaining_distance_km' => $syncResult['remaining_distance_km'],
            'gps_source' => $syncResult['gps_source'],
            'hardware_device_active' => $syncResult['hardware_device_active'],
            'hardware_last_ping_at' => $syncResult['hardware_last_ping_at'],
        ]);
    }

    /**
     * Update driver settings directly from the Driver PWA.
     */
    public function driverPwaUpdateSettings(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile] = $resolved;

        $data = $request->validate([
            'share_phone' => ['required', 'boolean'],
            'notify_new_order' => ['required', 'boolean'],
            'notify_chat' => ['required', 'boolean'],
            'vehicle' => ['nullable', 'string', 'max:40'],
            'vehicle_type' => ['nullable', 'string', 'max:40'],
            'vehicle_number' => ['nullable', 'string', 'max:40'],
            'license_number' => ['nullable', 'string', 'max:60'],
            'note' => ['nullable', 'string', 'max:240'],
        ]);

        $existingSettings = DB::table('delivery_partner_settings')->where('user_id', $staffProfile->user_id)->first();
        $noteToStore = array_key_exists('note', $data)
            ? ($this->sanitizeNote((string) ($data['note'] ?? '')) ?: null)
            : ($existingSettings ? ($this->sanitizeNote((string) ($existingSettings->note ?? '')) ?: null) : null);

        $vehicleType = trim((string) ($data['vehicle_type'] ?? $data['vehicle'] ?? ($existingSettings->vehicle ?? 'Motorcycle'))) ?: 'Motorcycle';

        $now = now();
        $profileUpdate = ['updated_at' => $now];
        if (Schema::hasColumn('staff_profiles', 'driver_vehicle_type')) {
            $profileUpdate['driver_vehicle_type'] = $vehicleType;
        }
        if (array_key_exists('vehicle_number', $data) && Schema::hasColumn('staff_profiles', 'driver_vehicle_number')) {
            $profileUpdate['driver_vehicle_number'] = trim((string) ($data['vehicle_number'] ?? '')) !== ''
                ? strtoupper(trim((string) $data['vehicle_number']))
                : null;
        }
        if (array_key_exists('license_number', $data) && Schema::hasColumn('staff_profiles', 'driver_license_number')) {
            $profileUpdate['driver_license_number'] = trim((string) ($data['license_number'] ?? '')) !== ''
                ? trim((string) $data['license_number'])
                : null;
        }
        DB::table('staff_profiles')->where('id', $staffProfile->id)->update($profileUpdate);

        DB::table('delivery_partner_settings')->updateOrInsert(
            ['user_id' => $staffProfile->user_id],
            [
                'tenant_id' => $tenantId,
                'share_phone' => (bool) $data['share_phone'],
                'notify_new_order' => (bool) $data['notify_new_order'],
                'notify_chat' => (bool) $data['notify_chat'],
                'vehicle' => $vehicleType,
                'note' => $noteToStore,
                'updated_at' => $now,
                'created_at' => $existingSettings->created_at ?? $now,
            ],
        );

        $freshProfile = DB::table('staff_profiles')->where('id', $staffProfile->id)->first();
        $payload = $this->settingsPayload(
            DB::table('delivery_partner_settings')->where('user_id', $staffProfile->user_id)->first()
        );
        $payload['vehicle_type'] = (property_exists($freshProfile, 'driver_vehicle_type') && ! empty($freshProfile->driver_vehicle_type))
            ? (string) $freshProfile->driver_vehicle_type
            : $vehicleType;
        $payload['vehicle_number'] = (property_exists($freshProfile, 'driver_vehicle_number') && ! empty($freshProfile->driver_vehicle_number))
            ? (string) $freshProfile->driver_vehicle_number
            : null;
        $payload['license_number'] = (property_exists($freshProfile, 'driver_license_number') && ! empty($freshProfile->driver_license_number))
            ? (string) $freshProfile->driver_license_number
            : null;

        return ApiResponse::ok($payload);
    }

    public function driverPwaMessages(Request $request, string $orderId): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile] = $resolved;

        $order = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($orderId): void {
                $q->where('number', $orderId);
                if (Str::isUuid($orderId)) {
                    $q->orWhere('id', $orderId);
                }
            })
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        // R2-H08: Strictly require assigned delivery order owned by this driver (block unassigned & pickup orders).
        if ((string) ($order->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error('auth.forbidden', 'Driver messaging is only available for delivery orders.', 403);
        }
        if (empty($order->delivery_staff_id) || (string) $order->delivery_staff_id !== (string) $staffProfile->id) {
            return ApiResponse::error('auth.forbidden', 'This delivery is not assigned to you.', 403);
        }

        $redactPhone = $this->shouldRedactCustomerPhoneForOrder($order, (string) $tenantId);

        return ApiResponse::ok([
            'order' => $this->orderCard($order, $redactPhone),
            'messages' => $this->messagesFor((string) $order->id),
        ]);
    }

    public function driverPwaReply(Request $request, string $orderId): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile] = $resolved;

        $order = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($orderId): void {
                $q->where('number', $orderId);
                if (Str::isUuid($orderId)) {
                    $q->orWhere('id', $orderId);
                }
            })
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        // R2-H08: Strictly require assigned delivery order owned by this driver (block unassigned & pickup orders).
        if ((string) ($order->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error('auth.forbidden', 'Driver messaging is only available for delivery orders.', 403);
        }
        if (empty($order->delivery_staff_id) || (string) $order->delivery_staff_id !== (string) $staffProfile->id) {
            return ApiResponse::error('auth.forbidden', 'This delivery is not assigned to you.', 403);
        }

        $data = $request->validate(['body' => ['required', 'string', 'max:1000']]);
        $body = trim($data['body']);
        if ($body === '') {
            return ApiResponse::error('validation.failed', 'Write a message first.', 422);
        }

        $this->insertMessage($order, 'partner', (string) ($staffProfile->display_name ?: 'Delivery partner'), $body);

        return ApiResponse::ok([
            'messages' => $this->messagesFor((string) $order->id),
        ]);
    }

    /**
     * POST /api/v1/driver-pwa/push-tokens
     * Register or update a push notification token for the authenticated Driver PWA user.
     */
    public function driverPwaRegisterPushToken(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile, $user] = $resolved;

        $data = $request->validate([
            'token' => ['required', 'string', 'min:10', 'max:512'],
            'platform' => ['required', 'string', 'in:android,ios,web'],
            'topics' => ['nullable', 'array', 'max:20'],
            'topics.*' => ['string', 'max:64'],
        ]);

        $token = trim($data['token']);
        $platform = $data['platform'];
        $topics = ! empty($data['topics'])
            ? array_values(array_unique(array_map('strval', $data['topics'])))
            : ['driver_orders', 'driver_chat', 'fleet_trips'];
        $now = now();

        $recordId = app(TenantContext::class)->withoutTenantScope(function () use ($tenantId, $user, $token, $platform, $topics, $now): string {
            $hasAppType = Schema::hasColumn('push_device_tokens', 'app_type');
            $hasStoreId = Schema::hasColumn('push_device_tokens', 'store_id');
            $existing = DB::table('push_device_tokens')->where('token', $token)->first();
            $attrs = [
                'tenant_id' => $tenantId,
                'user_id' => (string) $user->id,
                'customer_id' => null,
                'platform' => $platform,
                'topics' => json_encode($topics),
                'is_active' => true,
                'last_seen_at' => $now,
                'updated_at' => $now,
            ];
            if ($hasAppType) {
                $attrs['app_type'] = 'driver';
            }
            if ($hasStoreId) {
                $attrs['store_id'] = null;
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
     * DELETE /api/v1/driver-pwa/push-tokens
     * Deactivate a push notification token belonging to the authenticated Driver PWA user.
     */
    public function driverPwaUnregisterPushToken(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile, $user] = $resolved;

        $data = $request->validate([
            'token' => ['required', 'string', 'max:512'],
        ]);

        DB::table('push_device_tokens')
            ->where('tenant_id', $tenantId)
            ->where('user_id', (string) $user->id)
            ->where('token', trim($data['token']))
            ->update([
                'is_active' => false,
                'updated_at' => now(),
            ]);

        return ApiResponse::ok(['unregistered' => true]);
    }

    /**
     * POST /api/v1/driver-pwa/orders/{order}/proof-photo
     * Upload a Proof of Delivery (POD) photo for an order assigned to the authenticated driver.
     */
    public function driverPwaProofPhoto(Request $request, string $orderId): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile] = $resolved;

        $orderRef = trim($orderId);
        $order = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($orderRef): void {
                if (Str::isUuid($orderRef)) {
                    $q->where('id', $orderRef)->orWhere('number', $orderRef);
                } else {
                    $q->where('number', $orderRef);
                }
            })
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }
        if ((string) ($order->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error('conflict.not_delivery_order', 'Proof photo uploads are only permitted for delivery orders.', 422);
        }
        if (empty($order->delivery_staff_id) || (string) $order->delivery_staff_id !== (string) $staffProfile->id) {
            return ApiResponse::error('auth.forbidden', 'This delivery is not assigned to you.', 403);
        }

        $request->validate([
            'photo' => ['required', 'image', 'mimes:jpeg,jpg,png,webp', 'max:5120'],
        ]);

        $file = $request->file('photo');
        $ext = strtolower((string) ($file->getClientOriginalExtension() ?: $file->extension() ?: 'jpg'));
        if (! in_array($ext, ['jpeg', 'jpg', 'png', 'webp'], true)) {
            $ext = 'jpg';
        }
        $directory = "delivery-pod/{$tenantId}/{$order->id}";
        $filename = (string) Str::uuid7().'.'.$ext;
        $storedPath = Storage::disk('public')->putFileAs($directory, $file, $filename);
        if (! $storedPath) {
            return ApiResponse::error('storage.failed', 'Could not store proof of delivery photo.', 500);
        }

        $proofUrl = '/api/v1/public/asset/storage/'.ltrim((string) $storedPath, '/');
        $now = now();

        DB::transaction(function () use ($tenantId, $order, $proofUrl, $now): void {
            if (Schema::hasTable('deliveries') && Schema::hasColumn('deliveries', 'proof_photo_url')) {
                $existing = DB::table('deliveries')->where('order_id', $order->id)->first();
                if ($existing) {
                    DB::table('deliveries')->where('order_id', $order->id)->update([
                        'proof_photo_url' => $proofUrl,
                        'updated_at' => $now,
                    ]);
                } else {
                    DB::table('deliveries')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'order_id' => $order->id,
                        'otp_hash' => '',
                        'otp_attempts' => 0,
                        'status' => (string) ($order->delivery_status ?: 'assigned'),
                        'proof_photo_url' => $proofUrl,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }

            if (Schema::hasTable('fleet_trip_stops')) {
                DB::table('fleet_trip_stops')
                    ->where('tenant_id', $tenantId)
                    ->where('order_id', $order->id)
                    ->update([
                        'pod_photo_url' => mb_substr($proofUrl, 0, 500),
                        'updated_at' => $now,
                    ]);
            }
        });

        return ApiResponse::ok([
            'order_id' => (string) $order->id,
            'proof_photo_url' => $proofUrl,
            'path' => (string) $storedPath,
        ], 201);
    }

    /**
     * GET /api/v1/driver-pwa/ledger
     * Paginated rider earnings & COD settlement ledger with full lifetime summary.
     */
    public function driverPwaLedger(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile, $user] = $resolved;

        $page = max(1, (int) $request->query('page', 1));
        $perPage = max(1, min(100, (int) $request->query('per_page', 25)));
        $type = trim((string) $request->query('type', ''));
        $allowedTypes = ['delivery_fee', 'bonus', 'payout', 'cod', 'cod_collected', 'cod_remitted'];
        if ($type !== '' && ! in_array($type, $allowedTypes, true)) {
            return ApiResponse::error('validation.failed', 'Invalid ledger entry type filter.', 422);
        }

        if (! Schema::hasTable('rider_earnings_ledger')) {
            return ApiResponse::ok([
                'entries' => [],
                'summary' => [
                    'total_earned_paise' => 0,
                    'delivery_fees_paise' => 0,
                    'bonus_paise' => 0,
                    'payout_paise' => 0,
                    'cod_collected_paise' => 0,
                    'cod_remitted_paise' => 0,
                    'cod_cash_in_hand_paise' => 0,
                ],
                'pagination' => [
                    'page' => $page,
                    'per_page' => $perPage,
                    'total' => 0,
                    'total_pages' => 0,
                ],
            ]);
        }

        // F-41: Restrict ledger summary totals strictly to status = 'posted' entries (never count voided/pending rows)
        $summaryRows = DB::table('rider_earnings_ledger')
            ->where('tenant_id', $tenantId)
            ->where('driver_user_id', (string) $user->id)
            ->where('status', 'posted')
            ->selectRaw('entry_type, SUM(amount_paise) as total_paise')
            ->groupBy('entry_type')
            ->pluck('total_paise', 'entry_type');

        $deliveryFeesPaise = (int) ($summaryRows['delivery_fee'] ?? 0);
        $bonusPaise = (int) ($summaryRows['bonus'] ?? 0);
        $payoutPaise = (int) ($summaryRows['payout'] ?? 0);
        $codCollectedPaise = (int) ($summaryRows['cod_collected'] ?? 0);
        $codRemittedPaise = (int) ($summaryRows['cod_remitted'] ?? 0);
        $totalEarnedPaise = $deliveryFeesPaise + $bonusPaise;
        $codCashInHandPaise = max(0, $codCollectedPaise - $codRemittedPaise);

        $baseQuery = DB::table('rider_earnings_ledger')
            ->where('tenant_id', $tenantId)
            ->where('driver_user_id', (string) $user->id);

        if ($type === 'cod' || $type === 'cod_collected') {
            $baseQuery->whereIn('entry_type', ['cod_collected', 'cod_remitted']);
        } elseif ($type !== '') {
            $baseQuery->where('entry_type', $type);
        }

        $total = (clone $baseQuery)->count();
        $rows = $baseQuery
            ->orderByDesc('created_at')
            ->orderByDesc('id')
            ->forPage($page, $perPage)
            ->get([
                'id',
                'store_id',
                'order_id',
                'entry_type',
                'amount_paise',
                'status',
                'reference',
                'notes',
                'created_at',
            ]);

        $entries = $rows->map(static fn (object $row): array => [
            'id' => (string) $row->id,
            'store_id' => $row->store_id ? (string) $row->store_id : null,
            'order_id' => $row->order_id ? (string) $row->order_id : null,
            'entry_type' => (string) $row->entry_type,
            'amount_paise' => (int) $row->amount_paise,
            'status' => (string) ($row->status ?? 'posted'),
            'reference' => $row->reference !== null ? (string) $row->reference : null,
            'notes' => $row->notes !== null ? (string) $row->notes : null,
            'created_at' => IsoTime::toIso($row->created_at),
        ])->values()->all();

        return ApiResponse::ok([
            'entries' => $entries,
            'summary' => [
                'total_earned_paise' => $totalEarnedPaise,
                'delivery_fees_paise' => $deliveryFeesPaise,
                'bonus_paise' => $bonusPaise,
                'payout_paise' => $payoutPaise,
                'cod_collected_paise' => $codCollectedPaise,
                'cod_remitted_paise' => $codRemittedPaise,
                'cod_cash_in_hand_paise' => $codCashInHandPaise,
            ],
            'pagination' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'total_pages' => (int) ceil($total / $perPage),
            ],
        ]);
    }

    /**
     * POST /api/v1/delivery/drivers/{driver}/cod-remit
     * Console endpoint to record a driver's COD cash remittance into rider_earnings_ledger.
     */
    public function remitDriverCod(Request $request, string $driver): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'amount_paise' => ['required', 'integer', 'min:1'],
            'note' => ['nullable', 'string', 'max:240'],
            'reference' => ['nullable', 'string', 'max:80'],
            'allow_over_remit' => ['nullable', 'boolean'],
        ]);

        if (! Str::isUuid($driver)) {
            return ApiResponse::error('resource.not_found', 'Delivery driver not found.', 404);
        }

        $profile = DB::table('staff_profiles')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($driver): void {
                $q->where('id', $driver)->orWhere('user_id', $driver);
            })
            ->first();

        if (! $profile) {
            return ApiResponse::error('resource.not_found', 'Delivery driver not found.', 404);
        }

        $storeId = (string) (
            $this->resolveActiveStore($request, $tenantId)?->id
            ?? DB::table('stores')->where('tenant_id', $tenantId)->value('id')
            ?? ''
        );
        $amountPaise = (int) $data['amount_paise'];
        $allowOverRemit = (bool) ($data['allow_over_remit'] ?? false);

        $outcome = DB::transaction(function () use ($tenantId, $profile, $storeId, $amountPaise, $allowOverRemit, $data): array {
            $ledgerRows = DB::table('rider_earnings_ledger')
                ->where('tenant_id', $tenantId)
                ->where('driver_user_id', (string) $profile->user_id)
                ->whereIn('entry_type', ['cod_collected', 'cod_remitted'])
                ->lockForUpdate()
                ->get(['entry_type', 'amount_paise', 'status']);

            $codCollected = 0;
            $codRemitted = 0;
            foreach ($ledgerRows as $r) {
                if ($r->status !== 'posted') {
                    continue;
                }
                if ($r->entry_type === 'cod_collected') {
                    $codCollected += (int) $r->amount_paise;
                } elseif ($r->entry_type === 'cod_remitted') {
                    $codRemitted += (int) $r->amount_paise;
                }
            }

            $cashInHand = max(0, $codCollected - $codRemitted);
            if (! $allowOverRemit && $amountPaise > $cashInHand) {
                return [
                    'error' => 'cod.over_remit',
                    'message' => 'Remittance amount exceeds the driver\'s current COD cash in hand.',
                    'http' => 422,
                ];
            }

            $entryId = (string) Str::uuid7();
            $ref = ! empty($data['reference'])
                ? trim((string) $data['reference'])
                : 'REMIT-'.strtoupper(substr(str_replace('-', '', $entryId), 0, 8));
            $notes = ! empty($data['note'])
                ? trim((string) $data['note'])
                : 'COD cash remitted to store';
            $now = now();

            DB::table('rider_earnings_ledger')->insert([
                'id' => $entryId,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'driver_user_id' => (string) $profile->user_id,
                'order_id' => null,
                'entry_type' => 'cod_remitted',
                'amount_paise' => $amountPaise,
                'status' => 'posted',
                'reference' => $ref,
                'notes' => $notes,
                'created_at' => $now,
            ]);

            $nextRemitted = $codRemitted + $amountPaise;

            return [
                'ok' => true,
                'entry_id' => $entryId,
                'reference' => $ref,
                'notes' => $notes,
                'cod_collected_paise' => $codCollected,
                'cod_remitted_paise' => $nextRemitted,
                'cod_cash_in_hand_paise' => max(0, $codCollected - $nextRemitted),
                'created_at' => $now->toIso8601String(),
            ];
        });

        if (isset($outcome['error'])) {
            return ApiResponse::error($outcome['error'], $outcome['message'], $outcome['http']);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'driver.cod_remitted', (string) $profile->id, [
            'driver_user_id' => (string) $profile->user_id,
            'amount_paise' => $amountPaise,
            'reference' => $outcome['reference'],
            'cod_cash_in_hand_paise' => $outcome['cod_cash_in_hand_paise'],
        ]);

        return ApiResponse::ok([
            'entry_id' => $outcome['entry_id'],
            'driver_id' => (string) $profile->id,
            'driver_user_id' => (string) $profile->user_id,
            'amount_paise' => $amountPaise,
            'reference' => $outcome['reference'],
            'note' => $outcome['notes'],
            'cod_collected_paise' => $outcome['cod_collected_paise'],
            'cod_remitted_paise' => $outcome['cod_remitted_paise'],
            'cod_cash_in_hand_paise' => $outcome['cod_cash_in_hand_paise'],
            'created_at' => $outcome['created_at'],
        ], 201);
    }

    /**
     * GET /api/v1/driver-pwa/trips
     * Lists active and recent Fleet multi-stop trips assigned to the authenticated driver.
     */
    public function driverPwaTrips(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile] = $resolved;

        if (! Schema::hasTable('fleet_trips')) {
            return ApiResponse::ok([
                'trips' => [],
                'active_trips' => [],
                'completed_trips' => [],
            ]);
        }

        $trips = FleetTrip::query()
            ->where('tenant_id', $tenantId)
            ->where('driver_id', (string) $staffProfile->id)
            ->with([
                'vehicle',
                'originStore',
                'stops' => fn ($q) => $q->orderBy('sequence'),
            ])
            ->orderByDesc('created_at')
            ->limit(30)
            ->get();

        $allStops = $trips->flatMap(static fn (FleetTrip $t) => $t->stops);
        $orderIds = $allStops->pluck('order_id')->filter()->map(static fn ($id): string => (string) $id)->unique()->values()->all();
        $transferIds = $allStops->pluck('stock_transfer_id')->filter()->map(static fn ($id): string => (string) $id)->unique()->values()->all();

        [$orderNumbers, $ordersMeta] = $this->buildDriverTripOrdersMeta($tenantId, $orderIds);
        $transferNumbers = ($transferIds === [] || ! Schema::hasTable('stock_transfers'))
            ? []
            : DB::table('stock_transfers')->where('tenant_id', $tenantId)->whereIn('id', $transferIds)->pluck('transfer_number', 'id')->all();

        $dtos = $trips->map(fn (FleetTrip $t): array => $this->serializeDriverTrip($t, $orderNumbers, $transferNumbers, $ordersMeta))->values();
        $activeTrips = $dtos->filter(static fn (array $t): bool => in_array($t['status'], FleetTrip::ACTIVE_STATUSES, true))->values()->all();
        $completedTrips = $dtos->filter(static fn (array $t): bool => ! in_array($t['status'], FleetTrip::ACTIVE_STATUSES, true))->values()->all();

        return ApiResponse::ok([
            'trips' => $dtos->all(),
            'active_trips' => $activeTrips,
            'completed_trips' => $completedTrips,
        ]);
    }

    /**
     * POST /api/v1/driver-pwa/trips/{trip}/stops/{stop}/status
     * Driver updates an assigned Fleet trip stop status (`en_route`, `arrived`, `completed`, `delayed`)
     * and auto-advances stop & trip lifecycle transitions.
     */
    public function driverPwaTripStopStatus(Request $request, string $trip, string $stop): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }
        [$tenantId, $staffProfile, $driverUser] = $resolved;

        if (! Str::isUuid($trip) || ! Str::isUuid($stop)) {
            return ApiResponse::error('resource.not_found', 'Fleet trip or stop not found.', 404);
        }

        $data = $request->validate([
            'status' => ['required', 'string', 'in:en_route,arrived,completed,delayed'],
            'pod_photo_url' => ['nullable', 'string', 'max:500'],
            'notes' => ['nullable', 'string', 'max:240'],
            'otp' => ['nullable', 'string', 'max:12'],
        ]);

        if (! Schema::hasTable('fleet_trips') || ! Schema::hasTable('fleet_trip_stops')) {
            return ApiResponse::error('resource.not_found', 'Fleet trip not found.', 404);
        }

        $outcome = DB::transaction(function () use ($tenantId, $staffProfile, $trip, $stop, $data): array {
            $tripModel = FleetTrip::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $trip)
                ->lockForUpdate()
                ->first();

            if (! $tripModel) {
                return ['error' => 'resource.not_found', 'message' => 'Fleet trip not found.', 'http' => 404];
            }
            if ((string) ($tripModel->driver_id ?? '') !== (string) $staffProfile->id) {
                return ['error' => 'auth.forbidden', 'message' => 'This fleet trip is not assigned to you.', 'http' => 403];
            }
            if ((string) $tripModel->status === 'cancelled') {
                return ['error' => 'trip.cancelled', 'message' => 'Cannot update stops on a cancelled trip.', 'http' => 422];
            }

            $stopModel = FleetTripStop::query()
                ->where('tenant_id', $tenantId)
                ->where('trip_id', $tripModel->id)
                ->where('id', $stop)
                ->lockForUpdate()
                ->first();

            if (! $stopModel) {
                return ['error' => 'resource.not_found', 'message' => 'Trip stop not found.', 'http' => 404];
            }

            $now = now();
            $nextStopStatus = (string) $data['status'];
            $currentStopStatus = (string) $stopModel->status;

            // F-19: Prevent regressions on completed trips or completed/arrived stops during offline queue replays
            if ((string) $tripModel->status === 'completed') {
                if ($nextStopStatus === 'completed' && $currentStopStatus === 'completed') {
                    $tripModel->load(['vehicle', 'originStore', 'stops' => fn ($q) => $q->orderBy('sequence')]);

                    return [
                        'ok' => true,
                        'stop' => $stopModel,
                        'trip' => $tripModel,
                    ];
                }

                return ['error' => 'conflict.trip_completed', 'message' => 'Cannot modify stops on an already completed trip.', 'http' => 409];
            }

            if ($currentStopStatus === 'completed') {
                if ($nextStopStatus === 'completed') {
                    $tripModel->load(['vehicle', 'originStore', 'stops' => fn ($q) => $q->orderBy('sequence')]);

                    return [
                        'ok' => true,
                        'stop' => $stopModel,
                        'trip' => $tripModel,
                    ];
                }

                return ['error' => 'conflict.stop_already_completed', 'message' => 'Cannot regress a completed stop to an earlier status.', 'http' => 409];
            }

            if ($currentStopStatus === 'arrived' && $nextStopStatus === 'en_route') {
                $tripModel->load(['vehicle', 'originStore', 'stops' => fn ($q) => $q->orderBy('sequence')]);

                return [
                    'ok' => true,
                    'stop' => $stopModel,
                    'trip' => $tripModel,
                ];
            }

            $stopModel->status = $nextStopStatus;

            if ($nextStopStatus === 'arrived') {
                $stopModel->arrived_at = $stopModel->arrived_at ?? $now;
            } elseif ($nextStopStatus === 'completed') {
                $stopModel->arrived_at = $stopModel->arrived_at ?? $now;
                $stopModel->completed_at = $now;
                $stopModel->delay_reason = null;
            } elseif ($nextStopStatus === 'delayed') {
                $stopModel->delay_reason = ! empty($data['notes'])
                    ? trim((string) $data['notes'])
                    : ($stopModel->delay_reason ?: 'Reported delayed by driver');
            } elseif (array_key_exists('notes', $data) && $data['notes'] !== null) {
                $cleanNote = trim((string) $data['notes']);
                $stopModel->delay_reason = $cleanNote !== '' ? $cleanNote : null;
            }

            if (! empty($data['pod_photo_url'])) {
                $stopModel->pod_photo_url = trim((string) $data['pod_photo_url']);
            }
            $stopModel->save();

            $vehicle = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('id', $tripModel->vehicle_id)
                ->first();

            if ($nextStopStatus === 'delayed') {
                $tripModel->status = 'delayed';
                if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                    $vehicle->status = 'delayed';
                    $vehicle->save();
                }
            } elseif (in_array($nextStopStatus, ['en_route', 'arrived'], true)) {
                if (in_array((string) $tripModel->status, ['planned', 'on_hold'], true)) {
                    $tripModel->status = 'in_transit';
                    $tripModel->started_at = $tripModel->started_at ?? $now;
                    if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                        $vehicle->status = 'in_transit';
                        $vehicle->save();
                    }
                }
            } elseif ($nextStopStatus === 'completed') {
                if (in_array((string) $tripModel->status, ['planned', 'on_hold'], true)) {
                    $tripModel->status = 'in_transit';
                    $tripModel->started_at = $tripModel->started_at ?? $now;
                }
                $nextPending = FleetTripStop::query()
                    ->where('tenant_id', $tenantId)
                    ->where('trip_id', $tripModel->id)
                    ->where('status', 'pending')
                    ->orderBy('sequence')
                    ->first();
                if ($nextPending) {
                    $nextPending->status = 'en_route';
                    $nextPending->save();
                }
            }

            $allStops = FleetTripStop::query()
                ->where('tenant_id', $tenantId)
                ->where('trip_id', $tripModel->id)
                ->orderBy('sequence')
                ->get();

            $nonSkipped = $allStops->filter(static fn (FleetTripStop $s): bool => $s->status !== 'skipped')->values();
            if ($nonSkipped->isNotEmpty() && $nonSkipped->every(static fn (FleetTripStop $s): bool => $s->status === 'completed')) {
                $tripModel->status = 'completed';
                $tripModel->completed_at = $tripModel->completed_at ?? $now;
                $tripModel->remaining_distance_km = 0.0;
                if ($vehicle && ! in_array($vehicle->status, ['maintenance', 'inactive'], true)) {
                    $vehicle->status = 'idle';
                    $vehicle->last_speed_kmh = 0.0;
                    $vehicle->save();
                }
            }

            $tripModel->save();
            $tripModel->load(['vehicle', 'originStore', 'stops' => fn ($q) => $q->orderBy('sequence')]);

            return [
                'ok' => true,
                'idempotent' => false,
                'stop' => $stopModel->fresh(),
                'trip' => $tripModel,
            ];
        });

        if (isset($outcome['error'])) {
            return ApiResponse::error($outcome['error'], $outcome['message'], $outcome['http']);
        }

        /** @var FleetTrip $tripModel */
        $tripModel = $outcome['trip'];
        /** @var FleetTripStop $stopModel */
        $stopModel = $outcome['stop'];

        // Sync linked customer order (status + COD ledger + POD) or branch stock transfer cleanly after commit
        if (empty($outcome['idempotent']) && in_array((string) $data['status'], ['en_route', 'arrived', 'completed'], true)) {
            $this->syncFleetStopLinkedRecord(
                tenantId: $tenantId,
                stopModel: $stopModel,
                nextStopStatus: (string) $data['status'],
                driverStaffProfile: $staffProfile,
                driverUser: $driverUser,
                podPhotoUrl: ! empty($data['pod_photo_url']) ? trim((string) $data['pod_photo_url']) : null,
                notes: ! empty($data['notes']) ? trim((string) $data['notes']) : null,
                otp: ! empty($data['otp']) ? trim((string) $data['otp']) : null,
            );
        }

        $orderIds = $tripModel->stops->pluck('order_id')->filter()->map(static fn ($id): string => (string) $id)->unique()->values()->all();
        $transferIds = $tripModel->stops->pluck('stock_transfer_id')->filter()->map(static fn ($id): string => (string) $id)->unique()->values()->all();
        [$orderNumbers, $ordersMeta] = $this->buildDriverTripOrdersMeta($tenantId, $orderIds);
        $transferNumbers = ($transferIds === [] || ! Schema::hasTable('stock_transfers'))
            ? []
            : DB::table('stock_transfers')->where('tenant_id', $tenantId)->whereIn('id', $transferIds)->pluck('transfer_number', 'id')->all();

        $tripDto = $this->serializeDriverTrip($tripModel, $orderNumbers, $transferNumbers, $ordersMeta);
        $stopDto = collect($tripDto['stops'])->firstWhere('id', (string) $stopModel->id);

        return ApiResponse::ok([
            'stop' => $stopDto,
            'trip' => $tripDto,
        ]);
    }

    /**
     * POST /api/v1/driver-pwa/directions
     * Authenticated Driver PWA directions proxy backed by FleetGoogleMapsService (6h cached Google Directions + Haversine fallback).
     */
    public function driverPwaDirections(Request $request): JsonResponse
    {
        $resolved = $this->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }

        $data = $request->validate([
            'origin_lat' => ['required', 'numeric', 'between:-90,90'],
            'origin_lng' => ['required', 'numeric', 'between:-180,180'],
            'dest_lat' => ['required_without:stops', 'nullable', 'numeric', 'between:-90,90'],
            'dest_lng' => ['required_without:stops', 'nullable', 'numeric', 'between:-180,180'],
            'stops' => ['required_without:dest_lat', 'nullable', 'array', 'min:1', 'max:25'],
            'stops.*.lat' => ['required_with:stops', 'numeric', 'between:-90,90'],
            'stops.*.lng' => ['required_with:stops', 'numeric', 'between:-180,180'],
            'optimize' => ['nullable', 'boolean'],
        ]);

        $origin = [
            'lat' => (float) $data['origin_lat'],
            'lng' => (float) $data['origin_lng'],
        ];

        $stopsList = [];
        if (! empty($data['stops']) && is_array($data['stops'])) {
            foreach ($data['stops'] as $pt) {
                $stopsList[] = [
                    'lat' => (float) $pt['lat'],
                    'lng' => (float) $pt['lng'],
                ];
            }
        } else {
            $stopsList[] = [
                'lat' => (float) $data['dest_lat'],
                'lng' => (float) $data['dest_lng'],
            ];
        }

        // F-41: Default optimize=false so ordered [pickup_store, customer_dropoff] waypoints are never reordered dropoff-before-pickup
        $optimize = array_key_exists('optimize', $data) && $data['optimize'] !== null ? (bool) $data['optimize'] : false;
        $route = app(FleetGoogleMapsService::class)->computeMultiStopRoute($origin, $stopsList, $optimize);

        $totalDurationSec = (int) array_sum($route['leg_durations_sec']);
        $totalDurationMinutes = $totalDurationSec > 0 ? max(1, (int) round($totalDurationSec / 60)) : 0;

        $legs = [];
        $cursor = $origin;
        foreach ($route['ordered_indices'] as $pos => $origIdx) {
            $target = $stopsList[$origIdx] ?? null;
            if ($target === null) {
                continue;
            }
            $legSec = (int) ($route['leg_durations_sec'][$pos] ?? 600);
            $legKm = round(FleetGoogleMapsService::haversineKm($cursor['lat'], $cursor['lng'], $target['lat'], $target['lng']) * 1.28, 2);
            $legs[] = [
                'stop_index' => (int) $origIdx,
                'from' => $cursor,
                'to' => $target,
                'distance_km' => $legKm,
                'duration_sec' => $legSec,
                'duration_minutes' => max(1, (int) round($legSec / 60)),
            ];
            $cursor = $target;
        }

        return ApiResponse::ok([
            'polyline' => (string) $route['polyline'],
            'total_distance_km' => (float) $route['total_distance_km'],
            'total_duration_minutes' => $totalDurationMinutes,
            'ordered_indices' => $route['ordered_indices'],
            'source' => (string) $route['source'],
            'legs' => $legs,
        ]);
    }

    /**
     * @param  array<string, mixed>  $orderNumbers
     * @param  array<string, mixed>  $transferNumbers
     * @param  array<string, array{otp_required: bool, deliver_by_time: ?string}>  $ordersMeta
     * @return array<string, mixed>
     */
    private function serializeDriverTrip(FleetTrip $trip, array $orderNumbers, array $transferNumbers, array $ordersMeta = []): array
    {
        $vehicle = $trip->relationLoaded('vehicle') ? $trip->vehicle : null;
        $originStore = $trip->relationLoaded('originStore') ? $trip->originStore : null;
        $stops = $trip->relationLoaded('stops')
            ? $trip->stops->sortBy('sequence')->values()
            : $trip->stops()->orderBy('sequence')->get();

        $actionable = $stops->filter(static fn (FleetTripStop $s): bool => $s->status !== 'skipped');
        if ($trip->status === 'completed') {
            $progressPct = 100;
        } elseif ($actionable->isEmpty()) {
            $progressPct = 0;
        } else {
            $progressPct = (int) min(100, max(0, round(($actionable->where('status', 'completed')->count() / $actionable->count()) * 100)));
        }

        $tripEtaIso = IsoTime::toIso($trip->eta_at);

        return [
            'id' => (string) $trip->id,
            'trip_number' => (string) $trip->trip_number,
            'trip_kind' => (string) $trip->trip_kind,
            'status' => (string) $trip->status,
            'origin_store_id' => $trip->origin_store_id ? (string) $trip->origin_store_id : null,
            'origin_store_name' => $originStore ? (string) $originStore->name : null,
            'vehicle_id' => (string) $trip->vehicle_id,
            'vehicle_code' => $vehicle ? (string) $vehicle->code : null,
            'vehicle_name' => $vehicle ? (string) $vehicle->name : null,
            'vehicle_type' => $vehicle ? (string) $vehicle->vehicle_type : null,
            'vehicle' => $vehicle ? [
                'id' => (string) $vehicle->id,
                'code' => (string) $vehicle->code,
                'name' => (string) $vehicle->name,
                'vehicle_type' => (string) $vehicle->vehicle_type,
                'registration_number' => $vehicle->registration_number,
                'color_hex' => (string) $vehicle->color_hex,
            ] : null,
            'total_load_kg' => round((float) $trip->total_load_kg, 2),
            'total_distance_km' => round((float) $trip->total_distance_km, 2),
            'remaining_distance_km' => round((float) $trip->remaining_distance_km, 2),
            'planned_start_at' => IsoTime::toIso($trip->planned_start_at),
            'started_at' => IsoTime::toIso($trip->started_at),
            'eta_at' => $tripEtaIso,
            'deliver_by_time' => $tripEtaIso,
            'completed_at' => IsoTime::toIso($trip->completed_at),
            'route_polyline' => $trip->route_polyline,
            'notes' => $trip->notes,
            'progress_pct' => $progressPct,
            'stops' => $stops->map(static function (FleetTripStop $s) use ($orderNumbers, $transferNumbers, $ordersMeta, $tripEtaIso): array {
                $oid = $s->order_id ? (string) $s->order_id : null;
                $orderMeta = $oid !== null ? ($ordersMeta[$oid] ?? null) : null;
                $stopEtaIso = IsoTime::toIso($s->eta_at);
                $deliverByIso = $stopEtaIso ?? ($orderMeta['deliver_by_time'] ?? null) ?? $tripEtaIso;

                return [
                    'id' => (string) $s->id,
                    'trip_id' => (string) $s->trip_id,
                    'sequence' => (int) $s->sequence,
                    'stop_type' => (string) $s->stop_type,
                    'order_id' => $oid,
                    'order_number' => $oid !== null ? ($orderNumbers[$oid] ?? null) : null,
                    'stock_transfer_id' => $s->stock_transfer_id ? (string) $s->stock_transfer_id : null,
                    'transfer_number' => $s->stock_transfer_id ? ($transferNumbers[(string) $s->stock_transfer_id] ?? null) : null,
                    'store_id' => $s->store_id ? (string) $s->store_id : null,
                    'label' => (string) $s->label,
                    'address' => $s->address,
                    'lat' => $s->lat !== null ? (float) $s->lat : null,
                    'lng' => $s->lng !== null ? (float) $s->lng : null,
                    'load_kg' => round((float) $s->load_kg, 2),
                    'status' => (string) $s->status,
                    'eta_at' => $stopEtaIso,
                    'deliver_by_time' => $deliverByIso,
                    'otp_required' => $s->stop_type === 'customer_order'
                        ? (bool) ($orderMeta['otp_required'] ?? true)
                        : false,
                    'arrived_at' => IsoTime::toIso($s->arrived_at),
                    'completed_at' => IsoTime::toIso($s->completed_at),
                    'delay_reason' => $s->delay_reason,
                    'pod_photo_url' => $s->pod_photo_url,
                ];
            })->values()->all(),
        ];
    }

    /**
     * Resolve hardware GPS telemetry arbitration metadata for the Driver PWA feed
     * (mirrors FleetTelemetryProcessor dual-source logic so driver_app does not flicker).
     *
     * @return array{gps_source: string, hardware_device_active: bool, hardware_last_ping_at: ?string}
     */
    private function resolveDriverHardwareTelemetry(string $tenantId, string $staffId): array
    {
        $fallback = [
            'gps_source' => 'driver_app',
            'hardware_device_active' => false,
            'hardware_last_ping_at' => null,
        ];

        if (! Schema::hasTable('fleet_vehicles')) {
            return $fallback;
        }

        $vehicle = null;
        if (Schema::hasTable('fleet_trips')) {
            $activeTrip = FleetTrip::query()
                ->where('tenant_id', $tenantId)
                ->where('driver_id', $staffId)
                ->whereIn('status', FleetTrip::ACTIVE_STATUSES)
                ->latest('created_at')
                ->first();
            if ($activeTrip) {
                $vehicle = FleetVehicle::query()
                    ->where('tenant_id', $tenantId)
                    ->where('id', $activeTrip->vehicle_id)
                    ->first();
            }
        }
        if (! $vehicle) {
            $vehicle = FleetVehicle::query()
                ->where('tenant_id', $tenantId)
                ->where('assigned_driver_id', $staffId)
                ->first();
        }
        if (! $vehicle) {
            return $fallback;
        }

        $activeHardwareDevice = Schema::hasTable('fleet_gps_devices')
            ? FleetGpsDevice::query()
                ->where('tenant_id', $tenantId)
                ->where('vehicle_id', $vehicle->id)
                ->whereNotIn('status', ['disabled'])
                ->first()
            : null;

        $hwPingAt = $vehicle->last_hardware_gps_at ?? $activeHardwareDevice?->last_seen_at;
        $hardwareFresh = $activeHardwareDevice !== null
            && $hwPingAt !== null
            && Carbon::parse($hwPingAt)->gte(now()->subSeconds(FleetTelemetryProcessor::HARDWARE_FRESHNESS_SECONDS));

        $priority = (string) ($vehicle->telemetry_priority ?: 'hardware_primary');
        $hardwareWins = $priority === 'hardware_primary' && $hardwareFresh;

        return [
            'gps_source' => $hardwareWins ? 'hardware_gps' : 'driver_app',
            'hardware_device_active' => $hardwareFresh,
            'hardware_last_ping_at' => IsoTime::toIso($hwPingAt),
        ];
    }

    /**
     * Post immutable rider delivery_fee, tip bonus, and server-side COD collection entries idempotently.
     */
    private function postDriverDeliveryLedger(string $tenantId, object $order, string $driverUserId, int $serverCodPaise, Carbon $now): void
    {
        if (! Schema::hasTable('rider_earnings_ledger')) {
            return;
        }

        $feePaise = (int) ($order->delivery_fee_paise ?? 0);
        if ($feePaise > 0) {
            $alreadyPosted = DB::table('rider_earnings_ledger')
                ->where('order_id', $order->id)
                ->where('entry_type', 'delivery_fee')
                ->exists();
            if (! $alreadyPosted) {
                DB::table('rider_earnings_ledger')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $order->store_id,
                    'driver_user_id' => $driverUserId,
                    'order_id' => (string) $order->id,
                    'entry_type' => 'delivery_fee',
                    'amount_paise' => $feePaise,
                    'status' => 'posted',
                    'reference' => (string) ($order->number ?? $order->id),
                    'notes' => 'Delivery fee earned on OTP-verified POD',
                    'created_at' => $now,
                ]);
            }
        }

        $tipPaise = (int) ($order->tip_paise ?? 0);
        if ($tipPaise > 0) {
            $tipAlreadyPosted = DB::table('rider_earnings_ledger')
                ->where('order_id', $order->id)
                ->where('entry_type', 'bonus')
                ->exists();
            if (! $tipAlreadyPosted) {
                DB::table('rider_earnings_ledger')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $order->store_id,
                    'driver_user_id' => $driverUserId,
                    'order_id' => (string) $order->id,
                    'entry_type' => 'bonus',
                    'amount_paise' => $tipPaise,
                    'status' => 'posted',
                    'reference' => (string) ($order->number ?? $order->id),
                    'notes' => '100% customer delivery tip',
                    'created_at' => $now,
                ]);
            }
        }

        // SEC (F-05): Compute COD collection strictly server-side ONLY for unpaid COD/pay_at_store orders.
        if ($serverCodPaise > 0) {
            $codExists = DB::table('rider_earnings_ledger')
                ->where('order_id', $order->id)
                ->where('entry_type', 'cod_collected')
                ->exists();
            if (! $codExists) {
                DB::table('rider_earnings_ledger')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => (string) $order->store_id,
                    'driver_user_id' => $driverUserId,
                    'order_id' => (string) $order->id,
                    'entry_type' => 'cod_collected',
                    'amount_paise' => $serverCodPaise,
                    'status' => 'posted',
                    'reference' => (string) ($order->number ?? $order->id),
                    'notes' => 'COD cash collected by driver — pending store remittance',
                    'created_at' => $now,
                ]);
            }
        }
    }

    /**
     * Load order numbers + OTP policy & deliver-by timestamps for Fleet trip stop serialization.
     *
     * @param  list<string>  $orderIds
     * @return array{0: array<string, string>, 1: array<string, array{otp_required: bool, deliver_by_time: ?string}>}
     */
    private function buildDriverTripOrdersMeta(string $tenantId, array $orderIds): array
    {
        if ($orderIds === []) {
            return [[], []];
        }

        $cols = ['id', 'number', 'store_id', 'created_at'];
        if (Schema::hasColumn('orders', 'otp_required')) {
            $cols[] = 'otp_required';
        }
        $rows = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $orderIds)
            ->get($cols);

        $storeIds = $rows->pluck('store_id')->filter()->unique()->values()->all();
        $storesById = $storeIds === []
            ? collect()
            : DB::table('stores')->whereIn('id', $storeIds)->get(['id', 'settings'])->keyBy('id');

        $orderNumbers = [];
        $ordersMeta = [];
        foreach ($rows as $row) {
            $oid = (string) $row->id;
            $orderNumbers[$oid] = (string) $row->number;
            $storeRow = $row->store_id ? $storesById->get((string) $row->store_id) : null;
            $deliverBy = ! empty($row->created_at)
                ? IsoTime::toIso(Carbon::parse((string) $row->created_at, 'UTC')->addMinutes(35))
                : null;
            $ordersMeta[$oid] = [
                'otp_required' => OrderDeliveryPolicy::orderRequiresDeliveryOtpForStoreRow($storeRow, $row),
                'deliver_by_time' => $deliverBy,
            ];
        }

        return [$orderNumbers, $ordersMeta];
    }

    /**
     * Sync linked customer_order (status + deliveries + COD ledger) or branch_transfer when a Fleet stop updates.
     */
    private function syncFleetStopLinkedRecord(
        string $tenantId,
        FleetTripStop $stopModel,
        string $nextStopStatus,
        object $driverStaffProfile,
        object $driverUser,
        ?string $podPhotoUrl = null,
        ?string $notes = null,
        ?string $otp = null,
    ): void {
        $now = now();

        if ($stopModel->stop_type === 'customer_order' && ! empty($stopModel->order_id)) {
            $orderId = (string) $stopModel->order_id;
            try {
                app(TenantContext::class)->actingAsTenant($tenantId, function () use (
                    $tenantId,
                    $orderId,
                    $nextStopStatus,
                    $driverStaffProfile,
                    $driverUser,
                    $podPhotoUrl,
                    $notes,
                    $otp,
                    $now,
                ): void {
                    $order = DB::table('orders')
                        ->where('tenant_id', $tenantId)
                        ->where('id', $orderId)
                        ->first();
                    if (! $order || (string) ($order->fulfillment ?? '') !== 'delivery') {
                        return;
                    }
                    if (in_array((string) $order->status, ['awaiting_payment', 'cancelled', 'rejected', 'voided', 'delivered', 'picked_up'], true)) {
                        return;
                    }

                    $placeOrder = app(PlaceOrder::class);
                    $actorId = (string) $driverStaffProfile->user_id;

                    if ($nextStopStatus === 'en_route') {
                        if (in_array((string) $order->status, ['ready', 'partner_assigned'], true)) {
                            $placeOrder->transition($tenantId, $orderId, 'out_for_delivery', $actorId, null, $notes ?? 'Fleet stop en route', false);
                        }
                    } elseif ($nextStopStatus === 'arrived') {
                        if (in_array((string) $order->status, ['ready', 'partner_assigned'], true)) {
                            $placeOrder->transition($tenantId, $orderId, 'out_for_delivery', $actorId, null, 'Fleet stop dispatched', false);
                        }
                        $curr = DB::table('orders')->where('id', $orderId)->value('status');
                        if (in_array((string) $curr, ['ready', 'partner_assigned', 'out_for_delivery'], true)) {
                            $placeOrder->transition($tenantId, $orderId, 'arrived', $actorId, null, $notes ?? 'Fleet stop arrived', false);
                        }
                    } elseif ($nextStopStatus === 'completed') {
                        $wasAlreadyPaid = in_array(strtolower((string) ($order->payment_status ?? '')), ['captured', 'paid', 'succeeded'], true);
                        $isCodMethod = in_array(strtolower((string) ($order->payment_method ?? '')), ['cod', 'pay_at_store'], true);
                        $serverCodPaise = ($isCodMethod && ! $wasAlreadyPaid) ? $this->codDuePaise($order) : 0;

                        if (in_array((string) $order->status, ['ready', 'partner_assigned'], true)) {
                            $placeOrder->transition($tenantId, $orderId, 'out_for_delivery', $actorId, null, 'Fleet trip dispatch', false);
                        }
                        $curr = (string) (DB::table('orders')->where('id', $orderId)->value('status') ?? $order->status);
                        if (in_array($curr, ['out_for_delivery', 'arrived'], true)) {
                            $placeOrder->transition(
                                $tenantId,
                                $orderId,
                                'delivered',
                                $actorId,
                                $otp,
                                $notes ?? 'Delivered via Fleet trip stop',
                                requireOtp: false,
                            );
                        }

                        if ($podPhotoUrl !== null && Schema::hasTable('deliveries') && Schema::hasColumn('deliveries', 'proof_photo_url')) {
                            DB::table('deliveries')
                                ->where('order_id', $orderId)
                                ->update(['proof_photo_url' => $podPhotoUrl, 'updated_at' => $now]);
                        }

                        $freshOrder = DB::table('orders')->where('id', $orderId)->first() ?? $order;
                        $this->postDriverDeliveryLedger($tenantId, $freshOrder, (string) $driverUser->id, $serverCodPaise, $now);
                    }
                });
            } catch (\Throwable $e) {
                Log::warning('Fleet stop customer_order sync failed', [
                    'tenant_id' => $tenantId,
                    'stop_id' => (string) $stopModel->id,
                    'order_id' => $orderId,
                    'status' => $nextStopStatus,
                    'error' => $e->getMessage(),
                ]);
            }

            return;
        }

        if ($stopModel->stop_type === 'branch_transfer' && ! empty($stopModel->stock_transfer_id) && $nextStopStatus === 'completed' && Schema::hasTable('stock_transfers')) {
            $transferId = (string) $stopModel->stock_transfer_id;
            try {
                app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $transferId, $now): void {
                    $transfer = DB::table('stock_transfers')
                        ->where('tenant_id', $tenantId)
                        ->where('id', $transferId)
                        ->first();
                    if (! $transfer || ! in_array((string) $transfer->status, ['in_transit', 'dispatched', 'sent'], true)) {
                        return;
                    }

                    $toStore = Store::query()->withoutGlobalScopes()->where('id', $transfer->to_store_id)->first();
                    $lines = Schema::hasTable('stock_transfer_lines')
                        ? DB::table('stock_transfer_lines')->where('transfer_id', $transferId)->get()
                        : collect();

                    $allSourceItemsExist = $toStore !== null
                        && $lines->isNotEmpty()
                        && DB::table('store_items')
                            ->whereIn('id', $lines->pluck('store_item_id')->filter()->unique()->all())
                            ->count() === $lines->pluck('store_item_id')->filter()->unique()->count();

                    if ($allSourceItemsExist) {
                        $receiveLines = $lines->map(static function ($l): array {
                            $dispatched = (float) ($l->dispatched_qty ?? $l->qty ?? 0);
                            $already = (float) ($l->received_qty ?? 0);

                            return [
                                'line_id' => (string) $l->id,
                                'received_qty' => max(0.0, $dispatched - $already),
                            ];
                        })->values()->all();

                        app(ReceivePurchase::class)->receiveTransfer(
                            toStore: $toStore,
                            transferId: $transferId,
                            lines: $receiveLines,
                            varianceNotes: 'Received via Fleet trip stop completion',
                        );
                    } else {
                        $trUpdate = [
                            'status' => 'received',
                            'updated_at' => $now,
                        ];
                        if (Schema::hasColumn('stock_transfers', 'received_at')) {
                            $trUpdate['received_at'] = $now;
                        }
                        DB::table('stock_transfers')
                            ->where('tenant_id', $tenantId)
                            ->where('id', $transferId)
                            ->update($trUpdate);
                    }
                });
            } catch (\Throwable $e) {
                Log::warning('Fleet stop branch_transfer sync failed', [
                    'tenant_id' => $tenantId,
                    'stop_id' => (string) $stopModel->id,
                    'transfer_id' => $transferId,
                    'error' => $e->getMessage(),
                ]);
            }
        }
    }

    /**
     * @return array{name: string, address: string, city: string, lat: ?float, lng: ?float, has_coords: bool}
     */
    private function extractDriverStoreMeta(?object $storeObj): array
    {
        if (! $storeObj) {
            return [
                'name' => 'Retail Store',
                'address' => 'Storefront Pickup',
                'city' => '',
                'lat' => null,
                'lng' => null,
                'has_coords' => false,
            ];
        }
        $sSettings = ! empty($storeObj->settings)
            ? (is_string($storeObj->settings) ? (json_decode($storeObj->settings, true) ?: []) : (array) $storeObj->settings)
            : [];
        $onlineCfg = is_array($sSettings['online_store'] ?? null)
            ? $sSettings['online_store']
            : (is_array($sSettings['online_store_settings'] ?? null) ? $sSettings['online_store_settings'] : []);
        $contactCfg = is_array($onlineCfg['contact'] ?? null) ? $onlineCfg['contact'] : [];

        $sName = (string) ($storeObj->name ?? 'Retail Store');
        $sCity = (string) ($storeObj->city ?? ($contactCfg['city'] ?? ''));
        $sAddr = trim((string) (($storeObj->address_line ?? ($contactCfg['storeAddress'] ?? ($contactCfg['address'] ?? ''))).($sCity ? ", {$sCity}" : ''))) ?: $sName;

        $rawLat = isset($storeObj->lat) && is_numeric($storeObj->lat)
            ? (float) $storeObj->lat
            : (isset($contactCfg['storeLatitude']) && is_numeric($contactCfg['storeLatitude']) ? (float) $contactCfg['storeLatitude'] : null);
        $rawLng = isset($storeObj->lng) && is_numeric($storeObj->lng)
            ? (float) $storeObj->lng
            : (isset($contactCfg['storeLongitude']) && is_numeric($contactCfg['storeLongitude']) ? (float) $contactCfg['storeLongitude'] : null);

        $hasCoords = $rawLat !== null && $rawLng !== null;

        return [
            'name' => $sName,
            'address' => $sAddr,
            'city' => $sCity,
            'lat' => $hasCoords ? $rawLat : null,
            'lng' => $hasCoords ? $rawLng : null,
            'has_coords' => $hasCoords,
        ];
    }

    private function driverTokenLifetimeMinutes(): int
    {
        $raw = PlatformConfig::all()['security']['driver_token_lifetime_minutes'] ?? null;
        if (is_numeric($raw) && (int) $raw > 0) {
            return (int) $raw;
        }

        return 720;
    }

    public function issueTokenForDriver(string $tenantId, string $staffId, string $userId): string
    {
        return $this->issueDriverToken($tenantId, $staffId, $userId, $this->driverTokenLifetimeMinutes());
    }

    private function issueDriverToken(string $tenantId, string $staffId, string $userId, int $lifetimeMinutes): string
    {
        $issuedAt = time();
        $payload = base64_encode((string) json_encode([
            'jti' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'staff_id' => $staffId,
            'user_id' => $userId,
            'iat' => $issuedAt,
            'exp' => $issuedAt + ($lifetimeMinutes * 60),
        ]));
        $sig = hash_hmac('sha256', $payload, (string) config('app.key'));

        return $payload.'.'.$sig;
    }

    private function driverTokenRevocationKey(string $token): string
    {
        return 'driver_token_revoked:'.hash('sha256', $token);
    }

    /**
     * @return array{tenant_id: string, staff_id: string, user_id: string}|null
     */
    private function parseDriverToken(?string $token): ?array
    {
        if (! is_string($token) || ! str_contains($token, '.')) {
            return null;
        }
        [$payload, $sig] = explode('.', $token, 2);
        if ($payload === '' || $sig === '') {
            return null;
        }
        $expectedSig = hash_hmac('sha256', $payload, (string) config('app.key'));
        if (! hash_equals($expectedSig, $sig)) {
            return null;
        }
        if (PortalTokenRevocation::isRevoked('driver', $token)) {
            return null;
        }
        $decoded = json_decode((string) base64_decode($payload, true), true);
        if (! is_array($decoded) || empty($decoded['tenant_id']) || empty($decoded['staff_id']) || ! isset($decoded['exp'])) {
            return null;
        }
        if ((int) $decoded['exp'] < time()) {
            return null;
        }

        return [
            'tenant_id' => (string) $decoded['tenant_id'],
            'staff_id' => (string) $decoded['staff_id'],
            'user_id' => (string) ($decoded['user_id'] ?? ''),
        ];
    }

    private function presentedDriverToken(Request $request): ?string
    {
        $header = $request->header('X-Driver-Token');
        if (is_string($header) && $header !== '') {
            return $header;
        }
        $bearer = $request->bearerToken();
        if (is_string($bearer) && $bearer !== '' && $this->parseDriverToken($bearer) !== null) {
            return $bearer;
        }
        $body = $request->request->get('driver_token');
        if (is_string($body) && $body !== '') {
            return $body;
        }

        return null;
    }

    /**
     * @return array{0: string, 1: object, 2: object, 3: ?object}|null
     */
    public function resolveDriverContext(Request $request): ?array
    {
        $tokenStr = $this->presentedDriverToken($request);
        $tenantId = null;
        $staffId = null;

        if ($request->query->has('driver_token') && ($tokenStr === null || $tokenStr === '')) {
            return null;
        }

        if (is_string($tokenStr) && $tokenStr !== '') {
            $parsed = $this->parseDriverToken($tokenStr);
            if (! $parsed) {
                return null;
            }
            $tenantId = $parsed['tenant_id'];
            $staffId = $parsed['staff_id'];
        } else {
            return null;
        }

        if (! $tenantId || ! $staffId) {
            return null;
        }

        // ARCH-001: Pre-auth driver context resolution must bypass RLS, then bind tenant context after verification
        [$profile, $hasDriverAccess, $user, $settings] = app(TenantContext::class)->withoutTenantScope(function () use ($tenantId, $staffId): array {
            $profile = DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->where('id', $staffId)
                ->where('status', 'active')
                ->first();

            if (! $profile) {
                return [null, false, null, null];
            }

            $hasAccess = app(PermissionResolver::class)->hasDeliveryDriverAccess((string) $profile->user_id, (string) $tenantId);
            if (! $hasAccess) {
                return [$profile, false, null, null];
            }

            $user = DB::table('users')
                ->where('id', $profile->user_id)
                ->where('status', 'active')
                ->first();

            if (! $user) {
                return [$profile, true, null, null];
            }

            $settings = DB::table('delivery_partner_settings')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $profile->user_id)
                ->first();

            return [$profile, true, $user, $settings];
        });

        if (! $profile || ! $hasDriverAccess) {
            if ($request->hasSession()) {
                $request->session()->forget(['driver_pwa_tenant_id', 'driver_pwa_staff_id']);
            }

            return null;
        }

        if (! $user) {
            return null;
        }

        app(TenantContext::class)->setTenantId((string) $tenantId);

        return [(string) $tenantId, $profile, $user, $settings];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function buildDriversForTenant(string $tenantId): array
    {
        $resolver = app(PermissionResolver::class);
        $selectCols = [
            'staff_profiles.id',
            'staff_profiles.user_id',
            'staff_profiles.display_name',
            'users.email',
            'users.phone_e164',
            'delivery_partner_settings.user_id as partner_user_id',
            'delivery_partner_settings.vehicle',
            'delivery_partner_settings.share_phone',
            'delivery_partner_settings.notify_new_order',
            'delivery_partner_settings.notify_chat',
            'delivery_partner_settings.note',
        ];
        if (Schema::hasColumn('staff_profiles', 'driver_vehicle_type')) {
            $selectCols[] = 'staff_profiles.driver_vehicle_type';
        }
        if (Schema::hasColumn('staff_profiles', 'driver_vehicle_number')) {
            $selectCols[] = 'staff_profiles.driver_vehicle_number';
        }
        if (Schema::hasColumn('staff_profiles', 'driver_license_number')) {
            $selectCols[] = 'staff_profiles.driver_license_number';
        }
        if (Schema::hasColumn('staff_profiles', 'driver_is_online')) {
            $selectCols[] = 'staff_profiles.driver_is_online';
        }

        $profiles = DB::table('staff_profiles')
            ->join('users', 'users.id', '=', 'staff_profiles.user_id')
            ->leftJoin('delivery_partner_settings', function ($join) use ($tenantId): void {
                $join->on('delivery_partner_settings.user_id', '=', 'users.id')
                    ->where('delivery_partner_settings.tenant_id', '=', $tenantId);
            })
            ->where('staff_profiles.tenant_id', $tenantId)
            ->where('staff_profiles.status', 'active')
            ->where('users.status', 'active')
            ->select($selectCols)
            ->get()
            ->filter(fn ($p) => $resolver->isDeliveryRiderCandidate((string) $p->user_id, $tenantId, ! empty($p->partner_user_id)))
            ->values();

        $orderCols = ['delivery_staff_id', 'status', 'delivery_status', 'total_paise', 'payment_method', 'payment_status'];
        if (Schema::hasColumn('orders', 'gift_card_discount_paise')) {
            $orderCols[] = 'gift_card_discount_paise';
        }
        $orders = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotNull('delivery_staff_id')
            ->get($orderCols);

        $driverUserIds = $profiles->pluck('user_id')->map(static fn ($uid): string => (string) $uid)->unique()->values()->all();
        $codInHandByUser = [];
        if ($driverUserIds !== [] && Schema::hasTable('rider_earnings_ledger')) {
            $ledgerAgg = DB::table('rider_earnings_ledger')
                ->where('tenant_id', $tenantId)
                ->whereIn('driver_user_id', $driverUserIds)
                ->where('status', 'posted')
                ->whereIn('entry_type', ['cod_collected', 'cod_remitted'])
                ->groupBy('driver_user_id', 'entry_type')
                ->selectRaw('driver_user_id, entry_type, COALESCE(SUM(amount_paise), 0) as total_paise')
                ->get();

            $collectedMap = [];
            $remittedMap = [];
            foreach ($ledgerAgg as $lRow) {
                $uid = (string) $lRow->driver_user_id;
                if ($lRow->entry_type === 'cod_collected') {
                    $collectedMap[$uid] = (int) $lRow->total_paise;
                } elseif ($lRow->entry_type === 'cod_remitted') {
                    $remittedMap[$uid] = (int) $lRow->total_paise;
                }
            }
            foreach ($driverUserIds as $uid) {
                $codInHandByUser[$uid] = max(0, ($collectedMap[$uid] ?? 0) - ($remittedMap[$uid] ?? 0));
            }
        }

        return $profiles->map(function ($p) use ($orders, $codInHandByUser) {
            $mine = $orders->where('delivery_staff_id', $p->id);
            $activeCount = $mine->filter(fn ($o) => ! in_array($o->status, ['delivered', 'picked_up', 'cancelled', 'rejected'], true) && $o->delivery_status !== 'delivered')->count();
            $deliveredCount = $mine->filter(fn ($o) => in_array($o->status, ['delivered', 'picked_up'], true) || $o->delivery_status === 'delivered')->count();
            $codPending = (int) $mine->filter(fn ($o) => ! in_array($o->status, ['delivered', 'picked_up', 'cancelled', 'rejected'], true) && in_array($o->payment_method, ['cod', 'pay_at_store'], true) && $o->payment_status !== 'captured')
                ->sum(fn ($o) => $this->codDuePaise($o));
            $codInHand = (int) ($codInHandByUser[(string) $p->user_id] ?? 0);

            $vehicleType = (property_exists($p, 'driver_vehicle_type') && ! empty($p->driver_vehicle_type))
                ? (string) $p->driver_vehicle_type
                : (string) ($p->vehicle ?: 'Motorcycle');
            $vehicleNumber = (property_exists($p, 'driver_vehicle_number') && ! empty($p->driver_vehicle_number))
                ? (string) $p->driver_vehicle_number
                : null;
            $licenseNumber = (property_exists($p, 'driver_license_number') && ! empty($p->driver_license_number))
                ? (string) $p->driver_license_number
                : null;
            $isOnline = property_exists($p, 'driver_is_online') && $p->driver_is_online !== null
                ? (bool) $p->driver_is_online
                : true;
            $gps = Cache::get("driver_gps:{$p->id}");

            return [
                'id' => (string) $p->id,
                'user_id' => (string) $p->user_id,
                'name' => (string) $p->display_name,
                'phone' => (string) ($p->phone_e164 ?: ''),
                'email' => (string) ($p->email ?: ''),
                'vehicle' => $vehicleType,
                'vehicle_type' => $vehicleType,
                'vehicle_number' => $vehicleNumber,
                'license_number' => $licenseNumber,
                'is_online' => $isOnline,
                'driver_lat' => is_array($gps) && isset($gps['lat']) ? (float) $gps['lat'] : null,
                'driver_lng' => is_array($gps) && isset($gps['lng']) ? (float) $gps['lng'] : null,
                'share_phone' => (bool) ($p->share_phone ?? true),
                'notify_new_order' => (bool) ($p->notify_new_order ?? true),
                'notify_chat' => (bool) ($p->notify_chat ?? true),
                'note' => $this->sanitizeNote((string) ($p->note ?? '')),
                'active_orders_count' => $activeCount,
                'delivered_count' => $deliveredCount,
                'cod_pending_paise' => $codPending,
                'cod_in_hand_paise' => $codInHand,
            ];
        })->values()->all();
    }

    private function calculateDistanceKm(float $lat1, float $lon1, float $lat2, float $lon2): float
    {
        $earthRadius = 6371;
        $dLat = deg2rad($lat2 - $lat1);
        $dLon = deg2rad($lon2 - $lon1);
        $a = sin($dLat / 2) * sin($dLat / 2)
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2))
            * sin($dLon / 2) * sin($dLon / 2);
        $c = 2 * atan2(sqrt($a), sqrt(1 - $a));
        $dist = round($earthRadius * $c * 1.28, 1); // 1.28 road winding factor

        return max(0.8, min(25.0, $dist));
    }

    private function orderByNumber(string $number): ?object
    {
        return DB::table('orders')->where(function ($q) use ($number): void {
            $q->where('number', $number);
            if (Str::isUuid($number)) {
                $q->orWhere('id', $number);
            }
        })->first();
    }

    /**
     * @return array{0: string, 1: ?string, 2: bool}|JsonResponse
     */
    private function scope(Request $request): array|JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }
        $profile = DB::table('staff_profiles')->where('user_id', $request->user()?->id)->where('tenant_id', $tenantId)->first();
        $role = strtolower((string) (DB::table('model_has_roles')
            ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('model_has_roles.model_id', $request->user()?->id)
            ->where('model_has_roles.tenant_id', $tenantId)
            ->value('roles.name') ?? ''));
        $mineOnly = $role === 'delivery';

        return [$tenantId, $profile?->id ? (string) $profile->id : (string) $request->user()?->id, $mineOnly];
    }

    private function deliveryQuery(string $tenantId, ?string $staffId)
    {
        $query = DB::table('orders')->where('tenant_id', $tenantId)->whereIn('fulfillment', ['delivery', 'pickup']);
        if ($staffId) {
            $query->where(function ($inner) use ($staffId) {
                $inner->where('delivery_staff_id', $staffId);
            });
        }

        return $query;
    }

    private function assignedTo(object $order, ?string $staffId): bool
    {
        return $staffId !== null && (string) $order->delivery_staff_id === $staffId;
    }

    private function staffOrder(Request $request, string $orderId): \stdClass|JsonResponse
    {
        $scope = $this->scope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        [$tenantId, $staffId, $mineOnly] = $scope;
        $order = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($query) use ($orderId) {
                $query->where('id', $orderId)
                    ->orWhere('number', $orderId);
            })
            ->first();

        if (! $order || ($mineOnly && ! $this->assignedTo($order, $staffId))) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        return $order;
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function messagesFor(string $orderId): array
    {
        return DB::table('delivery_messages')
            ->where('order_id', $orderId)
            ->orderBy('created_at')
            ->get()
            ->map(fn ($row) => [
                'id' => $row->id,
                'sender' => $row->sender,
                'sender_name' => $row->sender_name,
                'body' => $row->body,
                'created_at' => ! empty($row->created_at)
                    ? Carbon::parse((string) $row->created_at, config('app.timezone', 'UTC'))->utc()->toIso8601String()
                    : null,
            ])
            ->all();
    }

    private function insertMessage(object $order, string $sender, string $name, string $body): void
    {
        $messageId = (string) Str::uuid7();
        $now = now();
        DB::table('delivery_messages')->insert([
            'id' => $messageId,
            'tenant_id' => $order->tenant_id,
            'store_id' => $order->store_id,
            'order_id' => $order->id,
            'sender' => $sender,
            'sender_name' => $name,
            'body' => $body,
            'created_at' => $now,
        ]);

        try {
            $tenantId = (string) $order->tenant_id;
            $storeId = (string) ($order->allocated_store_id ?? $order->store_id);
            $chatPayload = [
                'id' => $messageId,
                'order_id' => (string) $order->id,
                'order_number' => (string) ($order->number ?? ''),
                'sender' => $sender,
                'sender_name' => $name,
                'body' => $body,
                'created_at' => $now->utc()->toIso8601ZuluString(),
            ];
            RealtimeBroker::publish($tenantId, 'chat.message', $chatPayload, storeId: $storeId, audience: 'staff');
            $trackingToken = app(StorefrontCustomerAuthService::class)
                ->makeOrderTrackingToken((string) $order->id, $tenantId);
            RealtimeBroker::registerPublicOrderToken($trackingToken, (string) $order->id, $tenantId);
            RealtimeBroker::publishPublicOrder($trackingToken, 'chat.message', $chatPayload);
        } catch (\Throwable) {
        }
    }

    /**
     * HIGH-08: Determine whether raw customer phone must be redacted in driver chat / inbox / thread responses
     * (true whenever masked calling is enabled for the tenant/store OR the order is in a terminal state).
     */
    private function shouldRedactCustomerPhoneForOrder(object $order, string $tenantId): bool
    {
        $status = strtolower((string) ($order->status ?? ''));
        $deliveryStatus = strtolower((string) ($order->delivery_status ?? ''));
        if (in_array($status, MaskedCallingService::TERMINAL_ORDER_STATUSES, true)
            || in_array($deliveryStatus, ['delivered', 'failed'], true)) {
            return true;
        }

        $storeSettings = [];
        if (! empty($order->store_id)) {
            $rawSettings = DB::table('stores')
                ->where('id', $order->store_id)
                ->value('settings');
            if (is_string($rawSettings) && $rawSettings !== '') {
                $decoded = json_decode($rawSettings, true);
                if (is_array($decoded)) {
                    $storeSettings = $decoded;
                }
            } elseif (is_array($rawSettings)) {
                $storeSettings = $rawSettings;
            }
        }

        $prefs = is_array($storeSettings['delivery_preferences'] ?? null)
            ? $storeSettings['delivery_preferences']
            : [];
        if (($prefs['masked_calling_enabled'] ?? null) === true) {
            return true;
        }

        $resolvedTenantId = $tenantId !== '' ? $tenantId : (string) ($order->tenant_id ?? '');
        if ($resolvedTenantId === '') {
            return false;
        }

        $maskedService = app(MaskedCallingService::class);
        $voiceCfg = $maskedService->getConfig($resolvedTenantId);

        return $maskedService->isEnabledForStoreSettings($storeSettings, $voiceCfg, $resolvedTenantId);
    }

    /**
     * @return array<string, mixed>
     */
    private function orderCard(object $order, bool $redactCustomerPhone = false): array
    {
        $address = null;
        if (! empty($order->address_snapshot)) {
            $address = is_string($order->address_snapshot) ? json_decode($order->address_snapshot, true) : (array) $order->address_snapshot;
        }
        if ($redactCustomerPhone && is_array($address)) {
            unset($address['phone'], $address['customer_phone'], $address['mobile'], $address['contact_phone']);
        }

        $gcDiscount = max(0, (int) ($order->gift_card_discount_paise ?? 0));
        $codDue = (in_array(strtolower((string) ($order->payment_method ?? '')), ['cod', 'pay_at_store'], true)
            && ! in_array(strtolower((string) ($order->payment_status ?? '')), ['captured', 'paid', 'succeeded'], true))
            ? $this->codDuePaise($order)
            : 0;

        return [
            'id' => (string) $order->id,
            'number' => (string) $order->number,
            'customer_name' => (string) ($order->customer_name ?: 'Customer'),
            'customer_phone' => $redactCustomerPhone ? '' : (string) ($order->customer_phone ?: ''),
            'masked_calling_enabled' => $redactCustomerPhone,
            'status' => (string) ($order->status ?: 'placed'),
            'fulfillment' => (string) ($order->fulfillment ?: 'delivery'),
            'delivery_status' => (string) ($order->delivery_status ?: 'unassigned'),
            'total_paise' => (int) $order->total_paise,
            'gift_card_discount_paise' => $gcDiscount,
            'cod_due_paise' => $codDue,
            'payment_method' => (string) ($order->payment_method ?: 'cod'),
            'payment_status' => (string) ($order->payment_status ?: 'pending'),
            'address' => $address,
            'order_notes' => (string) ($order->order_notes ?: ''),
        ];
    }

    private function codDuePaise(object $order): int
    {
        return max(0, (int) ($order->total_paise ?? 0) - max(0, (int) ($order->gift_card_discount_paise ?? 0)));
    }

    /**
     * @return array<string, mixed>
     */
    private function settingsPayload(?object $row): array
    {
        return [
            'share_phone' => (bool) ($row->share_phone ?? true),
            'notify_new_order' => (bool) ($row->notify_new_order ?? true),
            'notify_chat' => (bool) ($row->notify_chat ?? true),
            'vehicle' => $row->vehicle ?? '',
            'note' => $this->sanitizeNote((string) ($row->note ?? '')),
        ];
    }

    private function sanitizeNote(string $raw): string
    {
        $cleaned = preg_replace('/\bPIN:\S+/i', '', $raw) ?? $raw;

        return trim($cleaned);
    }

    private function resolveActiveStore(Request $request, string $tenantId): ?object
    {
        $storeId = $request->query('store_id')
            ?: ($request->hasSession() ? $request->session()->get('active_store_id') : null);
        if ($storeId) {
            $store = DB::table('stores')->where('tenant_id', $tenantId)->where('id', $storeId)->first();
            if ($store) {
                return $store;
            }
        }

        return DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
    }

    private function tenantId(Request $request): ?string
    {
        $tenantId = $request->hasSession() ? $request->session()->get('tenant_id') : null;
        if (! $tenantId && $request->user()) {
            $tenantId = DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id');
        }

        return $tenantId ? (string) $tenantId : null;
    }
}
