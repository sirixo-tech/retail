<?php

declare(strict_types=1);

namespace App\Modules\Orders\Services;

use App\Modules\Orders\Contracts\DistanceProviderInterface;

class HaversineDistanceProvider implements DistanceProviderInterface
{
    public const URBAN_SPEED_KMH = 22.0;

    public const DISPATCH_BUFFER_MINUTES = 8;

    public const MIN_ETA_MINUTES = 5;

    /**
     * @param  list<array{store_id: string, lat: float, lng: float}>  $destinations
     * @return array<string, array{distance_km: float, eta_minutes: int, provider: 'google_routes'|'haversine', cached: bool}>
     */
    public function measureMany(float $originLat, float $originLng, array $destinations): array
    {
        $results = [];

        foreach ($destinations as $dest) {
            $storeId = (string) ($dest['store_id'] ?? '');
            if ($storeId === '') {
                continue;
            }

            $km = self::haversineKm(
                $originLat,
                $originLng,
                (float) $dest['lat'],
                (float) $dest['lng'],
            );

            $results[$storeId] = [
                'distance_km' => round($km, 2),
                'eta_minutes' => self::estimateEtaMinutes($km),
                'provider' => 'haversine',
                'cached' => false,
            ];
        }

        return $results;
    }

    /**
     * Great-circle distance in kilometers using the Haversine formula.
     */
    public static function haversineKm(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $earthRadiusKm = 6371.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);
        $a = sin($dLat / 2.0) * sin($dLat / 2.0)
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2))
            * sin($dLng / 2.0) * sin($dLng / 2.0);

        return 2.0 * $earthRadiusKm * asin(min(1.0, sqrt(max(0.0, $a))));
    }

    /**
     * Conservative urban ETA in minutes based on 22 km/h average city speed plus an 8-minute dispatch buffer.
     */
    public static function estimateEtaMinutes(float $distanceKm): int
    {
        return max(
            self::MIN_ETA_MINUTES,
            (int) round((max(0.0, $distanceKm) / self::URBAN_SPEED_KMH) * 60.0 + self::DISPATCH_BUFFER_MINUTES),
        );
    }
}
