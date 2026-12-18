<?php

declare(strict_types=1);

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Pos\Http\Controllers\KioskAppController;
use App\Modules\Pos\Http\Controllers\KioskPublicController;
use App\Modules\Pos\Http\Controllers\SaleController;
use App\Modules\Pos\Support\TerminalHealthService;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Modules\Tenancy\Services\StoreAvailabilityService;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\OrganizationScope;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Q1 Option B: Shared Retail Hub Kiosk & Idle Promo Slideshow Controller (Images 8 & 9).
 *
 * Manages lobby/directory self-order kiosks shared across an entire retail hub/mall/complex:
 *  - Server address display + 6-digit pairing flow
 *  - Device CRUD (name, location, optional admin PIN, pair/unpair)
 *  - Idle Promo Slideshow (up to 20 images/videos + seconds-per-image setting)
 *  - Live preview of member stores shoppers can choose on shared kiosks
 *  - Public pairing claim endpoint for Flutter/Android Hub Kiosk apps
 */
class OrganizationKioskController
{
    public const MAX_SLIDES = 20;

    public function index(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        return ApiResponse::ok($this->buildPayload($org));
    }

    public function health(Request $request, string $kioskId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $kiosk = DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->where('id', $kioskId)
            ->first();
        if (! $kiosk) {
            return ApiResponse::error('resource.not_found', 'Hub kiosk device not found.', 404);
        }

        $locations = DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->get(['id', 'name', 'type'])
            ->keyBy('id');

        $limit = max(1, min(200, (int) $request->query('limit', 50)));
        $events = TerminalHealthService::historyFor((string) $org->id, (string) $kiosk->id, $limit);

        return ApiResponse::ok([
            'kiosk' => $this->presentKiosk($kiosk, $locations, $events[0]['summary'] ?? null),
            'events' => $events,
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'location_id' => ['nullable', 'uuid'],
            'pin' => ['nullable', 'string', 'regex:/^\d{4}$/'],
        ]);

        $locationId = ! empty($data['location_id']) ? (string) $data['location_id'] : null;
        if ($locationId !== null) {
            $exists = DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->where('id', $locationId)
                ->exists();
            if (! $exists) {
                return ApiResponse::error('validation.failed', 'Selected location does not belong to this organization.', 422);
            }
        }

        $count = DB::table('organization_kiosks')->where('tenant_id', $org->id)->count() + 1;
        $code = 'HK-'.str_pad((string) $count, 2, '0', STR_PAD_LEFT).'-'.strtoupper(Str::random(3));
        $id = (string) Str::uuid7();
        $pin = trim((string) ($data['pin'] ?? ''));

        DB::table('organization_kiosks')->insert([
            'id' => $id,
            'tenant_id' => $org->id,
            'location_id' => $locationId,
            'name' => trim($data['name']),
            'code' => $code,
            'status' => 'unpaired',
            'pin_hash' => $pin !== '' ? Hash::make($pin) : null,
            'has_pin' => $pin !== '',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($pin !== '') {
            TerminalHealthService::recordEvent([
                'tenant_id' => (string) $org->id,
                'store_id' => null,
                'terminal_type' => 'org_kiosk',
                'terminal_id' => $id,
                'event' => 'pin_updated',
                'initiated_by' => 'web',
                'actor_name' => $request->user()?->name,
                'ip_address' => $request->ip(),
                'reason' => 'Initial 4-digit PIN configured',
            ]);
        }

        AuditLog::write($org->id, $request->user()?->id, 'organization.kiosk_created', $id, ['name' => $data['name']]);

        $payload = $this->buildPayload($org);
        $payload['created_id'] = $id;

        return ApiResponse::ok($payload, 201);
    }

    public function update(Request $request, string $kioskId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $existing = DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->where('id', $kioskId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Hub kiosk device not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'location_id' => ['nullable', 'uuid'],
            'pin' => ['nullable', 'string', 'regex:/^\d{4}$/'],
            'clear_pin' => ['sometimes', 'boolean'],
            'unpair' => ['sometimes', 'boolean'],
        ]);

        $actorName = trim((string) ($request->user()?->name ?? '')) ?: 'Web Console';
        $updates = ['updated_at' => now()];
        if (array_key_exists('name', $data)) {
            $updates['name'] = trim((string) $data['name']);
        }
        if (array_key_exists('location_id', $data)) {
            $updates['location_id'] = ! empty($data['location_id']) ? (string) $data['location_id'] : null;
        }
        if (! empty($data['clear_pin'])) {
            $updates['pin_hash'] = null;
            $updates['has_pin'] = false;
        } elseif (! empty($data['pin'])) {
            $updates['pin_hash'] = Hash::make((string) $data['pin']);
            $updates['has_pin'] = true;
        }
        if (! empty($data['unpair'])) {
            $updates['status'] = 'unpaired';
            $updates['paired_at'] = null;
            $updates['device_token_hash'] = null;
            $updates['device_name'] = null;
            $updates['device_fingerprint'] = null;
            $updates['pairing_code'] = null;
            $updates['pairing_expires_at'] = null;
            if (Schema::hasColumn('organization_kiosks', 'disconnected_at')) {
                $updates['disconnected_at'] = now();
                $updates['disconnected_by'] = 'web';
                $updates['disconnected_by_name'] = $actorName;
            }
        }

        DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->where('id', $kioskId)
            ->update($updates);

        if (! empty($data['clear_pin'])) {
            TerminalHealthService::recordEvent([
                'tenant_id' => (string) $org->id,
                'store_id' => null,
                'terminal_type' => 'org_kiosk',
                'terminal_id' => $kioskId,
                'event' => 'pin_cleared',
                'initiated_by' => 'web',
                'actor_name' => $actorName,
                'device_name' => $existing->device_name ?? null,
                'ip_address' => $request->ip(),
            ]);
        } elseif (! empty($data['pin'])) {
            TerminalHealthService::recordEvent([
                'tenant_id' => (string) $org->id,
                'store_id' => null,
                'terminal_type' => 'org_kiosk',
                'terminal_id' => $kioskId,
                'event' => 'pin_updated',
                'initiated_by' => 'web',
                'actor_name' => $actorName,
                'device_name' => $existing->device_name ?? null,
                'ip_address' => $request->ip(),
            ]);
        }

        if (! empty($data['unpair'])) {
            TerminalHealthService::recordEvent([
                'tenant_id' => (string) $org->id,
                'store_id' => null,
                'terminal_type' => 'org_kiosk',
                'terminal_id' => $kioskId,
                'event' => 'unpaired',
                'initiated_by' => 'web',
                'actor_name' => $actorName,
                'device_name' => $existing->device_name ?? null,
                'ip_address' => $request->ip(),
                'reason' => 'Unpaired from Organization Console',
            ]);
        }

        AuditLog::write($org->id, $request->user()?->id, 'organization.kiosk_updated', $kioskId);

        return ApiResponse::ok($this->buildPayload($org));
    }

    public function destroy(Request $request, string $kioskId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $deleted = DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->where('id', $kioskId)
            ->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Hub kiosk device not found.', 404);
        }

        AuditLog::write($org->id, $request->user()?->id, 'organization.kiosk_deleted', $kioskId);

        return ApiResponse::ok($this->buildPayload($org));
    }

