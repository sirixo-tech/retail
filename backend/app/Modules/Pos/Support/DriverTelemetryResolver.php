<?php

declare(strict_types=1);

namespace App\Modules\Pos\Support;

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
     *     share_phone: bool
     * }>
     */
    public static function forOrders(iterable $orders): array
    {
        $orderList = [];
        $staffIds = [];
        foreach ($orders as $order) {
            if (! is_object($order) || empty($order->id)) {
                continue;
            }
            $orderList[] = $order;
            if (! empty($order->delivery_staff_id)) {
                $staffIds[(string) $order->delivery_staff_id] = true;
            }
        }

        if ($orderList === []) {
            return [];
        }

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

        $result = [];
        foreach ($orderList as $order) {
            $orderId = (string) $order->id;
            $staffId = ! empty($order->delivery_staff_id) ? (string) $order->delivery_staff_id : null;
            $profile = $staffId ? $profilesById->get($staffId) : null;
            $user = $profile ? $usersById->get($profile->user_id) : null;
            $partner = $profile ? $settingsByUserId->get($profile->user_id) : null;

            $sharePhone = $partner === null || $partner->share_phone === null ? true : (bool) $partner->share_phone;

            $staffName = ! empty($order->delivery_staff_name)
                ? (string) $order->delivery_staff_name
                : ($profile?->display_name ? (string) $profile->display_name : ($user?->name ? (string) $user->name : null));

            $rawPhone = ! empty($order->delivery_staff_phone)
                ? (string) $order->delivery_staff_phone
                : ($user?->phone_e164 ? (string) $user->phone_e164 : null);

            $staffPhone = $sharePhone ? $rawPhone : null;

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
            $gps = ($staffId && ! $isClosed && isset($gpsByStaffId[$staffId])) ? $gpsByStaffId[$staffId] : null;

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
                'share_phone' => $sharePhone,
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
     *     share_phone: bool
     * }
     */
    public static function forOrder(object $order): array
    {
        $map = self::forOrders([$order]);

        return $map[(string) $order->id] ?? [
            'delivery_status' => (string) ($order->delivery_status ?? 'unassigned'),
            'delivery_staff_name' => $order->delivery_staff_name ?? null,
            'delivery_staff_phone' => $order->delivery_staff_phone ?? null,
            'delivery_vehicle_type' => null,
            'delivery_vehicle_number' => null,
            'driver_lat' => null,
            'driver_lng' => null,
            'share_phone' => true,
        ];
    }
}
