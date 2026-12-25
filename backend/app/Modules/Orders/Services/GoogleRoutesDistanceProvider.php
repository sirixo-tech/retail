<?php

declare(strict_types=1);

namespace App\Modules\Orders\Services;

use App\Modules\Orders\Contracts\DistanceProviderInterface;
use App\Support\PlatformConfig;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

class GoogleRoutesDistanceProvider implements DistanceProviderInterface
{
    public const DISTANCE_MATRIX_URL = 'https://maps.googleapis.com/maps/api/distancematrix/json';

    public const CACHE_TTL_SECONDS = 1800;

    public const MAX_API_DESTINATIONS = 3;

    public const HTTP_TIMEOUT_SECONDS = 2.5;

    public function __construct(
        private readonly HaversineDistanceProvider $fallback = new HaversineDistanceProvider,
    ) {}

    /**
     * @param  list<array{store_id: string, lat: float, lng: float}>  $destinations
     * @return array<string, array{distance_km: float, eta_minutes: int, provider: 'google_routes'|'haversine', cached: bool}>
     */
    public function measureMany(float $originLat, float $originLng, array $destinations): array
    {
        if ($destinations === []) {
            return [];
        }

        $apiKey = PlatformConfig::mapsServerKey();
        if ($apiKey === null || $apiKey === '') {
            $apiKey = PlatformConfig::mapsKey();
        }
        $canUseGoogle = $apiKey !== null && $apiKey !== '' && (! app()->runningUnitTests() || $this->isHttpFaked());
        if (! $canUseGoogle) {
            return $this->fallback->measureMany($originLat, $originLng, $destinations);
        }

        $grid = self::gridBucket($originLat, $originLng);

        /** @var array<string, array{distance_km: float, eta_minutes: int, provider: 'google_routes'|'haversine', cached: bool}> $results */
        $results = [];
        /** @var list<array{store_id: string, lat: float, lng: float, haversine_km: float}> $misses */
        $misses = [];

        foreach ($destinations as $dest) {
            $storeId = (string) ($dest['store_id'] ?? '');
            if ($storeId === '') {
                continue;
            }

            $cacheKey = self::cacheKey($grid, $storeId);
            $cached = $this->readCache($cacheKey);
            if ($cached !== null) {
                $results[$storeId] = [
                    'distance_km' => $cached['distance_km'],
                    'eta_minutes' => $cached['eta_minutes'],
                    'provider' => 'google_routes',
                    'cached' => true,
                ];

                continue;
            }

            $misses[] = [
                'store_id' => $storeId,
                'lat' => (float) $dest['lat'],
                'lng' => (float) $dest['lng'],
                'haversine_km' => HaversineDistanceProvider::haversineKm(
                    $originLat,
                    $originLng,
                    (float) $dest['lat'],
                    (float) $dest['lng'],
                ),
            ];
        }

        if ($misses === []) {
            return $results;
        }

        // Strictly cap outbound Google Distance Matrix destinations to top-3 Haversine finalists
        if (count($misses) > self::MAX_API_DESTINATIONS) {
            usort($misses, static fn (array $a, array $b): int => $a['haversine_km'] <=> $b['haversine_km']);
        }
        $toQuery = array_slice($misses, 0, self::MAX_API_DESTINATIONS);
        $overflow = array_slice($misses, self::MAX_API_DESTINATIONS);

        if ($overflow !== []) {
            $fallbackOverflow = $this->fallback->measureMany($originLat, $originLng, $overflow);
            foreach ($fallbackOverflow as $sid => $val) {
                $results[$sid] = $val;
            }
        }

        $googleResults = $this->callDistanceMatrix($originLat, $originLng, $toQuery, $apiKey, $grid);

        foreach ($toQuery as $dest) {
            $sid = $dest['store_id'];
            if (isset($googleResults[$sid])) {
                $results[$sid] = $googleResults[$sid];
            } else {
                $fb = $this->fallback->measureMany($originLat, $originLng, [$dest]);
                if (isset($fb[$sid])) {
                    $results[$sid] = $fb[$sid];
                }
            }
        }

        return $results;
    }

