<?php

declare(strict_types=1);

namespace App\Modules\Fleet\Http\Controllers;

use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Services\FleetTelemetryProcessor;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Str;

/**
 * Unauthenticated machine-to-machine Hardware GPS Telematics Ingestion Endpoints.
 *
 * Security:
 *  - Per-device Bearer token (`Authorization: Bearer sxf_gps_...` or `?token=sxf_gps_...`) + IMEI verification, OR
 *  - HMAC-SHA256 signature (`X-SelfX-Tenant` + `X-SelfX-Timestamp` + `X-SelfX-Signature` = HMAC_SHA256("{ts}.{body}", secret))
 *    with strict ±5 minute replay protection.
 *  - Auto-detects unpaired IMEIs on valid tenant HMAC requests (`fleet_unpaired_imei:{tenantId}:{imei}`, 15 min TTL)
 *    for 1-click pairing in the Fleet Console.
 */
class FleetTelematicsIngestController
{
    private const REPLAY_WINDOW_SECONDS = 300;

    private const UNPAIRED_TTL_SECONDS = 900; // 15 minutes

    public function __construct(
        private readonly FleetTelemetryProcessor $processor,
        private readonly TenantContext $tenantContext,
    ) {}

    /**
     * POST /api/v1/telematics/ingest/traccar
     */
    public function ingestTraccar(Request $request): JsonResponse
    {
        $request->validate([
            'position' => ['sometimes', 'array'],
            'device' => ['sometimes', 'array'],
            'imei' => ['sometimes', 'nullable', 'string', 'max:32'],
            'uniqueId' => ['sometimes', 'nullable', 'string', 'max:32'],
            'lat' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'latitude' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'lng' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'longitude' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'speed' => ['sometimes', 'nullable', 'numeric'],
            'course' => ['sometimes', 'nullable', 'numeric'],
            'attributes' => ['sometimes', 'nullable', 'array'],
        ]);

        $payload = $request->all();
        $position = is_array($payload['position'] ?? null) ? $payload['position'] : $payload;
        $deviceObj = is_array($payload['device'] ?? null) ? $payload['device'] : [];
        $attrs = is_array($position['attributes'] ?? null)
            ? $position['attributes']
            : (is_array($payload['attributes'] ?? null) ? $payload['attributes'] : []);

        $imei = trim((string) (
            $deviceObj['uniqueId']
            ?? $payload['uniqueId']
            ?? $payload['imei']
            ?? $position['uniqueId']
            ?? $position['imei']
            ?? ''
        ));

        // Traccar sends speed in knots (1 knot = 1.852 km/h) when position object is present
        $speedKmh = null;
        if (isset($position['speed_kmh']) && is_numeric($position['speed_kmh'])) {
            $speedKmh = (float) $position['speed_kmh'];
        } elseif (isset($position['speed']) && is_numeric($position['speed'])) {
            $isTraccarWrapped = is_array($payload['position'] ?? null);
            $speedKmh = $isTraccarWrapped
                ? round(((float) $position['speed']) * 1.852, 2)
                : (float) $position['speed'];
        }

        $odometerKm = null;
        if (isset($attrs['totalDistance']) && is_numeric($attrs['totalDistance'])) {
            $odometerKm = round(((float) $attrs['totalDistance']) / 1000.0, 2);
        } elseif (isset($attrs['odometer']) && is_numeric($attrs['odometer'])) {
            $rawOdo = (float) $attrs['odometer'];
            $odometerKm = $rawOdo > 100000 ? round($rawOdo / 1000.0, 2) : round($rawOdo, 2);
        }

        $ping = [
            'lat' => $position['latitude'] ?? $position['lat'] ?? null,
            'lng' => $position['longitude'] ?? $position['lng'] ?? $position['lon'] ?? null,
            'speed_kmh' => $speedKmh,
            'heading_deg' => $position['course'] ?? $position['heading'] ?? $position['bearing'] ?? null,
            'accuracy_m' => $position['accuracy'] ?? null,
            'ignition_on' => array_key_exists('ignition', $attrs) ? (bool) $attrs['ignition'] : null,
            'temp_c' => $attrs['temp1'] ?? $attrs['temperature'] ?? $attrs['temp_c'] ?? null,
            'door_open' => array_key_exists('door', $attrs) ? (bool) $attrs['door'] : (array_key_exists('door_open', $attrs) ? (bool) $attrs['door_open'] : null),
            'fuel_level_pct' => $attrs['fuel'] ?? $attrs['fuel_level_pct'] ?? null,
            'odometer_km' => $odometerKm,
            'battery_v' => $attrs['battery'] ?? $attrs['battery_v'] ?? null,
            'ext_power_v' => $attrs['power'] ?? $attrs['ext_power_v'] ?? null,
            'satellites' => $attrs['sat'] ?? $attrs['satellites'] ?? null,
            'gsm_signal_pct' => $attrs['rssi'] ?? $attrs['gsm_signal_pct'] ?? null,
            'event_code' => $attrs['alarm'] ?? ($payload['event']['type'] ?? ($payload['event_code'] ?? null)),
            'recorded_at' => $this->parseTimestamp($position['fixTime'] ?? $position['deviceTime'] ?? $payload['timestamp'] ?? null),
            'attributes' => $attrs,
            'raw_payload' => $payload,
        ];

        return $this->authenticateAndIngest($request, 'traccar', $imei, $ping);
    }

