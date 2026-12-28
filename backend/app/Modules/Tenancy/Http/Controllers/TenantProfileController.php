<?php

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\PlatformConfig;
use App\Support\SettingsDiffHelper;
use App\Support\TenantSettings;
use App\Support\WorkflowNotifier;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class TenantProfileController
{
    public function show(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $profile = TenantSettings::forTenant($tenantId);
        if (! empty($profile['supplier_email']['smtp_password'])) {
            $profile['supplier_email']['smtp_password'] = '••••••••';
        }
        $profile['allow_split_order_checkout'] = (bool) ($profile['allow_split_order_checkout'] ?? false);
        $profile['online_traffic_eta_tiebreaker'] = (bool) ($profile['online_traffic_eta_tiebreaker'] ?? false);
        $profile['show_tracking_live_map'] = (bool) ($profile['show_tracking_live_map'] ?? true);
        $profile['google_maps_configured'] = PlatformConfig::mapsKey() !== null;

        return ApiResponse::ok($profile);
    }

    public function update(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'operating_profile' => ['sometimes', 'string', Rule::in(['supermarket', 'quick_commerce'])],
            'ecommerce_enabled' => ['sometimes', 'boolean'],
            'show_tracking_live_map' => ['sometimes', 'boolean'],
            'gift_voucher_enabled' => ['sometimes', 'boolean'],
            'online_fulfillment_source' => ['sometimes', 'string', Rule::in(['stores', 'warehouses', 'dark_stores', 'warehouse_then_store', 'dark_store_then_store', 'smart_auto'])],
            'online_smart_auto_preference' => ['sometimes', 'nullable', 'string', Rule::in(['nearest_wins', 'warehouse_first', 'prefer_warehouse_first'])],
            'default_fulfillment_warehouse_id' => ['sometimes', 'nullable', 'uuid'],
            'allow_split_order_checkout' => ['sometimes', 'boolean'],
            'online_traffic_eta_tiebreaker' => ['sometimes', 'boolean'],
            'direct_store_purchasing' => ['sometimes', 'boolean'],
            'inhouse_delivery_enabled' => ['sometimes', 'nullable', 'boolean'],
            'outsourced_delivery_enabled' => ['sometimes', 'nullable', 'boolean'],
            'service_area' => ['sometimes', 'nullable', 'string', 'max:500'],
            'promise_time_minutes' => ['sometimes', 'nullable', 'integer', 'min:1'],
            'return_window' => ['sometimes', 'nullable', 'string', 'max:80'],
            'reservation_expiry' => ['sometimes', 'nullable', 'string', 'max:80'],
            'approval_amount_paise' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'valuation_method' => ['sometimes', 'nullable', 'string', 'max:80'],
            'pick_rule' => ['sometimes', 'nullable', 'string', 'max:80'],
            'delivery_providers' => ['sometimes', 'array'],
            'delivery_providers.*.name' => ['required_with:delivery_providers', 'string', 'max:120'],
            'delivery_providers.*.kind' => ['required_with:delivery_providers', 'string', Rule::in(['in_house', 'outsourced'])],
            'delivery_providers.*.enabled' => ['required_with:delivery_providers', 'boolean'],
            'order_events' => ['sometimes', 'array'],
            'approvals' => ['sometimes', 'array'],
            'approvals.enabled' => ['sometimes', 'boolean'],
            'approvals.popup_enabled' => ['sometimes', 'boolean'],
            'approvals.families' => ['sometimes', 'array'],
            'approvals.families.*' => ['boolean'],
            'procurement' => ['sometimes', 'array'],
            'procurement.rfq_send_mode' => ['sometimes', 'string', Rule::in(['auto', 'manual'])],
            'procurement.auto_rfq_to_mapped_suppliers' => ['sometimes', 'boolean'],
            'procurement.require_grn_qc_approval' => ['sometimes', 'boolean'],
            'supplier_email' => ['sometimes', 'array'],
            'supplier_email.use_custom_smtp' => ['sometimes', 'boolean'],
            'supplier_email.smtp_host' => ['sometimes', 'nullable', 'string', 'max:200'],
            'supplier_email.smtp_port' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:65535'],
            'supplier_email.smtp_encryption' => ['sometimes', 'nullable', 'string', Rule::in(['tls', 'ssl', 'none'])],
            'supplier_email.smtp_username' => ['sometimes', 'nullable', 'string', 'max:200'],
            'supplier_email.smtp_password' => ['sometimes', 'nullable', 'string', 'max:255'],
            'supplier_email.from_email' => ['sometimes', 'nullable', 'email', 'max:180'],
            'supplier_email.from_name' => ['sometimes', 'nullable', 'string', 'max:160'],
            'supplier_email.reply_to' => ['sometimes', 'nullable', 'email', 'max:180'],
            'notification_matrix' => ['sometimes', 'array'],
            'auth_policy' => ['sometimes', 'array'],
            'auth_policy.staff_email_password' => ['sometimes', 'boolean'],
            'auth_policy.staff_phone_otp' => ['sometimes', 'boolean'],
            'auth_policy.staff_pin_quick_switch' => ['sometimes', 'boolean'],
            'auth_policy.require_two_factor' => ['sometimes', 'boolean'],
            'auth_policy.session_timeout_minutes' => ['sometimes', 'integer', 'min:0', 'max:10080'],
            'auth_policy.max_failed_login_attempts' => ['sometimes', 'integer', 'min:3', 'max:20'],
            'auth_policy.lockout_minutes' => ['sometimes', 'integer', 'min:1', 'max:120'],
            'auth_policy.enforce_strong_passwords' => ['sometimes', 'boolean'],
            'auth_policy.allow_concurrent_sessions' => ['sometimes', 'boolean'],
        ]);

        if (($data['online_fulfillment_source'] ?? null) === 'dark_stores') {
            $data['online_fulfillment_source'] = 'warehouses';
        } elseif (($data['online_fulfillment_source'] ?? null) === 'dark_store_then_store') {
            $data['online_fulfillment_source'] = 'warehouse_then_store';
        }

        if (array_key_exists('online_smart_auto_preference', $data)) {
            $pref = trim((string) ($data['online_smart_auto_preference'] ?? ''));
            if ($pref === '' || $pref === 'nearest_wins') {
                $data['online_smart_auto_preference'] = 'nearest_wins';
            } elseif (in_array($pref, ['warehouse_first', 'prefer_warehouse_first'], true)) {
                $data['online_smart_auto_preference'] = 'warehouse_first';
            }
        }

        // A3 invariant: Warehouse online fulfillment mode requires at least one active warehouse/dark store with accepts_online_orders = true.
        if (in_array($data['online_fulfillment_source'] ?? null, ['warehouses', 'warehouse_then_store'], true)) {
            $hasEligibleWarehouse = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where('status', 'active')
                ->whereIn('location_role', ['warehouse', 'dark_store'])
                ->where('accepts_online_orders', true)
                ->exists();
            if (! $hasEligibleWarehouse) {
                return ApiResponse::error(
                    'warehouse.online_required',
                    'Enable "Accept online orders" on at least one active warehouse before switching to Warehouse fulfillment mode.',
                    422
                );
            }
        }

        if (! empty($data['default_fulfillment_warehouse_id'])) {
            $validDefault = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->where('id', $data['default_fulfillment_warehouse_id'])
                ->whereNull('deleted_at')
                ->where('status', 'active')
                ->where('location_role', 'warehouse')
                ->where('accepts_online_orders', true)
                ->exists();
            if (! $validDefault) {
                return ApiResponse::error(
                    'warehouse.invalid_default',
                    'The selected default fulfillment warehouse must be an active warehouse that accepts online orders.',
                    422
                );
            }
        }

        foreach ([
            'service_area', 'promise_time_minutes',
            'return_window', 'reservation_expiry', 'approval_amount_paise', 'valuation_method', 'pick_rule',
            'inhouse_delivery_enabled', 'outsourced_delivery_enabled', 'default_fulfillment_warehouse_id',
        ] as $key) {
            if (array_key_exists($key, $data) && $data[$key] === '') {
                $data[$key] = null;
            }
        }

        $beforeProfile = TenantSettings::forTenant($tenantId);
        $savedRaw = TenantSettings::merge($tenantId, $data);
        $profileDiff = SettingsDiffHelper::diff($beforeProfile, $savedRaw);

        $saved = $savedRaw;
        if (! empty($saved['supplier_email']['smtp_password'])) {
            $saved['supplier_email']['smtp_password'] = '••••••••';
        }
        $saved['allow_split_order_checkout'] = (bool) ($saved['allow_split_order_checkout'] ?? false);
        $saved['online_traffic_eta_tiebreaker'] = (bool) ($saved['online_traffic_eta_tiebreaker'] ?? false);
        $saved['show_tracking_live_map'] = (bool) ($saved['show_tracking_live_map'] ?? true);
        $saved['google_maps_configured'] = PlatformConfig::mapsKey() !== null;

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'tenant.profile_saved',
            entityType: 'tenant_profile',
            entityId: $tenantId,
            entityLabel: (string) ($saved['operating_profile'] ?? 'Tenant Profile'),
            before: $profileDiff['before'],
            after: $profileDiff['after'],
            metadata: [
                'operating_profile' => $saved['operating_profile'] ?? null,
                'changed_fields' => array_column($profileDiff['changes'], 'field'),
            ],
            request: $request,
        );

        return ApiResponse::ok($saved);
    }

    public function testSupplierEmail(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'to' => ['required', 'email', 'max:180'],
        ]);

        $ok = WorkflowNotifier::sendEmail(
            $tenantId,
            $data['to'],
            'SelfX Procurement SMTP Verification',
            'This is a live SMTP verification email sent from your tenant supplier communication settings.'
        );

        if (! $ok) {
            return ApiResponse::error('mail.failed', 'SMTP delivery failed. Check host, port, encryption, and credentials.', 422);
        }

        return ApiResponse::ok(['sent' => true, 'to' => $data['to']]);
    }

    /**
     * GET /api/v1/tenant/supplier-notifications
     * Retailer <-> Supplier Order Lifecycle Notification Matrix + live channel readiness.
     */
    public function supplierNotifications(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $profile = TenantSettings::forTenant($tenantId);
        $matrix = self::mergeSupplierNotificationDefaults(
            is_array($profile['supplier_order_events'] ?? null) ? $profile['supplier_order_events'] : []
        );

        return ApiResponse::ok([
            'events' => $matrix,
            'channels' => TenantIntegrationStore::channelStatus($tenantId),
        ]);
    }

    /**
     * PATCH /api/v1/tenant/supplier-notifications
     */
    public function updateSupplierNotifications(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'events' => ['required', 'array'],
            'events.*.email' => ['nullable', 'boolean'],
            'events.*.sms' => ['nullable', 'boolean'],
            'events.*.whatsapp' => ['nullable', 'boolean'],
        ]);

        $merged = self::mergeSupplierNotificationDefaults($data['events']);

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $settings = $tenant && is_string($tenant->settings) ? (json_decode($tenant->settings, true) ?: []) : [];
        $settings['profile'] = is_array($settings['profile'] ?? null) ? $settings['profile'] : [];
        $beforeMatrix = self::mergeSupplierNotificationDefaults(
            is_array($settings['profile']['supplier_order_events'] ?? null) ? $settings['profile']['supplier_order_events'] : []
        );
        $settings['profile']['supplier_order_events'] = $merged;

        DB::table('tenants')->where('id', $tenantId)->update([
            'settings' => json_encode($settings),
            'updated_at' => now(),
        ]);

        $matrixDiff = SettingsDiffHelper::diff($beforeMatrix, $merged);
        if ($matrixDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'settings',
                action: 'tenant.supplier_notifications_updated',
                entityType: 'supplier_notifications',
                entityId: $tenantId,
                entityLabel: 'Supplier Notification Matrix',
                before: $matrixDiff['before'],
                after: $matrixDiff['after'],
                request: $request,
            );
        }

        return ApiResponse::ok([
            'events' => $merged,
            'channels' => TenantIntegrationStore::channelStatus($tenantId),
        ]);
    }

    /**
     * @param  array<string, mixed>  $stored
     * @return array<string, array{email: bool, sms: bool, whatsapp: bool}>
     */
    public static function mergeSupplierNotificationDefaults(array $stored): array
    {
        $defaults = [
            'po_created' => ['email' => true, 'sms' => true, 'whatsapp' => true],
            'quotation_sent' => ['email' => true, 'sms' => true, 'whatsapp' => true],
            'quotation_accepted' => ['email' => true, 'sms' => true, 'whatsapp' => true],
            'order_confirmed' => ['email' => true, 'sms' => true, 'whatsapp' => true],
            'delivery_date_set' => ['email' => true, 'sms' => true, 'whatsapp' => true],
            'order_delivered' => ['email' => true, 'sms' => true, 'whatsapp' => true],
            'grn_accepted' => ['email' => true, 'sms' => false, 'whatsapp' => true],
        ];

        $out = [];
        foreach ($defaults as $key => $def) {
            $row = is_array($stored[$key] ?? null) ? $stored[$key] : [];
            $out[$key] = [
                'email' => array_key_exists('email', $row) ? (bool) $row['email'] : $def['email'],
                'sms' => array_key_exists('sms', $row) ? (bool) $row['sms'] : $def['sms'],
                'whatsapp' => array_key_exists('whatsapp', $row) ? (bool) $row['whatsapp'] : $def['whatsapp'],
            ];
        }

        return $out;
    }
}
