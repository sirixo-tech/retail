<?php

namespace App\Modules\Notifications;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Platform\Http\Controllers\PlatformPushController;
use App\Modules\Platform\Services\FcmHttpV1Service;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use App\Support\UrlResolver;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class StoreOrderNotifier
{
    public function __construct(
        private readonly PlatformMailer $mailer,
    ) {}

    /**
     * Dispatch notifications when a new storefront order is placed.
     *
     * @param  array<int, array<string, mixed>>  $lines
     * @param  array<string, mixed>  $addressData
     */
    public function onOrderPlaced(Store $store, object $order, array $lines, array $addressData, string $paymentMethod): void
    {
        $notif = is_array($store->settings['online_store']['notifications'] ?? null)
            ? $store->settings['online_store']['notifications']
            : [];

        $custEmails = is_array($notif['customer_emails'] ?? null) ? $notif['customer_emails'] : [];
        $storeEmails = is_array($notif['store_emails'] ?? null) ? $notif['store_emails'] : [];
        $sender = is_array($notif['sender'] ?? null) ? $notif['sender'] : [];
        $templates = is_array($notif['templates'] ?? null) ? $notif['templates'] : [];

        $orderNumber = (string) ($order->number ?? '');
        $phone = (string) ($order->customer_phone ?? '');
        $name = (string) ($order->customer_name ?? 'Customer');
        $finalTotal = (int) ($order->total_paise ?? 0);
        $formattedTotal = '₹'.number_format($finalTotal / 100, 2);
        $trackingUrl = $this->resolveTrackingUrl($store, $orderNumber, $phone);
        $branchName = $store->name;

        $baseVars = [
            'store_name' => $store->name,
            'branch_name' => $branchName,
            'customer_name' => $name,
            'customer_phone' => $phone,
            'order_number' => $orderNumber,
            'status' => ucfirst(str_replace('_', ' ', (string) ($order->status ?? 'Confirmed'))),
            'total' => $formattedTotal,
            'total_amount' => $formattedTotal,
            'tracking_url' => $trackingUrl,
            'year' => date('Y'),
            'app_name' => 'SelfX',
            'platform_name' => 'SelfX Retail',
            'fulfillment_type' => ($order->fulfillment ?? 'delivery') === 'delivery' ? 'Home Delivery' : 'Store Pickup',
            'shipping_address' => ! empty($addressData['address']) ? trim((string) $addressData['address']) : 'Store Pickup',
        ];

        // 1. Customer order confirmation email (managed by tenant store, sent over Super Admin SMTP)
        $confirmEnabled = ($custEmails['order_confirmation'] ?? true) !== false;
        $customerEmail = ! empty($addressData['email']) ? trim((string) $addressData['email']) : null;
        if ($confirmEnabled && $customerEmail && filter_var($customerEmail, FILTER_VALIDATE_EMAIL)) {
            $tpl = $this->resolveTemplate('customer_order_placed', $templates, $store);
            $this->mailer->sendStorefrontMail(
                $customerEmail,
                'customer_order_placed',
                $tpl,
                $baseVars,
                $lines,
                $sender,
                $store->tenant_id,
                (string) $order->id
            );
        }

        // 1b. Customer order confirmation SMS & WhatsApp (Tenant SMS first, Super Admin fallback if off)
        $tenantProfile = TenantSettings::forTenant((string) $store->tenant_id);
        $orderEvents = is_array($tenantProfile['order_events'] ?? null) ? $tenantProfile['order_events'] : [];
        $placedToggles = is_array($orderEvents['placed'] ?? null) ? $orderEvents['placed'] : [];
        $cleanPhone = trim($phone);
        if ($cleanPhone !== '') {
            $placedMsg = "{$store->name}: Order #{$orderNumber} ({$formattedTotal}) is placed. Track: {$trackingUrl}";
            if (($placedToggles['sms'] ?? false) === true) {
                $alreadySent = Schema::hasTable('notification_logs') && DB::table('notification_logs')
                    ->where('tenant_id', (string) $store->tenant_id)
                    ->where('channel', 'sms')
                    ->where('template', 'order.placed')
                    ->where('reference_id', (string) $order->id)
                    ->whereIn('status', ['sent', 'logged'])
                    ->exists();
                if (! $alreadySent) {
                    app(TenantNotificationService::class)->sendTenantSmsOrFallback(
                        (string) $store->tenant_id,
                        $cleanPhone,
                        $placedMsg,
                        [
                            'store_id' => (string) $store->id,
                            'event_key' => 'order.placed',
                            'reference_id' => (string) $order->id,
                        ]
                    );
                }
            }
            if (($placedToggles['whatsapp'] ?? false) === true) {
                $this->dispatchWhatsAppStatus($store, (string) $store->tenant_id, $cleanPhone, $placedMsg, 'order.placed', (string) $order->id);
            }
        }

        // 2. Store team alert emails (tenant managed recipient list)
        $staffAlertEnabled = (bool) ($storeEmails['enabled'] ?? false);
        $recipients = is_array($storeEmails['recipients'] ?? null) ? $storeEmails['recipients'] : [];
        if ($staffAlertEnabled && ! empty($recipients)) {
            $staffTpl = $this->resolveTemplate('staff_new_order', $templates, $store);
            foreach (array_slice($recipients, 0, 20) as $addr) {
                $clean = trim((string) $addr);
                if ($clean !== '' && filter_var($clean, FILTER_VALIDATE_EMAIL)) {
                    $this->mailer->sendStorefrontMail(
                        $clean,
                        'staff_new_order',
                        $staffTpl,
                        $baseVars,
                        $lines,
                        $sender,
                        $store->tenant_id,
                        (string) $order->id
                    );
                }
            }
        }

        // 3. Super Admin / Platform company alert (separate from tenant toggles)
        $companyEmail = $this->mailer->getCompanyNotificationEmail();
        if ($companyEmail) {
            $this->mailer->sendTemplate(
                'company_new_order',
                $companyEmail,
                [
                    'order_number' => $orderNumber,
                    'store_name' => $store->name,
                    'tenant_name' => DB::table('tenants')->where('id', $store->tenant_id)->value('name') ?: $store->name,
                    'total_amount' => $formattedTotal,
                    'customer_name' => $name,
                    'customer_phone' => $phone,
                    'fulfillment_type' => ($order->fulfillment ?? 'delivery') === 'delivery' ? 'Home Delivery' : 'Store Pickup',
                    'payment_method' => strtoupper($paymentMethod),
                    'tracking_url' => $trackingUrl,
                    'action_label' => 'View Storefront Order',
                    'action_url' => $trackingUrl,
                ],
                null,
                (string) $order->id
            );
        }

        // 4. Push notification status guard record + real FCM push dispatch (customer + POS app devices)
        $this->recordPushIfConfigured($store, $notif, 'staff_new_order', (string) $order->id, "New order #{$orderNumber}");
        if (($notif['push']['customer_order_confirmation'] ?? true) !== false) {
            $this->recordPushIfConfigured($store, $notif, 'customer_order_placed', (string) $order->id, "Confirmation for #{$orderNumber}");
            $this->sendCustomerOrderPush(
                $store,
                $order,
                "Order #{$orderNumber} Confirmed",
                "Your order at {$store->name} ({$formattedTotal}) has been received.",
                [
                    'type' => 'order_status',
                    'status' => (string) ($order->status ?? 'placed'),
                    'order_id' => (string) $order->id,
                    'order_number' => $orderNumber,
                    'store_id' => (string) $store->id,
                    'store_slug' => (string) ($store->public_slug ?? ''),
                    'channel_id' => 'selfx_order_updates',
                ],
                $addressData,
            );
        }

        // 4b. High-priority FCM push to POS app devices registered for the fulfilling store
        $this->notifyPosDevicesNewOrder($store, $order, $notif, $formattedTotal);

        // 4c. Wave 2/3: Unified in-app notification + Realtime SSE broadcast for ALL fulfilling stores (retail stores & warehouses)
        $this->notifyStoreStaffOrderCreated($store, $order, $formattedTotal, $paymentMethod);

        // 5. B2-01: Notify fulfilling warehouse's assigned warehouse_manager / orders.manage staff
        $this->notifyFulfillingWarehouseManagers($store, $order, $notif, $formattedTotal);
    }

    /**
     * Dispatch persistent in-app notification + live SSE `order.created` event to the fulfilling store
     * (works for BOTH regular retail stores AND warehouses/dark stores).
     */
    private function notifyStoreStaffOrderCreated(Store $store, object $order, string $formattedTotal, string $paymentMethod): void
    {
        try {
            $allocatedStoreId = ! empty($order->allocated_store_id)
                ? (string) $order->allocated_store_id
                : (string) $store->id;

            $allocatedStore = $allocatedStoreId === (string) $store->id
                ? $store
                : (Store::query()->withoutGlobalScopes()->where('id', $allocatedStoreId)->first() ?? $store);

            $targetTenantId = (string) ($allocatedStore->tenant_id ?: $store->tenant_id);
            $orderNumber = (string) ($order->number ?? $order->id);
            $customerName = (string) ($order->customer_name ?? 'Customer');
            $fulfillmentLabel = ($order->fulfillment ?? 'delivery') === 'delivery' ? 'Delivery' : 'Pickup';
            $statusLabel = (string) ($order->status ?? 'placed');
            $title = "New Online Order #{$orderNumber}";
            $body = "{$customerName} placed a {$fulfillmentLabel} order ({$formattedTotal})"
                .($allocatedStore->id !== $store->id ? " — routed to {$allocatedStore->name}." : '.');

            $meta = [
                'order_id' => (string) $order->id,
                'order_number' => $orderNumber,
                'store_id' => (string) $allocatedStore->id,
                'origin_store_id' => (string) $store->id,
                'status' => $statusLabel,
                'total_paise' => (int) ($order->total_paise ?? 0),
                'payment_method' => $paymentMethod,
                'fulfillment' => (string) ($order->fulfillment ?? 'delivery'),
                'customer_name' => $customerName,
            ];

            $dispatchForTenant = static function (string $tId, string $sId) use ($title, $body, $meta): void {
                InAppNotificationService::dispatch(
                    tenantId: $tId,
                    category: 'order',
                    eventKey: 'order.created',
                    title: $title,
                    body: $body,
                    actionUrl: '/orders',
                    meta: $meta,
                    storeId: $sId,
                    audience: 'staff',
                );
                RealtimeBroker::publish($tId, 'order.created', $meta, storeId: $sId, audience: 'staff');
            };

            if ($targetTenantId !== (string) $store->tenant_id) {
                app(TenantContext::class)->actingAsTenant($targetTenantId, static function () use ($dispatchForTenant, $targetTenantId, $allocatedStore): void {
                    $dispatchForTenant($targetTenantId, (string) $allocatedStore->id);
                });
                $dispatchForTenant((string) $store->tenant_id, (string) $store->id);
            } else {
                $dispatchForTenant($targetTenantId, (string) $allocatedStore->id);
            }
        } catch (\Throwable) {
        }
    }

    /**
     * Batch 3: Notify the newly assigned location's warehouse_manager / orders.manage staff
     * when an order is manually reassigned to a different store or warehouse.
     */
    public function notifyOrderReassigned(Store $originStore, Store $targetStore, object $order, ?string $reason = null): void
    {
        try {
            $targetTenantId = (string) ($targetStore->tenant_id ?: $originStore->tenant_id);
            $orderNumber = (string) ($order->number ?? $order->id);
            $customerName = (string) ($order->customer_name ?? 'Customer');
            $formattedTotal = '₹'.number_format(((int) ($order->total_paise ?? 0)) / 100, 2);
            $reasonSuffix = ($reason !== null && trim($reason) !== '') ? ' Reason: '.trim($reason) : '';
            $title = "Order Reassigned to {$targetStore->name}";
            $body = "Order #{$orderNumber} ({$formattedTotal}) for {$customerName} has been reassigned to {$targetStore->name} for fulfillment.{$reasonSuffix}";
            $notif = is_array($originStore->settings['online_store']['notifications'] ?? null)
                ? $originStore->settings['online_store']['notifications']
                : [];

            $dispatch = function () use ($targetTenantId, $targetStore, $order, $orderNumber, $formattedTotal, $title, $body, $reason, $notif): void {
                $rows = DB::table('model_has_roles')
                    ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                    ->join('staff_profiles', function ($join) use ($targetTenantId): void {
                        $join->on('staff_profiles.user_id', '=', 'model_has_roles.model_id')
                            ->where('staff_profiles.tenant_id', '=', $targetTenantId)
                            ->where('staff_profiles.status', '=', 'active');
                    })
                    ->join('users', function ($join): void {
                        $join->on('users.id', '=', 'model_has_roles.model_id')
                            ->where('users.status', '=', 'active');
                    })
                    ->where('model_has_roles.tenant_id', $targetTenantId)
                    ->where('model_has_roles.store_id', (string) $targetStore->id)
                    ->get([
                        'model_has_roles.model_id as user_id',
                        'roles.name as role_name',
                    ]);

                if ($rows->isEmpty()) {
                    InAppNotificationService::dispatch(
                        tenantId: $targetTenantId,
                        category: 'order',
                        eventKey: 'order.reassigned',
                        title: $title,
                        body: $body,
                        actionUrl: '/orders',
                        meta: [
                            'order_id' => (string) $order->id,
                            'order_number' => $orderNumber,
                            'store_id' => (string) $targetStore->id,
                            'store_name' => (string) $targetStore->name,
                            'reason' => $reason,
                        ],
                        storeId: (string) $targetStore->id,
                        audience: 'staff',
                    );
                    RealtimeBroker::publish($targetTenantId, 'order.updated', [
                        'order_id' => (string) $order->id,
                        'order_number' => $orderNumber,
                        'allocated_store_id' => (string) $targetStore->id,
                        'reassigned' => true,
                    ], storeId: (string) $targetStore->id, audience: 'staff');

                    return;
                }

                $rolesByUser = [];
                foreach ($rows as $row) {
                    $uid = (string) $row->user_id;
                    $rolesByUser[$uid][] = strtolower(trim((string) $row->role_name));
                }

                $resolver = app(PermissionResolver::class);
                $notifier = app(TenantNotificationService::class);
                $hasNotifLogs = Schema::hasTable('notification_logs');
                $hasLogStoreId = $hasNotifLogs && Schema::hasColumn('notification_logs', 'store_id');
                $hasLogRecipient = $hasNotifLogs && Schema::hasColumn('notification_logs', 'recipient');
                $hasLogMeta = $hasNotifLogs && Schema::hasColumn('notification_logs', 'meta_json');
                $recipientUserIds = [];

                foreach ($rolesByUser as $uid => $roleNames) {
                    $isManager = in_array('warehouse_manager', $roleNames, true)
                        || in_array('store_manager', $roleNames, true);
                    $canManageOrders = $isManager
                        || $resolver->hasAny($uid, $targetTenantId, ['orders.manage'], (string) $targetStore->id, false);
                    if (! $canManageOrders) {
                        continue;
                    }

                    $recipientUserIds[] = $uid;
                    $notifier->notifyInPlatform(
                        $targetTenantId,
                        $uid,
                        'order.reassigned',
                        $title,
                        $body,
                        '/orders',
                        (string) $targetStore->id,
                        [
                            'order_id' => (string) $order->id,
                            'order_number' => $orderNumber,
                            'store_id' => (string) $targetStore->id,
                            'reason' => $reason,
                        ]
                    );

                    if ($hasNotifLogs) {
                        $logRow = [
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $targetTenantId,
                            'channel' => 'system',
                            'template' => 'order_reassigned',
                            'status' => 'sent',
                            'reference_id' => (string) $order->id,
                            'detail' => mb_substr("{$title} — Order #{$orderNumber} ({$formattedTotal})", 0, 240),
                            'created_at' => now(),
                        ];
                        if ($hasLogStoreId) {
                            $logRow['store_id'] = (string) $targetStore->id;
                        }
                        if ($hasLogRecipient) {
                            $logRow['recipient'] = $uid;
                        }
                        if ($hasLogMeta) {
                            $logRow['meta_json'] = json_encode([
                                'type' => 'order.reassigned',
                                'user_id' => $uid,
                                'store_id' => (string) $targetStore->id,
                                'store_name' => (string) $targetStore->name,
                                'order_id' => (string) $order->id,
                                'order_number' => $orderNumber,
                                'reason' => $reason,
                                'title' => $title,
                                'body' => $body,
                                'action_url' => '/orders',
                            ]);
                        }
                        DB::table('notification_logs')->insert($logRow);
                    }
                }

                if ($recipientUserIds !== []) {
                    try {
                        $this->recordPushIfConfigured($targetStore, $notif, 'order_reassigned', (string) $order->id, $title." (#{$orderNumber})");
                    } catch (\Throwable) {
                    }
                } else {
                    InAppNotificationService::dispatch(
                        tenantId: $targetTenantId,
                        category: 'order',
                        eventKey: 'order.reassigned',
                        title: $title,
                        body: $body,
                        actionUrl: '/orders',
                        meta: [
                            'order_id' => (string) $order->id,
                            'order_number' => $orderNumber,
                            'store_id' => (string) $targetStore->id,
                            'store_name' => (string) $targetStore->name,
                            'reason' => $reason,
                        ],
                        storeId: (string) $targetStore->id,
                        audience: 'staff',
                    );
                }
                RealtimeBroker::publish($targetTenantId, 'order.updated', [
                    'order_id' => (string) $order->id,
                    'order_number' => $orderNumber,
                    'allocated_store_id' => (string) $targetStore->id,
                    'reassigned' => true,
                ], storeId: (string) $targetStore->id, audience: 'staff');
            };

            if ($targetTenantId !== (string) $originStore->tenant_id) {
                app(TenantContext::class)->actingAsTenant($targetTenantId, $dispatch);
            } else {
                $dispatch();
            }
        } catch (\Throwable) {
            // Never fail manual reassignment if notifications fail
        }
    }

    /**
     * B2-01: When an online order's allocated_store_id routes to a warehouse, send in-app + push
     * alerts to active warehouse_manager (or orders.manage) staff assigned to that warehouse.
     *
     * @param  array<string, mixed>  $notif
     */
    private function notifyFulfillingWarehouseManagers(Store $store, object $order, array $notif, string $formattedTotal): void
    {
        try {
            $allocatedStoreId = ! empty($order->allocated_store_id)
                ? (string) $order->allocated_store_id
                : (string) $store->id;

            $allocatedStore = $allocatedStoreId === (string) $store->id
                ? $store
                : Store::query()->withoutGlobalScopes()->where('id', $allocatedStoreId)->first();

            if (! $allocatedStore) {
                return;
            }
            if (! in_array((string) ($allocatedStore->location_role ?? 'store'), ['warehouse', 'dark_store'], true)) {
                return;
            }

            $whTenantId = (string) ($allocatedStore->tenant_id ?: $store->tenant_id);
            $orderNumber = (string) ($order->number ?? $order->id);
            $customerName = (string) ($order->customer_name ?? 'Customer');
            $title = "New Online Order for {$allocatedStore->name}";
            $body = "Order #{$orderNumber} ({$formattedTotal}) from {$customerName} has been routed to {$allocatedStore->name} for fulfillment.";

            $dispatch = function () use ($whTenantId, $allocatedStore, $order, $orderNumber, $formattedTotal, $title, $body, $notif): void {
                $rows = DB::table('model_has_roles')
                    ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                    ->join('staff_profiles', function ($join) use ($whTenantId): void {
                        $join->on('staff_profiles.user_id', '=', 'model_has_roles.model_id')
                            ->where('staff_profiles.tenant_id', '=', $whTenantId)
                            ->where('staff_profiles.status', '=', 'active');
                    })
                    ->join('users', function ($join): void {
                        $join->on('users.id', '=', 'model_has_roles.model_id')
                            ->where('users.status', '=', 'active');
                    })
                    ->where('model_has_roles.tenant_id', $whTenantId)
                    ->where('model_has_roles.store_id', (string) $allocatedStore->id)
                    ->get([
                        'model_has_roles.model_id as user_id',
                        'roles.name as role_name',
                    ]);

                if ($rows->isEmpty()) {
                    return;
                }

                $rolesByUser = [];
                foreach ($rows as $row) {
                    $uid = (string) $row->user_id;
                    $rolesByUser[$uid][] = strtolower(trim((string) $row->role_name));
                }

                $resolver = app(PermissionResolver::class);
                $notifier = app(TenantNotificationService::class);
                $hasNotifLogs = Schema::hasTable('notification_logs');
                $hasLogStoreId = $hasNotifLogs && Schema::hasColumn('notification_logs', 'store_id');
                $hasLogRecipient = $hasNotifLogs && Schema::hasColumn('notification_logs', 'recipient');
                $hasLogMeta = $hasNotifLogs && Schema::hasColumn('notification_logs', 'meta_json');
                $recipientUserIds = [];

                foreach ($rolesByUser as $uid => $roleNames) {
                    $isWarehouseManager = in_array('warehouse_manager', $roleNames, true);
                    $canManageOrders = $isWarehouseManager
                        || $resolver->hasAny($uid, $whTenantId, ['orders.manage'], (string) $allocatedStore->id, false);
                    if (! $canManageOrders) {
                        continue;
                    }

                    $recipientUserIds[] = $uid;

                    if ($hasNotifLogs) {
                        $logRow = [
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $whTenantId,
                            'channel' => 'system',
                            'template' => 'warehouse_new_order',
                            'status' => 'sent',
                            'reference_id' => (string) $order->id,
                            'detail' => mb_substr("{$title} — Order #{$orderNumber} ({$formattedTotal})", 0, 240),
                            'created_at' => now(),
                        ];
                        if ($hasLogStoreId) {
                            $logRow['store_id'] = (string) $allocatedStore->id;
                        }
                        if ($hasLogRecipient) {
                            $logRow['recipient'] = $uid;
                        }
                        if ($hasLogMeta) {
                            $logRow['meta_json'] = json_encode([
                                'type' => 'warehouse.online_order',
                                'user_id' => $uid,
                                'warehouse_id' => (string) $allocatedStore->id,
                                'warehouse_name' => (string) $allocatedStore->name,
                                'order_id' => (string) $order->id,
                                'order_number' => $orderNumber,
                                'title' => $title,
                                'body' => $body,
                                'action_url' => '/orders',
                            ]);
                        }
                        DB::table('notification_logs')->insert($logRow);
                    }
                }

                if ($recipientUserIds === []) {
                    return;
                }

                // Best-effort push notification dispatch to registered devices for these warehouse managers
                try {
                    $this->recordPushIfConfigured($allocatedStore, $notif, 'warehouse_new_order', (string) $order->id, $title." (#{$orderNumber})");

                    if (
                        Schema::hasTable('push_device_tokens')
                        && Schema::hasTable('platform_push_settings')
                    ) {
                        $pushSettings = DB::table('platform_push_settings')->where('status', 'ready')->first();
                        if ($pushSettings && ! empty($pushSettings->service_account_json)) {
                            $saRaw = PlatformPushController::decryptServiceAccount($pushSettings->service_account_json);
                            $sa = $saRaw ? json_decode($saRaw, true) : null;
                            if (is_array($sa) && ! empty($sa['project_id']) && ! empty($sa['private_key'])) {
                                $tokens = DB::table('push_device_tokens')
                                    ->where('is_active', true)
                                    ->whereIn('user_id', $recipientUserIds)
                                    ->pluck('token')
                                    ->all();
                                if ($tokens !== []) {
                                    $fcm = app(FcmHttpV1Service::class);
                                    foreach ($tokens as $deviceToken) {
                                        $fcm->sendToToken($sa, (string) $deviceToken, $title, $body, [
                                            'type' => 'warehouse.online_order',
                                            'order_id' => (string) $order->id,
                                            'order_number' => $orderNumber,
                                            'warehouse_id' => (string) $allocatedStore->id,
                                        ]);
                                    }
                                }
                            }
                        }
                    }
                } catch (\Throwable) {
                    // Never fail order placement on push delivery issues
                }
            };

            if ($whTenantId !== (string) $store->tenant_id) {
                app(TenantContext::class)->actingAsTenant($whTenantId, $dispatch);
            } else {
                $dispatch();
            }
        } catch (\Throwable) {
            // Never fail online order placement if warehouse manager notification fails
        }
    }

    /**
     * Dispatch customer email & push when an order transitions to a lifecycle status.
     */
    public function onStatusChanged(string $tenantId, object $order, string $toStatus, ?string $otpCode = null): void
    {
        $store = Store::query()->withoutGlobalScopes()->where('id', $order->store_id)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return;
        }

        $notif = is_array($store->settings['online_store']['notifications'] ?? null)
            ? $store->settings['online_store']['notifications']
            : [];
        $custEmails = is_array($notif['customer_emails'] ?? null) ? $notif['customer_emails'] : [];
        $statuses = is_array($custEmails['statuses'] ?? null) ? $custEmails['statuses'] : [];
        $sender = is_array($notif['sender'] ?? null) ? $notif['sender'] : [];
        $templates = is_array($notif['templates'] ?? null) ? $notif['templates'] : [];

        [$tplKey, $statusBucket, $friendlyStatus] = $this->mapStatusToTemplate($toStatus, (string) ($order->fulfillment ?? 'delivery'));
        if ($tplKey === null) {
            return;
        }

        $tenantProfile = TenantSettings::forTenant($tenantId);
        $orderEvents = is_array($tenantProfile['order_events'] ?? null) ? $tenantProfile['order_events'] : [];
        $eventToggles = is_array($orderEvents[$toStatus] ?? null) ? $orderEvents[$toStatus] : [];
        $smsToggleOn = ($eventToggles['sms'] ?? false) === true;
        $emailToggleOn = ($eventToggles['email'] ?? true) !== false;
        $whatsappToggleOn = ($eventToggles['whatsapp'] ?? false) === true;

        $formattedTotal = '₹'.number_format(((int) ($order->total_paise ?? 0)) / 100, 2);
        $trackingUrl = $this->resolveTrackingUrl($store, (string) $order->number, (string) ($order->customer_phone ?? ''));
        $shortMsg = "{$store->name}: Order #{$order->number} ({$formattedTotal}) is now {$friendlyStatus}. Track: {$trackingUrl}";
        $customerPhone = trim((string) ($order->customer_phone ?? ''));

        // Push notifications status check + real FCM delivery across push_device_tokens & global_shopper_push_tokens
        $pushCfg = is_array($notif['push'] ?? null) ? $notif['push'] : [];
        $pushMaster = ($pushCfg['customer_status_updates'] ?? true) !== false;
        $pushStatusOn = ($pushCfg['statuses'][$statusBucket] ?? true) !== false;
        if ($pushMaster && $pushStatusOn) {
            $this->recordPushIfConfigured($store, $notif, "status_{$toStatus}", (string) $order->id, "Order #{$order->number} -> {$friendlyStatus}");
            $snapForPush = is_string($order->address_snapshot ?? null)
                ? (json_decode($order->address_snapshot, true) ?: [])
                : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);
            $this->sendCustomerOrderPush(
                $store,
                $order,
                "Order #{$order->number} — {$friendlyStatus}",
                "{$store->name}: Your order #{$order->number} is now {$friendlyStatus}.",
                [
                    'type' => 'order_status',
                    'status' => $toStatus,
                    'status_label' => $friendlyStatus,
                    'order_id' => (string) $order->id,
                    'order_number' => (string) $order->number,
                    'store_id' => (string) $store->id,
                    'store_slug' => (string) ($store->public_slug ?? ''),
                    'channel_id' => 'selfx_order_updates',
                ],
                is_array($snapForPush) ? $snapForPush : [],
            );
        }

        // SMS channel check (Tenant SMS Integration first, Super Admin SMS fallback when tenant SMS is off)
        if ($smsToggleOn && $customerPhone !== '') {
            $hasOtp = $otpCode !== null && trim($otpCode) !== '';
            $smsBody = $hasOtp
                ? "{$store->name}: Order #{$order->number} ({$formattedTotal}) is now {$friendlyStatus}. Delivery OTP: {$otpCode}. Track: {$trackingUrl}"
                : $shortMsg;
            $smsOpts = [
                'store_id' => (string) $store->id,
                'event_key' => "order_status_{$toStatus}",
                'reference_id' => (string) $order->id,
            ];
            if ($hasOtp) {
                $smsOpts['is_otp'] = true;
                $smsOpts['otp_code'] = trim((string) $otpCode);
            }
            app(TenantNotificationService::class)->sendTenantSmsOrFallback(
                $tenantId,
                $customerPhone,
                $smsBody,
                $smsOpts
            );
        }

        // WhatsApp Business Platform HTTP check (strictly off unless toggled true)
        if ($whatsappToggleOn && $customerPhone !== '') {
            $this->dispatchWhatsAppStatus($store, $tenantId, $customerPhone, $shortMsg, "order_status_{$toStatus}", (string) $order->id);
        }

        // Email status check (strictly off unless order_events[status].email === true)
        $emailMaster = ($custEmails['status_updates'] ?? true) !== false;
        $emailBucketOn = ($statuses[$statusBucket] ?? true) !== false;
        if (! $emailToggleOn || ! $emailMaster || ! $emailBucketOn) {
            return;
        }

        $snap = is_string($order->address_snapshot ?? null)
            ? (json_decode($order->address_snapshot, true) ?: [])
            : (is_array($order->address_snapshot ?? null) ? $order->address_snapshot : []);
        $custEmail = ! empty($snap['email']) && filter_var($snap['email'], FILTER_VALIDATE_EMAIL)
            ? trim((string) $snap['email'])
            : null;
        if (! $custEmail) {
            return;
        }

        $lines = DB::table('order_lines')
            ->where('order_id', $order->id)
            ->get(['name_snapshot', 'qty', 'unit_price_paise'])
            ->map(fn ($l) => [
                'name' => $l->name_snapshot,
                'qty' => (float) $l->qty,
                'unit_price_paise' => (int) $l->unit_price_paise,
                'total_paise' => (int) round((float) $l->qty * (int) $l->unit_price_paise),
            ])
            ->all();

        $vars = [
            'store_name' => $store->name,
            'branch_name' => $store->name,
            'customer_name' => (string) ($order->customer_name ?? 'Customer'),
            'order_number' => (string) $order->number,
            'status' => $friendlyStatus,
            'total' => $formattedTotal,
            'total_amount' => $formattedTotal,
            'pickup_otp' => $otpCode ?? '',
            'tracking_url' => $trackingUrl,
            'year' => date('Y'),
            'app_name' => 'SelfX',
            'platform_name' => 'SelfX Retail',
        ];

        $tpl = $this->resolveTemplate($tplKey, $templates, $store);
        $this->mailer->sendStorefrontMail(
            $custEmail,
            $tplKey,
            $tpl,
            $vars,
            $lines,
            $sender,
            $tenantId,
            (string) $order->id
        );
    }

    /**
     * Notify available delivery drivers via in-platform alert + notification log when a delivery order becomes ready for dispatch.
     */
    public function notifyDriversOrderReady(Store $store, object $order): void
    {
        try {
            if (($order->fulfillment ?? 'delivery') !== 'delivery') {
                return;
            }

            $tenantId = (string) $store->tenant_id;
            $resolver = app(PermissionResolver::class);
            $selectCols = [
                'staff_profiles.id',
                'staff_profiles.user_id',
                'staff_profiles.display_name',
                'delivery_partner_settings.user_id as partner_user_id',
                'delivery_partner_settings.notify_new_order',
            ];
            if (Schema::hasColumn('staff_profiles', 'driver_is_online')) {
                $selectCols[] = 'staff_profiles.driver_is_online';
            }

            $drivers = DB::table('staff_profiles')
                ->join('users', 'users.id', '=', 'staff_profiles.user_id')
                ->leftJoin('delivery_partner_settings', 'delivery_partner_settings.user_id', '=', 'users.id')
                ->where('staff_profiles.tenant_id', $tenantId)
                ->where('staff_profiles.status', 'active')
                ->where('users.status', 'active')
                ->get($selectCols)
                ->filter(function ($row) use ($resolver, $tenantId): bool {
                    if (! $resolver->isDeliveryRiderCandidate((string) $row->user_id, $tenantId, ! empty($row->partner_user_id))) {
                        return false;
                    }
                    if (property_exists($row, 'driver_is_online') && $row->driver_is_online !== null && ! $row->driver_is_online) {
                        return false;
                    }
                    if ($row->notify_new_order !== null && ! $row->notify_new_order) {
                        return false;
                    }

                    return true;
                })
                ->values();

            $notifier = app(TenantNotificationService::class);
            $orderNum = (string) ($order->number ?? $order->id);
            $title = "Order #{$orderNum} Ready for Dispatch";
            $body = "Delivery order #{$orderNum} at {$store->name} is packed and ready for driver pickup.";

            foreach ($drivers as $driver) {
                $notifier->notifyInPlatform(
                    $tenantId,
                    (string) $driver->user_id,
                    'delivery.order_ready',
                    $title,
                    $body,
                    '/driver-app'
                );
            }

            $driverUserIds = $drivers
                ->pluck('user_id')
                ->filter()
                ->map(static fn ($id): string => (string) $id)
                ->unique()
                ->values()
                ->all();
            if ($driverUserIds !== []) {
                $this->sendDriverPush(
                    $tenantId,
                    $driverUserIds,
                    'driver_orders',
                    $title,
                    $body,
                    [
                        'type' => 'delivery.order_ready',
                        'order_id' => (string) $order->id,
                        'order_number' => $orderNum,
                        'store_id' => (string) $store->id,
                    ],
                );
            }

            if (Schema::hasTable('notification_logs')) {
                DB::table('notification_logs')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'channel' => 'driver_dispatch',
                    'template' => 'driver_order_ready',
                    'status' => 'queued',
                    'reference_id' => (string) $order->id,
                    'detail' => mb_substr("Order #{$orderNum} ready for dispatch ({$drivers->count()} driver(s) alerted)", 0, 240),
                    'created_at' => now(),
                ]);
            }
        } catch (\Throwable) {
            // Never fail status transitions on dispatch alert failure
        }
    }

    /**
     * Dispatch FCM HTTP v1 push notifications for an order's shopper by unifying BOTH
     * `push_device_tokens` (storefront customer tokens) AND `global_shopper_push_tokens`
     * (`user_app` tokens matched by customer_id, global_shopper_id, normalized phone, or email),
     * strictly deduplicated by device token.
     *
     * @param  array<string, string>  $data
     * @param  array<string, mixed>  $addressData
     */
    public function sendCustomerOrderPush(
        Store $store,
        object $order,
        string $title,
        string $body,
        array $data = [],
        array $addressData = [],
        bool $allowDefer = true,
    ): int {
        // F-31: Never block an open DB transaction on outbound FCM HTTP calls
        if ($allowDefer && DB::transactionLevel() > 0) {
            $sent = 0;
            $clonedOrder = clone $order;
            DB::afterCommit(function () use ($store, $clonedOrder, $title, $body, $data, $addressData, &$sent): void {
                $sent = $this->sendCustomerOrderPush($store, $clonedOrder, $title, $body, $data, $addressData, false);
            });

            return $sent;
        }

        try {
            $sa = $this->loadActiveFirebaseServiceAccount();
            if ($sa === null) {
                return 0;
            }

            $tenantId = (string) $store->tenant_id;
            $customerId = ! empty($order->customer_id) ? (string) $order->customer_id : null;
            $globalShopperId = ! empty($order->global_shopper_id) ? (string) $order->global_shopper_id : null;
            $rawPhone = trim((string) ($order->customer_phone ?? ($addressData['phone'] ?? '')));
            $rawEmail = strtolower(trim((string) ($addressData['email'] ?? '')));

            $authSvc = app(StorefrontCustomerAuthService::class);
            $phoneVariants = $rawPhone !== '' ? $authSvc->phoneVariants($rawPhone) : [];

            /** @var array<string, array{source: string, id: string}> $tokensByValue */
            $tokensByValue = app(TenantContext::class)->withoutTenantScope(function () use (
                $tenantId,
                $customerId,
                $globalShopperId,
                $phoneVariants,
                $rawEmail,
                $authSvc,
            ): array {
                $customerIds = $customerId !== null ? [$customerId] : [];
                $emails = $rawEmail !== '' ? [$rawEmail] : [];
                $phones = $phoneVariants;

                if (Schema::hasTable('customers')) {
                    $custRows = DB::table('customers')
                        ->where('tenant_id', $tenantId)
                        ->whereNull('deleted_at')
                        ->where(function ($q) use ($customerId, $phoneVariants, $rawEmail): void {
                            $has = false;
                            if ($customerId !== null) {
                                $q->where('id', $customerId);
                                $has = true;
                            }
                            if ($phoneVariants !== []) {
                                $has ? $q->orWhereIn('phone_e164', $phoneVariants) : $q->whereIn('phone_e164', $phoneVariants);
                                $has = true;
                            }
                            if ($rawEmail !== '') {
                                $has ? $q->orWhereRaw('LOWER(email) = ?', [$rawEmail]) : $q->whereRaw('LOWER(email) = ?', [$rawEmail]);
                                $has = true;
                            }
                            if (! $has) {
                                $q->whereRaw('1 = 0');
                            }
                        })
                        ->get(['id', 'phone_e164', 'email']);

                    foreach ($custRows as $cr) {
                        $customerIds[] = (string) $cr->id;
                        if (! empty($cr->phone_e164)) {
                            $phones = array_merge($phones, $authSvc->phoneVariants((string) $cr->phone_e164));
                        }
                        if (! empty($cr->email)) {
                            $emails[] = strtolower(trim((string) $cr->email));
                        }
                    }
                }

                $customerIds = array_values(array_unique(array_filter($customerIds)));
                $phones = array_values(array_unique(array_filter($phones)));
                $emails = array_values(array_unique(array_filter($emails)));

                $collected = [];

                // Source A: Storefront tenant customer tokens (`push_device_tokens`)
                if ($customerIds !== [] && Schema::hasTable('push_device_tokens')) {
                    $pdtRows = DB::table('push_device_tokens')
                        ->where('tenant_id', $tenantId)
                        ->where('is_active', true)
                        ->whereIn('customer_id', $customerIds)
                        ->get(['id', 'token']);

                    foreach ($pdtRows as $r) {
                        $tok = trim((string) ($r->token ?? ''));
                        if ($tok !== '' && ! isset($collected[$tok])) {
                            $collected[$tok] = ['source' => 'push_device_tokens', 'id' => (string) $r->id];
                        }
                    }
                }

                // Source B: Global shopper app tokens (`global_shopper_push_tokens`)
                if (
                    Schema::hasTable('global_shoppers')
                    && Schema::hasTable('global_shopper_push_tokens')
                    && ($globalShopperId !== null || $phones !== [] || $emails !== [])
                ) {
                    $shopperIds = DB::table('global_shoppers')
                        ->whereNull('deleted_at')
                        ->where(function ($q) use ($globalShopperId, $phones, $emails): void {
                            $has = false;
                            if ($globalShopperId !== null) {
                                $q->where('id', $globalShopperId);
                                $has = true;
                            }
                            if ($phones !== []) {
                                $has ? $q->orWhereIn('phone_e164', $phones) : $q->whereIn('phone_e164', $phones);
                                $has = true;
                            }
                            if ($emails !== []) {
                                foreach ($emails as $em) {
                                    $has ? $q->orWhereRaw('LOWER(email) = ?', [$em]) : $q->whereRaw('LOWER(email) = ?', [$em]);
                                    $has = true;
                                }
                            }
                            if (! $has) {
                                $q->whereRaw('1 = 0');
                            }
                        })
                        ->pluck('id')
                        ->map(static fn ($id): string => (string) $id)
                        ->all();

                    if ($shopperIds !== []) {
                        $gsptRows = DB::table('global_shopper_push_tokens')
                            ->whereIn('shopper_id', $shopperIds)
                            ->get(['id', 'token']);

                        foreach ($gsptRows as $r) {
                            $tok = trim((string) ($r->token ?? ''));
                            if ($tok !== '' && ! isset($collected[$tok])) {
                                $collected[$tok] = ['source' => 'global_shopper_push_tokens', 'id' => (string) $r->id];
                            }
                        }
                    }
                }

                return $collected;
            });

            if ($tokensByValue === []) {
                return 0;
            }

            $fcm = app(FcmHttpV1Service::class);
            $sentCount = 0;

            foreach ($tokensByValue as $token => $meta) {
                $res = $fcm->sendToToken($sa, $token, $title, $body, $data);
                if (! empty($res['ok'])) {
                    $sentCount++;
                } elseif (! empty($res['unregistered'])) {
                    app(TenantContext::class)->withoutTenantScope(function () use ($meta): void {
                        if ($meta['source'] === 'push_device_tokens') {
                            DB::table('push_device_tokens')
                                ->where('id', $meta['id'])
                                ->update(['is_active' => false, 'updated_at' => now()]);
                        } elseif ($meta['source'] === 'global_shopper_push_tokens') {
                            DB::table('global_shopper_push_tokens')
                                ->where('id', $meta['id'])
                                ->delete();
                        }
                    });
                }
            }

            return $sentCount;
        } catch (\Throwable) {
            // Non-blocking: never break order placement or transitions on FCM failures
            return 0;
        }
    }

    /**
     * Dispatch high-priority FCM push notifications to active POS app devices (`app_type = 'pos'`)
     * registered for the order's fulfilling store whenever a new online order arrives.
     *
     * @param  array<string, mixed>  $notif
     */
    public function notifyPosDevicesNewOrder(Store $store, object $order, array $notif, string $formattedTotal, bool $allowDefer = true): int
    {
        // F-31: Never block an open DB transaction on outbound FCM HTTP calls
        if ($allowDefer && DB::transactionLevel() > 0) {
            $sent = 0;
            $clonedOrder = clone $order;
            DB::afterCommit(function () use ($store, $clonedOrder, $notif, $formattedTotal, &$sent): void {
                $sent = $this->notifyPosDevicesNewOrder($store, $clonedOrder, $notif, $formattedTotal, false);
            });

            return $sent;
        }

        try {
            if (($notif['push']['staff_new_order'] ?? true) === false) {
                return 0;
            }
            if (! Schema::hasTable('push_device_tokens')) {
                return 0;
            }

            $sa = $this->loadActiveFirebaseServiceAccount();
            if ($sa === null) {
                return 0;
            }

            $targetStoreId = ! empty($order->allocated_store_id)
                ? (string) $order->allocated_store_id
                : (string) $store->id;

            $targetStore = $targetStoreId === (string) $store->id
                ? $store
                : Store::query()->withoutGlobalScopes()->where('id', $targetStoreId)->first();

            $targetTenantId = (string) ($targetStore?->tenant_id ?: $store->tenant_id);
            $hasAppType = Schema::hasColumn('push_device_tokens', 'app_type');
            $hasStoreId = Schema::hasColumn('push_device_tokens', 'store_id');

            $deviceRows = app(TenantContext::class)->withoutTenantScope(function () use ($targetTenantId, $targetStoreId, $hasAppType, $hasStoreId) {
                $q = DB::table('push_device_tokens')
                    ->where('tenant_id', $targetTenantId)
                    ->where('is_active', true);

                if ($hasAppType) {
                    $q->where('app_type', 'pos');
                }
                if ($hasStoreId) {
                    $q->where(function ($sub) use ($targetStoreId): void {
                        $sub->where('store_id', $targetStoreId)->orWhereNull('store_id');
                    });
                }

                return $q->get(['id', 'token', 'topics']);
            });

            if ($deviceRows->isEmpty()) {
                return 0;
            }

            $orderNumber = (string) ($order->number ?? $order->id);
            $customerName = (string) ($order->customer_name ?? 'Customer');
            $title = "New Online Order #{$orderNumber}";
            $body = "{$customerName} placed an online order for {$formattedTotal} at {$store->name}.";
            $payloadData = [
                'channel_id' => 'selfx_new_orders',
                'type' => 'new_online_order',
                'order_id' => (string) $order->id,
                'order_number' => $orderNumber,
                'store_id' => $targetStoreId,
                'total_paise' => (string) ((int) ($order->total_paise ?? 0)),
            ];

            $fcm = app(FcmHttpV1Service::class);
            $sentCount = 0;
            $seenTokens = [];

            foreach ($deviceRows as $row) {
                $tok = trim((string) ($row->token ?? ''));
                if ($tok === '' || isset($seenTokens[$tok])) {
                    continue;
                }
                if (! $hasAppType) {
                    $topics = is_string($row->topics ?? null) ? (json_decode($row->topics, true) ?: []) : [];
                    if (! in_array('pos_orders', $topics, true) && ! in_array('new_online_order', $topics, true)) {
                        continue;
                    }
                }
                $seenTokens[$tok] = true;

                $res = $fcm->sendToToken($sa, $tok, $title, $body, $payloadData);
                if (! empty($res['ok'])) {
                    $sentCount++;
                } elseif (! empty($res['unregistered'])) {
                    app(TenantContext::class)->withoutTenantScope(function () use ($row): void {
                        DB::table('push_device_tokens')
                            ->where('id', $row->id)
                            ->update(['is_active' => false, 'updated_at' => now()]);
                    });
                }
            }

            return $sentCount;
        } catch (\Throwable) {
            return 0;
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    private function loadActiveFirebaseServiceAccount(): ?array
    {
        if (! Schema::hasTable('platform_push_settings')) {
            return null;
        }

        $pushSettings = DB::table('platform_push_settings')->where('status', 'ready')->first();
        if (! $pushSettings || empty($pushSettings->service_account_json)) {
            return null;
        }

        $saRaw = PlatformPushController::decryptServiceAccount($pushSettings->service_account_json);
        $sa = $saRaw ? json_decode($saRaw, true) : null;
        if (! is_array($sa) || empty($sa['project_id']) || empty($sa['private_key'])) {
            return null;
        }

        return $sa;
    }

    /**
     * Send real non-blocking FCM HTTP v1 push notifications to active registered driver device tokens,
     * honoring driver `topics` subscriptions and `delivery_partner_settings` preferences (`notify_new_order` / `notify_chat`).
     *
     * @param  list<string>  $driverUserIds
     * @param  array<string, string>  $data
     */
    public function sendDriverPush(
        string $tenantId,
        array $driverUserIds,
        string $topic,
        string $title,
        string $body,
        array $data = [],
        bool $allowDefer = true,
    ): int {
        // F-31: Never block an open DB transaction on outbound FCM HTTP calls
        if ($allowDefer && DB::transactionLevel() > 0) {
            $sent = 0;
            DB::afterCommit(function () use ($tenantId, $driverUserIds, $topic, $title, $body, $data, &$sent): void {
                $sent = $this->sendDriverPush($tenantId, $driverUserIds, $topic, $title, $body, $data, false);
            });

            return $sent;
        }

        try {
            $cleanUserIds = array_values(array_unique(array_filter(
                array_map('strval', $driverUserIds),
                static fn (string $id): bool => $id !== '',
            )));
            if (
                $cleanUserIds === []
                || ! Schema::hasTable('push_device_tokens')
                || ! Schema::hasTable('platform_push_settings')
            ) {
                return 0;
            }

            $pushSettings = DB::table('platform_push_settings')->where('status', 'ready')->first();
            if (! $pushSettings || empty($pushSettings->service_account_json)) {
                return 0;
            }

            $saRaw = PlatformPushController::decryptServiceAccount($pushSettings->service_account_json);
            $sa = $saRaw ? json_decode($saRaw, true) : null;
            if (! is_array($sa) || empty($sa['project_id']) || empty($sa['private_key'])) {
                return 0;
            }

            // Respect driver-level notification toggles (notify_new_order / notify_chat)
            $eligibleUserIds = $cleanUserIds;
            if (Schema::hasTable('delivery_partner_settings')) {
                $prefs = DB::table('delivery_partner_settings')
                    ->where('tenant_id', $tenantId)
                    ->whereIn('user_id', $cleanUserIds)
                    ->get(['user_id', 'notify_new_order', 'notify_chat'])
                    ->keyBy('user_id');

                $eligibleUserIds = array_values(array_filter($cleanUserIds, static function (string $uid) use ($prefs, $topic): bool {
                    $pref = $prefs->get($uid);
                    if (! $pref) {
                        return true;
                    }
                    if ($topic === 'driver_chat') {
                        return $pref->notify_chat === null || (bool) $pref->notify_chat;
                    }

                    return $pref->notify_new_order === null || (bool) $pref->notify_new_order;
                }));
            }

            if ($eligibleUserIds === []) {
                return 0;
            }

            $deviceRows = DB::table('push_device_tokens')
                ->where('tenant_id', $tenantId)
                ->where('is_active', true)
                ->whereIn('user_id', $eligibleUserIds)
                ->get(['id', 'user_id', 'token', 'topics']);

            if ($deviceRows->isEmpty()) {
                return 0;
            }

            $fcm = app(FcmHttpV1Service::class);
            $sentCount = 0;
            $payloadData = array_merge(['topic' => $topic], $data);

            foreach ($deviceRows as $row) {
                $token = trim((string) ($row->token ?? ''));
                if ($token === '') {
                    continue;
                }

                // Honor device topic subscription when explicitly populated
                $rawTopics = $row->topics ?? null;
                $topics = is_string($rawTopics)
                    ? (json_decode($rawTopics, true) ?: [])
                    : (is_array($rawTopics) ? $rawTopics : []);
                if ($topics !== [] && ! in_array($topic, $topics, true)) {
                    continue;
                }

                $res = $fcm->sendToToken($sa, $token, $title, $body, $payloadData);
                if (! empty($res['ok'])) {
                    $sentCount++;
                } elseif (! empty($res['unregistered'])) {
                    DB::table('push_device_tokens')
                        ->where('id', $row->id)
                        ->update(['is_active' => false, 'updated_at' => now()]);
                }
            }

            return $sentCount;
        } catch (\Throwable) {
            // Strictly non-blocking: never fail core delivery workflows on FCM errors
            return 0;
        }
    }

    private function resolveTrackingUrl(Store $store, string $orderNumber, string $phone): string
    {
        $base = $this->resolveBaseUrl($store);

        return $base.'/track?number='.urlencode($orderNumber).'&phone='.urlencode($phone);
    }

    private function resolveBaseUrl(Store $store): string
    {
        $tenantId = trim((string) ($store->tenant_id ?? ''));

        return UrlResolver::storefrontUrl('', $tenantId !== '' ? $tenantId : null);
    }

    /**
     * @return array{0: string|null, 1: string, 2: string}
     */
    private function mapStatusToTemplate(string $toStatus, ?string $fulfillment = null): array
    {
        return match ($toStatus) {
            'confirmed' => ['customer_order_accepted', 'confirmed', 'Confirmed'],
            'accepted', 'packing' => ['customer_order_accepted', 'preparing', 'In Preparation'],
            'ready' => [
                'customer_order_dispatched',
                'ready',
                $fulfillment === 'delivery' ? 'Ready for Dispatch' : 'Ready for Pickup',
            ],
            'ready_for_pickup' => ['customer_order_dispatched', 'ready', 'Ready for Pickup'],
            'partner_assigned' => ['customer_order_dispatched', 'ready', 'Delivery Partner Assigned'],
            'out_for_delivery' => ['customer_order_dispatched', 'ready', 'Out for Delivery'],
            'arrived' => ['customer_order_dispatched', 'ready', 'Rider Arrived'],
            'delivered', 'picked_up', 'completed' => ['customer_order_delivered', 'delivered', 'Delivered'],
            'delivery_failed' => ['customer_order_delivery_failed', 'cancelled', 'Delivery Attempt Failed'],
            'cancelled', 'rejected' => ['customer_order_cancelled', 'cancelled', 'Cancelled'],
            default => [null, '', ucfirst($toStatus)],
        };
    }

    /**
     * @param  array<string, mixed>  $customTemplates
     * @return array<string, mixed>
     */
    private function resolveTemplate(string $key, array $customTemplates, Store $store): array
    {
        $defaults = [
            'customer_order_placed' => [
                'subject' => 'Your order {{order_number}}',
                'header_title' => 'Order confirmation',
                'intro' => "Hi {{customer_name}},\n\nThanks for your order! Here are the details:",
                'text_above_button' => 'Track your order anytime with the button below.',
                'button_label' => 'Track your order',
                'footer_line' => '© {{year}} {{store_name}}. Powered by {{app_name}}.',
                'header_color' => '#ea580c',
                'show_items' => true,
                'show_tracking_button' => true,
            ],
            'customer_order_accepted' => [
                'subject' => 'Order {{order_number}} is now in preparation',
                'header_title' => 'In preparation',
                'intro' => "Hi {{customer_name}},\n\nGood news! Our team at {{store_name}} is packing your order #{{order_number}}.",
                'text_above_button' => 'Check live progress anytime below.',
                'button_label' => 'View order progress',
                'footer_line' => '© {{year}} {{store_name}}. Powered by {{app_name}}.',
                'header_color' => '#ea580c',
                'show_items' => true,
                'show_tracking_button' => true,
            ],
            'customer_order_dispatched' => [
                'subject' => 'Order {{order_number}}: {{status}}',
                'header_title' => '{{status}}',
                'intro' => "Hi {{customer_name}},\n\nYour order #{{order_number}} is now {{status}}. Keep your verification code handy when collecting or receiving.",
                'text_above_button' => 'Track delivery partner & live OTP below.',
                'button_label' => 'Track live order',
                'footer_line' => '© {{year}} {{store_name}}. Powered by {{app_name}}.',
                'header_color' => '#ea580c',
                'show_items' => false,
                'show_tracking_button' => true,
            ],
            'customer_order_delivered' => [
                'subject' => 'Delivered! Order {{order_number}} from {{store_name}}',
                'header_title' => 'Order delivered & receipt',
                'intro' => "Hi {{customer_name}},\n\nYour order #{{order_number}} has been delivered. Thank you for shopping with {{store_name}}!",
                'text_above_button' => 'You can view your itemized receipt anytime using the link below.',
                'button_label' => 'View invoice & receipt',
                'footer_line' => '© {{year}} {{store_name}}. Powered by {{app_name}}.',
                'header_color' => '#ea580c',
                'show_items' => true,
                'show_tracking_button' => true,
            ],
            'customer_order_delivery_failed' => [
                'subject' => 'Delivery update for order {{order_number}}',
                'header_title' => 'Delivery attempt failed',
                'intro' => "Hi {{customer_name}},\n\nOur delivery partner could not complete delivery for order #{{order_number}} from {{store_name}}. Our team will reach out shortly to coordinate redelivery.",
                'text_above_button' => 'Check live status or contact the store below.',
                'button_label' => 'View order details',
                'footer_line' => '© {{year}} {{store_name}}. Powered by {{app_name}}.',
                'header_color' => '#ea580c',
                'show_items' => false,
                'show_tracking_button' => true,
            ],
            'customer_order_cancelled' => [
                'subject' => 'Notice: Order {{order_number}} was cancelled',
                'header_title' => 'Order cancelled',
                'intro' => "Hi {{customer_name}},\n\nYour order #{{order_number}} at {{store_name}} has been cancelled. Any prepaid amount will be refunded within 3–5 business days.",
                'text_above_button' => 'View full order details using the button below.',
                'button_label' => 'View order summary',
                'footer_line' => '© {{year}} {{store_name}}. Powered by {{app_name}}.',
                'header_color' => '#ea580c',
                'show_items' => false,
                'show_tracking_button' => true,
            ],
            'staff_new_order' => [
                'subject' => '[New Order] #{{order_number}} — {{total}} ({{store_name}})',
                'header_title' => 'New storefront order arrived',
                'intro' => 'A new order #{{order_number}} was placed by {{customer_name}} for {{total}}.',
                'text_above_button' => 'Open the order panel to confirm or assign a driver.',
                'button_label' => 'View order',
                'footer_line' => '© {{year}} {{store_name}}. Powered by {{app_name}}.',
                'header_color' => '#ea580c',
                'show_items' => true,
                'show_tracking_button' => true,
            ],
        ];

        $base = $defaults[$key] ?? $defaults['customer_order_placed'];
        $override = is_array($customTemplates[$key] ?? null) ? $customTemplates[$key] : [];
        $merged = array_merge($base, $override);
        if (empty($merged['header_color']) || strtolower((string) $merged['header_color']) === '#111827') {
            $merged['header_color'] = $store->settings['online_store']['basics']['primaryColor'] ?? '#ea580c';
        }

        return $merged;
    }

    /**
     * @param  array<string, mixed>  $notif
     */
    private function recordPushIfConfigured(Store $store, array $notif, string $template, string $refId, string $detail): void
    {
        try {
            $pushReady = DB::table('platform_push_settings')->where('status', 'ready')->exists();
            if (! $pushReady) {
                return;
            }
            // Respect staff toggle for staff alerts
            if ($template === 'staff_new_order' && ($notif['push']['staff_new_order'] ?? true) === false) {
                return;
            }
            DB::table('notification_logs')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'channel' => 'push',
                'template' => $template,
                'status' => 'queued',
                'reference_id' => $refId,
                'detail' => mb_substr($detail, 0, 240),
                'created_at' => now(),
            ]);
        } catch (\Throwable) {
        }
    }

    private function dispatchWhatsAppStatus(Store $store, string $tenantId, string $phone, string $body, string $template, string $refId): void
    {
        app(TenantNotificationService::class)->sendWhatsAppText(
            $tenantId,
            $phone,
            $body,
            [
                'store_id' => (string) $store->id,
                'event_key' => $template,
                'reference_id' => $refId,
            ]
        );
    }
}
