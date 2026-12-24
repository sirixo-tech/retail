<?php

declare(strict_types=1);

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Pos\Services\MaskedCallingService;
use App\Modules\Printing\Http\Controllers\InvoicePdfController;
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

class MaskedCallingController
{
    public function __construct(
        private MaskedCallingService $maskedCalling,
    ) {}

    /**
     * GET /api/v1/integrations/voice-calling
     */
    public function showTenantSettings(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        return ApiResponse::ok($this->maskedCalling->getTenantConfig($tenantId));
    }

    /**
     * PUT /api/v1/integrations/voice-calling
     */
    public function updateTenantSettings(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'enabled' => ['sometimes', 'boolean'],
            'provider' => ['sometimes', 'string', Rule::in(MaskedCallingService::PROVIDERS)],
            'brand_caller_id' => ['nullable', 'string', 'max:120'],
            'grace_window_minutes' => ['nullable', 'integer', 'min:0', 'max:240'],
            'grace_minutes' => ['nullable', 'integer', 'min:0', 'max:240'],
            'record_calls' => ['sometimes', 'boolean'],
            'recording_enabled' => ['sometimes', 'boolean'],
            'webhook_token' => ['nullable', 'string', 'max:160'],
            'exotel' => ['nullable', 'array'],
            'exotel.account_sid' => ['nullable', 'string', 'max:120'],
            'exotel.api_key' => ['nullable', 'string', 'max:160'],
            'exotel.api_token' => ['nullable', 'string', 'max:255'],
            'exotel.subdomain' => ['nullable', 'string', 'max:160'],
            'exotel.exophone' => ['nullable', 'string', 'max:40'],
            'exotel.caller_id' => ['nullable', 'string', 'max:40'],
            'knowlarity' => ['nullable', 'array'],
            'knowlarity.sr_api_key' => ['nullable', 'string', 'max:255'],
            'knowlarity.auth_token' => ['nullable', 'string', 'max:255'],
            'knowlarity.sr_number' => ['nullable', 'string', 'max:40'],
            'knowlarity.virtual_number' => ['nullable', 'string', 'max:40'],
            'twilio' => ['nullable', 'array'],
            'twilio.account_sid' => ['nullable', 'string', 'max:120'],
            'twilio.auth_token' => ['nullable', 'string', 'max:255'],
            'twilio.caller_id' => ['nullable', 'string', 'max:40'],
            'providers' => ['nullable', 'array'],
        ]);

        $storeId = $this->resolveStoreId($request, $tenantId);
        $saved = $this->maskedCalling->saveTenantConfig($tenantId, $data, $storeId);

        if (Schema::hasTable('audit_logs')) {
            AuditLog::write(
                $tenantId,
                $request->user()?->id ? (string) $request->user()->id : null,
                'tenant.voice_calling.updated',
                (string) ($saved['provider'] ?? 'exotel'),
                [
                    'enabled' => (bool) ($saved['enabled'] ?? false),
                    'provider' => (string) ($saved['provider'] ?? 'exotel'),
                    'record_calls' => (bool) ($saved['record_calls'] ?? false),
                ],
            );
        }

        return ApiResponse::ok($saved);
    }

    /**
     * POST /api/v1/integrations/voice-calling/test
     */
    public function testTenantCall(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'provider' => ['nullable', 'string', Rule::in(MaskedCallingService::PROVIDERS)],
            'caller_phone' => ['required_without:from_phone', 'nullable', 'string', 'max:32'],
            'callee_phone' => ['required_without:to_phone', 'nullable', 'string', 'max:32'],
            'from_phone' => ['nullable', 'string', 'max:32'],
            'to_phone' => ['nullable', 'string', 'max:32'],
        ]);

        $caller = (string) ($data['caller_phone'] ?? $data['from_phone'] ?? '');
        $callee = (string) ($data['callee_phone'] ?? $data['to_phone'] ?? '');

        $res = $this->maskedCalling->initiateTestCall(
            $tenantId,
            $caller,
            $callee,
            isset($data['provider']) ? (string) $data['provider'] : null,
        );

        if (! $res['ok']) {
            return ApiResponse::error(
                (string) ($res['code'] ?? 'calling.failed'),
                (string) ($res['message'] ?? 'Could not initiate test call.'),
                (int) $res['status'],
            );
        }

        return ApiResponse::ok($res['data'] ?? []);
    }

    /**
     * POST /api/v1/driver-pwa/orders/{order}/call-customer
     */
    public function driverCallCustomer(Request $request, string $order): JsonResponse
    {
        $resolved = app(DeliveryDeskController::class)->resolveDriverContext($request);
        if (! $resolved) {
            return ApiResponse::error('auth.unauthorized', 'Driver authentication required.', 401);
        }

        [$tenantId, $staffProfile, $user] = $resolved;

        $orderRow = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($order): void {
                if (Str::isUuid($order)) {
                    $q->where('id', $order)->orWhere('number', $order);
                } else {
                    $q->where('number', $order);
                }
            })
            ->first();

        if (! $orderRow) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        if ((string) ($orderRow->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error('auth.forbidden', 'Masked delivery calling is only available for delivery orders.', 403);
        }

        if (empty($orderRow->delivery_staff_id) || (string) $orderRow->delivery_staff_id !== (string) $staffProfile->id) {
            return ApiResponse::error('auth.forbidden', 'You can only call customers on orders assigned to you.', 403);
        }

        $driverPhone = trim((string) ($user->phone_e164 ?? ''));
        $customerPhone = trim((string) ($orderRow->customer_phone ?? ''));

        if ($driverPhone === '') {
            return ApiResponse::error('calling.missing_driver_phone', 'Add your mobile number to your driver profile before initiating masked calls.', 422);
        }
        if ($customerPhone === '') {
            return ApiResponse::error('calling.missing_customer_phone', 'Customer phone number is not available for this order.', 422);
        }

        $store = ! empty($orderRow->store_id)
            ? DB::table('stores')->where('id', $orderRow->store_id)->first(['id', 'settings'])
            : null;
        $storeSettings = $this->decodeSettings($store?->settings ?? null);

        $res = $this->maskedCalling->initiateOrderCall(
            order: $orderRow,
            storeSettings: $storeSettings,
            callerRole: 'driver',
            callerPhoneRaw: $driverPhone,
            calleePhoneRaw: $customerPhone,
            driverSharePhone: true,
            allowDirectFallback: true,
        );

        if (! $res['ok']) {
            return ApiResponse::error(
                (string) ($res['code'] ?? 'calling.failed'),
                (string) ($res['message'] ?? 'Could not connect masked call.'),
                (int) $res['status'],
            );
        }

        return ApiResponse::ok($res['data'] ?? []);
    }

    /**
     * POST /api/v1/public/orders/{order}/call-driver
     */
    public function customerCallDriver(Request $request, string $order): JsonResponse
    {
        $data = $request->validate([
            'tracking_token' => ['nullable', 'string', 'max:160'],
            'token' => ['nullable', 'string', 'max:160'],
            'phone' => ['nullable', 'string', 'max:32'],
        ]);

        $orderRow = app(TenantContext::class)->withoutTenantScope(function () use ($order): ?object {
            return DB::table('orders')
                ->where(function ($q) use ($order): void {
                    if (Str::isUuid($order)) {
                        $q->where('id', $order)->orWhere('number', $order);
                    } else {
                        $q->where('number', $order);
                    }
                })
                ->orderByDesc('created_at')
                ->first();
        });

        if (! $orderRow) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $authCheck = $this->authorizeCustomerForOrder($request, $orderRow, $data);
        if (! $authCheck['authorized']) {
            return ApiResponse::error(
                'auth.unauthorized',
                'A valid order tracking token, authenticated shopper session, or matching customer phone is required.',
                401,
            );
        }

        if ((string) ($orderRow->fulfillment ?? '') !== 'delivery') {
            return ApiResponse::error('calling.not_delivery', 'Delivery calling is only available for delivery orders.', 422);
        }

        if (empty($orderRow->delivery_staff_id)) {
            return ApiResponse::error('calling.no_driver_assigned', 'No delivery partner has been assigned to this order yet.', 422);
        }

        return app(TenantContext::class)->actingAsTenant((string) $orderRow->tenant_id, function () use ($orderRow, $authCheck): JsonResponse {
            $store = ! empty($orderRow->store_id)
                ? DB::table('stores')->where('id', $orderRow->store_id)->first(['id', 'settings'])
                : null;
            $storeSettings = $this->decodeSettings($store?->settings ?? null);

            $driverProfile = DB::table('staff_profiles')
                ->where('id', $orderRow->delivery_staff_id)
                ->first(['id', 'user_id']);
            $driverUser = $driverProfile
                ? DB::table('users')->where('id', $driverProfile->user_id)->first(['id', 'phone_e164'])
                : null;
            $partnerSettings = ($driverProfile && Schema::hasTable('delivery_partner_settings'))
                ? DB::table('delivery_partner_settings')->where('user_id', $driverProfile->user_id)->first(['share_phone'])
                : null;

            $driverSharePhone = ($partnerSettings === null || $partnerSettings->share_phone === null)
                ? true
                : (bool) $partnerSettings->share_phone;

            $driverPhone = ! empty($orderRow->delivery_staff_phone)
                ? trim((string) $orderRow->delivery_staff_phone)
                : trim((string) ($driverUser?->phone_e164 ?? ''));
            $customerPhone = trim((string) ($orderRow->customer_phone ?? ''));

            if ($driverPhone === '') {
                return ApiResponse::error('calling.missing_driver_phone', 'Delivery partner phone number is unavailable.', 422);
            }
            if ($customerPhone === '') {
                return ApiResponse::error('calling.missing_customer_phone', 'Customer phone number is required to bridge the call.', 422);
            }

            $res = $this->maskedCalling->initiateOrderCall(
                order: $orderRow,
                storeSettings: $storeSettings,
                callerRole: 'customer',
                callerPhoneRaw: $customerPhone,
                calleePhoneRaw: $driverPhone,
                driverSharePhone: $driverSharePhone,
                allowDirectFallback: (bool) $authCheck['strong_verified'],
            );

            if (! $res['ok']) {
                return ApiResponse::error(
                    (string) ($res['code'] ?? 'calling.failed'),
                    (string) ($res['message'] ?? 'Could not connect delivery call.'),
                    (int) $res['status'],
                );
            }

            return ApiResponse::ok($res['data'] ?? []);
        });
    }

    /**
     * POST /api/v1/webhooks/telephony/{provider}
     */
    public function handleWebhook(Request $request, string $provider): JsonResponse
    {
        $request->validate([
            'CallSid' => ['nullable', 'string', 'max:160'],
            'call_sid' => ['nullable', 'string', 'max:160'],
            'Sid' => ['nullable', 'string', 'max:160'],
            'sid' => ['nullable', 'string', 'max:160'],
            'call_id' => ['nullable', 'string', 'max:160'],
            'Status' => ['nullable', 'string', 'max:40'],
            'CallStatus' => ['nullable', 'string', 'max:40'],
            'status' => ['nullable', 'string', 'max:40'],
            'Duration' => ['nullable', 'numeric'],
            'CallDuration' => ['nullable', 'numeric'],
            'duration' => ['nullable', 'numeric'],
            'RecordingUrl' => ['nullable', 'string', 'max:1000'],
            'recording_url' => ['nullable', 'string', 'max:1000'],
            'From' => ['nullable', 'string', 'max:64'],
            'To' => ['nullable', 'string', 'max:64'],
        ]);

        $res = $this->maskedCalling->handleWebhook($provider, $request);
        if (! $res['ok']) {
            return ApiResponse::error(
                (string) ($res['code'] ?? 'telephony.webhook_failed'),
                (string) ($res['message'] ?? 'Webhook could not be processed.'),
                (int) $res['status'],
            );
        }

        return ApiResponse::ok($res['data'] ?? []);
    }

    /**
     * GET /api/v1/orders/{order}/call-logs
     * Returns masked audit trail for staff order detail — NEVER leaks raw personal phone numbers.
     */
    public function orderCallLogs(Request $request, string $order): JsonResponse
    {
        $tenantId = (string) (
            ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: $request->attributes->get('token_tenant_id')
            ?: app(TenantContext::class)->id()
            ?: ''
        );

        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $orderRow = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($order): void {
                if (Str::isUuid($order)) {
                    $q->where('id', $order)->orWhere('number', $order);
                } else {
                    $q->where('number', $order);
                }
            })
            ->first(['id', 'store_id', 'allocated_store_id', 'tenant_id']);

        if (! $orderRow) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
        if ($assignedStoreIds !== null) {
            $storeMatches = in_array((string) $orderRow->store_id, $assignedStoreIds, true)
                || (! empty($orderRow->allocated_store_id) && in_array((string) $orderRow->allocated_store_id, $assignedStoreIds, true));
            if (! $storeMatches) {
                return ApiResponse::error('auth.forbidden', 'You are not authorized to view call logs for this branch.', 403);
            }
        }

        if (! Schema::hasTable('masked_call_logs')) {
            return ApiResponse::ok([]);
        }

        $rows = DB::table('masked_call_logs')
            ->where('tenant_id', $tenantId)
            ->where('order_id', $orderRow->id)
            ->orderByDesc('created_at')
            ->get([
                'id',
                'provider',
                'direction',
                'caller_role',
                'callee_role',
                'virtual_number',
                'status',
                'duration_seconds',
                'started_at',
                'ended_at',
                'created_at',
            ])
            ->map(static fn (object $row): array => [
                'id' => (string) $row->id,
                'provider' => (string) $row->provider,
                'direction' => (string) $row->direction,
                'caller_role' => (string) $row->caller_role,
                'callee_role' => (string) $row->callee_role,
                'virtual_number' => $row->virtual_number ? (string) $row->virtual_number : null,
                'status' => (string) $row->status,
                'duration_seconds' => (int) ($row->duration_seconds ?? 0),
                'started_at' => ! empty($row->started_at) ? Carbon::parse((string) $row->started_at)->utc()->toIso8601String() : null,
                'ended_at' => ! empty($row->ended_at) ? Carbon::parse((string) $row->ended_at)->utc()->toIso8601String() : null,
                'created_at' => ! empty($row->created_at) ? Carbon::parse((string) $row->created_at)->utc()->toIso8601String() : null,
            ])
            ->values()
            ->all();

        return ApiResponse::ok($rows);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array{authorized: bool, strong_verified: bool}
     */
    private function authorizeCustomerForOrder(Request $request, object $order, array $data): array
    {
        $customerAuth = app(StorefrontCustomerAuthService::class);
        $presentedToken = trim((string) (
            $data['tracking_token']
            ?? $data['token']
            ?? $request->query('tracking_token')
            ?? $request->query('token')
            ?? $request->header('X-Order-Tracking-Token')
            ?? $request->header('X-Order-Token')
            ?? ''
        ));

        if ($presentedToken !== '') {
            $tokenValid = $customerAuth->verifyOrderTrackingToken((string) $order->id, (string) $order->tenant_id, $presentedToken)
                || hash_equals(InvoicePdfController::trackingTokenForOrder((string) $order->id, (string) $order->number), $presentedToken);
            if ($tokenValid) {
                return ['authorized' => true, 'strong_verified' => true];
            }
        }

        // Check authenticated storefront customer session
        $resolvedCustomer = app(TenantContext::class)->actingAsTenant(
            (string) $order->tenant_id,
            fn () => $customerAuth->resolveForTenant($request, (string) $order->tenant_id, (string) ($order->store_id ?? '')),
        );
        if ($resolvedCustomer && (string) $resolvedCustomer['session']->tenant_id === (string) $order->tenant_id) {
            $customer = $resolvedCustomer['customer'];
            if (! empty($order->customer_id) && (string) $order->customer_id === (string) $customer->id) {
                return ['authorized' => true, 'strong_verified' => true];
            }
            $custPhone = $customerAuth->normalizePhone10((string) ($customer->phone_e164 ?? ''));
            $orderPhone = $customerAuth->normalizePhone10((string) ($order->customer_phone ?? ''));
            if (strlen($custPhone) === 10 && $custPhone === $orderPhone) {
                return ['authorized' => true, 'strong_verified' => true];
            }
        }

        // Check authenticated Global Shopper session (Bearer gss_...)
        $resolvedGlobal = $customerAuth->resolveGlobalShopper($request);
        if ($resolvedGlobal && ! empty($resolvedGlobal['shopper'])) {
            $shopper = $resolvedGlobal['shopper'];
            $shopperPhone = $customerAuth->normalizePhone10((string) ($shopper->phone_e164 ?? ''));
            $orderPhone = $customerAuth->normalizePhone10((string) ($order->customer_phone ?? ''));
            if (strlen($shopperPhone) === 10 && $shopperPhone === $orderPhone) {
                return ['authorized' => true, 'strong_verified' => true];
            }
            $linked = $customerAuth->findLinkedTenantCustomersForGlobalShopper($shopper);
            if (! empty($order->customer_id) && $linked->contains(static fn ($c): bool => (string) $c->id === (string) $order->customer_id)) {
                return ['authorized' => true, 'strong_verified' => true];
            }
        }

        // Fallback: matching 10-digit customer phone supplied explicitly (masked calls only — strong_verified=false)
        $providedPhone = $customerAuth->normalizePhone10((string) ($data['phone'] ?? ''));
        $orderPhone = $customerAuth->normalizePhone10((string) ($order->customer_phone ?? ''));
        if (strlen($providedPhone) === 10 && $providedPhone === $orderPhone) {
            return ['authorized' => true, 'strong_verified' => false];
        }

        return ['authorized' => false, 'strong_verified' => false];
    }

    private function resolveTenantId(Request $request): string
    {
        return trim((string) (
            ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: $request->attributes->get('token_tenant_id')
            ?: app(TenantContext::class)->id()
            ?: ''
        ));
    }

    private function resolveStoreId(Request $request, string $tenantId): ?string
    {
        $storeId = trim((string) (
            $request->input('store_id')
            ?: ($request->hasSession() ? $request->session()->get('active_store_id') : null)
            ?: $request->attributes->get('token_store_id')
            ?: app(TenantContext::class)->storeId()
            ?: ''
        ));

        if ($storeId !== '' && Schema::hasTable('stores')) {
            $exists = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->where('id', $storeId)
                ->exists();
            if ($exists) {
                return $storeId;
            }
        }

        if (Schema::hasTable('stores')) {
            $firstStoreId = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->orderBy('created_at')
                ->value('id');

            return $firstStoreId ? (string) $firstStoreId : null;
        }

        return null;
    }

    /**
     * @return array<string, mixed>
     */
    private function decodeSettings(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : [];
        }

        return [];
    }
}