    /**
     * POST /api/v1/organization/kiosks/{kiosk}/pair
     * Reversed pairing: Org Admin enters the 6-digit code displayed on the lobby kiosk screen.
     */
    public function pairDeviceByCode(Request $request, string $kioskId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $existing = DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->where('id', $kioskId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Hub kiosk device not found.', 404);
        }

        $data = $request->validate([
            'code' => ['required', 'string', 'max:12'],
        ]);

        $cleanCode = preg_replace('/[^0-9]/', '', (string) $data['code']) ?: '';
        if (strlen($cleanCode) !== 6) {
            return ApiResponse::error('validation.failed', 'Enter the 6-digit code displayed on the kiosk screen.', 422);
        }

        $outcome = app(TenantContext::class)->withoutTenantScope(function () use ($cleanCode, $org, $existing, $request) {
            return DB::transaction(function () use ($cleanCode, $org, $existing, $request) {
                $session = DB::table('organization_kiosk_pairing_sessions')
                    ->where('code', $cleanCode)
                    ->lockForUpdate()
                    ->first();

                if (! $session || $session->status !== 'pending') {
                    return ['error' => 'auth.invalid_pairing_code', 'message' => 'Pairing code not found or already used. Refresh the code on the kiosk screen and try again.', 'status' => 422];
                }

                if ($session->expires_at && Carbon::parse((string) $session->expires_at)->isPast()) {
                    DB::table('organization_kiosk_pairing_sessions')
                        ->where('id', $session->id)
                        ->update(['status' => 'expired', 'updated_at' => now()]);

                    return ['error' => 'auth.pairing_expired', 'message' => 'This pairing code has expired. Tap refresh on the kiosk screen for a new code.', 'status' => 422];
                }

                $rawToken = 'orgksk_'.Str::random(48);
                $deviceName = trim((string) ($session->device_name ?? '')) ?: ('SelfX Hub Kiosk ('.$existing->code.')');
                $fingerprint = trim((string) ($session->device_fingerprint ?? '')) ?: ('hk_'.bin2hex(random_bytes(8)));
                $wasPaired = ! empty($existing->paired_at) && $existing->status === 'connected';

                $kioskUpdate = [
                    'status' => 'connected',
                    'paired_at' => now(),
                    'last_seen_at' => now(),
                    'pairing_code' => null,
                    'pairing_expires_at' => null,
                    'device_name' => $deviceName,
                    'device_fingerprint' => $fingerprint,
                    'device_token_hash' => hash('sha256', $rawToken),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('organization_kiosks', 'app_version') && ! empty($session->app_version)) {
                    $kioskUpdate['app_version'] = (string) $session->app_version;
                }
                if (Schema::hasColumn('organization_kiosks', 'ip_address')) {
                    $kioskUpdate['ip_address'] = $request->ip();
                }
                if (Schema::hasColumn('organization_kiosks', 'disconnected_at')) {
                    $kioskUpdate['disconnected_at'] = null;
                    $kioskUpdate['disconnected_by'] = null;
                    $kioskUpdate['disconnected_by_name'] = null;
                }

                DB::table('organization_kiosks')
                    ->where('tenant_id', $org->id)
                    ->where('id', $existing->id)
                    ->update($kioskUpdate);

                DB::table('organization_kiosk_pairing_sessions')
                    ->where('id', $session->id)
                    ->update([
                        'status' => 'paired',
                        'organization_id' => $org->id,
                        'kiosk_id' => $existing->id,
                        'handoff_token_encrypted' => Crypt::encryptString($rawToken),
                        'claimed_by_user_id' => $request->user()?->id,
                        'claimed_at' => now(),
                        'updated_at' => now(),
                    ]);

                return [
                    'ok' => true,
                    'was_paired' => $wasPaired,
                    'device_name' => $deviceName,
                    'app_version' => $session->app_version ?? null,
                ];
            });
        });

        if (isset($outcome['error'])) {
            return ApiResponse::error($outcome['error'], $outcome['message'], $outcome['status']);
        }

        TerminalHealthService::recordEvent([
            'tenant_id' => (string) $org->id,
            'store_id' => null,
            'terminal_type' => 'org_kiosk',
            'terminal_id' => (string) $existing->id,
            'event' => ! empty($outcome['was_paired']) ? 'repaired' : 'paired',
            'initiated_by' => 'web',
            'actor_name' => $request->user()?->name,
            'device_name' => $outcome['device_name'] ?? null,
            'app_version' => $outcome['app_version'] ?? null,
            'ip_address' => $request->ip(),
            'reason' => 'Paired via Organization Console',
        ]);

        AuditLog::write($org->id, $request->user()?->id, 'organization.kiosk_paired_by_code', $kioskId);

        return ApiResponse::ok($this->buildPayload($org));
    }

    /**
     * POST /api/v1/organization/kiosks/{kiosk}/unpair
     * Revoke the kiosk device token immediately and return device to unpaired state.
     */
    public function unpairDevice(Request $request, string $kioskId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $existing = DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->where('id', $kioskId)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Hub kiosk device not found.', 404);
        }

        $actorName = trim((string) ($request->user()?->name ?? '')) ?: 'Web Console';
        $updates = [
            'status' => 'unpaired',
            'paired_at' => null,
            'device_token_hash' => null,
            'device_name' => null,
            'device_fingerprint' => null,
            'pairing_code' => null,
            'pairing_expires_at' => null,
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('organization_kiosks', 'disconnected_at')) {
            $updates['disconnected_at'] = now();
            $updates['disconnected_by'] = 'web';
            $updates['disconnected_by_name'] = $actorName;
        }

        DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->where('id', $kioskId)
            ->update($updates);

        TerminalHealthService::recordEvent([
            'tenant_id' => (string) $org->id,
            'store_id' => null,
            'terminal_type' => 'org_kiosk',
            'terminal_id' => (string) $existing->id,
            'event' => 'unpaired',
            'initiated_by' => 'web',
            'actor_name' => $actorName,
            'device_name' => $existing->device_name ?? null,
            'ip_address' => $request->ip(),
            'reason' => trim((string) ($request->input('reason') ?? '')) ?: 'Unpaired from Organization Console',
        ]);

        AuditLog::write($org->id, $request->user()?->id, 'organization.kiosk_unpaired', $kioskId);

        return ApiResponse::ok($this->buildPayload($org));
    }

    /**
     * POST /api/v1/organization/kiosks/slides
     * Add an image or video slide to the shared Hub Kiosk idle slideshow (up to 20 max).
     */
    public function addSlide(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $currentCount = DB::table('organization_kiosk_slides')->where('tenant_id', $org->id)->count();
        if ($currentCount >= self::MAX_SLIDES) {
            return ApiResponse::error('validation.failed', 'You can upload up to '.self::MAX_SLIDES.' slideshow items.', 422);
        }

        $data = $request->validate([
            'media_url' => ['required', 'string', 'max:500'],
            'media_type' => ['nullable', 'in:image,video'],
            'title' => ['nullable', 'string', 'max:160'],
            'duration_seconds' => ['nullable', 'integer', 'min:2', 'max:120'],
        ]);

        $maxOrder = (int) DB::table('organization_kiosk_slides')->where('tenant_id', $org->id)->max('sort_order');
        $orgSettings = is_array($org->settings) ? $org->settings : [];
        $defaultDuration = (int) ($orgSettings['hub_kiosk']['seconds_per_image'] ?? 8);
        $id = (string) Str::uuid7();

        DB::table('organization_kiosk_slides')->insert([
            'id' => $id,
            'tenant_id' => $org->id,
            'media_url' => trim($data['media_url']),
            'media_type' => (string) ($data['media_type'] ?? 'image'),
            'title' => isset($data['title']) ? (trim((string) $data['title']) ?: null) : null,
            'duration_seconds' => (int) ($data['duration_seconds'] ?? $defaultDuration),
            'sort_order' => $maxOrder + 1,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->buildPayload($org), 201);
    }

    public function deleteSlide(Request $request, string $slideId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $deleted = DB::table('organization_kiosk_slides')
            ->where('tenant_id', $org->id)
            ->where('id', $slideId)
            ->delete();
        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Slide not found.', 404);
        }

        return ApiResponse::ok($this->buildPayload($org));
    }

    /**
     * PUT /api/v1/organization/kiosks/slideshow
     * Update global idle slideshow settings (seconds_per_image) and optional hub kiosk theme colors.
     */
    public function updateSlideshow(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'seconds_per_image' => ['sometimes', 'required', 'integer', 'min:2', 'max:120'],
            'primary_color' => ['nullable', 'string', 'regex:/^#[0-9a-fA-F]{6}$/'],
            'secondary_color' => ['nullable', 'string', 'regex:/^#[0-9a-fA-F]{6}$/'],
        ]);

        $settings = is_array($org->settings) ? $org->settings : [];
        if (isset($data['seconds_per_image'])) {
            $settings['hub_kiosk']['seconds_per_image'] = (int) $data['seconds_per_image'];
        }
        if (! empty($data['primary_color'])) {
            $settings['hub_kiosk']['primary_color'] = (string) $data['primary_color'];
        }
        if (! empty($data['secondary_color'])) {
            $settings['hub_kiosk']['secondary_color'] = (string) $data['secondary_color'];
        }
        $org->settings = $settings;
        $org->save();

        if (isset($data['seconds_per_image'])) {
            DB::table('organization_kiosk_slides')
                ->where('tenant_id', $org->id)
                ->where('media_type', 'image')
                ->update(['duration_seconds' => (int) $data['seconds_per_image'], 'updated_at' => now()]);
        }

        return ApiResponse::ok($this->buildPayload($org->fresh()));
    }

    /**
     * PUT /api/v1/organization/kiosks/theme
     * Update Organization Hub Kiosk primary & secondary theme colors.
     */
    public function updateTheme(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'primary_color' => ['nullable', 'string', 'regex:/^#[0-9a-fA-F]{6}$/'],
            'secondary_color' => ['nullable', 'string', 'regex:/^#[0-9a-fA-F]{6}$/'],
        ]);

        $settings = is_array($org->settings) ? $org->settings : [];
        if (! empty($data['primary_color'])) {
            $settings['hub_kiosk']['primary_color'] = (string) $data['primary_color'];
        }
        if (! empty($data['secondary_color'])) {
            $settings['hub_kiosk']['secondary_color'] = (string) $data['secondary_color'];
        }
        $org->settings = $settings;
        $org->save();

        return ApiResponse::ok($this->buildPayload($org->fresh()));
    }

    /**
     * POST /api/v1/public/org-kiosk-pairings
     * Kiosk app boots up and requests a fresh 6-digit code to display on screen + a secret poll_token.
     */
    public function requestPairingCode(Request $request): JsonResponse
    {
        $data = $request->validate([
            'device_name' => ['nullable', 'string', 'max:120'],
            'device_fingerprint' => ['nullable', 'string', 'max:120'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        // Purge expired unconsumed sessions lazily so codes remain clean
        DB::table('organization_kiosk_pairing_sessions')
            ->where('expires_at', '<', now()->subHours(1))
            ->delete();

        $code = '';
        for ($attempt = 0; $attempt < 10; $attempt++) {
            $candidate = str_pad((string) random_int(100000, 999999), 6, '0', STR_PAD_LEFT);
            if (! DB::table('organization_kiosk_pairing_sessions')->where('code', $candidate)->exists()) {
                $code = $candidate;
                break;
            }
        }
        if ($code === '') {
            return ApiResponse::error('server.busy', 'Unable to allocate a pairing code right now. Please retry.', 503);
        }

        $pollToken = 'okp_'.bin2hex(random_bytes(24));
        $expiresAt = now()->addMinutes(15);

        DB::table('organization_kiosk_pairing_sessions')->insert([
            'id' => (string) Str::uuid7(),
            'code' => $code,
            'poll_token_hash' => hash('sha256', $pollToken),
            'status' => 'pending',
            'device_name' => trim((string) ($data['device_name'] ?? '')) ?: null,
            'device_fingerprint' => trim((string) ($data['device_fingerprint'] ?? '')) ?: null,
            'app_version' => trim((string) ($data['app_version'] ?? '')) ?: null,
            'expires_at' => $expiresAt,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok([
            'code' => $code,
            'formatted_code' => substr($code, 0, 3).' '.substr($code, 3, 3),
            'poll_token' => $pollToken,
            'expires_at' => $expiresAt->toIso8601String(),
        ], 201);
    }

    /**
     * POST /api/v1/public/org-kiosk-pairings/{code}/poll
     * Kiosk device polls with its secret poll_token until an Org Admin enters the code; token is handed off ONCE and burned.
     */
    public function pollPairing(Request $request, string $code): JsonResponse
    {
        $data = $request->validate([
            'poll_token' => ['required', 'string', 'max:120'],
        ]);

        $cleanCode = preg_replace('/[^0-9]/', '', $code) ?: '';
        if (strlen($cleanCode) !== 6) {
            return ApiResponse::error('validation.failed', 'Invalid pairing code format.', 422);
        }

        return app(TenantContext::class)->withoutTenantScope(function () use ($cleanCode, $data) {
            return DB::transaction(function () use ($cleanCode, $data) {
                $session = DB::table('organization_kiosk_pairing_sessions')
                    ->where('code', $cleanCode)
                    ->lockForUpdate()
                    ->first();

                if (! $session) {
                    return ApiResponse::error('resource.not_found', 'Pairing session not found.', 404);
                }

                $providedHash = hash('sha256', trim((string) $data['poll_token']));
                if (! hash_equals((string) $session->poll_token_hash, $providedHash)) {
                    return ApiResponse::error('auth.invalid_poll_token', 'Invalid or already consumed pairing session token.', 401);
                }

                if ($session->status === 'consumed') {
                    return ApiResponse::error('auth.pairing_consumed', 'Pairing token has already been delivered.', 410);
                }

                if ($session->status === 'pending' && $session->expires_at && Carbon::parse((string) $session->expires_at)->isPast()) {
                    DB::table('organization_kiosk_pairing_sessions')
                        ->where('id', $session->id)
                        ->update(['status' => 'expired', 'updated_at' => now()]);

                    return ApiResponse::error('auth.pairing_expired', 'Pairing code expired. Request a new code.', 410);
                }

                if ($session->status === 'pending') {
                    return ApiResponse::ok([
                        'status' => 'pending',
                        'expires_at' => Carbon::parse((string) $session->expires_at)->toIso8601String(),
                    ]);
                }

                if ($session->status !== 'paired' || ! $session->handoff_token_encrypted || ! $session->organization_id || ! $session->kiosk_id) {
                    return ApiResponse::error('auth.pairing_expired', 'Pairing session is no longer valid.', 410);
                }

                $rawToken = Crypt::decryptString((string) $session->handoff_token_encrypted);

                // Atomically burn the one-time handoff secret so it can never be retrieved twice
                DB::table('organization_kiosk_pairing_sessions')
                    ->where('id', $session->id)
                    ->update([
                        'status' => 'consumed',
                        'handoff_token_encrypted' => null,
                        'poll_token_hash' => 'consumed_'.Str::random(32),
                        'updated_at' => now(),
                    ]);

                $org = Tenant::query()->where('id', $session->organization_id)->where('kind', 'organization')->first();
                $kiosk = DB::table('organization_kiosks')->where('id', $session->kiosk_id)->first();
                if (! $org || ! $kiosk) {
                    return ApiResponse::error('resource.not_found', 'Paired organization or kiosk record not found.', 404);
                }

                $slides = DB::table('organization_kiosk_slides')
                    ->where('tenant_id', $org->id)
                    ->where('is_active', true)
                    ->orderBy('sort_order')
                    ->get(['id', 'media_url', 'media_type', 'title', 'duration_seconds']);

                return ApiResponse::ok([
                    'status' => 'paired',
                    'token' => $rawToken,
                    'kiosk_id' => (string) $kiosk->id,
                    'kiosk_name' => (string) $kiosk->name,
                    'kiosk_code' => (string) $kiosk->code,
                    'organization_id' => (string) $org->id,
                    'organization_name' => (string) $org->name,
                    'organization_slug' => (string) $org->slug,
                    'slides' => $slides,
                ]);
            });
        });
    }

    /**
     * GET /api/v1/org-kiosk/bootstrap
     * Authenticated Hub Kiosk runtime bootstrap (org branding, kiosk details, idle slideshow).
     */
    public function kioskBootstrap(Request $request): JsonResponse
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($request) {
            $ctx = $this->resolveKioskDevice($request);
            if ($ctx instanceof JsonResponse) {
                return $ctx;
            }
            [$kiosk, $org] = $ctx;
            $payload = $this->buildPayload($org);
            $orgSettings = is_array($org->settings) ? $org->settings : [];
            $primaryColor = (string) ($orgSettings['hub_kiosk']['primary_color']
                ?? $orgSettings['branding']['primary_color']
                ?? '#ea580c');
            $secondaryColor = (string) ($orgSettings['hub_kiosk']['secondary_color']
                ?? $orgSettings['branding']['secondary_color']
                ?? '#16a34a');

            return ApiResponse::ok([
                'kiosk' => [
                    'id' => (string) $kiosk->id,
                    'name' => (string) $kiosk->name,
                    'code' => (string) $kiosk->code,
                    'location_id' => $kiosk->location_id ? (string) $kiosk->location_id : null,
                    'has_pin' => (bool) $kiosk->has_pin,
                ],
                'organization' => [
                    'id' => (string) $org->id,
                    'name' => (string) $org->name,
                    'slug' => (string) $org->slug,
                    'logo_url' => $orgSettings['branding']['logo_url'] ?? $orgSettings['logo_url'] ?? null,
                    'primary_color' => $primaryColor,
                    'secondary_color' => $secondaryColor,
                ],
                'theme' => [
                    'primary_color' => $primaryColor,
                    'secondary_color' => $secondaryColor,
                ],
                'slideshow' => $payload['slideshow'],
                'locations' => $payload['locations'],
                'server_time' => now()->toIso8601String(),
            ]);
        });
    }

    /**
     * GET /api/v1/org-kiosk/stores
     * Authenticated Hub Kiosk live listed member stores feed.
     */
    public function kioskStores(Request $request): JsonResponse
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($request) {
            $ctx = $this->resolveKioskDevice($request);
            if ($ctx instanceof JsonResponse) {
                return $ctx;
            }
            [, $org] = $ctx;
            $payload = $this->buildPayload($org);

            return ApiResponse::ok([
                'stores' => $payload['stores_preview'],
                'locations' => $payload['locations'],
            ]);
        });
    }

    /**
     * POST /api/v1/org-kiosk/heartbeat
     */
    public function kioskHeartbeat(Request $request): JsonResponse
    {
        $data = $request->validate([
            'app_version' => ['nullable', 'string', 'max:40'],
            'platform' => ['nullable', 'string', 'max:32'],
            'printer_online' => ['nullable', 'boolean'],
        ]);

        return app(TenantContext::class)->withoutTenantScope(function () use ($request, $data) {
            $ctx = $this->resolveKioskDevice($request);
            if ($ctx instanceof JsonResponse) {
                return $ctx;
            }
            [$kiosk, $org] = $ctx;

            $wasOffline = TerminalHealthService::shouldLogHeartbeatOnline(
                isset($kiosk->last_seen_at) ? (string) $kiosk->last_seen_at : null
            );

            $now = now();
            $updates = [
                'last_seen_at' => $now,
                'updated_at' => $now,
            ];
            if (Schema::hasColumn('organization_kiosks', 'ip_address')) {
                $updates['ip_address'] = $request->ip();
            }
            if (! empty($data['app_version']) && Schema::hasColumn('organization_kiosks', 'app_version')) {
                $updates['app_version'] = trim((string) $data['app_version']);
            }
            if (! empty($data['platform']) && Schema::hasColumn('organization_kiosks', 'platform')) {
                $updates['platform'] = trim((string) $data['platform']);
            }
            if (array_key_exists('printer_online', $data) && $data['printer_online'] !== null && Schema::hasColumn('organization_kiosks', 'printer_online')) {
                $updates['printer_online'] = (bool) $data['printer_online'];
            }

            DB::table('organization_kiosks')
                ->where('id', $kiosk->id)
                ->update($updates);

            if ($wasOffline) {
                TerminalHealthService::recordEvent([
                    'tenant_id' => (string) $org->id,
                    'store_id' => null,
                    'terminal_type' => 'org_kiosk',
                    'terminal_id' => (string) $kiosk->id,
                    'event' => 'heartbeat_online',
                    'initiated_by' => 'app',
                    'device_name' => $kiosk->device_name ?? null,
                    'platform' => $data['platform'] ?? ($kiosk->platform ?? null),
                    'app_version' => $data['app_version'] ?? ($kiosk->app_version ?? null),
                    'ip_address' => $request->ip(),
                ]);
            }

            $updateInfo = KioskAppController::resolveKioskUpdateInfo(
                isset($data['platform']) ? (string) $data['platform'] : (isset($kiosk->platform) ? (string) $kiosk->platform : null),
                isset($data['app_version']) ? (string) $data['app_version'] : (isset($kiosk->app_version) ? (string) $kiosk->app_version : null),
            );

            $tokenAgeDays = ! empty($kiosk->paired_at)
                ? (int) Carbon::parse((string) $kiosk->paired_at)->diffInDays($now)
                : null;

            return ApiResponse::ok([
                'ok' => true,
                'status' => (string) $kiosk->status,
                'health_status' => 'online',
                'last_seen_at' => $now->toIso8601String(),
                'server_time' => $now->toIso8601String(),
                'token_age_days' => $tokenAgeDays,
                'refresh_recommended' => $tokenAgeDays !== null && $tokenAgeDays >= 7,
                'update_available' => $updateInfo['update_available'],
                'latest_version' => $updateInfo['latest_version'],
                'min_version' => $updateInfo['min_version'],
                'force_update' => $updateInfo['force_update'],
                'download_url' => $updateInfo['download_url'],
                'notes' => $updateInfo['notes'],
                'update' => $updateInfo,
                'app_update' => $updateInfo,
            ]);
        });
    }

    /**
     * POST /api/v1/org-kiosk/unpair
     * Device-initiated disconnect for an Organization Hub Kiosk.
     */
    public function unpairFromDevice(Request $request): JsonResponse
    {
        $data = $request->validate([
            'device_name' => ['nullable', 'string', 'max:120'],
            'reason' => ['nullable', 'string', 'max:255'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        return app(TenantContext::class)->withoutTenantScope(function () use ($request, $data) {
            $ctx = $this->resolveKioskDevice($request);
            if ($ctx instanceof JsonResponse) {
                return $ctx;
            }
            [$kiosk, $org] = $ctx;

            $deviceName = trim((string) ($data['device_name'] ?? ''))
                ?: trim((string) ($kiosk->device_name ?? ''))
                ?: 'SelfX Hub Kiosk';
            $now = now();

            $updates = [
                'status' => 'unpaired',
                'paired_at' => null,
                'device_token_hash' => null,
                'device_name' => null,
                'device_fingerprint' => null,
                'pairing_code' => null,
                'pairing_expires_at' => null,
                'updated_at' => $now,
            ];
            if (Schema::hasColumn('organization_kiosks', 'disconnected_at')) {
                $updates['disconnected_at'] = $now;
                $updates['disconnected_by'] = 'app';
                $updates['disconnected_by_name'] = $deviceName;
            }

            DB::table('organization_kiosks')
                ->where('id', $kiosk->id)
                ->update($updates);

            TerminalHealthService::recordEvent([
                'tenant_id' => (string) $org->id,
                'store_id' => null,
                'terminal_type' => 'org_kiosk',
                'terminal_id' => (string) $kiosk->id,
                'event' => 'unpaired',
                'initiated_by' => 'app',
                'actor_name' => $deviceName,
                'device_name' => $deviceName,
                'platform' => $data['platform'] ?? ($kiosk->platform ?? null),
                'app_version' => $data['app_version'] ?? ($kiosk->app_version ?? null),
                'ip_address' => $request->ip(),
                'reason' => trim((string) ($data['reason'] ?? '')) ?: 'Disconnected from Hub Kiosk app',
            ]);

            return ApiResponse::ok([
                'unpaired' => true,
                'kiosk_id' => (string) $kiosk->id,
                'disconnected_by' => 'app',
                'disconnected_by_name' => $deviceName,
                'disconnected_at' => $now->toIso8601String(),
            ]);
        });
    }

    /**
     * POST /api/v1/org-kiosk/verify-pin
     * Accepts PIN via X-Kiosk-Admin-Pin header (preferred), JSON body `pin`, or query fallback.
     * Enforces 5-failed-attempt 15-minute lockout returning HTTP 423 with `retry_after_seconds`.
     */
    public function kioskVerifyPin(Request $request): JsonResponse
    {
        $headerPin = trim((string) ($request->header('X-Kiosk-Admin-Pin') ?? ''));
        if ($headerPin !== '' && ! $request->filled('pin')) {
            $request->merge(['pin' => $headerPin]);
        }

        $data = $request->validate([
            'pin' => ['nullable', 'string', 'regex:/^\d{4}$/'],
        ]);

        return app(TenantContext::class)->withoutTenantScope(function () use ($request, $data) {
            $ctx = $this->resolveKioskDevice($request);
            if ($ctx instanceof JsonResponse) {
                return $ctx;
            }
            [$kiosk] = $ctx;

            if (! $kiosk->has_pin || ! $kiosk->pin_hash) {
                return ApiResponse::ok(['verified' => true, 'pin_configured' => false]);
            }

            $throttleKey = 'org_kiosk_pin:'.$kiosk->id.':'.(string) $request->ip();
            if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
                $seconds = max(1, RateLimiter::availableIn($throttleKey));

                return ApiResponse::error(
                    'auth.locked',
                    "Too many failed PIN attempts. Try again in {$seconds} seconds.",
                    423,
                    ['retry_after_seconds' => $seconds],
                )->header('Retry-After', (string) $seconds);
            }

            $pin = trim((string) ($data['pin'] ?? $request->query('pin') ?? ''));
            if ($pin === '' || ! preg_match('/^\d{4}$/', $pin)) {
                return ApiResponse::error('validation.failed', 'Enter a 4-digit kiosk exit PIN.', 422);
            }

            if (! Hash::check($pin, (string) $kiosk->pin_hash)) {
                RateLimiter::hit($throttleKey, 900);

                return ApiResponse::error('auth.invalid_pin', 'Incorrect kiosk exit PIN.', 422);
            }

            RateLimiter::clear($throttleKey);

            return ApiResponse::ok(['verified' => true, 'pin_configured' => true]);
        });
    }

    /**
     * POST /api/v1/org-kiosk/token/refresh
     * Atomically rotates the Organization Hub Kiosk Bearer token (`orgksk_...`) and revokes the previous token.
     */
    public function kioskRefreshToken(Request $request): JsonResponse
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($request) {
            $ctx = $this->resolveKioskDevice($request);
            if ($ctx instanceof JsonResponse) {
                return $ctx;
            }
            [$kiosk] = $ctx;

            $rotated = DB::transaction(function () use ($kiosk, $request): ?array {
                $locked = DB::table('organization_kiosks')
                    ->where('id', $kiosk->id)
                    ->where('status', 'connected')
                    ->lockForUpdate()
                    ->first();

                if (! $locked) {
                    return null;
                }

                $newToken = 'orgksk_'.bin2hex(random_bytes(28));
                $now = now();
                $expiresAt = $now->copy()->addDays(30);
                $updates = [
                    'device_token_hash' => hash('sha256', $newToken),
                    'last_seen_at' => $now,
                    'updated_at' => $now,
                ];
                if (Schema::hasColumn('organization_kiosks', 'ip_address')) {
                    $updates['ip_address'] = $request->ip();
                }

                DB::table('organization_kiosks')
                    ->where('id', $locked->id)
                    ->update($updates);

                return [
                    'token' => $newToken,
                    'token_type' => 'Bearer',
                    'expires_at' => $expiresAt->toIso8601String(),
                    'kiosk_id' => (string) $locked->id,
                ];
            });

            if ($rotated === null) {
                return ApiResponse::error('auth.unauthenticated', 'Kiosk device is unpaired or token has been revoked.', 401);
            }

            return ApiResponse::ok($rotated);
        });
    }

    /**
     * POST /api/v1/org-kiosk/stores/{store}/coupons/validate
     */
    public function kioskStoreValidateCoupon(Request $request, string $store, KioskPublicController $kioskPublic): JsonResponse
    {
        $resolved = $this->resolveOrgMemberStore($request, $store);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [, , $memberStore] = $resolved;

        $request->merge([
            'branch_id' => (string) $memberStore->id,
            'store_id' => (string) $memberStore->id,
        ]);

        return $kioskPublic->validateCoupon($request);
    }

    /**
     * POST /api/v1/org-kiosk/stores/{store}/cart/quote
     */
    public function kioskStoreQuoteCart(Request $request, string $store, KioskPublicController $kioskPublic): JsonResponse
    {
        $resolved = $this->resolveOrgMemberStore($request, $store);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [, , $memberStore] = $resolved;

        $request->merge([
            'branch_id' => (string) $memberStore->id,
            'store_id' => (string) $memberStore->id,
        ]);

        return $kioskPublic->quoteCart($request);
    }

    /**
     * GET /api/v1/org-kiosk/stores/{store}/bootstrap
     * Authenticated Hub Kiosk store bootstrap (verifies store belongs to an active member tenant of the paired org).
     */
    public function kioskStoreBootstrap(Request $request, string $store, SaleController $saleController): JsonResponse
    {
        $resolved = $this->resolveOrgMemberStore($request, $store);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [, , $memberStore] = $resolved;

        $request->query->set('branch_id', (string) $memberStore->id);
        $request->query->set('store_id', (string) $memberStore->id);

        return $saleController->publicKioskBootstrap($request);
    }

    /**
     * POST /api/v1/org-kiosk/stores/{store}/payment-qr
     */
    public function kioskStorePaymentQr(Request $request, string $store, SaleController $saleController, PaymentGatewayService $gateways): JsonResponse
    {
        $resolved = $this->resolveOrgMemberStore($request, $store);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [, , $memberStore] = $resolved;

        $request->merge([
            'branch_id' => (string) $memberStore->id,
            'store_id' => (string) $memberStore->id,
        ]);

        return $saleController->publicKioskPaymentQr($request, $gateways);
    }

    /**
     * GET /api/v1/org-kiosk/stores/{store}/payment-status
     */
    public function kioskStorePaymentStatus(Request $request, string $store, SaleController $saleController, PaymentGatewayService $gateways): JsonResponse
    {
        $resolved = $this->resolveOrgMemberStore($request, $store);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [, , $memberStore] = $resolved;

        $request->query->set('branch_id', (string) $memberStore->id);
        $request->query->set('store_id', (string) $memberStore->id);

        return $saleController->publicKioskPaymentStatus($request, $gateways);
    }

    /**
     * POST /api/v1/org-kiosk/stores/{store}/orders
     */
    public function kioskStoreOrder(Request $request, string $store, SaleController $saleController): JsonResponse
    {
        $resolved = $this->resolveOrgMemberStore($request, $store);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [, , $memberStore] = $resolved;

        $request->merge([
            'branch_id' => (string) $memberStore->id,
            'store_id' => (string) $memberStore->id,
        ]);

        return $saleController->kioskOrder($request);
    }

    /**
     * Authenticate an Org Hub Kiosk device and verify that `$storeId` belongs to an active member tenant of its org.
     *
     * @return array{0: object, 1: Tenant, 2: Store}|JsonResponse
     */
    private function resolveOrgMemberStore(Request $request, string $storeId): array|JsonResponse
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($request, $storeId) {
            $ctx = $this->resolveKioskDevice($request);
            if ($ctx instanceof JsonResponse) {
                return $ctx;
            }
            [$kiosk, $org] = $ctx;

            $memberStore = OrganizationScope::run($org, function (array $memberIds) use ($storeId): ?Store {
                if ($memberIds === []) {
                    return null;
                }
                $activeMemberIds = Tenant::query()
                    ->whereIn('id', $memberIds)
                    ->where('status', 'active')
                    ->pluck('id')
                    ->map(fn ($id) => (string) $id)
                    ->all();

                if ($activeMemberIds === []) {
                    return null;
                }

                $trimmed = trim($storeId);
                if (Str::isUuid($trimmed)) {
                    $byStoreId = Store::withoutGlobalScope(TenantScope::class)
                        ->where('id', $trimmed)
                        ->whereIn('tenant_id', $activeMemberIds)
                        ->where('status', 'active')
                        ->first();
                    if ($byStoreId) {
                        return $byStoreId;
                    }

                    if (in_array($trimmed, $activeMemberIds, true)) {
                        return Store::withoutGlobalScope(TenantScope::class)
                            ->where('tenant_id', $trimmed)
                            ->where('status', 'active')
                            ->orderByDesc('is_default')
                            ->first();
                    }
                }

                $lower = strtolower($trimmed);
                $byStoreSlugOrCode = Store::withoutGlobalScope(TenantScope::class)
                    ->whereIn('tenant_id', $activeMemberIds)
                    ->where('status', 'active')
                    ->where(function ($q) use ($lower): void {
                        $q->whereRaw('LOWER(code) = ?', [$lower]);
                        if (Schema::hasColumn('stores', 'public_slug')) {
                            $q->orWhereRaw('LOWER(public_slug) = ?', [$lower]);
                        }
                    })
                    ->first();
                if ($byStoreSlugOrCode) {
                    return $byStoreSlugOrCode;
                }

                $memberTenantBySlug = Tenant::query()
                    ->whereIn('id', $activeMemberIds)
                    ->whereRaw('LOWER(slug) = ?', [$lower])
                    ->first();
                if ($memberTenantBySlug) {
                    return Store::withoutGlobalScope(TenantScope::class)
                        ->where('tenant_id', $memberTenantBySlug->id)
                        ->where('status', 'active')
                        ->orderByDesc('is_default')
                        ->first();
                }

                return null;
            });

            if (! $memberStore) {
                return ApiResponse::error('resource.not_found', 'Store not found in this organization hub.', 404);
            }

            return [$kiosk, $org, $memberStore];
        });
    }

    /**
     * @return array{0: object, 1: Tenant}|JsonResponse
     */
    private function resolveKioskDevice(Request $request): array|JsonResponse
    {
        $raw = trim((string) ($request->bearerToken() ?: $request->header('X-Org-Kiosk-Token', '')));
        if ($raw === '' || ! str_starts_with($raw, 'orgksk_')) {
            return ApiResponse::error('auth.unauthenticated', 'Valid Hub Kiosk device token required.', 401);
        }

        $kiosk = DB::table('organization_kiosks')
            ->where('device_token_hash', hash('sha256', $raw))
            ->where('status', 'connected')
            ->first();

        if (! $kiosk) {
            return ApiResponse::error('auth.unauthenticated', 'Kiosk device is unpaired or token has been revoked.', 401);
        }

        $org = Tenant::query()->where('id', $kiosk->tenant_id)->where('kind', 'organization')->first();
        if (! $org || $org->status !== 'active') {
            return ApiResponse::error('auth.forbidden', 'Organization is inactive.', 403);
        }

        return [$kiosk, $org];
    }

    /**
     * @return array<string, mixed>
     */
    private function buildPayload(Tenant $org): array
    {
        $settings = is_array($org->settings) ? $org->settings : [];
        $secondsPerImage = (int) ($settings['hub_kiosk']['seconds_per_image'] ?? 8);
        $primaryColor = (string) ($settings['hub_kiosk']['primary_color']
            ?? $settings['branding']['primary_color']
            ?? '#ea580c');
        $secondaryColor = (string) ($settings['hub_kiosk']['secondary_color']
            ?? $settings['branding']['secondary_color']
            ?? '#16a34a');
        $visibilityMap = is_array($settings['storefront']['store_visibility'] ?? null)
            ? $settings['storefront']['store_visibility']
            : [];
        $placements = is_array($settings['member_placements'] ?? null) ? $settings['member_placements'] : [];

        $locations = DB::table('organization_locations')
            ->where('tenant_id', $org->id)
            ->orderBy('sort_order')
            ->get(['id', 'name', 'type'])
            ->keyBy('id');

        $rawDevices = DB::table('organization_kiosks')
            ->where('tenant_id', $org->id)
            ->orderByDesc('created_at')
            ->get();

        $lastEventMap = TerminalHealthService::lastEventSummariesFor(
            (string) $org->id,
            $rawDevices->pluck('id')->map(fn ($id) => (string) $id)->all()
        );

        $devices = $rawDevices->map(fn ($k) => $this->presentKiosk($k, $locations, $lastEventMap[(string) $k->id] ?? null))->values();

        $slides = DB::table('organization_kiosk_slides')
            ->where('tenant_id', $org->id)
            ->orderBy('sort_order')
            ->orderBy('created_at')
            ->get()
            ->map(fn ($s) => [
                'id' => (string) $s->id,
                'media_url' => (string) $s->media_url,
                'media_type' => (string) $s->media_type,
                'title' => $s->title,
                'duration_seconds' => (int) $s->duration_seconds,
                'sort_order' => (int) $s->sort_order,
                'is_active' => (bool) $s->is_active,
            ])->values();

        // Build live member store preview using real StoreAvailabilityService
        $availabilityService = app(StoreAvailabilityService::class);
        $storesPreview = OrganizationScope::run($org, function (array $memberIds) use ($visibilityMap, $placements, $availabilityService) {
            if (empty($memberIds)) {
                return collect();
            }
            $members = Tenant::query()
                ->whereIn('id', $memberIds)
                ->where('status', 'active')
                ->orderBy('name')
                ->get();
            $storesByTenant = Store::withoutGlobalScope(TenantScope::class)
                ->whereIn('tenant_id', $memberIds)
                ->where('status', 'active')
                ->where(function ($q) {
                    $q->whereNull('location_role')
                        ->orWhereNotIn('location_role', ['warehouse', 'dark_store']);
                })
                ->get()
                ->groupBy('tenant_id');

            return $members->filter(function (Tenant $m) use ($visibilityMap) {
                return ! array_key_exists($m->id, $visibilityMap) || (bool) $visibilityMap[$m->id];
            })->map(function (Tenant $m) use ($storesByTenant, $placements, $availabilityService) {
                $tStores = $storesByTenant->get($m->id, collect());
                $defaultStore = $tStores->firstWhere('is_default', true) ?? $tStores->first();
                $avail = $defaultStore ? $availabilityService->evaluate($defaultStore) : ['open_now' => true];
                $stSettings = is_array($defaultStore?->settings) ? $defaultStore->settings : [];
                $mtSettings = is_array($m->settings) ? $m->settings : [];
                $pl = is_array($placements[$m->id] ?? null) ? $placements[$m->id] : [];
                $areaLabel = trim((string) ($pl['venue_area'] ?? '')) ?: trim((string) ($defaultStore?->city ?? '')) ?: 'Main';
                $logo = $stSettings['online_store']['branding']['logoUrl']
                    ?? $stSettings['online_store']['theme']['logoUrl']
                    ?? $mtSettings['logo_url']
                    ?? null;

                return [
                    'id' => (string) $m->id,
                    'tenant_id' => (string) $m->id,
                    'store_id' => $defaultStore ? (string) $defaultStore->id : null,
                    'store_slug' => $defaultStore ? (string) ($defaultStore->public_slug ?: $defaultStore->code) : (string) $m->slug,
                    'name' => (string) $m->name,
                    'slug' => (string) $m->slug,
                    'area_label' => $areaLabel,
                    'logo_url' => $logo,
                    'open_now' => (bool) ($avail['open_now'] ?? true),
                    'next_open_label' => $avail['next_open_label'] ?? null,
                ];
            })->values();
        });

        $pairedCount = $devices->where('paired', true)->count();
        $openNowCount = $storesPreview->where('open_now', true)->count();
        $primaryDomain = (string) config('brand.primary_domain', 'retail.sirixo.com');

        return [
            'server_address' => 'https://'.$primaryDomain,
            'stats' => [
                'devices' => $devices->count(),
                'paired' => $pairedCount,
                'stores_on_kiosk' => $storesPreview->count(),
                'open_now' => $openNowCount,
            ],
            'devices' => $devices,
            'theme' => [
                'primary_color' => $primaryColor,
                'secondary_color' => $secondaryColor,
            ],
            'slideshow' => [
                'seconds_per_image' => $secondsPerImage,
                'max_slides' => self::MAX_SLIDES,
                'primary_color' => $primaryColor,
                'secondary_color' => $secondaryColor,
                'slides' => $slides,
            ],
            'locations' => $locations->values()->map(fn ($l) => [
                'id' => (string) $l->id,
                'name' => (string) $l->name,
                'type' => (string) $l->type,
            ])->values(),
            'stores_preview' => $storesPreview,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function presentKiosk(object $k, $locations = null, ?string $lastEventSummary = null): array
    {
        $loc = ($k->location_id && $locations) ? $locations->get($k->location_id) : null;
        $codeActive = $k->pairing_code && $k->pairing_expires_at && Carbon::parse((string) $k->pairing_expires_at)->isFuture();
        $isPaired = $k->paired_at !== null && $k->status === 'connected';
        $pairedAt = isset($k->paired_at) && $k->paired_at !== null ? (string) $k->paired_at : null;
        $lastSeenAt = isset($k->last_seen_at) && $k->last_seen_at !== null ? (string) $k->last_seen_at : null;
        $healthStatus = TerminalHealthService::computeHealthStatus($isPaired, $pairedAt, $lastSeenAt);

        return [
            'id' => (string) $k->id,
            'name' => (string) $k->name,
            'code' => (string) $k->code,
            'status' => (string) $k->status,
            'location_id' => $k->location_id ? (string) $k->location_id : null,
            'location_name' => $loc?->name,
            'has_pin' => (bool) $k->has_pin,
            'paired' => $isPaired,
            'is_paired' => $isPaired,
            'health_status' => $healthStatus,
            'paired_at' => $pairedAt,
            'last_seen_at' => $lastSeenAt,
            'disconnected_at' => $k->disconnected_at ?? null,
            'disconnected_by' => $k->disconnected_by ?? null,
            'disconnected_by_name' => $k->disconnected_by_name ?? null,
            'app_version' => $k->app_version ?? null,
            'platform' => $k->platform ?? null,
            'ip_address' => $k->ip_address ?? null,
            'printer_online' => isset($k->printer_online) ? (bool) $k->printer_online : null,
            'last_event_summary' => $lastEventSummary ?? TerminalHealthService::fallbackEventSummary($k, $isPaired),
            'device_name' => $k->device_name,
            'pairing_code' => $codeActive ? (string) $k->pairing_code : null,
            'pairing_expires_at' => $codeActive ? $k->pairing_expires_at : null,
        ];
    }

    private function resolveOrg(Request $request): Tenant|JsonResponse
    {
        $tenantId = (string) ($request->attributes->get('token_tenant_id')
            ?? ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?? app(TenantContext::class)->id()
            ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active organization found.', 401);
        }
        $org = Tenant::query()->find($tenantId);
        if (! $org || $org->kind !== 'organization') {
            return ApiResponse::error('auth.forbidden', 'This endpoint is only available inside an organization workspace.', 403);
        }

        return $org;
    }
}
