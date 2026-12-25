<?php

declare(strict_types=1);

namespace App\Modules\Identity\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Fleet\Services\FleetGoogleMapsService;
use App\Support\ApiResponse;
use App\Support\PlatformConfig;
use App\Support\SafeHttpClient;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Cached backend proxy for Google Places Autocomplete, Place Details, Reverse Geocoding,
 * and Directions using Super Admin's PlatformConfig::mapsServerKey() with automatic
 * OpenStreetMap Nominatim / Haversine fallbacks.
 */
final class MapsProxyController extends Controller
{
    private const PLACES_AUTOCOMPLETE_URL = 'https://maps.googleapis.com/maps/api/place/autocomplete/json';

    private const PLACE_DETAILS_URL = 'https://maps.googleapis.com/maps/api/place/details/json';

    private const GEOCODE_URL = 'https://maps.googleapis.com/maps/api/geocode/json';

    private const NOMINATIM_SEARCH_URL = 'https://nominatim.openstreetmap.org/search';

    private const NOMINATIM_REVERSE_URL = 'https://nominatim.openstreetmap.org/reverse';

    private function nominatimUserAgent(): string
    {
        $short = preg_replace('/[^A-Za-z0-9_-]/', '', (string) config('brand.short_name', 'SelfX')) ?: 'SelfX';

        return $short.'Retail/1.0 (+'.UrlResolver::canonicalPublicOrigin().')';
    }