    /**
     * 3-decimal (~110m) neighborhood grid bucket key for zero-cost repeat checkouts.
     */
    public static function gridBucket(float $lat, float $lng): string
    {
        $gLat = round($lat, 3) + 0.0;
        $gLng = round($lng, 3) + 0.0;

        return sprintf('%.3f,%.3f', $gLat, $gLng);
    }

    public static function cacheKey(string $grid, string $storeId): string
    {
        return "routing:road_eta:{$grid}:{$storeId}";
    }

    /**
     * @param  list<array{store_id: string, lat: float, lng: float, haversine_km: float}>  $targets
     * @return array<string, array{distance_km: float, eta_minutes: int, provider: 'google_routes', cached: bool}>
     */
    private function callDistanceMatrix(
        float $originLat,
        float $originLng,
        array $targets,
        string $apiKey,
        string $grid,
    ): array {
        if ($targets === []) {
            return [];
        }

        $destParam = implode('|', array_map(
            static fn (array $d): string => sprintf('%.6f,%.6f', $d['lat'], $d['lng']),
            $targets,
        ));

        try {
            $response = Http::withoutRedirecting()
                ->timeout(self::HTTP_TIMEOUT_SECONDS)
                ->acceptJson()
                ->get(self::DISTANCE_MATRIX_URL, [
                    'origins' => sprintf('%.6f,%.6f', $originLat, $originLng),
                    'destinations' => $destParam,
                    'mode' => 'driving',
                    'departure_time' => 'now',
                    'traffic_model' => 'best_guess',
                    'key' => $apiKey,
                ]);

            if (! $response->successful()) {
                return [];
            }

            $body = $response->json();
            if (! is_array($body) || ($body['status'] ?? '') !== 'OK') {
                return [];
            }

            $elements = $body['rows'][0]['elements'] ?? null;
            if (! is_array($elements)) {
                return [];
            }

            $parsed = [];
            foreach ($targets as $idx => $dest) {
                $el = $elements[$idx] ?? null;
                if (! is_array($el) || ($el['status'] ?? '') !== 'OK') {
                    continue;
                }

                $meters = $el['distance']['value'] ?? null;
                $durationSec = $el['duration_in_traffic']['value'] ?? ($el['duration']['value'] ?? null);
                if (! is_numeric($meters) || ! is_numeric($durationSec)) {
                    continue;
                }

                $distanceKm = round(max(0.0, ((float) $meters) / 1000.0), 2);
                $etaMinutes = max(1, (int) round(max(0.0, (float) $durationSec) / 60.0));
                $storeId = $dest['store_id'];

                $this->writeCache(self::cacheKey($grid, $storeId), [
                    'distance_km' => $distanceKm,
                    'eta_minutes' => $etaMinutes,
                ]);

                $parsed[$storeId] = [
                    'distance_km' => $distanceKm,
                    'eta_minutes' => $etaMinutes,
                    'provider' => 'google_routes',
                    'cached' => false,
                ];
            }

            return $parsed;
        } catch (\Throwable) {
            return [];
        }
    }

    /**
     * @return array{distance_km: float, eta_minutes: int}|null
     */
    private function readCache(string $key): ?array
    {
        try {
            $val = Cache::get($key);
            if (is_array($val) && isset($val['distance_km'], $val['eta_minutes']) && is_numeric($val['distance_km']) && is_numeric($val['eta_minutes'])) {
                return [
                    'distance_km' => round((float) $val['distance_km'], 2),
                    'eta_minutes' => max(1, (int) $val['eta_minutes']),
                ];
            }
        } catch (\Throwable) {
        }

        return null;
    }

    /**
     * @param  array{distance_km: float, eta_minutes: int}  $payload
     */
    private function writeCache(string $key, array $payload): void
    {
        try {
            Cache::put($key, $payload, self::CACHE_TTL_SECONDS);
        } catch (\Throwable) {
        }
    }

    private function isHttpFaked(): bool
    {
        try {
            $factory = Http::getFacadeRoot();
            if (! is_object($factory)) {
                return false;
            }
            $ref = new \ReflectionObject($factory);
            if ($ref->hasProperty('stubCallbacks')) {
                $prop = $ref->getProperty('stubCallbacks');
                $stubs = $prop->getValue($factory);

                return $stubs instanceof Collection && $stubs->isNotEmpty();
            }
        } catch (\Throwable) {
        }

        return false;
    }
}
