<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Services;

use App\Support\PlatformConfig;
use App\Support\SafeHttpClient;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

class FleetGoogleMapsService
{
    private const DIRECTIONS_URL = 'https://maps.googleapis.com/maps/api/directions/json';

    private const ROAD_WINDING_FACTOR = 1.28;

    private const AVERAGE_URBAN_SPEED_KMH = 28.0;

    private const STOP_BUFFER_SECONDS = 180;

    /**
     * Compute an ordered multi-stop route with distance, per-leg durations, and an encoded polyline.
     * Uses Super Admin's Google Maps API key (PlatformConfig::mapsKey()) when available and caches
     * results for 6 hours to keep API cost near zero, with deterministic Haversine nearest-neighbor
     * + real Google Encoded Polyline fallback when offline or unconfigured.
     *
     * @param  array{lat?: float|int|string|null, lng?: float|int|string|null, 0?: float|int|string|null, 1?: float|int|string|null}  $origin
     * @param  list<array<string, mixed>>  $stops
     * @return array{
     *     ordered_indices: list<int>,
     *     total_distance_km: float,
     *     leg_durations_sec: list<int>,
     *     polyline: string,
     *     source: 'google_directions'|'haversine_fallback'
     * }
     */
    public function computeMultiStopRoute(array $origin, array $stops, bool $optimize = true): array
    {
        $stopCount = count($stops);
        if ($stopCount === 0) {
            return [
                'ordered_indices' => [],
                'total_distance_km' => 0.0,
                'leg_durations_sec' => [],
                'polyline' => '',
                'source' => 'haversine_fallback',
            ];
        }

        $originPoint = $this->extractCoords($origin);
        $normalizedStops = [];
        foreach ($stops as $idx => $stop) {
            $normalizedStops[$idx] = $this->extractCoords(is_array($stop) ? $stop : []);
        }

        $apiKey = PlatformConfig::mapsServerKey();
        $canUseGoogle = $apiKey !== null && $apiKey !== '' && (! app()->runningUnitTests() || $this->isHttpFaked());

        $cachePayload = [
            'origin' => $originPoint !== null
                ? [round($originPoint['lat'], 4), round($originPoint['lng'], 4)]
                : null,
            'stops' => array_map(
                static fn (?array $pt): ?array => $pt !== null ? [round($pt['lat'], 4), round($pt['lng'], 4)] : null,
                $normalizedStops,
            ),
            'optimize' => $optimize,
            'mode' => $canUseGoogle ? 'google' : 'fallback',
        ];
        $cacheKey = 'fleet:gmaps:route:'.hash('sha256', (string) json_encode($cachePayload));

        /** @var array{ordered_indices: list<int>, total_distance_km: float, leg_durations_sec: list<int>, polyline: string, source: 'google_directions'|'haversine_fallback'} */
        return Cache::remember($cacheKey, now()->addHours(6), function () use ($originPoint, $normalizedStops, $optimize, $apiKey, $canUseGoogle): array {
            if ($canUseGoogle && $originPoint !== null && $apiKey !== null) {
                $googleResult = $this->callGoogleDirections($originPoint, $normalizedStops, $optimize, $apiKey);
                if ($googleResult !== null) {
                    return $googleResult;
                }
            }

            return $this->computeHaversineFallback($originPoint, $normalizedStops, $optimize);
        });
    }

    /**
     * Straight-line great-circle distance in kilometers between two WGS84 points.
     */
    public static function haversineKm(float $lat1, float $lng1, float $lat2, float $lng2): float
    {
        $earthRadiusKm = 6371.0;
        $dLat = deg2rad($lat2 - $lat1);
        $dLng = deg2rad($lng2 - $lng1);
        $a = sin($dLat / 2.0) * sin($dLat / 2.0)
            + cos(deg2rad($lat1)) * cos(deg2rad($lat2))
            * sin($dLng / 2.0) * sin($dLng / 2.0);
        $c = 2.0 * atan2(sqrt($a), sqrt(max(0.0, 1.0 - $a)));

        return $earthRadiusKm * $c;
    }

    /**
     * Encode a list of coordinates into a Google Encoded Polyline string.
     * Accepts elements as `['lat' => float, 'lng' => float]` or `[float $lat, float $lng]`.
     *
     * @param  list<array<int|string, float|int|string|null>>  $points
     */
    public static function encodePolyline(array $points): string
    {
        $encoded = '';
        $prevLatE5 = 0;
        $prevLngE5 = 0;

        foreach ($points as $point) {
            $lat = $point['lat'] ?? $point[0] ?? null;
            $lng = $point['lng'] ?? $point[1] ?? null;
            if (! is_numeric($lat) || ! is_numeric($lng)) {
                continue;
            }

            $latE5 = (int) round(((float) $lat) * 1e5);
            $lngE5 = (int) round(((float) $lng) * 1e5);

            $encoded .= self::encodeSignedNumber($latE5 - $prevLatE5);
            $encoded .= self::encodeSignedNumber($lngE5 - $prevLngE5);

            $prevLatE5 = $latE5;
            $prevLngE5 = $lngE5;
        }

        return $encoded;
    }