    /**
     * GET|POST /api/v1/telematics/ingest/osmand
     */
    public function ingestOsmand(Request $request): JsonResponse
    {
        if ($request->isMethod('post')) {
            $request->validate([
                'id' => ['sometimes', 'nullable', 'string', 'max:32'],
                'imei' => ['sometimes', 'nullable', 'string', 'max:32'],
                'lat' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
                'lon' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
                'lng' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
                'speed' => ['sometimes', 'nullable', 'numeric'],
                'bearing' => ['sometimes', 'nullable', 'numeric'],
                'heading' => ['sometimes', 'nullable', 'numeric'],
                'batt' => ['sometimes', 'nullable', 'numeric'],
                'timestamp' => ['sometimes', 'nullable'],
            ]);
        }

        $input = array_merge($request->query(), $request->post());
        $imei = trim((string) ($input['id'] ?? $input['imei'] ?? $input['deviceid'] ?? ''));

        $ping = [
            'lat' => $input['lat'] ?? $input['latitude'] ?? null,
            'lng' => $input['lon'] ?? $input['lng'] ?? $input['longitude'] ?? null,
            'speed_kmh' => isset($input['speed_kmh']) && is_numeric($input['speed_kmh'])
                ? (float) $input['speed_kmh']
                : (isset($input['speed']) && is_numeric($input['speed']) ? (float) $input['speed'] : null),
            'heading_deg' => $input['bearing'] ?? $input['heading'] ?? $input['course'] ?? null,
            'accuracy_m' => $input['accuracy'] ?? $input['hdop'] ?? null,
            'ignition_on' => array_key_exists('ignition', $input) ? filter_var($input['ignition'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) : null,
            'temp_c' => $input['temp'] ?? $input['temp_c'] ?? null,
            'door_open' => array_key_exists('door', $input) ? filter_var($input['door'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE) : null,
            'battery_v' => $input['battery_v'] ?? $input['batt'] ?? null,
            'ext_power_v' => $input['ext_power_v'] ?? $input['power'] ?? null,
            'satellites' => $input['sat'] ?? $input['satellites'] ?? null,
            'gsm_signal_pct' => $input['gsm'] ?? $input['gsm_signal_pct'] ?? null,
            'event_code' => $input['alarm'] ?? $input['event'] ?? null,
            'recorded_at' => $this->parseTimestamp($input['timestamp'] ?? $input['time'] ?? null),
            'attributes' => array_diff_key($input, array_flip(['token'])),
            'raw_payload' => array_diff_key($input, array_flip(['token'])),
        ];

        return $this->authenticateAndIngest($request, 'osmand', $imei, $ping);
    }

    /**
     * POST /api/v1/telematics/ingest/webhook/{provider}
     */
    public function ingestWebhook(Request $request, string $provider): JsonResponse
    {
        $cleanProvider = strtolower(trim($provider));
        if (! in_array($cleanProvider, FleetGpsDevice::PROVIDERS, true)) {
            return ApiResponse::error('telematics.unsupported_provider', "Unsupported telematics provider '{$cleanProvider}'.", 422);
        }

        $request->validate([
            'imei' => ['sometimes', 'nullable', 'string', 'max:32'],
            'device_id' => ['sometimes', 'nullable', 'string', 'max:64'],
            'lat' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'latitude' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'lng' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'longitude' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'speed_kmh' => ['sometimes', 'nullable', 'numeric'],
            'speed' => ['sometimes', 'nullable', 'numeric'],
            'heading_deg' => ['sometimes', 'nullable', 'numeric'],
            'heading' => ['sometimes', 'nullable', 'numeric'],
            'ignition_on' => ['sometimes', 'nullable', 'boolean'],
            'temp_c' => ['sometimes', 'nullable', 'numeric'],
            'door_open' => ['sometimes', 'nullable', 'boolean'],
            'fuel_level_pct' => ['sometimes', 'nullable', 'numeric'],
            'odometer_km' => ['sometimes', 'nullable', 'numeric'],
            'battery_v' => ['sometimes', 'nullable', 'numeric'],
            'ext_power_v' => ['sometimes', 'nullable', 'numeric'],
            'satellites' => ['sometimes', 'nullable', 'integer'],
            'gsm_signal_pct' => ['sometimes', 'nullable', 'integer'],
            'event_code' => ['sometimes', 'nullable', 'string', 'max:48'],
            'recorded_at' => ['sometimes', 'nullable'],
        ]);

        $payload = $request->all();
        $imei = trim((string) (
            $payload['imei']
            ?? $payload['uniqueId']
            ?? $payload['device_imei']
            ?? $payload['device_id']
            ?? ''
        ));

        $ping = [
            'lat' => $payload['lat'] ?? $payload['latitude'] ?? null,
            'lng' => $payload['lng'] ?? $payload['longitude'] ?? $payload['lon'] ?? null,
            'speed_kmh' => $payload['speed_kmh'] ?? $payload['speed'] ?? null,
            'heading_deg' => $payload['heading_deg'] ?? $payload['heading'] ?? $payload['course'] ?? null,
            'accuracy_m' => $payload['accuracy_m'] ?? $payload['accuracy'] ?? null,
            'ignition_on' => array_key_exists('ignition_on', $payload) ? $payload['ignition_on'] : ($payload['ignition'] ?? null),
            'temp_c' => $payload['temp_c'] ?? $payload['temperature_c'] ?? $payload['temperature'] ?? null,
            'door_open' => array_key_exists('door_open', $payload) ? $payload['door_open'] : ($payload['door'] ?? null),
            'fuel_level_pct' => $payload['fuel_level_pct'] ?? $payload['fuel_pct'] ?? null,
            'odometer_km' => $payload['odometer_km'] ?? $payload['odometer'] ?? null,
            'battery_v' => $payload['battery_v'] ?? null,
            'ext_power_v' => $payload['ext_power_v'] ?? null,
            'satellites' => $payload['satellites'] ?? null,
            'gsm_signal_pct' => $payload['gsm_signal_pct'] ?? null,
            'event_code' => $payload['event_code'] ?? $payload['alarm'] ?? null,
            'firmware_version' => $payload['firmware_version'] ?? null,
            'recorded_at' => $this->parseTimestamp($payload['recorded_at'] ?? $payload['timestamp'] ?? null),
            'attributes' => is_array($payload['attributes'] ?? null) ? $payload['attributes'] : null,
            'raw_payload' => $payload,
        ];

        return $this->authenticateAndIngest($request, $cleanProvider, $imei, $ping);
    }

    /**
     * Authenticate via per-device Bearer token OR HMAC-SHA256 (±5m replay guard) and process telemetry.
     *
     * @param  array<string, mixed>  $ping
     */
    private function authenticateAndIngest(Request $request, string $provider, string $imei, array $ping): JsonResponse
    {
        $bearer = $this->extractDeviceToken($request);
        $sigHeader = trim((string) ($request->header('X-SelfX-Signature') ?? $request->header('X-Telematics-Signature') ?? ''));
        $tsHeader = trim((string) ($request->header('X-SelfX-Timestamp') ?? $request->header('X-Telematics-Timestamp') ?? ''));
        $tenantHeader = trim((string) ($request->header('X-SelfX-Tenant') ?? $request->header('X-Tenant-Id') ?? ''));

        // Mode 1: Per-device Bearer token (`sxf_gps_...`)
        if ($bearer !== '') {
            $tokenHash = hash('sha256', $bearer);
            $device = $this->tenantContext->withoutTenantScope(static function () use ($tokenHash): ?FleetGpsDevice {
                return FleetGpsDevice::query()
                    ->where('ingest_token_hash', $tokenHash)
                    ->where('status', '!=', 'disabled')
                    ->first();
            });

            if (! $device) {
                return ApiResponse::error('telematics.unauthorized', 'Invalid or disabled GPS device token.', 401);
            }

            // B-HIGH-32: Strictly enforce configured device auth_mode (fail-closed)
            $deviceAuthMode = strtolower(trim((string) ($device->auth_mode ?: 'device_token')));
            if ($deviceAuthMode !== 'device_token') {
                return ApiResponse::error(
                    'telematics.auth_mode_mismatch',
                    "This GPS device is configured for '{$deviceAuthMode}' authentication and rejects device token requests.",
                    401,
                );
            }

            // IMEI whitelist check when payload provides an IMEI
            if ($imei !== '' && strcasecmp($imei, (string) $device->imei) !== 0) {
                return ApiResponse::error('telematics.imei_mismatch', 'Device IMEI does not match the presented device token.', 403);
            }

            $res = $this->tenantContext->actingAsTenant((string) $device->tenant_id, function () use ($device, $ping, $request): array {
                return $this->processor->processHardwarePing($device, $ping, $request->ip());
            });

            return ApiResponse::ok($res);
        }

        // Mode 2: HMAC-SHA256 with ±5m replay guard
        if ($sigHeader !== '') {
            if ($tsHeader === '' || ! ctype_digit($tsHeader)) {
                return ApiResponse::error('telematics.invalid_timestamp', 'Missing or malformed X-SelfX-Timestamp header.', 401);
            }
            $tsInt = (int) $tsHeader;
            if (abs(time() - $tsInt) > self::REPLAY_WINDOW_SECONDS) {
                return ApiResponse::error('telematics.replay_rejected', 'Telematics HMAC timestamp outside ±5 minute replay window.', 401);
            }

            $rawBody = (string) $request->getContent();
            $signedBase = "{$tsHeader}.{$rawBody}";

            // Resolve registered device by IMEI (scoped to tenant header when supplied)
            $device = null;
            if ($imei !== '') {
                $device = $this->tenantContext->withoutTenantScope(static function () use ($imei, $tenantHeader): ?FleetGpsDevice {
                    $q = FleetGpsDevice::query()
                        ->where('imei', $imei)
                        ->where('status', '!=', 'disabled');
                    if ($tenantHeader !== '' && Str::isUuid($tenantHeader)) {
                        $q->where('tenant_id', $tenantHeader);
                    }

                    return $q->first();
                });
            }

            // B-HIGH-32: When IMEI belongs to a registered device, enforce its configured auth_mode strictly (fail-closed)
            if ($device) {
                $deviceAuthMode = strtolower(trim((string) ($device->auth_mode ?: 'device_token')));

                if ($deviceAuthMode === 'hmac_sha256') {
                    if (empty($device->webhook_secret_encrypted)) {
                        return ApiResponse::error('telematics.invalid_signature', 'Device HMAC secret is not configured.', 401);
                    }
                    try {
                        $deviceSecret = Crypt::decryptString((string) $device->webhook_secret_encrypted);
                    } catch (\Throwable) {
                        return ApiResponse::error('telematics.invalid_signature', 'Unable to verify device HMAC secret.', 401);
                    }
                    if (! $this->verifyHmac($sigHeader, $signedBase, $deviceSecret)) {
                        return ApiResponse::error('telematics.invalid_signature', 'Invalid HMAC-SHA256 telematics signature.', 401);
                    }

                    $res = $this->tenantContext->actingAsTenant((string) $device->tenant_id, function () use ($device, $ping, $request): array {
                        return $this->processor->processHardwarePing($device, $ping, $request->ip());
                    });

                    return ApiResponse::ok($res);
                }

                if ($deviceAuthMode === 'tenant_webhook_imei') {
                    if ($tenantHeader === '' || ! Str::isUuid($tenantHeader) || (string) $device->tenant_id !== $tenantHeader) {
                        return ApiResponse::error('telematics.invalid_signature', 'Valid X-SelfX-Tenant header is required for tenant webhook authentication.', 401);
                    }
                    $tenantSecret = $this->resolveTenantWebhookSecret($tenantHeader);
                    if ($tenantSecret === null || ! $this->verifyHmac($sigHeader, $signedBase, $tenantSecret)) {
                        return ApiResponse::error('telematics.invalid_signature', 'Invalid HMAC-SHA256 telematics signature.', 401);
                    }

                    $res = $this->tenantContext->actingAsTenant($tenantHeader, function () use ($device, $ping, $request): array {
                        return $this->processor->processHardwarePing($device, $ping, $request->ip());
                    });

                    return ApiResponse::ok($res);
                }

                return ApiResponse::error(
                    'telematics.auth_mode_mismatch',
                    "This GPS device is configured for '{$deviceAuthMode}' authentication and rejects HMAC requests.",
                    401,
                );
            }

            // Unpaired device path: Tenant-level HMAC webhook secret enables auto-detection of unpaired IMEIs
            if ($tenantHeader !== '' && Str::isUuid($tenantHeader)) {
                $tenantSecret = $this->resolveTenantWebhookSecret($tenantHeader);
                if ($tenantSecret !== null && $this->verifyHmac($sigHeader, $signedBase, $tenantSecret)) {
                    if ($imei === '') {
                        return ApiResponse::error('telematics.missing_imei', 'IMEI is required for tenant-level telematics ingestion.', 422);
                    }

                    // Auto-detect unpaired IMEI for 1-click pairing in Fleet Console (15 min TTL)
                    $this->cacheUnpairedImei($tenantHeader, $imei, $provider, $ping, $request->ip());

                    return ApiResponse::ok([
                        'accepted' => false,
                        'status' => 'unpaired_detected',
                        'imei' => $imei,
                        'provider' => $provider,
                        'message' => 'Unpaired GPS tracker detected and cached for 1-click pairing in Fleet Console.',
                    ], 202);
                }
            }

            return ApiResponse::error('telematics.invalid_signature', 'Invalid HMAC-SHA256 telematics signature.', 401);
        }

        return ApiResponse::error('telematics.unauthorized', 'Missing GPS device Bearer token or HMAC-SHA256 signature.', 401);
    }

    private function extractDeviceToken(Request $request): string
    {
        $headerToken = trim((string) $request->header('X-Device-Token', ''));
        if ($headerToken !== '') {
            return $headerToken;
        }

        $queryToken = trim((string) $request->query('token', ''));
        if ($queryToken !== '') {
            return $queryToken;
        }

        $auth = trim((string) $request->header('Authorization', ''));
        if (str_starts_with(strtolower($auth), 'bearer ')) {
            return trim(substr($auth, 7));
        }

        return '';
    }

    private function verifyHmac(string $presented, string $payload, string $secret): bool
    {
        $clean = trim($presented);
        if (str_starts_with(strtolower($clean), 'sha256=')) {
            $clean = substr($clean, 7);
        }
        $expected = hash_hmac('sha256', $payload, $secret);

        return hash_equals($expected, strtolower($clean));
    }

    private function resolveTenantWebhookSecret(string $tenantId): ?string
    {
        return $this->tenantContext->withoutTenantScope(static function () use ($tenantId): ?string {
            $settings = TenantSettings::forTenant($tenantId);
            $raw = $settings['telematics_webhook_secret'] ?? null;
            if (! is_string($raw) || trim($raw) === '') {
                return null;
            }
            $raw = trim($raw);
            if (str_starts_with($raw, 'enc:')) {
                try {
                    return Crypt::decryptString(substr($raw, 4));
                } catch (\Throwable) {
                    return null;
                }
            }

            return $raw;
        });
    }

    /**
     * @param  array<string, mixed>  $ping
     */
    private function cacheUnpairedImei(string $tenantId, string $imei, string $provider, array $ping, ?string $ip): void
    {
        $entry = [
            'imei' => $imei,
            'provider' => $provider,
            'lat' => isset($ping['lat']) && is_numeric($ping['lat']) ? (float) $ping['lat'] : null,
            'lng' => isset($ping['lng']) && is_numeric($ping['lng']) ? (float) $ping['lng'] : null,
            'speed_kmh' => isset($ping['speed_kmh']) && is_numeric($ping['speed_kmh']) ? (float) $ping['speed_kmh'] : null,
            'last_ip' => $ip,
            'detected_at' => now()->toIso8601String(),
        ];

        Cache::put("fleet_unpaired_imei:{$tenantId}:{$imei}", $entry, self::UNPAIRED_TTL_SECONDS);

        $indexKey = "fleet_unpaired_imeis:{$tenantId}";
        $list = Cache::get($indexKey, []);
        if (! is_array($list)) {
            $list = [];
        }
        if (! in_array($imei, $list, true)) {
            $list[] = $imei;
        }
        Cache::put($indexKey, array_values(array_slice($list, -50)), self::UNPAIRED_TTL_SECONDS);
    }

    private function parseTimestamp(mixed $raw): Carbon
    {
        if ($raw === null || $raw === '') {
            return now();
        }
        if (is_numeric($raw)) {
            $num = (float) $raw;
            if ($num > 1000000000000) {
                return Carbon::createFromTimestamp((int) round($num / 1000));
            }
            if ($num > 1000000000) {
                return Carbon::createFromTimestamp((int) round($num));
            }
        }
        try {
            return Carbon::parse((string) $raw);
        } catch (\Throwable) {
            return now();
        }
    }
}