    public function autocomplete(Request $request): JsonResponse
    {
        $data = $request->validate([
            'q' => ['required', 'string', 'min:2', 'max:160'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
            'country' => ['nullable', 'string', 'size:2', 'alpha'],
        ]);

        $query = trim((string) $data['q']);
        if (mb_strlen($query) < 2) {
            return ApiResponse::error('validation.failed', 'Query must be at least 2 characters.', 422);
        }

        $lat = isset($data['lat']) ? round((float) $data['lat'], 3) : null;
        $lng = isset($data['lng']) ? round((float) $data['lng'], 3) : null;
        $country = strtolower(trim((string) ($data['country'] ?? 'in'))) ?: 'in';

        $serverKey = PlatformConfig::mapsServerKey();
        $canCallExternal = $this->canCallExternalHttp();

        $cacheKey = 'maps:proxy:ac:'.hash('sha256', (string) json_encode([
            'q' => mb_strtolower($query),
            'lat' => $lat,
            'lng' => $lng,
            'country' => $country,
            'key' => $serverKey !== null ? substr(hash('sha256', $serverKey), 0, 8) : 'none',
            'ext' => $canCallExternal,
        ]));

        /** @var array{provider: string, predictions: list<array<string, mixed>>} $result */
        $result = Cache::remember($cacheKey, now()->addMinutes(10), function () use ($query, $lat, $lng, $country, $serverKey, $canCallExternal): array {
            if (! $canCallExternal) {
                return ['provider' => 'none', 'predictions' => []];
            }

            if ($serverKey !== null) {
                $google = $this->googleAutocomplete($query, $lat, $lng, $country, $serverKey);
                if ($google !== null) {
                    return [
                        'provider' => 'google',
                        'predictions' => $google,
                    ];
                }
            }

            $nominatim = $this->nominatimAutocomplete($query, $lat, $lng, $country);
            if ($nominatim !== null) {
                return [
                    'provider' => 'nominatim',
                    'predictions' => $nominatim,
                ];
            }

            return ['provider' => 'none', 'predictions' => []];
        });

        return ApiResponse::ok($result);
    }

    public function placeDetails(Request $request): JsonResponse
    {
        $data = $request->validate([
            'place_id' => ['required', 'string', 'min:2', 'max:1024'],
        ]);

        $placeId = trim((string) $data['place_id']);
        if (str_starts_with($placeId, 'nom:')) {
            $decoded = $this->decodeNominatimToken($placeId);
            if ($decoded === null) {
                return ApiResponse::error('validation.failed', 'Invalid place_id token.', 422);
            }

            return ApiResponse::ok([
                'place_id' => $placeId,
                'formatted_address' => (string) ($decoded['formatted_address'] ?? ''),
                'lat' => isset($decoded['lat']) && is_numeric($decoded['lat']) ? (float) $decoded['lat'] : null,
                'lng' => isset($decoded['lng']) && is_numeric($decoded['lng']) ? (float) $decoded['lng'] : null,
                'city' => $decoded['city'] ?? null,
                'state' => $decoded['state'] ?? null,
                'pincode' => $decoded['pincode'] ?? null,
                'provider' => 'nominatim',
            ]);
        }

        $serverKey = PlatformConfig::mapsServerKey();
        $canCallExternal = $this->canCallExternalHttp();

        $cacheKey = 'maps:proxy:pd:'.hash('sha256', (string) json_encode([
            'place_id' => $placeId,
            'key' => $serverKey !== null ? substr(hash('sha256', $serverKey), 0, 8) : 'none',
            'ext' => $canCallExternal,
        ]));

        /** @var array<string, mixed>|null $resolved */
        $resolved = Cache::remember($cacheKey, now()->addMinutes(30), function () use ($placeId, $serverKey, $canCallExternal): ?array {
            if (! $canCallExternal || $serverKey === null) {
                return null;
            }

            return $this->googlePlaceDetails($placeId, $serverKey);
        });

        if ($resolved === null) {
            return ApiResponse::error('maps.place_not_found', 'Place details could not be resolved.', 404);
        }

        return ApiResponse::ok($resolved);
    }

    public function reverseGeocode(Request $request): JsonResponse
    {
        $data = $request->validate([
            'lat' => ['required', 'numeric', 'between:-90,90'],
            'lng' => ['required', 'numeric', 'between:-180,180'],
        ]);

        $lat = (float) $data['lat'];
        $lng = (float) $data['lng'];
        $serverKey = PlatformConfig::mapsServerKey();
        $canCallExternal = $this->canCallExternalHttp();

        $cacheKey = 'maps:proxy:rg:'.hash('sha256', (string) json_encode([
            'lat' => round($lat, 4),
            'lng' => round($lng, 4),
            'key' => $serverKey !== null ? substr(hash('sha256', $serverKey), 0, 8) : 'none',
            'ext' => $canCallExternal,
        ]));

        /** @var array<string, mixed> $result */
        $result = Cache::remember($cacheKey, now()->addMinutes(30), function () use ($lat, $lng, $serverKey, $canCallExternal): array {
            if ($canCallExternal) {
                if ($serverKey !== null) {
                    $google = $this->googleReverseGeocode($lat, $lng, $serverKey);
                    if ($google !== null) {
                        return $google;
                    }
                }

                $nominatim = $this->nominatimReverseGeocode($lat, $lng);
                if ($nominatim !== null) {
                    return $nominatim;
                }
            }

            return [
                'formatted_address' => sprintf('%.5f, %.5f', $lat, $lng),
                'area' => null,
                'city' => null,
                'state' => null,
                'pincode' => null,
                'lat' => $lat,
                'lng' => $lng,
                'provider' => 'none',
            ];
        });

        return ApiResponse::ok($result);
    }

    public function directions(Request $request): JsonResponse
    {
        $data = $request->validate([
            'origin' => ['required', 'string', 'regex:/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/'],
            'destination' => ['required', 'string', 'regex:/^-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?$/'],
        ]);

        $origin = $this->parseLatLngPair((string) $data['origin']);
        $destination = $this->parseLatLngPair((string) $data['destination']);

        if ($origin === null || $destination === null) {
            return ApiResponse::error('validation.failed', 'Origin and destination must be valid lat,lng coordinates.', 422);
        }

        $route = app(FleetGoogleMapsService::class)->computeMultiStopRoute(
            $origin,
            [$destination],
            false,
        );

        $durationSec = (int) array_sum($route['leg_durations_sec']);
        $durationMinutes = max(1, (int) round($durationSec / 60));

        return ApiResponse::ok([
            'distance_km' => (float) $route['total_distance_km'],
            'duration_minutes' => $durationMinutes,
            'polyline' => (string) $route['polyline'],
            'source' => (string) $route['source'],
            'legs' => [
                [
                    'from' => $origin,
                    'to' => $destination,
                    'distance_km' => (float) $route['total_distance_km'],
                    'duration_sec' => (int) ($route['leg_durations_sec'][0] ?? $durationSec),
                    'duration_minutes' => $durationMinutes,
                ],
            ],
        ]);
    }

    /**
     * @return list<array<string, mixed>>|null
     */
    private function googleAutocomplete(string $query, ?float $lat, ?float $lng, string $country, string $apiKey): ?array
    {
        $params = [
            'input' => $query,
            'components' => 'country:'.$country,
            'key' => $apiKey,
        ];
        if ($lat !== null && $lng !== null) {
            $params['location'] = sprintf('%.5f,%.5f', $lat, $lng);
            $params['radius'] = 25000;
        }

        try {
            $response = SafeHttpClient::client(self::PLACES_AUTOCOMPLETE_URL, 8, true)
                ->acceptJson()
                ->get(self::PLACES_AUTOCOMPLETE_URL, $params);
            if (! $response->successful()) {
                return null;
            }
            $body = $response->json();
            $status = (string) ($body['status'] ?? '');
            if (! is_array($body) || ! in_array($status, ['OK', 'ZERO_RESULTS'], true)) {
                return null;
            }

            $out = [];
            foreach (($body['predictions'] ?? []) as $pred) {
                if (! is_array($pred) || empty($pred['place_id'])) {
                    continue;
                }
                $fmt = is_array($pred['structured_formatting'] ?? null) ? $pred['structured_formatting'] : [];
                $desc = (string) ($pred['description'] ?? '');
                $out[] = [
                    'place_id' => (string) $pred['place_id'],
                    'description' => $desc,
                    'main_text' => (string) ($fmt['main_text'] ?? $desc),
                    'secondary_text' => (string) ($fmt['secondary_text'] ?? ''),
                ];
            }

            return $out;
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @return list<array<string, mixed>>|null
     */
    private function nominatimAutocomplete(string $query, ?float $lat, ?float $lng, string $country): ?array
    {
        $params = [
            'q' => $query,
            'format' => 'jsonv2',
            'addressdetails' => 1,
            'limit' => 6,
            'countrycodes' => $country,
        ];
        if ($lat !== null && $lng !== null) {
            // Bias viewbox ~0.4 deg around user
            $params['viewbox'] = sprintf('%.4f,%.4f,%.4f,%.4f', $lng - 0.4, $lat + 0.4, $lng + 0.4, $lat - 0.4);
        }

        try {
            $response = SafeHttpClient::client(self::NOMINATIM_SEARCH_URL, 8, true)
                ->withHeaders(['User-Agent' => $this->nominatimUserAgent()])
                ->acceptJson()
                ->get(self::NOMINATIM_SEARCH_URL, $params);
            if (! $response->successful()) {
                return null;
            }
            $rows = $response->json();
            if (! is_array($rows)) {
                return null;
            }

            $out = [];
            foreach ($rows as $row) {
                if (! is_array($row) || ! isset($row['lat'], $row['lon'])) {
                    continue;
                }
                $addr = is_array($row['address'] ?? null) ? $row['address'] : [];
                $formatted = trim((string) ($row['display_name'] ?? ''));
                $city = $this->firstNonEmpty([
                    $addr['city'] ?? null,
                    $addr['town'] ?? null,
                    $addr['village'] ?? null,
                    $addr['state_district'] ?? null,
                    $addr['county'] ?? null,
                ]);
                $state = $this->firstNonEmpty([$addr['state'] ?? null]);
                $pincode = $this->firstNonEmpty([$addr['postcode'] ?? null]);
                $mainText = $this->firstNonEmpty([
                    $row['name'] ?? null,
                    $addr['suburb'] ?? null,
                    $addr['neighbourhood'] ?? null,
                    $addr['road'] ?? null,
                    $city,
                    $formatted,
                ]) ?? $formatted;
                $secondaryParts = array_values(array_filter([$city, $state, $pincode], static fn ($v): bool => is_string($v) && $v !== '' && $v !== $mainText));
                $rowLat = (float) $row['lat'];
                $rowLng = (float) $row['lon'];

                $token = $this->encodeNominatimToken([
                    'formatted_address' => $formatted,
                    'lat' => $rowLat,
                    'lng' => $rowLng,
                    'city' => $city,
                    'state' => $state,
                    'pincode' => $pincode,
                ]);

                $out[] = [
                    'place_id' => $token,
                    'description' => $formatted,
                    'main_text' => $mainText,
                    'secondary_text' => implode(', ', $secondaryParts),
                    'lat' => $rowLat,
                    'lng' => $rowLng,
                    'city' => $city,
                    'pincode' => $pincode,
                ];
            }

            return $out;
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    private function googlePlaceDetails(string $placeId, string $apiKey): ?array
    {
        try {
            $response = SafeHttpClient::client(self::PLACE_DETAILS_URL, 8, true)
                ->acceptJson()
                ->get(self::PLACE_DETAILS_URL, [
                    'place_id' => $placeId,
                    'fields' => 'place_id,formatted_address,geometry,address_components,name',
                    'key' => $apiKey,
                ]);
            if (! $response->successful()) {
                return null;
            }
            $body = $response->json();
            if (! is_array($body) || ($body['status'] ?? '') !== 'OK' || ! is_array($body['result'] ?? null)) {
                return null;
            }

            $res = $body['result'];
            $loc = is_array($res['geometry']['location'] ?? null) ? $res['geometry']['location'] : [];
            $parsed = $this->parseGoogleAddressComponents(
                is_array($res['address_components'] ?? null) ? $res['address_components'] : []
            );

            return [
                'place_id' => (string) ($res['place_id'] ?? $placeId),
                'formatted_address' => (string) ($res['formatted_address'] ?? ($res['name'] ?? '')),
                'lat' => isset($loc['lat']) && is_numeric($loc['lat']) ? (float) $loc['lat'] : null,
                'lng' => isset($loc['lng']) && is_numeric($loc['lng']) ? (float) $loc['lng'] : null,
                'city' => $parsed['city'],
                'state' => $parsed['state'],
                'pincode' => $parsed['pincode'],
                'provider' => 'google',
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    private function googleReverseGeocode(float $lat, float $lng, string $apiKey): ?array
    {
        try {
            $response = SafeHttpClient::client(self::GEOCODE_URL, 8, true)
                ->acceptJson()
                ->get(self::GEOCODE_URL, [
                    'latlng' => sprintf('%.6f,%.6f', $lat, $lng),
                    'key' => $apiKey,
                ]);
            if (! $response->successful()) {
                return null;
            }
            $body = $response->json();
            if (! is_array($body) || ($body['status'] ?? '') !== 'OK' || empty($body['results'][0]) || ! is_array($body['results'][0])) {
                return null;
            }

            $first = $body['results'][0];
            $parsed = $this->parseGoogleAddressComponents(
                is_array($first['address_components'] ?? null) ? $first['address_components'] : []
            );

            return [
                'formatted_address' => (string) ($first['formatted_address'] ?? ''),
                'area' => $parsed['area'],
                'city' => $parsed['city'],
                'state' => $parsed['state'],
                'pincode' => $parsed['pincode'],
                'lat' => $lat,
                'lng' => $lng,
                'provider' => 'google',
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @return array<string, mixed>|null
     */
    private function nominatimReverseGeocode(float $lat, float $lng): ?array
    {
        try {
            $response = SafeHttpClient::client(self::NOMINATIM_REVERSE_URL, 8, true)
                ->withHeaders(['User-Agent' => $this->nominatimUserAgent()])
                ->acceptJson()
                ->get(self::NOMINATIM_REVERSE_URL, [
                    'lat' => sprintf('%.6f', $lat),
                    'lon' => sprintf('%.6f', $lng),
                    'format' => 'jsonv2',
                    'addressdetails' => 1,
                ]);
            if (! $response->successful()) {
                return null;
            }
            $body = $response->json();
            if (! is_array($body) || ! empty($body['error'])) {
                return null;
            }

            $addr = is_array($body['address'] ?? null) ? $body['address'] : [];
            $area = $this->firstNonEmpty([
                $addr['suburb'] ?? null,
                $addr['neighbourhood'] ?? null,
                $addr['city_district'] ?? null,
                $addr['quarter'] ?? null,
            ]);
            $city = $this->firstNonEmpty([
                $addr['city'] ?? null,
                $addr['town'] ?? null,
                $addr['village'] ?? null,
                $addr['state_district'] ?? null,
                $addr['county'] ?? null,
            ]);
            $state = $this->firstNonEmpty([$addr['state'] ?? null]);
            $pincode = $this->firstNonEmpty([$addr['postcode'] ?? null]);

            return [
                'formatted_address' => trim((string) ($body['display_name'] ?? '')) ?: sprintf('%.5f, %.5f', $lat, $lng),
                'area' => $area,
                'city' => $city,
                'state' => $state,
                'pincode' => $pincode,
                'lat' => $lat,
                'lng' => $lng,
                'provider' => 'nominatim',
            ];
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * @param  array<int, mixed>  $components
     * @return array{area: ?string, city: ?string, state: ?string, pincode: ?string}
     */
    private function parseGoogleAddressComponents(array $components): array
    {
        $byType = [];
        foreach ($components as $comp) {
            if (! is_array($comp) || ! is_array($comp['types'] ?? null)) {
                continue;
            }
            $long = isset($comp['long_name']) && is_string($comp['long_name']) ? trim($comp['long_name']) : '';
            if ($long === '') {
                continue;
            }
            foreach ($comp['types'] as $type) {
                if (is_string($type) && ! isset($byType[$type])) {
                    $byType[$type] = $long;
                }
            }
        }

        return [
            'area' => $this->firstNonEmpty([
                $byType['sublocality_level_1'] ?? null,
                $byType['sublocality'] ?? null,
                $byType['neighborhood'] ?? null,
                $byType['sublocality_level_2'] ?? null,
            ]),
            'city' => $this->firstNonEmpty([
                $byType['locality'] ?? null,
                $byType['administrative_area_level_2'] ?? null,
                $byType['postal_town'] ?? null,
                $byType['sublocality_level_1'] ?? null,
            ]),
            'state' => $this->firstNonEmpty([$byType['administrative_area_level_1'] ?? null]),
            'pincode' => $this->firstNonEmpty([$byType['postal_code'] ?? null]),
        ];
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private function encodeNominatimToken(array $payload): string
    {
        $json = (string) json_encode($payload);

        return 'nom:'.rtrim(strtr(base64_encode($json), '+/', '-_'), '=');
    }

    /**
     * @return array<string, mixed>|null
     */
    private function decodeNominatimToken(string $token): ?array
    {
        $raw = substr($token, 4);
        if ($raw === '') {
            return null;
        }
        $padded = strtr($raw, '-_', '+/').str_repeat('=', (4 - (strlen($raw) % 4)) % 4);
        $decodedJson = base64_decode($padded, true);
        if (! is_string($decodedJson) || $decodedJson === '') {
            return null;
        }
        $parsed = json_decode($decodedJson, true);
        if (! is_array($parsed) || ! isset($parsed['lat'], $parsed['lng']) || ! is_numeric($parsed['lat']) || ! is_numeric($parsed['lng'])) {
            return null;
        }

        return $parsed;
    }

    /**
     * @return array{lat: float, lng: float}|null
     */
    private function parseLatLngPair(string $pair): ?array
    {
        $parts = array_map('trim', explode(',', $pair, 2));
        if (count($parts) !== 2 || ! is_numeric($parts[0]) || ! is_numeric($parts[1])) {
            return null;
        }
        $lat = (float) $parts[0];
        $lng = (float) $parts[1];
        if ($lat < -90.0 || $lat > 90.0 || $lng < -180.0 || $lng > 180.0) {
            return null;
        }

        return ['lat' => $lat, 'lng' => $lng];
    }

    /**
     * @param  list<mixed>  $candidates
     */
    private function firstNonEmpty(array $candidates): ?string
    {
        foreach ($candidates as $c) {
            if (is_string($c) && trim($c) !== '') {
                return trim($c);
            }
        }

        return null;
    }

    private function canCallExternalHttp(): bool
    {
        if (! app()->runningUnitTests()) {
            return true;
        }

        return $this->isHttpFaked();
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