    private static function encodeSignedNumber(int $num): string
    {
        $sgn = $num << 1;
        if ($num < 0) {
            $sgn = ~$sgn;
        }

        $out = '';
        while ($sgn >= 0x20) {
            $out .= chr((0x20 | ($sgn & 0x1F)) + 63);
            $sgn >>= 5;
        }
        $out .= chr($sgn + 63);

        return $out;
    }

    /**
     * @param  array{lat: float, lng: float}  $origin
     * @param  array<int, array{lat: float, lng: float}|null>  $normalizedStops
     * @return array{ordered_indices: list<int>, total_distance_km: float, leg_durations_sec: list<int>, polyline: string, source: 'google_directions'}|null
     */
    private function callGoogleDirections(array $origin, array $normalizedStops, bool $optimize, string $apiKey): ?array
    {
        $validIndices = [];
        $missingIndices = [];
        foreach ($normalizedStops as $idx => $pt) {
            if ($pt !== null) {
                $validIndices[] = $idx;
            } else {
                $missingIndices[] = $idx;
            }
        }

        // Google Directions supports at most 25 waypoints + 1 destination = 26 stops.
        if ($validIndices === [] || count($validIndices) > 26) {
            return null;
        }

        $destValidPos = count($validIndices) - 1;
        $destOriginalIdx = $validIndices[$destValidPos];
        $destCoords = $normalizedStops[$destOriginalIdx];
        if ($destCoords === null) {
            return null;
        }

        $intermediateOriginalIndices = array_slice($validIndices, 0, $destValidPos);

        $params = [
            'origin' => sprintf('%.6f,%.6f', $origin['lat'], $origin['lng']),
            'destination' => sprintf('%.6f,%.6f', $destCoords['lat'], $destCoords['lng']),
            'departure_time' => 'now',
            'key' => $apiKey,
        ];

        if ($intermediateOriginalIndices !== []) {
            $waypointCoords = array_map(
                static function (int $origIdx) use ($normalizedStops): string {
                    /** @var array{lat: float, lng: float} $pt */
                    $pt = $normalizedStops[$origIdx];

                    return sprintf('%.6f,%.6f', $pt['lat'], $pt['lng']);
                },
                $intermediateOriginalIndices,
            );
            $params['waypoints'] = ($optimize ? 'optimize:true|' : '').implode('|', $waypointCoords);
        }

        try {
            $response = SafeHttpClient::client(self::DIRECTIONS_URL, 8, true)
                ->acceptJson()
                ->get(self::DIRECTIONS_URL, $params);

            if (! $response->successful()) {
                return null;
            }

            $body = $response->json();
            if (! is_array($body) || ($body['status'] ?? '') !== 'OK' || empty($body['routes'][0])) {
                return null;
            }

            $route = $body['routes'][0];
            $legs = is_array($route['legs'] ?? null) ? $route['legs'] : [];

            $orderedValidIndices = [];
            if ($intermediateOriginalIndices !== []) {
                $waypointOrder = is_array($route['waypoint_order'] ?? null)
                    ? $route['waypoint_order']
                    : range(0, count($intermediateOriginalIndices) - 1);

                if (count($waypointOrder) !== count($intermediateOriginalIndices)) {
                    $waypointOrder = range(0, count($intermediateOriginalIndices) - 1);
                }

                foreach ($waypointOrder as $wpPos) {
                    $wpPosInt = (int) $wpPos;
                    if (isset($intermediateOriginalIndices[$wpPosInt])) {
                        $orderedValidIndices[] = $intermediateOriginalIndices[$wpPosInt];
                    }
                }
            }
            $orderedValidIndices[] = $destOriginalIdx;

            if (count($orderedValidIndices) !== count($validIndices)) {
                $orderedValidIndices = $validIndices;
            }

            $orderedIndices = array_values(array_merge($orderedValidIndices, $missingIndices));

            $totalMeters = 0.0;
            $legDurations = [];
            foreach ($legs as $leg) {
                $totalMeters += (float) ($leg['distance']['value'] ?? 0);
                $durationSec = (int) ($leg['duration_in_traffic']['value'] ?? $leg['duration']['value'] ?? 600);
                $legDurations[] = max(60, $durationSec);
            }

            // Pad leg durations for any stops lacking coordinates
            while (count($legDurations) < count($orderedIndices)) {
                $legDurations[] = 600;
            }

            $polyline = trim((string) ($route['overview_polyline']['points'] ?? ''));
            if ($polyline === '') {
                $points = [$origin];
                foreach ($orderedValidIndices as $origIdx) {
                    if ($normalizedStops[$origIdx] !== null) {
                        $points[] = $normalizedStops[$origIdx];
                    }
                }
                $polyline = self::encodePolyline($points);
            }

            return [
                'ordered_indices' => $orderedIndices,
                'total_distance_km' => round($totalMeters / 1000.0, 2),
                'leg_durations_sec' => array_values($legDurations),
                'polyline' => $polyline,
                'source' => 'google_directions',
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @param  array{lat: float, lng: float}|null  $origin
     * @param  array<int, array{lat: float, lng: float}|null>  $normalizedStops
     * @return array{ordered_indices: list<int>, total_distance_km: float, leg_durations_sec: list<int>, polyline: string, source: 'haversine_fallback'}
     */
    private function computeHaversineFallback(?array $origin, array $normalizedStops, bool $optimize): array
    {
        $validIndices = [];
        $missingIndices = [];
        foreach ($normalizedStops as $idx => $pt) {
            if ($pt !== null) {
                $validIndices[] = $idx;
            } else {
                $missingIndices[] = $idx;
            }
        }

        if ($optimize && count($validIndices) > 1) {
            $orderedValid = [];
            $unvisited = $validIndices;
            $cursor = $origin ?? $normalizedStops[$validIndices[0]];

            while ($unvisited !== []) {
                $bestPos = 0;
                $bestDist = INF;
                foreach ($unvisited as $pos => $candidateIdx) {
                    $pt = $normalizedStops[$candidateIdx];
                    if ($pt === null || $cursor === null) {
                        continue;
                    }
                    $dist = self::haversineKm($cursor['lat'], $cursor['lng'], $pt['lat'], $pt['lng']);
                    if ($dist < $bestDist) {
                        $bestDist = $dist;
                        $bestPos = $pos;
                    }
                }

                $chosenIdx = $unvisited[$bestPos];
                $orderedValid[] = $chosenIdx;
                $cursor = $normalizedStops[$chosenIdx];
                array_splice($unvisited, $bestPos, 1);
            }
        } else {
            $orderedValid = $validIndices;
        }

        $orderedIndices = array_values(array_merge($orderedValid, $missingIndices));

        $totalDistanceKm = 0.0;
        $legDurations = [];
        $polylinePoints = [];

        $prev = $origin;
        if ($origin !== null) {
            $polylinePoints[] = $origin;
        }

        foreach ($orderedIndices as $origIdx) {
            $pt = $normalizedStops[$origIdx];
            if ($pt === null) {
                $legDurations[] = 600;

                continue;
            }

            if ($prev !== null) {
                $straightKm = self::haversineKm($prev['lat'], $prev['lng'], $pt['lat'], $pt['lng']);
                $roadKm = round($straightKm * self::ROAD_WINDING_FACTOR, 2);
                $totalDistanceKm += $roadKm;
                $durationSec = max(
                    self::STOP_BUFFER_SECONDS,
                    (int) round(($roadKm / self::AVERAGE_URBAN_SPEED_KMH) * 3600) + self::STOP_BUFFER_SECONDS
                );
                $legDurations[] = $durationSec;
            } else {
                $legDurations[] = 600;
            }

            $polylinePoints[] = $pt;
            $prev = $pt;
        }

        return [
            'ordered_indices' => $orderedIndices,
            'total_distance_km' => round($totalDistanceKm, 2),
            'leg_durations_sec' => array_values($legDurations),
            'polyline' => self::encodePolyline($polylinePoints),
            'source' => 'haversine_fallback',
        ];
    }

    /**
     * @param  array<int|string, mixed>  $point
     * @return array{lat: float, lng: float}|null
     */
    private function extractCoords(array $point): ?array
    {
        $lat = $point['lat'] ?? $point['latitude'] ?? $point[0] ?? null;
        $lng = $point['lng'] ?? $point['longitude'] ?? $point[1] ?? null;

        if (! is_numeric($lat) || ! is_numeric($lng)) {
            return null;
        }

        $latF = (float) $lat;
        $lngF = (float) $lng;

        if ($latF < -90.0 || $latF > 90.0 || $lngF < -180.0 || $lngF > 180.0) {
            return null;
        }

        return ['lat' => $latF, 'lng' => $lngF];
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
