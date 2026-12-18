<?php

declare(strict_types=1);

namespace App\Modules\Orders\Contracts;

interface DistanceProviderInterface
{
    /**
     * Measure road or great-circle distance and travel ETA from a customer origin
     * to one or more candidate fulfillment locations.
     *
     * @param  list<array{store_id: string, lat: float, lng: float}>  $destinations
     * @return array<string, array{distance_km: float, eta_minutes: int, provider: 'google_routes'|'haversine', cached: bool}>
     */
    public function measureMany(float $originLat, float $originLng, array $destinations): array;
}
