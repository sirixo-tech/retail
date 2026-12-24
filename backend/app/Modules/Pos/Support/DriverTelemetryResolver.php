<?php

declare(strict_types=1);

namespace App\Modules\Pos\Support;

use App\Modules\Pos\Services\MaskedCallingService;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class DriverTelemetryResolver
{
    /**
     * Retrieve or generate a cryptographically random 6-digit delivery verification OTP
     * bound to the order (replaces predictable deterministic substr-based OTPs — SEC-20).
     */
    public static function deterministicOtp(object $order): string
    {
        return self::generateOrGetOtp($order);
    }

    /**
     * Retrieve an existing random 6-digit OTP for the order or generate and persist a new one.
     */
    public static function generateOrGetOtp(object $order): string
    {
        $orderId = (string) ($order->id ?? '');
        if ($orderId === '') {
            return (string) random_int(100000, 999999);
        }

        $cacheKey = "delivery_otp:{$orderId}";
        $cached = Cache::get($cacheKey);
        if (is_string($cached) && $cached !== '') {
            try {
                $decrypted = Crypt::decryptString($cached);
                if (preg_match('/^\d{6}$/', $decrypted) === 1) {
                    return $decrypted;
                }
            } catch (\Throwable) {
                // Fall through to regenerate
            }
        }

        if (Schema::hasTable('deliveries') && Schema::hasColumn('deliveries', 'otp_encrypted')) {
            $stored = DB::table('deliveries')->where('order_id', $orderId)->value('otp_encrypted');
            if (is_string($stored) && $stored !== '') {
                try {
                    $decrypted = Crypt::decryptString($stored);
                    if (preg_match('/^\d{6}$/', $decrypted) === 1) {
                        Cache::put($cacheKey, $stored, now()->addDays(14));

                        return $decrypted;
                    }
                } catch (\Throwable) {
                    // Fall through to regenerate
                }
            }
        }

        $otp = (string) random_int(100000, 999999);
        $encrypted = Crypt::encryptString($otp);

        // Use Cache::add so concurrent callers settle on the same OTP
        if (! Cache::add($cacheKey, $encrypted, now()->addDays(14))) {
            $raced = Cache::get($cacheKey);
            if (is_string($raced) && $raced !== '') {
                try {
                    $decrypted = Crypt::decryptString($raced);
                    if (preg_match('/^\d{6}$/', $decrypted) === 1) {
                        return $decrypted;
                    }
                } catch (\Throwable) {
                    // Ignore
                }
            }
        }

        if (Schema::hasTable('deliveries')) {
            $deliveryRow = DB::table('deliveries')->where('order_id', $orderId)->first();
            if ($deliveryRow) {
                $updates = [];
                if (empty($deliveryRow->otp_hash)) {
                    $updates['otp_hash'] = hash_hmac('sha256', $otp, (string) config('app.key'));
                }
                if (Schema::hasColumn('deliveries', 'otp_encrypted') && empty($deliveryRow->otp_encrypted)) {
                    $updates['otp_encrypted'] = $encrypted;
                }
                if ($updates !== []) {
                    $updates['updated_at'] = now();
                    DB::table('deliveries')->where('order_id', $orderId)->update($updates);
                }
            }
        }

        return $otp;
    }

    /**
     * Batch-resolve driver vehicle, phone privacy (share_phone), and live cached GPS telemetry
     * for a collection/iterable of order rows.
     *
     * @param  iterable<int|string, object>  $orders
     * @return array<string, array{
     *     delivery_status: string,
     *     delivery_staff_name: ?string,
     *     delivery_staff_phone: ?string,
     *     delivery_vehicle_type: ?string,
     *     delivery_vehicle_number: ?string,
     *     driver_lat: ?float,
     *     driver_lng: ?float,
     *     gps_source: ?string,
     *     share_phone: bool,
     *     masked_calling_enabled: bool,
     *     can_call_driver: bool,
     *     brand_caller_id: string
     * }>
     */
    public static function forOrders(iterable $orders): array
    {
        $orderList = [];
        $staffIds = [];
        $storeIds = [];
        foreach ($orders as $order) {
            if (! is_object($order) || empty($order->id)) {
                continue;
            }
            $orderList[] = $order;
            if (! empty($order->delivery_staff_id)) {
                $staffIds[(string) $order->delivery_staff_id] = true;
            }
            if (! empty($order->store_id)) {
                $storeIds[(string) $order->store_id] = true;
            }
        }

        if ($orderList === []) {
            return [];
        }

        $storeSettingsById = [];
        $storeTenantById = [];
        if ($storeIds !== [] && Schema::hasTable('stores')) {
            $storeRows = DB::table('stores')
                ->whereIn('id', array_keys($storeIds))
                ->get(['id', 'tenant_id', 'settings']);
            foreach ($storeRows as $sRow) {
                $decoded = is_string($sRow->settings)
                    ? (json_decode($sRow->settings, true) ?: [])
                    : (is_array($sRow->settings) ? $sRow->settings : []);
                $storeSettingsById[(string) $sRow->id] = $decoded;
                $storeTenantById[(string) $sRow->id] = (string) ($sRow->tenant_id ?? '');
            }
        }

        $maskedService = app(MaskedCallingService::class);
        $voiceCfgByTenant = [];

        $uniqueStaffIds = array_keys($staffIds);
        $profilesById = collect();
        $usersById = collect();
        $settingsByUserId = collect();

        if ($uniqueStaffIds !== []) {
            $profileCols = ['id', 'user_id', 'display_name'];
            if (Schema::hasColumn('staff_profiles', 'driver_vehicle_type')) {
                $profileCols[] = 'driver_vehicle_type';
            }
            if (Schema::hasColumn('staff_profiles', 'driver_vehicle_number')) {
                $profileCols[] = 'driver_vehicle_number';
            }
            if (Schema::hasColumn('staff_profiles', 'driver_license_number')) {
                $profileCols[] = 'driver_license_number';
            }

            $profilesById = DB::table('staff_profiles')
                ->whereIn('id', $uniqueStaffIds)
                ->get($profileCols)
                ->keyBy('id');

            $userIds = $profilesById->pluck('user_id')->filter()->unique()->values()->all();
            if ($userIds !== []) {
                $usersById = DB::table('users')
                    ->whereIn('id', $userIds)
                    ->get(['id', 'phone_e164', 'name'])
                    ->keyBy('id');

                if (Schema::hasTable('delivery_partner_settings')) {
                    $settingsByUserId = DB::table('delivery_partner_settings')
                        ->whereIn('user_id', $userIds)
                        ->get(['user_id', 'vehicle', 'share_phone'])
                        ->keyBy('user_id');
                }
            }
        }

        $gpsByStaffId = [];
        foreach ($uniqueStaffIds as $sid) {
            $cached = Cache::get("driver_gps:{$sid}");
            if (is_array($cached) && isset($cached['lat'], $cached['lng']) && is_numeric($cached['lat']) && is_numeric($cached['lng'])) {
                $gpsByStaffId[$sid] = [
                    'lat' => (float) $cached['lat'],
                    'lng' => (float) $cached['lng'],
                ];
            }
        }

        // Hardware GPS bridge: check fresh (<120s) hardware GPS on vehicles assigned to orders' trips or drivers
        $hwGpsByOrderId = [];
        $hwGpsByStaffId = [];
        if (
            Schema::hasTable('fleet_vehicles')
            && Schema::hasColumn('fleet_vehicles', 'last_hardware_gps_at')
        ) {
            $hwCutoff = now()->subSeconds(120);
            $orderIds = array_map(static fn (object $o): string => (string) $o->id, $orderList);

            if ($orderIds !== [] && Schema::hasTable('fleet_trip_stops') && Schema::hasTable('fleet_trips')) {
                $tripVehicleRows = DB::table('fleet_trip_stops as fts')
                    ->join('fleet_trips as ft', 'ft.id', '=', 'fts.trip_id')
                    ->join('fleet_vehicles as fv', 'fv.id', '=', 'ft.vehicle_id')
                    ->whereIn('fts.order_id', $orderIds)
                    ->whereIn('ft.status', ['planned', 'in_transit', 'delayed', 'on_hold'])
                    ->whereNotNull('fv.last_hardware_gps_at')
                    ->where('fv.last_hardware_gps_at', '>=', $hwCutoff)
                    ->whereNotNull('fv.last_lat')
                    ->whereNotNull('fv.last_lng')
                    ->get(['fts.order_id', 'fv.last_lat', 'fv.last_lng']);

                foreach ($tripVehicleRows as $row) {
                    $hwGpsByOrderId[(string) $row->order_id] = [
                        'lat' => (float) $row->last_lat,
                        'lng' => (float) $row->last_lng,
                    ];
                }
            }

            if ($uniqueStaffIds !== []) {
                $driverVehicleRows = DB::table('fleet_vehicles')
                    ->whereIn('assigned_driver_id', $uniqueStaffIds)
                    ->whereNull('deleted_at')
                    ->whereNotNull('last_hardware_gps_at')
                    ->where('last_hardware_gps_at', '>=', $hwCutoff)
                    ->whereNotNull('last_lat')
                    ->whereNotNull('last_lng')
                    ->get(['assigned_driver_id', 'last_lat', 'last_lng']);

                foreach ($driverVehicleRows as $row) {
                    $hwGpsByStaffId[(string) $row->assigned_driver_id] = [
                        'lat' => (float) $row->last_lat,
                        'lng' => (float) $row->last_lng,
                    ];
                }
            }
        }

        $result = [];
        foreach ($orderList as $order) {
            $orderId = (string) $order->id;
            $staffId = ! empty($order->delivery_staff_id) ? (string) $order->delivery_staff_id : null;
            $profile = $staffId ? $profilesById->get($staffId) : null;
            $user = $profile ? $usersById->get($profile->user_id) : null;
            $partner = $profile ? $settingsByUserId->get($profile->user_id) : null;

            $storeSettings = ! empty($order->store_id)
                ? ($storeSettingsById[(string) $order->store_id] ?? [])
                : [];
            $orderTenantId = (string) ($order->tenant_id ?? (! empty($order->store_id) ? ($storeTenantById[(string) $order->store_id] ?? '') : ''));
            if (! array_key_exists($orderTenantId, $voiceCfgByTenant)) {
                $voiceCfgByTenant[$orderTenantId] = $maskedService->getConfig($orderTenantId !== '' ? $orderTenantId : null);
            }
            $voiceCfg = $voiceCfgByTenant[$orderTenantId];
            $brandCallerId = $maskedService->brandCallerId($voiceCfg);

            $storePrefs = is_array($storeSettings['delivery_preferences'] ?? null)
                ? $storeSettings['delivery_preferences']
                : [];
            $storeSharePhone = array_key_exists('share_phone', $storePrefs)
                ? (bool) $storePrefs['share_phone']
                : true;
            $driverSharePhone = $partner === null || $partner->share_phone === null ? true : (bool) $partner->share_phone;
            $sharePhone = $storeSharePhone && $driverSharePhone;
            $maskedCallingEnabled = $maskedService->isEnabledForStoreSettings($storeSettings, $voiceCfg, $orderTenantId !== '' ? $orderTenantId : null);
            $isTerminal = $maskedService->isTerminalOrder($order);

            $staffName = ! empty($order->delivery_staff_name)
                ? (string) $order->delivery_staff_name
                : ($profile?->display_name ? (string) $profile->display_name : ($user?->name ? (string) $user->name : null));

            $rawPhone = ! empty($order->delivery_staff_phone)
                ? (string) $order->delivery_staff_phone
                : ($user?->phone_e164 ? (string) $user->phone_e164 : null);

            // Redact raw personal phone whenever masked calling is ON, store/driver share_phone is OFF,
            // or the order has reached a terminal state (delivered, cancelled, returned, refunded, etc.).
            $staffPhone = ($isTerminal || $maskedCallingEnabled || ! $sharePhone) ? null : $rawPhone;

            $hasDriverPhone = $staffId !== null && $rawPhone !== null && trim($rawPhone) !== '';
            $canCallDriver = false;
            if ($hasDriverPhone) {
                if (! $isTerminal) {
                    $canCallDriver = $maskedCallingEnabled || $sharePhone;
                } elseif ($maskedCallingEnabled && $maskedService->isWithinPostDeliveryGraceWindow($order, $voiceCfg)) {
                    $canCallDriver = true;
                }
            }

            $vehicleType = null;
            if ($profile && isset($profile->driver_vehicle_type) && trim((string) $profile->driver_vehicle_type) !== '') {
                $vehicleType = trim((string) $profile->driver_vehicle_type);
            } elseif ($partner && ! empty($partner->vehicle) && trim((string) $partner->vehicle) !== '') {
                $vehicleType = trim((string) $partner->vehicle);
            }

            $vehicleNumber = ($profile && isset($profile->driver_vehicle_number) && trim((string) $profile->driver_vehicle_number) !== '')
                ? trim((string) $profile->driver_vehicle_number)
                : null;

            $isClosed = in_array((string) ($order->status ?? ''), ['cancelled', 'rejected', 'voided'], true);
            $gps = null;
            $gpsSource = null;
            if (! $isClosed) {
                if (isset($hwGpsByOrderId[$orderId])) {
                    $gps = $hwGpsByOrderId[$orderId];
                    $gpsSource = 'hardware_gps';
                } elseif ($staffId && isset($hwGpsByStaffId[$staffId])) {
                    $gps = $hwGpsByStaffId[$staffId];
                    $gpsSource = 'hardware_gps';
                } elseif ($staffId && isset($gpsByStaffId[$staffId])) {
                    $gps = $gpsByStaffId[$staffId];
                    $gpsSource = 'driver_app';
                }
            }

            $deliveryStatus = (string) ($order->delivery_status
                ?? (($order->fulfillment ?? 'delivery') === 'delivery' ? 'unassigned' : 'not_applicable'));

            $result[$orderId] = [
                'delivery_status' => $deliveryStatus,
                'delivery_staff_name' => $staffName,
                'delivery_staff_phone' => $staffPhone,
                'delivery_vehicle_type' => $vehicleType,
                'delivery_vehicle_number' => $vehicleNumber,
                'driver_lat' => $gps ? $gps['lat'] : null,
                'driver_lng' => $gps ? $gps['lng'] : null,
                'gps_source' => $gpsSource,
                'share_phone' => $sharePhone,
                'masked_calling_enabled' => $maskedCallingEnabled,
                'can_call_driver' => $canCallDriver,
                'brand_caller_id' => $brandCallerId,
            ];
        }

        return $result;
    }

    /**
     * Convenience resolver for a single order row.
     *
     * @return array{
     *     delivery_status: string,
     *     delivery_staff_name: ?string,
     *     delivery_staff_phone: ?string,
     *     delivery_vehicle_type: ?string,
     *     delivery_vehicle_number: ?string,
     *     driver_lat: ?float,
     *     driver_lng: ?float,
     *     gps_source: ?string,
     *     share_phone: bool,
     *     masked_calling_enabled: bool,
     *     can_call_driver: bool,
     *     brand_caller_id: string
     * }
     */
    public static function forOrder(object $order): array
    {
        $map = self::forOrders([$order]);
        $maskedService = app(MaskedCallingService::class);
        $orderTenantId = (string) ($order->tenant_id ?? '');

        return $map[(string) $order->id] ?? [
            'delivery_status' => (string) ($order->delivery_status ?? 'unassigned'),
            'delivery_staff_name' => $order->delivery_staff_name ?? null,
            'delivery_staff_phone' => null,
            'delivery_vehicle_type' => null,
            'delivery_vehicle_number' => null,
            'driver_lat' => null,
            'driver_lng' => null,
            'gps_source' => null,
            'share_phone' => true,
            'masked_calling_enabled' => false,
            'can_call_driver' => false,
            'brand_caller_id' => $maskedService->brandCallerId(
                $maskedService->getConfig($orderTenantId !== '' ? $orderTenantId : null)
            ),
        ];
    }
}
