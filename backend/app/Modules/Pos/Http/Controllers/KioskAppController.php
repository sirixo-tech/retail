<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Inventory\Actions\ReserveStock;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Platform\Http\Controllers\PlatformAppController;
use App\Modules\Pos\Models\TerminalDevice;
use App\Modules\Pos\Support\TerminalHealthService;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\IsoTime;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;
use Symfony\Component\HttpFoundation\Response;

/**
 * W4.5 (D12 + Q7): Authenticated Flutter Kiosk App API (replaces removed Kiosk PWA).
 * All /api/v1/kiosk/* endpoints require a scoped Sanctum Bearer token issued by
 * POST /api/v1/public/kiosk-pairings/claim and validated against counters.device_token_hash.
 */
class KioskAppController extends Controller
{
    /**
     * Claim a 6-digit kiosk pairing code generated in Console -> Kiosks and issue a
     * DB-backed Sanctum Bearer token scoped to (kiosk:order, tenant:<id>, store:<id>, counter:<id>).
     */
    public function claimPairing(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'max:12'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'device_fingerprint' => ['nullable', 'string', 'max:120'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        $cleanCode = preg_replace('/[^0-9]/', '', (string) $data['code']) ?: '';
        if (strlen($cleanCode) < 6) {
            return ApiResponse::error('validation.failed', 'Enter a valid 6-digit kiosk pairing code.', 422);
        }

        $counter = DB::table('counters')
            ->where('kind', 'kiosk')
            ->where('pairing_code', $cleanCode)
            ->first();

        if (! $counter) {
            return ApiResponse::error('auth.invalid_pairing_code', 'Invalid or already used kiosk pairing code.', 422);
        }

        if ($counter->pairing_expires_at && Carbon::parse((string) $counter->pairing_expires_at)->isPast()) {
            return ApiResponse::error('auth.pairing_expired', 'This kiosk pairing code has expired. Generate a fresh code in Console -> Kiosks.', 422);
        }

        $store = Store::withoutGlobalScope(TenantScope::class)->where('id', $counter->store_id)->where('tenant_id', $counter->tenant_id)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store for kiosk terminal not found.', 404);
        }

        $minted = $this->mintStoreKioskToken($counter, $store, $data, $request->ip(), 'Claimed kiosk pairing code', null);
        if ($minted instanceof JsonResponse) {
            return $minted;
        }

        return ApiResponse::ok($minted, 201);
    }

    /**
     * POST /api/v1/public/kiosk-unified/session
     * Generates ONE 6-digit pairing code + secret poll_token and registers it simultaneously
     * in BOTH Store Kiosk pairing cache (`pos_pair_<code>`) AND `organization_kiosk_pairing_sessions`
     * so either a Store Console Admin OR an Organization Console Admin can claim the code seamlessly.
     */
    public function unifiedSession(Request $request): JsonResponse
    {
        $data = $request->validate([
            'device_name' => ['nullable', 'string', 'max:120'],
            'device_fingerprint' => ['nullable', 'string', 'max:120'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        return app(TenantContext::class)->withoutTenantScope(function () use ($data) {
            if (Schema::hasTable('organization_kiosk_pairing_sessions')) {
                DB::table('organization_kiosk_pairing_sessions')
                    ->where('expires_at', '<', now()->subHours(1))
                    ->delete();
            }

            $code = '';
            for ($attempt = 0; $attempt < 15; $attempt++) {
                $candidate = str_pad((string) random_int(100000, 999999), 6, '0', STR_PAD_LEFT);
                $inCache = cache()->has("pos_pair_{$candidate}");
                $inOrg = Schema::hasTable('organization_kiosk_pairing_sessions')
                    && DB::table('organization_kiosk_pairing_sessions')->where('code', $candidate)->exists();
                $inCounters = DB::table('counters')->where('pairing_code', $candidate)->exists();
                if (! $inCache && ! $inOrg && ! $inCounters) {
                    $code = $candidate;
                    break;
                }
            }

            if ($code === '') {
                return ApiResponse::error('server.busy', 'Unable to allocate a pairing code right now. Please retry.', 503);
            }

            $pollToken = 'ukp_'.bin2hex(random_bytes(24));
            $expiresAt = now()->addMinutes(15);
            $deviceName = trim((string) ($data['device_name'] ?? '')) ?: null;
            $fingerprint = trim((string) ($data['device_fingerprint'] ?? '')) ?: null;
            $platform = trim((string) ($data['platform'] ?? '')) ?: null;
            $appVersion = trim((string) ($data['app_version'] ?? '')) ?: null;

            // Register Store Kiosk half in cache
            cache()->put("pos_pair_{$code}", [
                'token' => $pollToken,
                'device_name' => $deviceName,
                'device_fingerprint' => $fingerprint,
                'platform' => $platform,
                'app_version' => $appVersion,
                'created_at' => now(),
                'unified' => true,
            ], $expiresAt);

            // Register Organization Hub Kiosk half in DB
            if (Schema::hasTable('organization_kiosk_pairing_sessions')) {
                DB::table('organization_kiosk_pairing_sessions')->insert([
                    'id' => (string) Str::uuid7(),
                    'code' => $code,
                    'poll_token_hash' => hash('sha256', $pollToken),
                    'status' => 'pending',
                    'device_name' => $deviceName,
                    'device_fingerprint' => $fingerprint,
                    'app_version' => $appVersion,
                    'expires_at' => $expiresAt,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            return ApiResponse::ok([
                'code' => $code,
                'raw_code' => $code,
                'pairing_code' => substr($code, 0, 3).'-'.substr($code, 3, 3),
                'formatted_code' => substr($code, 0, 3).' '.substr($code, 3, 3),
                'poll_token' => $pollToken,
                'expires_at' => $expiresAt->toIso8601String(),
                'expires_in_seconds' => 900,
            ], 201);
        });
    }

    /**
     * POST /api/v1/public/kiosk-unified/poll
     * Polls whether a unified 6-digit code was claimed by EITHER a Store Kiosk (`counters`) OR an
     * Organization Hub Kiosk (`organization_kiosk_pairing_sessions`), burns the other half cleanly,
     * logs `terminal_connection_events`, and returns `{ paired: true, mode: 'store'|'organization', token, ... }`.
     */
    public function unifiedPoll(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'max:12'],
            'poll_token' => ['required', 'string', 'max:120'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        $cleanCode = preg_replace('/[^0-9]/', '', (string) $data['code']) ?: '';
        $providedToken = trim((string) $data['poll_token']);
        if (strlen($cleanCode) !== 6 || $providedToken === '') {
            return ApiResponse::error('validation.failed', 'Valid 6-digit pairing code and poll token are required.', 422);
        }

        $clientIp = $request->ip();

        return app(TenantContext::class)->withoutTenantScope(function () use ($cleanCode, $providedToken, $data, $clientIp) {
            return DB::transaction(function () use ($cleanCode, $providedToken, $data, $clientIp) {
                $cached = cache()->get("pos_pair_{$cleanCode}");
                $orgSession = Schema::hasTable('organization_kiosk_pairing_sessions')
                    ? DB::table('organization_kiosk_pairing_sessions')->where('code', $cleanCode)->lockForUpdate()->first()
                    : null;

                $cacheTokenValid = is_array($cached) && ! empty($cached['token']) && hash_equals((string) $cached['token'], $providedToken);
                $orgTokenValid = $orgSession !== null && hash_equals((string) $orgSession->poll_token_hash, hash('sha256', $providedToken));

                if ($orgSession && $orgSession->status === 'consumed' && ! $cacheTokenValid) {
                    return ApiResponse::error('auth.pairing_consumed', 'Pairing token has already been delivered.', 410);
                }

                if (! $cacheTokenValid && ! $orgTokenValid) {
                    return ApiResponse::error('auth.invalid_pairing', 'Pairing session expired or invalid poll token.', 401);
                }

                // 1. Check if claimed by an Organization Hub Kiosk
                if ($orgSession && $orgSession->status === 'paired' && $orgSession->handoff_token_encrypted && $orgSession->organization_id && $orgSession->kiosk_id) {
                    $rawToken = Crypt::decryptString((string) $orgSession->handoff_token_encrypted);

                    // Atomically burn BOTH halves
                    DB::table('organization_kiosk_pairing_sessions')
                        ->where('id', $orgSession->id)
                        ->update([
                            'status' => 'consumed',
                            'handoff_token_encrypted' => null,
                            'poll_token_hash' => 'consumed_'.Str::random(32),
                            'updated_at' => now(),
                        ]);
                    cache()->forget("pos_pair_{$cleanCode}");

                    $org = Tenant::query()->where('id', $orgSession->organization_id)->where('kind', 'organization')->first();
                    $kiosk = DB::table('organization_kiosks')->where('id', $orgSession->kiosk_id)->first();
                    if (! $org || ! $kiosk) {
                        return ApiResponse::error('resource.not_found', 'Paired organization or kiosk record not found.', 404);
                    }

                    $deviceName = trim((string) ($data['device_name'] ?? '')) ?: (string) ($kiosk->device_name ?: $orgSession->device_name ?: ('SelfX Hub Kiosk ('.$kiosk->code.')'));
                    $platform = trim((string) ($data['platform'] ?? '')) ?: (is_array($cached) ? ($cached['platform'] ?? null) : null);
                    $appVersion = trim((string) ($data['app_version'] ?? '')) ?: ($orgSession->app_version ?? (is_array($cached) ? ($cached['app_version'] ?? null) : null));

                    $kioskUpdate = [
                        'device_name' => $deviceName,
                        'last_seen_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('organization_kiosks', 'platform') && $platform) {
                        $kioskUpdate['platform'] = $platform;
                    }
                    if (Schema::hasColumn('organization_kiosks', 'app_version') && $appVersion) {
                        $kioskUpdate['app_version'] = $appVersion;
                    }
                    if (Schema::hasColumn('organization_kiosks', 'ip_address')) {
                        $kioskUpdate['ip_address'] = $clientIp;
                    }
                    if (Schema::hasColumn('organization_kiosks', 'disconnected_at')) {
                        $kioskUpdate['disconnected_at'] = null;
                        $kioskUpdate['disconnected_by'] = null;
                        $kioskUpdate['disconnected_by_name'] = null;
                    }
                    DB::table('organization_kiosks')->where('id', $kiosk->id)->update($kioskUpdate);

                    TerminalHealthService::recordEvent([
                        'tenant_id' => (string) $org->id,
                        'store_id' => null,
                        'terminal_type' => 'org_kiosk',
                        'terminal_id' => (string) $kiosk->id,
                        'event' => 'paired',
                        'initiated_by' => 'app',
                        'device_name' => $deviceName,
                        'platform' => $platform,
                        'app_version' => $appVersion,
                        'ip_address' => $clientIp,
                        'reason' => 'Unified kiosk pairing completed (Organization Hub)',
                    ]);

                    $slides = DB::table('organization_kiosk_slides')
                        ->where('tenant_id', $org->id)
                        ->where('is_active', true)
                        ->orderBy('sort_order')
                        ->get(['id', 'media_url', 'media_type', 'title', 'duration_seconds']);

                    return ApiResponse::ok([
                        'paired' => true,
                        'status' => 'paired',
                        'mode' => 'organization',
                        'token' => $rawToken,
                        'token_type' => 'Bearer',
                        'kiosk_id' => (string) $kiosk->id,
                        'terminal_id' => (string) $kiosk->id,
                        'kiosk_name' => (string) $kiosk->name,
                        'kiosk_code' => (string) $kiosk->code,
                        'organization_id' => (string) $org->id,
                        'organization_name' => (string) $org->name,
                        'organization_slug' => (string) $org->slug,
                        'slides' => $slides,
                    ]);
                }

                // 2. Check if claimed by a Store Kiosk (`counters`)
                $counter = DB::table('counters')
                    ->where('pairing_code', $cleanCode)
                    ->whereNotNull('paired_at')
                    ->lockForUpdate()
                    ->first();

                if ($counter) {
                    $store = Store::withoutGlobalScope(TenantScope::class)
                        ->where('id', $counter->store_id)
                        ->where('tenant_id', $counter->tenant_id)
                        ->first();
                    if (! $store) {
                        return ApiResponse::error('resource.not_found', 'Store for kiosk terminal not found.', 404);
                    }

                    $meta = [
                        'device_name' => trim((string) ($data['device_name'] ?? '')) ?: (is_array($cached) ? ($cached['device_name'] ?? null) : null),
                        'device_fingerprint' => is_array($cached) ? ($cached['device_fingerprint'] ?? null) : null,
                        'platform' => trim((string) ($data['platform'] ?? '')) ?: (is_array($cached) ? ($cached['platform'] ?? null) : null),
                        'app_version' => trim((string) ($data['app_version'] ?? '')) ?: (is_array($cached) ? ($cached['app_version'] ?? null) : null),
                    ];

                    $minted = $this->mintStoreKioskToken($counter, $store, $meta, $clientIp, 'Unified kiosk pairing completed (Store Kiosk)', null, false);
                    if ($minted instanceof JsonResponse) {
                        return $minted;
                    }

                    // Atomically burn BOTH halves
                    cache()->forget("pos_pair_{$cleanCode}");
                    if ($orgSession) {
                        DB::table('organization_kiosk_pairing_sessions')
                            ->where('id', $orgSession->id)
                            ->update([
                                'status' => 'consumed',
                                'handoff_token_encrypted' => null,
                                'poll_token_hash' => 'consumed_'.Str::random(32),
                                'updated_at' => now(),
                            ]);
                    }

                    return ApiResponse::ok(array_merge($minted, [
                        'paired' => true,
                        'status' => 'paired',
                        'mode' => 'store',
                    ]));
                }

                // 3. Still pending — check expiry
                if ($orgSession && $orgSession->expires_at && Carbon::parse((string) $orgSession->expires_at)->isPast()) {
                    DB::table('organization_kiosk_pairing_sessions')
                        ->where('id', $orgSession->id)
                        ->update(['status' => 'expired', 'updated_at' => now()]);
                    cache()->forget("pos_pair_{$cleanCode}");

                    return ApiResponse::error('auth.pairing_expired', 'Pairing code expired. Request a new code.', 410);
                }

                return ApiResponse::ok([
                    'paired' => false,
                    'status' => 'pending',
                    'expires_at' => $orgSession?->expires_at
                        ? Carbon::parse((string) $orgSession->expires_at)->toIso8601String()
                        : null,
                ]);
            });
        });
    }

    /**
     * POST /api/v1/public/kiosk-unified/claim
     * Claims a 6-digit code generated from Web Console (checks Store Kiosk `counters` first, then `organization_kiosks`).
     */
    public function unifiedClaim(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'max:12'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'device_fingerprint' => ['nullable', 'string', 'max:120'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        $cleanCode = preg_replace('/[^0-9]/', '', (string) $data['code']) ?: '';
        if (strlen($cleanCode) < 6) {
            return ApiResponse::error('validation.failed', 'Enter a valid 6-digit kiosk pairing code.', 422);
        }

        $clientIp = $request->ip();

        return app(TenantContext::class)->withoutTenantScope(function () use ($cleanCode, $data, $clientIp) {
            // 1. Check Store Kiosk (`counters.kind = 'kiosk'`) first
            $counter = DB::table('counters')
                ->where('kind', 'kiosk')
                ->where('pairing_code', $cleanCode)
                ->first();

            if ($counter) {
                if ($counter->pairing_expires_at && Carbon::parse((string) $counter->pairing_expires_at)->isPast()) {
                    return ApiResponse::error('auth.pairing_expired', 'This kiosk pairing code has expired. Generate a fresh code in Console -> Kiosks.', 422);
                }

                $store = Store::withoutGlobalScope(TenantScope::class)
                    ->where('id', $counter->store_id)
                    ->where('tenant_id', $counter->tenant_id)
                    ->first();
                if (! $store) {
                    return ApiResponse::error('resource.not_found', 'Store for kiosk terminal not found.', 404);
                }

                $minted = $this->mintStoreKioskToken($counter, $store, $data, $clientIp, 'Unified kiosk claim (Store Kiosk)', null);
                if ($minted instanceof JsonResponse) {
                    return $minted;
                }

                return ApiResponse::ok(array_merge($minted, [
                    'paired' => true,
                    'mode' => 'store',
                ]), 201);
            }

            // 2. Check Organization Hub Kiosk (`organization_kiosks.pairing_code`)
            if (Schema::hasTable('organization_kiosks')) {
                $kiosk = DB::table('organization_kiosks')
                    ->where('pairing_code', $cleanCode)
                    ->first();

                if ($kiosk) {
                    if ($kiosk->pairing_expires_at && Carbon::parse((string) $kiosk->pairing_expires_at)->isPast()) {
                        return ApiResponse::error('auth.pairing_expired', 'This hub kiosk pairing code has expired.', 422);
                    }

                    $org = Tenant::query()->where('id', $kiosk->tenant_id)->where('kind', 'organization')->first();
                    if (! $org || $org->status !== 'active') {
                        return ApiResponse::error('auth.forbidden', 'Organization is inactive.', 403);
                    }

                    $wasPaired = ! empty($kiosk->paired_at) && $kiosk->status === 'connected';
                    $rawToken = 'orgksk_'.Str::random(48);
                    $deviceName = trim((string) ($data['device_name'] ?? '')) ?: ('SelfX Hub Kiosk ('.$kiosk->code.')');
                    $fingerprint = trim((string) ($data['device_fingerprint'] ?? '')) ?: ('hk_'.bin2hex(random_bytes(8)));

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
                    if (Schema::hasColumn('organization_kiosks', 'platform') && ! empty($data['platform'])) {
                        $kioskUpdate['platform'] = trim((string) $data['platform']);
                    }
                    if (Schema::hasColumn('organization_kiosks', 'app_version') && ! empty($data['app_version'])) {
                        $kioskUpdate['app_version'] = trim((string) $data['app_version']);
                    }
                    if (Schema::hasColumn('organization_kiosks', 'ip_address')) {
                        $kioskUpdate['ip_address'] = $clientIp;
                    }
                    if (Schema::hasColumn('organization_kiosks', 'disconnected_at')) {
                        $kioskUpdate['disconnected_at'] = null;
                        $kioskUpdate['disconnected_by'] = null;
                        $kioskUpdate['disconnected_by_name'] = null;
                    }

                    DB::table('organization_kiosks')->where('id', $kiosk->id)->update($kioskUpdate);

                    TerminalHealthService::recordEvent([
                        'tenant_id' => (string) $org->id,
                        'store_id' => null,
                        'terminal_type' => 'org_kiosk',
                        'terminal_id' => (string) $kiosk->id,
                        'event' => $wasPaired ? 'repaired' : 'paired',
                        'initiated_by' => 'app',
                        'device_name' => $deviceName,
                        'platform' => $data['platform'] ?? null,
                        'app_version' => $data['app_version'] ?? null,
                        'ip_address' => $clientIp,
                        'reason' => 'Unified kiosk claim (Organization Hub)',
                    ]);

                    $slides = DB::table('organization_kiosk_slides')
                        ->where('tenant_id', $org->id)
                        ->where('is_active', true)
                        ->orderBy('sort_order')
                        ->get(['id', 'media_url', 'media_type', 'title', 'duration_seconds']);

                    return ApiResponse::ok([
                        'paired' => true,
                        'mode' => 'organization',
                        'token' => $rawToken,
                        'token_type' => 'Bearer',
                        'kiosk_id' => (string) $kiosk->id,
                        'terminal_id' => (string) $kiosk->id,
                        'kiosk_name' => (string) $kiosk->name,
                        'kiosk_code' => (string) $kiosk->code,
                        'organization_id' => (string) $org->id,
                        'organization_name' => (string) $org->name,
                        'organization_slug' => (string) $org->slug,
                        'slides' => $slides,
                        'paired_at' => now()->toIso8601String(),
                    ], 201);
                }
            }

            return ApiResponse::error('auth.invalid_pairing_code', 'Invalid or already used kiosk pairing code.', 422);
        });
    }

    /**
     * POST /api/v1/stores/{store}/kiosk-login-session
     * Optional staff-authenticated kiosk activation: finds selected or first active kiosk counter
     * (creating default `K1` if none exists), mints a `kiosk:order` Sanctum token, marks paired,
     * and logs `terminal_connection_events`.
     */
    public function staffLoginSession(Request $request, string $storeId): JsonResponse
    {
        $tenantId = (string) ($request->attributes->get('token_tenant_id')
            ?? ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?? app(TenantContext::class)->id()
            ?? '');

        $store = Store::query()->where('id', $storeId)
            ->when($tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
            ->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'terminal_id' => ['nullable', 'uuid'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        $counter = null;
        if (! empty($data['terminal_id'])) {
            $counter = DB::table('counters')
                ->where('id', $data['terminal_id'])
                ->where('store_id', $store->id)
                ->where('tenant_id', $store->tenant_id)
                ->where('kind', 'kiosk')
                ->first();
            if (! $counter) {
                return ApiResponse::error('resource.not_found', 'Selected kiosk terminal not found.', 404);
            }
        } else {
            $counter = DB::table('counters')
                ->where('store_id', $store->id)
                ->where('tenant_id', $store->tenant_id)
                ->where('kind', 'kiosk')
                ->where('status', 'active')
                ->orderBy('code')
                ->first();
        }

        if (! $counter) {
            $code = 'K1';
            $seq = 1;
            while (DB::table('counters')->where('store_id', $store->id)->where('code', $code)->exists()) {
                $seq++;
                $code = 'K'.$seq;
            }
            $newId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $newId,
                'store_id' => $store->id,
                'tenant_id' => $store->tenant_id,
                'name' => 'Self-Order Kiosk '.$seq,
                'code' => $code,
                'kind' => 'kiosk',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('invoice_series')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'counter_id' => $newId,
                'fiscal_year' => '2026-27',
                'prefix' => $store->code.'-'.$code.'-',
                'next_number' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $counter = DB::table('counters')->where('id', $newId)->first();
        }

        $minted = $this->mintStoreKioskToken(
            $counter,
            $store,
            $data,
            $request->ip(),
            'Staff account login',
            $request->user()?->name,
            true,
        );
        if ($minted instanceof JsonResponse) {
            return $minted;
        }

        return ApiResponse::ok(array_merge($minted, [
            'mode' => 'store',
        ]));
    }

    /**
     * Mint a scoped `kiosk:order` Sanctum Bearer token directly on the `TerminalDevice` Authenticatable
     * (SEC-03 decoupled from human User accounts), persist telemetry, and record a `terminal_connection_events` row.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>|JsonResponse
     */
    private function mintStoreKioskToken(
        object $counter,
        Store $store,
        array $data,
        ?string $clientIp,
        string $reason,
        ?string $actorName = null,
        bool $trackRepaired = true,
    ): array|JsonResponse {
        $terminalDevice = TerminalDevice::query()->find((string) $counter->id);
        if (! $terminalDevice) {
            return ApiResponse::error('resource.not_found', 'Kiosk terminal device not found.', 404);
        }

        $terminalDevice->revokeAllTokens();

        $tokenName = 'kiosk:'.$counter->id;
        $abilities = array_values(array_unique(array_merge(
            ['device:kiosk', 'kiosk:order'],
            $terminalDevice->allowedPermissions(),
            [
                'tenant:'.$counter->tenant_id,
                'store:'.$counter->store_id,
                'counter:'.$counter->id,
            ],
        )));

        $newToken = $terminalDevice->createToken($tokenName, $abilities, now()->addDays(30));
        $plainTextToken = $newToken->plainTextToken;
        $tokenHash = hash('sha256', $plainTextToken);

        $wasPaired = $trackRepaired && ! empty($counter->paired_at);
        $deviceName = trim((string) ($data['device_name'] ?? '')) ?: ('SelfX Kiosk App ('.$counter->code.')');
        $fingerprint = trim((string) ($data['device_fingerprint'] ?? '')) ?: ('ksk_'.bin2hex(random_bytes(8)));
        $now = now();

        $update = [
            'paired_at' => $now,
            'device_name' => $deviceName,
            'device_fingerprint' => $fingerprint,
            'pairing_code' => null,
            'pairing_expires_at' => null,
            'updated_at' => $now,
        ];
        if (Schema::hasColumn('counters', 'device_token_hash')) {
            $update['device_token_hash'] = $tokenHash;
        }
        if (Schema::hasColumn('counters', 'last_seen_at')) {
            $update['last_seen_at'] = $now;
        }
        if (Schema::hasColumn('counters', 'disconnected_at')) {
            $update['disconnected_at'] = null;
            $update['disconnected_by'] = null;
            $update['disconnected_by_name'] = null;
        }
        if (! empty($data['platform']) && Schema::hasColumn('counters', 'platform')) {
            $update['platform'] = trim((string) $data['platform']);
        }
        if (! empty($data['app_version']) && Schema::hasColumn('counters', 'app_version')) {
            $update['app_version'] = trim((string) $data['app_version']);
        }
        if (Schema::hasColumn('counters', 'ip_address')) {
            $update['ip_address'] = $clientIp;
        }

        DB::table('counters')->where('id', $counter->id)->update($update);

        TerminalHealthService::recordEvent([
            'tenant_id' => (string) $counter->tenant_id,
            'store_id' => (string) $store->id,
            'terminal_type' => 'kiosk',
            'terminal_id' => (string) $counter->id,
            'event' => $wasPaired ? 'repaired' : 'paired',
            'initiated_by' => 'app',
            'actor_name' => $actorName,
            'device_name' => $deviceName,
            'platform' => $data['platform'] ?? null,
            'app_version' => $data['app_version'] ?? null,
            'ip_address' => $clientIp,
            'reason' => $reason,
        ]);

        return [
            'token' => $plainTextToken,
            'token_type' => 'Bearer',
            'counter_id' => (string) $counter->id,
            'terminal_id' => (string) $counter->id,
            'terminal_code' => (string) $counter->code,
            'terminal_name' => (string) $counter->name,
            'store_id' => (string) $store->id,
            'branch_id' => (string) $store->id,
            'store_name' => (string) $store->name,
            'tenant_id' => (string) $counter->tenant_id,
            'has_pin' => ! empty($counter->pin_hash),
            'paired_at' => $now->toIso8601String(),
        ];
    }

    /**
     * Resolve and validate the paired Kiosk Sanctum context from the current request.
     *
     * @return array{tenant_id: string, store_id: string, counter_id: string, counter: object, store: Store}|JsonResponse
     */
    private function resolveKioskContext(Request $request): array|JsonResponse
    {
        if ($request->attributes->get('sanctum_token_invalid')) {
            return ApiResponse::error('auth.unauthorized', 'Kiosk device token is invalid or has been revoked.', 401);
        }

        /** @var PersonalAccessToken|null $token */
        $token = $request->attributes->get('sanctum_token');
        if (! $token) {
            return ApiResponse::error('auth.unauthorized', 'Paired kiosk Bearer token required.', 401);
        }

        $abilities = is_array($token->abilities) ? $token->abilities : [];
        if (! in_array('kiosk:order', $abilities, true)) {
            return ApiResponse::error('auth.forbidden', 'Token does not carry kiosk:order ability.', 403);
        }

        $tenantId = (string) ($request->attributes->get('token_tenant_id') ?? '');
        $storeId = (string) ($request->attributes->get('token_store_id') ?? '');
        $counterId = (string) ($request->attributes->get('token_counter_id') ?? '');

        if ($tenantId === '' || $storeId === '' || $counterId === '') {
            return ApiResponse::error('auth.unauthorized', 'Malformed kiosk token scope.', 401);
        }

        $counter = DB::table('counters')
            ->where('id', $counterId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->where('kind', 'kiosk')
            ->first();

        if (! $counter
            || $counter->paired_at === null
            || (isset($counter->disconnected_at) && $counter->disconnected_at !== null)
            || strtolower((string) ($counter->status ?? 'active')) !== 'active'
        ) {
            return ApiResponse::error('auth.terminal_unpaired', 'Kiosk terminal has been unpaired or removed.', 401);
        }

        if (Schema::hasColumn('counters', 'device_token_hash') && ! empty($counter->device_token_hash)) {
            $bearer = (string) ($request->bearerToken() ?? '');
            if (! hash_equals((string) $counter->device_token_hash, hash('sha256', $bearer))) {
                return ApiResponse::error('auth.unauthorized', 'Kiosk device token has been rotated or revoked.', 401);
            }
        }

        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterId,
            'counter' => $counter,
            'store' => $store,
        ];
    }

    /** 1. GET /api/v1/kiosk/bootstrap */
    public function bootstrap(Request $request, SaleController $saleController): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $request->query->set('branch_id', $ctx['store_id']);
        $request->query->set('terminal_id', $ctx['counter_id']);

        return $saleController->publicKioskBootstrap($request);
    }

    /** 2. GET /api/v1/kiosk/catalog (supports ETag / If-None-Match 304 delta sync) */
    public function catalog(Request $request, SaleController $saleController): Response
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $request->query->set('branch_id', $ctx['store_id']);
        $request->query->set('terminal_id', $ctx['counter_id']);

        $bootstrapRes = $saleController->publicKioskBootstrap($request);
        if ($bootstrapRes->getStatusCode() !== 200) {
            return $bootstrapRes;
        }

        $body = $bootstrapRes->getData(true);
        $data = is_array($body['data'] ?? null) ? $body['data'] : [];
        $payload = [
            'store_id' => $ctx['store_id'],
            'categories' => $data['categories'] ?? [],
            'products' => $data['products'] ?? [],
            'availability' => $data['availability'] ?? null,
        ];

        $etag = '"'.sha1(json_encode($payload) ?: '').'"';
        if (trim((string) $request->header('If-None-Match', '')) === $etag) {
            return response('', 304)->header('ETag', $etag);
        }

        return ApiResponse::ok($payload)->header('ETag', $etag);
    }

    /** 3. POST /api/v1/kiosk/orders (Idempotency-Key supported via middleware) */
    public function createOrder(Request $request, SaleController $saleController): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $request->merge([
            'branch_id' => $ctx['store_id'],
            'terminal_id' => $ctx['counter_id'],
        ]);

        return $saleController->kioskOrder($request);
    }

    /** POST /api/v1/kiosk/coupons/validate */
    public function validateCoupon(Request $request, KioskPublicController $kioskPublic): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $request->merge([
            'branch_id' => $ctx['store_id'],
            'store_id' => $ctx['store_id'],
        ]);

        return $kioskPublic->validateCoupon($request);
    }

    /** POST /api/v1/kiosk/cart/quote */
    public function quoteCart(Request $request, KioskPublicController $kioskPublic): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $request->merge([
            'branch_id' => $ctx['store_id'],
            'store_id' => $ctx['store_id'],
        ]);

        return $kioskPublic->quoteCart($request);
    }

    /** POST /api/v1/kiosk/token/refresh — atomically rotates 30-day Store Kiosk Sanctum token */
    public function refreshToken(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        /** @var PersonalAccessToken|null $oldToken */
        $oldToken = $request->attributes->get('sanctum_token');
        $clientIp = $request->ip();

        $rotated = DB::transaction(function () use ($ctx, $oldToken, $clientIp): ?array {
            $locked = DB::table('counters')
                ->where('id', $ctx['counter_id'])
                ->where('store_id', $ctx['store_id'])
                ->where('tenant_id', $ctx['tenant_id'])
                ->where('kind', 'kiosk')
                ->lockForUpdate()
                ->first();

            if (! $locked
                || $locked->paired_at === null
                || (isset($locked->disconnected_at) && $locked->disconnected_at !== null)
                || strtolower((string) ($locked->status ?? 'active')) !== 'active'
            ) {
                return null;
            }

            $terminalDevice = TerminalDevice::query()->find((string) $locked->id);
            if (! $terminalDevice) {
                return null;
            }

            $now = now();
            $expiresAt = $now->copy()->addDays(30);
            $tokenName = 'kiosk:'.$locked->id;
            $abilities = array_values(array_unique(array_merge(
                ['device:kiosk', 'kiosk:order'],
                $terminalDevice->allowedPermissions(),
                [
                    'tenant:'.$locked->tenant_id,
                    'store:'.$locked->store_id,
                    'counter:'.$locked->id,
                ],
            )));

            $newToken = $terminalDevice->createToken($tokenName, $abilities, $expiresAt);
            $plainText = $newToken->plainTextToken;
            $newTokenId = $newToken->accessToken->getKey();

            $update = ['updated_at' => $now];
            if (Schema::hasColumn('counters', 'device_token_hash')) {
                $update['device_token_hash'] = hash('sha256', $plainText);
            }
            if (Schema::hasColumn('counters', 'last_seen_at')) {
                $update['last_seen_at'] = $now;
            }
            if (Schema::hasColumn('counters', 'ip_address')) {
                $update['ip_address'] = $clientIp;
            }
            DB::table('counters')->where('id', $locked->id)->update($update);

            if ($oldToken instanceof PersonalAccessToken) {
                $oldToken->delete();
            }

            if (Schema::hasTable('personal_access_tokens')) {
                DB::table('personal_access_tokens')
                    ->where('id', '!=', $newTokenId)
                    ->where(function ($query) use ($locked): void {
                        $query->where(function ($q) use ($locked): void {
                            $q->where('tokenable_type', TerminalDevice::class)
                                ->where('tokenable_id', (string) $locked->id);
                        })
                            ->orWhere('name', 'kiosk:'.$locked->id)
                            ->orWhere('name', 'like', 'kiosk:'.$locked->id.':%');
                    })
                    ->delete();
            }

            return [
                'token' => $plainText,
                'token_type' => 'Bearer',
                'expires_at' => $expiresAt->toIso8601String(),
                'counter_id' => (string) $locked->id,
                'terminal_id' => (string) $locked->id,
            ];
        });

        if ($rotated === null) {
            return ApiResponse::error('auth.terminal_unpaired', 'Kiosk terminal has been unpaired or removed.', 401);
        }

        return ApiResponse::ok($rotated);
    }

    /** 4. POST /api/v1/kiosk/orders/{order}/payment-qr */
    public function paymentQr(Request $request, string $orderId, SaleController $saleController, PaymentGatewayService $gateways): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $order = null;
        if ($orderId !== 'draft' && Str::isUuid($orderId)) {
            $order = DB::table('orders')
                ->where('id', $orderId)
                ->where('store_id', $ctx['store_id'])
                ->where('tenant_id', $ctx['tenant_id'])
                ->first();
        }

        $request->merge([
            'branch_id' => $ctx['store_id'],
            'amount_paise' => $order ? (int) $order->total_paise : (int) $request->input('amount_paise', 0),
            'order_ref' => $order ? (string) $order->number : (string) $request->input('order_ref', 'KSK-'.strtoupper(substr(bin2hex(random_bytes(3)), 0, 6))),
        ]);

        return $saleController->publicKioskPaymentQr($request, $gateways);
    }

    /** 5. GET /api/v1/kiosk/orders/{order}/payment-status */
    public function paymentStatus(Request $request, string $orderId, SaleController $saleController, PaymentGatewayService $gateways, ReceiptDispatch $receiptDispatch): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $order = null;
        if ($orderId !== 'draft' && Str::isUuid($orderId)) {
            $order = DB::table('orders')
                ->where('id', $orderId)
                ->where('store_id', $ctx['store_id'])
                ->where('tenant_id', $ctx['tenant_id'])
                ->first();
            if (! $order) {
                return ApiResponse::error('resource.not_found', 'Kiosk order not found.', 404);
            }
            $request->query->set('expected_amount_paise', (string) (int) $order->total_paise);
        }

        $request->query->set('branch_id', $ctx['store_id']);
        $res = $saleController->publicKioskPaymentStatus($request, $gateways);
        $body = $res->getData(true);

        if ($order !== null && $res->getStatusCode() === 200) {
            $gatewayData = is_array($body['data'] ?? null) ? $body['data'] : [];
            $gatewayStatus = strtoupper((string) ($gatewayData['status'] ?? ''));
            $isPaid = ! empty($gatewayData['paid']);
            $paidAmountPaise = array_key_exists('amount_paise', $gatewayData) && is_numeric($gatewayData['amount_paise'])
                ? (int) $gatewayData['amount_paise']
                : null;
            $orderTotalPaise = (int) $order->total_paise;

            // CRIT-26: Never capture an order if gateway reports AMOUNT_MISMATCH or paid amount < order total.
            if ($gatewayStatus === 'AMOUNT_MISMATCH'
                || ($isPaid && ($paidAmountPaise === null || $paidAmountPaise < $orderTotalPaise))
            ) {
                return ApiResponse::error(
                    'payment.amount_mismatch',
                    'Verified paid amount is less than the kiosk order total.',
                    422,
                    [
                        'expected_paise' => $orderTotalPaise,
                        'paid_paise' => $paidAmountPaise ?? 0,
                    ],
                );
            }

            if ($isPaid) {
                $txnId = trim((string) ($gatewayData['transaction_id'] ?? $request->query('transaction_id', '')));
                if ($txnId === '') {
                    return ApiResponse::error('payment.unverified', 'A verified payment transaction reference is required.', 422);
                }
                $resolvedProvider = strtolower(trim((string) ($gatewayData['provider'] ?? $request->query('provider', 'phonepe')))) ?: 'phonepe';

                $txOutcome = app(TenantContext::class)->actingAsTenant($ctx['tenant_id'], function () use ($ctx, $order, $txnId, $resolvedProvider, $paidAmountPaise): array {
                    return DB::transaction(function () use ($ctx, $order, $txnId, $resolvedProvider, $paidAmountPaise): array {
                        $lockedOrder = DB::table('orders')
                            ->where('id', $order->id)
                            ->where('store_id', $ctx['store_id'])
                            ->where('tenant_id', $ctx['tenant_id'])
                            ->lockForUpdate()
                            ->first();
                        if (! $lockedOrder) {
                            return ['error' => 'not_found'];
                        }

                        // CRIT-26: Reject replay of a transaction_id already claimed by any other order.
                        $existingSameOrderPayment = false;
                        if (Schema::hasTable('payments') && Schema::hasColumn('payments', 'provider_reference')) {
                            $existingPayment = DB::table('payments')
                                ->where('tenant_id', $ctx['tenant_id'])
                                ->where('provider_reference', $txnId)
                                ->lockForUpdate()
                                ->first();
                            if ($existingPayment) {
                                if ((string) ($existingPayment->order_id ?? '') !== (string) $lockedOrder->id) {
                                    return ['error' => 'duplicate_reference'];
                                }
                                $existingSameOrderPayment = true;
                            }
                        }

                        $eventKey = Str::limit($txnId, 160, '');
                        $hasReceiptForSameOrder = false;
                        if (Schema::hasTable('webhook_receipts')) {
                            $existingReceipt = DB::table('webhook_receipts')
                                ->where('provider_event_id', $eventKey)
                                ->where('provider', 'like', 'kiosk:%')
                                ->lockForUpdate()
                                ->first();
                            if ($existingReceipt) {
                                $rcPayload = is_string($existingReceipt->payload ?? null)
                                    ? (json_decode((string) $existingReceipt->payload, true) ?: [])
                                    : (is_array($existingReceipt->payload ?? null) ? $existingReceipt->payload : []);
                                $claimedOrderId = (string) ($rcPayload['order_id'] ?? '');
                                if ($claimedOrderId !== '' && $claimedOrderId !== (string) $lockedOrder->id) {
                                    return ['error' => 'duplicate_reference'];
                                }
                                $hasReceiptForSameOrder = true;
                            }
                        }

                        if (in_array(strtolower((string) ($lockedOrder->payment_status ?? '')), ['captured', 'paid'], true)) {
                            return ['captured' => false, 'already_paid' => true];
                        }

                        if (Schema::hasTable('webhook_receipts') && ! $hasReceiptForSameOrder) {
                            $claimed = DB::table('webhook_receipts')->insertOrIgnore([
                                'id' => (string) Str::uuid7(),
                                'provider' => 'kiosk:'.$resolvedProvider,
                                'provider_event_id' => $eventKey,
                                'signature_ok' => true,
                                'payload' => json_encode([
                                    'store_id' => (string) $ctx['store_id'],
                                    'order_id' => (string) $lockedOrder->id,
                                    'amount_paise' => $paidAmountPaise,
                                ]),
                                'processed_at' => now(),
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                            if ($claimed === 0) {
                                $raced = DB::table('webhook_receipts')
                                    ->where('provider', 'kiosk:'.$resolvedProvider)
                                    ->where('provider_event_id', $eventKey)
                                    ->first();
                                $racedPayload = is_string($raced?->payload ?? null)
                                    ? (json_decode((string) $raced->payload, true) ?: [])
                                    : [];
                                if ((string) ($racedPayload['order_id'] ?? '') !== (string) $lockedOrder->id) {
                                    return ['error' => 'duplicate_reference'];
                                }
                            }
                        }

                        if (Schema::hasTable('payments') && Schema::hasColumn('payments', 'provider_reference') && ! $existingSameOrderPayment) {
                            DB::table('payments')->insert([
                                'id' => (string) Str::uuid7(),
                                'tenant_id' => $ctx['tenant_id'],
                                'store_id' => $ctx['store_id'],
                                'order_id' => (string) $lockedOrder->id,
                                'provider' => $resolvedProvider,
                                'mode' => app()->environment(['local', 'testing']) ? 'test' : 'live',
                                'amount_paise' => $paidAmountPaise,
                                'status' => 'captured',
                                'provider_reference' => $txnId,
                                'created_at' => now(),
                                'updated_at' => now(),
                            ]);
                        }

                        $orderUpdates = [
                            'payment_status' => 'captured',
                            'updated_at' => now(),
                        ];
                        $wasAwaiting = strtolower((string) ($lockedOrder->status ?? '')) === 'awaiting_payment';
                        if ($wasAwaiting) {
                            $orderUpdates['status'] = 'accepted';
                        }

                        DB::table('orders')->where('id', $lockedOrder->id)->update($orderUpdates);

                        if ($wasAwaiting) {
                            $freshOrder = DB::table('orders')->where('id', $lockedOrder->id)->first();
                            if ($freshOrder) {
                                app(ReserveStock::class)->reserve($freshOrder);
                            }
                        }

                        return ['captured' => true];
                    });
                });

                if (($txOutcome['error'] ?? null) === 'duplicate_reference') {
                    return ApiResponse::error(
                        'payment.duplicate_reference',
                        'This payment transaction has already been used for another order.',
                        409,
                    );
                }
                if (($txOutcome['error'] ?? null) === 'not_found') {
                    return ApiResponse::error('resource.not_found', 'Kiosk order not found.', 404);
                }

                if (! empty($txOutcome['captured'])) {
                    try {
                        $receiptDispatch->forOrder($ctx['store'], (string) $order->id, 'kiosk');
                    } catch (\Throwable) {
                        // Best-effort print dispatch
                    }
                }
            }
        }

        return $res;
    }

    /** 6. POST /api/v1/kiosk/orders/{order}/reprint */
    public function reprint(Request $request, string $orderId, ReceiptDispatch $receiptDispatch): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        if (! Str::isUuid($orderId)) {
            return ApiResponse::error('resource.not_found', 'Kiosk order not found.', 404);
        }

        $order = DB::table('orders')
            ->where('id', $orderId)
            ->where('store_id', $ctx['store_id'])
            ->where('tenant_id', $ctx['tenant_id'])
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Kiosk order not found.', 404);
        }

        $jobs = $receiptDispatch->forOrderCopy($ctx['store'], (string) $order->id, 'kiosk', 'all', true);

        return ApiResponse::ok([
            'order_id' => (string) $order->id,
            'reprinted' => true,
            'jobs_queued' => count($jobs),
        ]);
    }

    /** 7. POST /api/v1/kiosk/admin/verify-pin (5-fail 15-min lockout via TerminalController) */
    public function verifyAdminPin(Request $request, TerminalController $terminalController): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $request->attributes->set('kiosk_authenticated_counter_id', (string) $ctx['counter_id']);
        $request->merge([
            'branch_id' => $ctx['store_id'],
            'terminal_id' => $ctx['counter_id'],
        ]);

        return $terminalController->publicVerifyTerminalPin($request);
    }

    /** 8. POST /api/v1/kiosk/heartbeat */
    public function heartbeat(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $data = $request->validate([
            'app_version' => ['nullable', 'string', 'max:40'],
            'platform' => ['nullable', 'string', 'max:32'],
            'battery_pct' => ['nullable', 'integer', 'min:0', 'max:100'],
            'printer_online' => ['nullable', 'boolean'],
            'network_type' => ['nullable', 'string', 'max:32'],
        ]);

        $counter = $ctx['counter'];
        $wasOffline = TerminalHealthService::shouldLogHeartbeatOnline(
            isset($counter->last_seen_at) ? (string) $counter->last_seen_at : null
        );

        $now = now();
        $updates = ['updated_at' => $now];
        if (Schema::hasColumn('counters', 'last_seen_at')) {
            $updates['last_seen_at'] = $now;
        }
        if (Schema::hasColumn('counters', 'ip_address')) {
            $updates['ip_address'] = $request->ip();
        }
        if (! empty($data['app_version']) && Schema::hasColumn('counters', 'app_version')) {
            $updates['app_version'] = trim((string) $data['app_version']);
        }
        if (! empty($data['platform']) && Schema::hasColumn('counters', 'platform')) {
            $updates['platform'] = trim((string) $data['platform']);
        }
        if (array_key_exists('printer_online', $data) && $data['printer_online'] !== null && Schema::hasColumn('counters', 'printer_online')) {
            $updates['printer_online'] = (bool) $data['printer_online'];
        }

        DB::table('counters')->where('id', $ctx['counter_id'])->update($updates);

        if ($wasOffline) {
            TerminalHealthService::recordEvent([
                'tenant_id' => $ctx['tenant_id'],
                'store_id' => $ctx['store_id'],
                'terminal_type' => 'kiosk',
                'terminal_id' => $ctx['counter_id'],
                'event' => 'heartbeat_online',
                'initiated_by' => 'app',
                'device_name' => $counter->device_name ?? null,
                'platform' => $data['platform'] ?? ($counter->platform ?? null),
                'app_version' => $data['app_version'] ?? ($counter->app_version ?? null),
                'ip_address' => $request->ip(),
            ]);
        }

        $updateInfo = self::resolveKioskUpdateInfo(
            isset($data['platform']) ? (string) $data['platform'] : null,
            isset($data['app_version']) ? (string) $data['app_version'] : null,
        );

        /** @var PersonalAccessToken|null $sanctumToken */
        $sanctumToken = $request->attributes->get('sanctum_token');
        $tokenAgeDays = $sanctumToken?->created_at ? (int) $sanctumToken->created_at->diffInDays($now) : null;
        $tokenExpiresAt = $sanctumToken?->expires_at?->toIso8601String();
        $refreshRecommended = ($tokenAgeDays !== null && $tokenAgeDays >= 7)
            || ($sanctumToken?->expires_at !== null && $sanctumToken->expires_at->diffInDays($now, false) >= -7);

        return ApiResponse::ok([
            'ok' => true,
            'counter_id' => $ctx['counter_id'],
            'store_id' => $ctx['store_id'],
            'health_status' => 'online',
            'last_seen_at' => $now->toIso8601String(),
            'server_time' => $now->toIso8601String(),
            'token_age_days' => $tokenAgeDays,
            'token_expires_at' => $tokenExpiresAt,
            'refresh_recommended' => $refreshRecommended,
            'update_available' => $updateInfo['update_available'],
            'latest_version' => $updateInfo['latest_version'],
            'min_version' => $updateInfo['min_version'],
            'force_update' => $updateInfo['force_update'],
            'download_url' => $updateInfo['download_url'],
            'notes' => $updateInfo['notes'],
            'update' => $updateInfo,
            'app_update' => $updateInfo,
        ]);
    }

    /** 9. POST /api/v1/kiosk/unpair */
    public function unpairFromDevice(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $data = $request->validate([
            'device_name' => ['nullable', 'string', 'max:120'],
            'reason' => ['nullable', 'string', 'max:255'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        $counter = $ctx['counter'];
        $deviceName = trim((string) ($data['device_name'] ?? ''))
            ?: trim((string) ($counter->device_name ?? ''))
            ?: 'SelfX Kiosk App';
        $now = now();

        $updates = [
            'paired_at' => null,
            'device_name' => null,
            'device_fingerprint' => null,
            'pairing_code' => null,
            'pairing_expires_at' => null,
            'updated_at' => $now,
        ];
        if (Schema::hasColumn('counters', 'device_token_hash')) {
            $updates['device_token_hash'] = null;
        }
        if (Schema::hasColumn('counters', 'disconnected_at')) {
            $updates['disconnected_at'] = $now;
            $updates['disconnected_by'] = 'app';
            $updates['disconnected_by_name'] = $deviceName;
        }

        DB::table('counters')->where('id', $ctx['counter_id'])->update($updates);

        TerminalHealthService::recordEvent([
            'tenant_id' => $ctx['tenant_id'],
            'store_id' => $ctx['store_id'],
            'terminal_type' => 'kiosk',
            'terminal_id' => $ctx['counter_id'],
            'event' => 'unpaired',
            'initiated_by' => 'app',
            'actor_name' => $deviceName,
            'device_name' => $deviceName,
            'platform' => $data['platform'] ?? ($counter->platform ?? null),
            'app_version' => $data['app_version'] ?? ($counter->app_version ?? null),
            'ip_address' => $request->ip(),
            'reason' => trim((string) ($data['reason'] ?? '')) ?: 'Disconnected from Kiosk app',
        ]);

        // Revoke all TerminalDevice and legacy kiosk Sanctum tokens immediately
        $token = $request->attributes->get('sanctum_token');
        if ($token instanceof PersonalAccessToken) {
            $token->delete();
        }
        $terminalDevice = TerminalDevice::query()->find($ctx['counter_id']);
        if ($terminalDevice) {
            $terminalDevice->revokeAllTokens();
        } elseif (Schema::hasTable('personal_access_tokens')) {
            DB::table('personal_access_tokens')
                ->where('abilities', 'like', '%"counter:'.$ctx['counter_id'].'"%')
                ->orWhere('name', 'like', 'kiosk:'.$ctx['counter_id'].'%')
                ->delete();
        }

        return ApiResponse::ok([
            'unpaired' => true,
            'counter_id' => $ctx['counter_id'],
            'disconnected_by' => 'app',
            'disconnected_by_name' => $deviceName,
            'disconnected_at' => $now->toIso8601String(),
        ]);
    }

    /**
     * Resolve in-app update metadata for `selfx-kiosk` (and platform-split keys) using real `platform_apps` JSON schema.
     *
     * @return array{
     *     update_available: bool,
     *     current_version: string,
     *     latest_version: ?string,
     *     min_version: ?string,
     *     force_update: bool,
     *     download_url: ?string,
     *     store_url: ?string,
     *     sha256: ?string,
     *     notes: string
     * }
     */
    public static function resolveKioskUpdateInfo(?string $platform = null, ?string $currentVersion = null): array
    {
        $platRaw = strtolower(trim((string) ($platform ?: 'android')));
        $plat = match ($platRaw) {
            'win', 'win32', 'win64' => 'windows',
            'darwin', 'osx', 'mac' => 'macos',
            '' => 'android',
            default => $platRaw,
        };
        $current = trim((string) ($currentVersion ?: '0.0.0')) ?: '0.0.0';

        $empty = [
            'update_available' => false,
            'current_version' => $current,
            'latest_version' => null,
            'min_version' => null,
            'force_update' => false,
            'download_url' => null,
            'store_url' => null,
            'sha256' => null,
            'notes' => '',
        ];

        if (! Schema::hasTable('platform_apps')) {
            return $empty;
        }

        $candidateKeys = array_values(array_unique([
            'selfx-kiosk-'.$plat,
            'selfx-kiosk',
        ]));

        $apps = DB::table('platform_apps')
            ->whereIn('key', $candidateKeys)
            ->where('is_active', true)
            ->get(['key', 'platforms', 'in_app_updates', 'download_links'])
            ->keyBy('key');

        $app = $apps->get('selfx-kiosk-'.$plat) ?? $apps->get('selfx-kiosk');
        if (! $app) {
            return $empty;
        }

        if ($app->platforms !== null) {
            $enabledPlatforms = json_decode((string) $app->platforms, true);
            if (is_array($enabledPlatforms)) {
                $normalizedEnabled = array_map(
                    static fn (mixed $p): string => strtolower(trim((string) $p)),
                    $enabledPlatforms,
                );
                if (! in_array($plat, $normalizedEnabled, true)) {
                    return $empty;
                }
            }
        }

        $isDedicatedPlatformApp = (string) $app->key === 'selfx-kiosk-'.$plat;

        $updates = json_decode((string) ($app->in_app_updates ?? '[]'), true);
        if (! is_array($updates)) {
            $updates = [];
        }

        $target = null;
        foreach ($updates as $up) {
            if (! is_array($up)) {
                continue;
            }
            $entryPlat = strtolower(trim((string) ($up['platform'] ?? '')));
            if ($entryPlat === $plat) {
                $target = $up;
                break;
            }
            if ($target === null && $isDedicatedPlatformApp && $entryPlat === '') {
                $target = $up;
            }
        }

        if (is_array($target) && ($target['enabled'] ?? true) === false) {
            return $empty;
        }

        $downloadLinks = json_decode((string) ($app->download_links ?? '[]'), true);
        if (! is_array($downloadLinks)) {
            $downloadLinks = [];
        }
        $downloadUrl = null;
        $storeUrl = null;
        $sha256 = null;
        $matchedLink = null;
        foreach ($downloadLinks as $dl) {
            if (! is_array($dl)) {
                continue;
            }
            $entryPlat = strtolower(trim((string) ($dl['platform'] ?? '')));
            if ($entryPlat === $plat) {
                $matchedLink = $dl;
                break;
            }
            if ($matchedLink === null && $isDedicatedPlatformApp && $entryPlat === '') {
                $matchedLink = $dl;
            }
        }

        if (is_array($matchedLink)) {
            if (($matchedLink['enabled'] ?? true) === false) {
                return $empty;
            }
            if (! empty($matchedLink['url']) && is_string($matchedLink['url'])) {
                $downloadUrl = trim($matchedLink['url']);
            }
            if (! empty($matchedLink['store_url']) && is_string($matchedLink['store_url'])) {
                $storeUrl = trim($matchedLink['store_url']);
            }
            if (! empty($matchedLink['sha256']) && is_string($matchedLink['sha256'])) {
                $sha256 = trim($matchedLink['sha256']);
            }
        }
        if ($downloadUrl === null && is_array($target) && ! empty($target['download_url']) && is_string($target['download_url'])) {
            $downloadUrl = trim($target['download_url']);
        }
        if ($sha256 === null && is_array($target) && ! empty($target['sha256']) && is_string($target['sha256'])) {
            $sha256 = trim($target['sha256']);
        }

        if ($downloadUrl !== null) {
            $req = app()->bound('request') ? request() : null;
            $downloadUrl = PlatformAppController::resolveAbsoluteDownloadUrl(
                $downloadUrl,
                $req instanceof Request ? $req : null,
            );
        }

        if (! $target || empty($target['version'])) {
            return array_merge($empty, [
                'download_url' => $downloadUrl,
                'store_url' => $storeUrl,
                'sha256' => $sha256,
            ]);
        }

        $latestVersion = trim((string) $target['version']);
        $minVersion = trim((string) ($target['min_version'] ?? ($target['min_supported_version'] ?? '')));
        $cmpCurrent = ltrim($current, 'vV');
        $cmpLatest = ltrim($latestVersion, 'vV');
        $cmpMin = ltrim($minVersion, 'vV');
        $belowMin = $cmpMin !== '' && version_compare($cmpCurrent, $cmpMin, '<');
        $hasUpdate = $belowMin || version_compare($cmpLatest, $cmpCurrent, '>');
        $forceUpdate = $belowMin || ((bool) ($target['force'] ?? $target['force_update'] ?? false) && $hasUpdate);

        return [
            'update_available' => $hasUpdate,
            'current_version' => $current,
            'latest_version' => $latestVersion,
            'min_version' => $minVersion !== '' ? $minVersion : null,
            'force_update' => $forceUpdate,
            'download_url' => $downloadUrl,
            'store_url' => $storeUrl,
            'sha256' => $sha256,
            'notes' => (string) ($target['notes'] ?? $target['release_notes'] ?? ''),
        ];
    }

    /**
     * Resolve paired Kiosk context + verify Kiosk Admin PIN (body/query `pin` OR header `X-Kiosk-Admin-Pin`).
     *
     * @return array{tenant_id: string, store_id: string, counter_id: string, counter: object, store: Store}|JsonResponse
     */
    private function resolveKioskAdminContext(Request $request): array|JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $pin = trim((string) ($request->header('X-Kiosk-Admin-Pin') ?: $request->input('pin') ?: $request->query('pin') ?: ''));
        $hasPinConfigured = ! empty($ctx['counter']->pin_hash);
        if ($hasPinConfigured && $pin === '') {
            return ApiResponse::error('auth.pin_required', 'Kiosk Admin PIN is required.', 422);
        }
        if ($pin !== '' && ! preg_match('/^\d{4}$/', $pin)) {
            return ApiResponse::error('validation.failed', 'Kiosk Admin PIN must be exactly 4 digits.', 422);
        }

        $throttleKey = 'kiosk_pin:'.$ctx['store_id'].':'.(string) $request->ip();
        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $seconds = max(1, RateLimiter::availableIn($throttleKey));

            return ApiResponse::error(
                'auth.locked',
                "Too many failed PIN attempts. Try again in {$seconds} seconds.",
                423,
                ['retry_after_seconds' => $seconds],
            )->header('Retry-After', (string) $seconds);
        }

        $check = TerminalController::verifyKioskAdminPin(
            $ctx['store'],
            $pin,
            $ctx['counter_id'],
            (string) ($ctx['counter']->code ?? '')
        );
        if (! $check['ok']) {
            if (($check['status'] ?? 422) === 403) {
                return ApiResponse::error('auth.pin_not_configured', $check['message'] ?? 'Kiosk Admin PIN is not configured.', 403);
            }
            RateLimiter::hit($throttleKey, 900);

            return ApiResponse::error('auth.invalid_pin', $check['message'] ?? 'Invalid Kiosk Admin PIN.', 422);
        }
        RateLimiter::clear($throttleKey);

        return $ctx;
    }

    /** GET /api/v1/kiosk/admin/dashboard */
    public function adminDashboard(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskAdminContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        /** @var Store $store */
        $store = $ctx['store'];
        $counter = $ctx['counter'];
        $tz = $this->safeTimezone((string) ($store->timezone ?: 'Asia/Kolkata'));
        $startUtc = now($tz)->startOfDay()->setTimezone(config('app.timezone', 'UTC'));
        $endUtc = now($tz)->endOfDay()->setTimezone(config('app.timezone', 'UTC'));

        $settings = is_array($store->settings) ? $store->settings : [];
        $kioskSettings = TerminalController::resolveKioskSettings($store);
        $onlineCfg = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];
        $storeLogoUrl = $settings['logo_url']
            ?? $onlineCfg['branding']['logoUrl']
            ?? $onlineCfg['basics']['logoUrl']
            ?? null;

        $todayOrders = DB::table('orders')
            ->where('tenant_id', $ctx['tenant_id'])
            ->where('store_id', $ctx['store_id'])
            ->whereBetween('created_at', [$startUtc, $endUtc])
            ->whereNotIn('status', ['cancelled', 'rejected', 'voided'])
            ->get(['id', 'status', 'payment_status', 'channel', 'total_paise']);

        $activeStoreOrders = DB::table('orders')
            ->where('tenant_id', $ctx['tenant_id'])
            ->where('store_id', $ctx['store_id'])
            ->whereNotIn('status', ['delivered', 'picked_up', 'cancelled', 'rejected', 'voided'])
            ->get(['id', 'status', 'payment_status']);

        $needsAttention = [
            'pending' => $activeStoreOrders->filter(fn ($o) => in_array((string) $o->status, ['placed', 'accepted'], true))->count(),
            'packing' => $activeStoreOrders->filter(fn ($o) => (string) $o->status === 'packing')->count(),
            'ready' => $activeStoreOrders->filter(fn ($o) => in_array((string) $o->status, ['ready', 'ready_for_pickup', 'partner_assigned'], true))->count(),
            'unpaid' => $activeStoreOrders->filter(fn ($o) => (string) $o->status === 'awaiting_payment' || in_array((string) $o->payment_status, ['unpaid', 'pending'], true))->count(),
        ];

        $todayRevenuePaise = (int) $todayOrders->sum('total_paise');
        $paidOrdersCount = $todayOrders->filter(
            fn ($o) => in_array(strtolower((string) ($o->payment_status ?? '')), ['paid', 'captured'], true)
        )->count();

        $allItems = DB::table('store_items')
            ->where('store_id', $ctx['store_id'])
            ->where('status', 'active')
            ->whereNull('deleted_at')
            ->get(['id', 'is_available', 'details']);

        $hiddenItemsCount = $allItems->filter(function ($item): bool {
            if (($item->is_available ?? true) === false || (int) ($item->is_available ?? 1) === 0) {
                return true;
            }
            $details = is_string($item->details) ? (json_decode($item->details, true) ?: []) : (is_array($item->details) ? $item->details : []);

            return ($details['kiosk_visible'] ?? true) === false;
        })->count();

        $recentOrdersRaw = DB::table('orders')
            ->where('tenant_id', $ctx['tenant_id'])
            ->where('store_id', $ctx['store_id'])
            ->orderByDesc('created_at')
            ->limit(15)
            ->get([
                'id', 'number', 'token_number', 'pickup_qr', 'status', 'packing_status',
                'payment_status', 'payment_method', 'channel', 'customer_name', 'customer_phone',
                'subtotal_paise', 'discount_paise', 'total_paise', 'address_snapshot', 'created_at',
            ]);

        $recentIds = $recentOrdersRaw->pluck('id')->all();
        $recentLinesByOrder = $recentIds === []
            ? collect()
            : DB::table('order_lines')
                ->whereIn('order_id', $recentIds)
                ->get(['id', 'order_id', 'store_item_id', 'name_snapshot', 'qty', 'unit_price_paise'])
                ->groupBy('order_id');

        $recentOrders = $recentOrdersRaw->map(function ($o) use ($recentLinesByOrder): array {
            $snap = is_string($o->address_snapshot ?? null)
                ? (json_decode($o->address_snapshot, true) ?: [])
                : (is_array($o->address_snapshot ?? null) ? $o->address_snapshot : []);
            $oLines = ($recentLinesByOrder->get($o->id) ?? collect())->map(function ($l): array {
                $lineTotal = (int) round((float) $l->qty * (int) $l->unit_price_paise);

                return [
                    'id' => (string) $l->id,
                    'store_item_id' => (string) $l->store_item_id,
                    'name' => (string) $l->name_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'line_total_paise' => $lineTotal,
                    'total_paise' => $lineTotal,
                ];
            })->values()->all();

            return [
                'id' => (string) $o->id,
                'number' => (string) $o->number,
                'token_number' => $o->token_number !== null ? (int) $o->token_number : null,
                'pickup_qr' => $o->pickup_qr ?? null,
                'status' => (string) $o->status,
                'packing_status' => (string) ($o->packing_status ?: 'new'),
                'payment_status' => (string) ($o->payment_status ?? 'unpaid'),
                'payment_method' => (string) ($o->payment_method ?: 'upi_qr'),
                'payment_reference' => $snap['payment_reference'] ?? $snap['transaction_id'] ?? null,
                'channel' => (string) ($o->channel ?: 'online'),
                'customer_name' => (string) ($o->customer_name ?: 'Kiosk Guest'),
                'customer_phone' => $o->customer_phone ?? null,
                'subtotal_paise' => (int) ($o->subtotal_paise ?? 0),
                'tax_paise' => (int) ($snap['tax_paise'] ?? ((int) ($snap['cgst_paise'] ?? 0) + (int) ($snap['sgst_paise'] ?? 0) + (int) ($snap['igst_paise'] ?? 0) + (int) ($snap['cess_paise'] ?? 0))),
                'discount_paise' => (int) ($o->discount_paise ?? 0),
                'carry_bag_fee_paise' => (int) ($snap['carry_bag_fee_paise'] ?? 0),
                'total_paise' => (int) ($o->total_paise ?? 0),
                'items_count' => (float) collect($oLines)->sum('qty'),
                'items' => $oLines,
                'lines' => $oLines,
                'created_at' => IsoTime::toIso($o->created_at),
            ];
        })->values()->all();

        $updateInfo = self::resolveKioskUpdateInfo(
            (string) ($request->query('platform') ?: 'android'),
            (string) ($request->query('app_version') ?: '0.0.0'),
        );

        return ApiResponse::ok([
            'store_name' => (string) $store->name,
            'store_logo_url' => $storeLogoUrl,
            'terminal_name' => (string) ($counter->name ?? 'Kiosk Terminal'),
            'ordering_enabled' => ($kioskSettings['enabled'] ?? true) !== false,
            'today_orders_count' => $todayOrders->count(),
            'today_revenue_paise' => $todayRevenuePaise,
            'kiosk_orders_count' => $todayOrders->filter(fn ($o) => (string) ($o->channel ?? '') === 'kiosk')->count(),
            'pending_orders_count' => (int) $needsAttention['pending'],
            'paid_orders_count' => $paidOrdersCount,
            'packing_orders_count' => (int) $needsAttention['packing'],
            'ready_orders_count' => (int) $needsAttention['ready'],
            'unpaid_orders_count' => (int) $needsAttention['unpaid'],
            'needs_attention' => $needsAttention,
            'hidden_items_count' => $hiddenItemsCount,
            'total_items_count' => $allItems->count(),
            'recent_orders' => $recentOrders,
            'update_info' => $updateInfo,
        ]);
    }

    /** GET /api/v1/kiosk/admin/orders */
    public function adminOrders(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskAdminContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $query = DB::table('orders')
            ->where('tenant_id', $ctx['tenant_id'])
            ->where('store_id', $ctx['store_id']);

        if ($request->filled('channel') && strtolower((string) $request->query('channel')) !== 'all') {
            $query->where('channel', (string) $request->query('channel'));
        }
        if ($request->filled('status')) {
            $statusFilter = strtolower(trim((string) $request->query('status')));
            if ($statusFilter !== '' && $statusFilter !== 'all') {
                match ($statusFilter) {
                    'pending' => $query->whereIn('status', [
                        'placed', 'accepted', 'awaiting_payment', 'packing', 'ready', 'ready_for_pickup', 'partner_assigned',
                    ]),
                    'paid' => $query->whereIn('payment_status', ['paid', 'captured'])
                        ->whereNotIn('status', ['cancelled', 'rejected', 'voided']),
                    'completed' => $query->whereIn('status', ['picked_up', 'delivered']),
                    'cancelled' => $query->whereIn('status', ['cancelled', 'rejected', 'voided']),
                    default => $query->where('status', $statusFilter),
                };
            }
        }

        $rows = $query->orderByDesc('created_at')->limit(100)->get([
            'id', 'number', 'token_number', 'pickup_qr', 'status', 'packing_status',
            'payment_status', 'payment_method', 'channel', 'fulfillment',
            'customer_name', 'customer_phone', 'subtotal_paise', 'discount_paise',
            'total_paise', 'address_snapshot', 'created_at',
        ]);

        $ids = $rows->pluck('id')->all();
        $linesByOrder = $ids === []
            ? collect()
            : DB::table('order_lines')
                ->whereIn('order_id', $ids)
                ->get(['id', 'order_id', 'store_item_id', 'name_snapshot', 'qty', 'unit_price_paise'])
                ->groupBy('order_id');

        $orders = $rows->map(function ($o) use ($linesByOrder): array {
            $snap = is_string($o->address_snapshot ?? null)
                ? (json_decode($o->address_snapshot, true) ?: [])
                : (is_array($o->address_snapshot ?? null) ? $o->address_snapshot : []);
            $oLines = ($linesByOrder->get($o->id) ?? collect())->map(function ($l): array {
                $lineTotal = (int) round((float) $l->qty * (int) $l->unit_price_paise);

                return [
                    'id' => (string) $l->id,
                    'store_item_id' => (string) $l->store_item_id,
                    'name' => (string) $l->name_snapshot,
                    'qty' => (float) $l->qty,
                    'unit_price_paise' => (int) $l->unit_price_paise,
                    'line_total_paise' => $lineTotal,
                    'total_paise' => $lineTotal,
                ];
            })->values()->all();

            return [
                'id' => (string) $o->id,
                'number' => (string) $o->number,
                'token_number' => $o->token_number !== null ? (int) $o->token_number : null,
                'pickup_qr' => $o->pickup_qr ?? null,
                'status' => (string) $o->status,
                'packing_status' => (string) ($o->packing_status ?: 'new'),
                'payment_status' => (string) ($o->payment_status ?? 'unpaid'),
                'payment_method' => (string) ($o->payment_method ?: 'upi_qr'),
                'payment_reference' => $snap['payment_reference'] ?? $snap['transaction_id'] ?? null,
                'channel' => (string) ($o->channel ?: 'online'),
                'fulfillment' => (string) ($o->fulfillment ?: 'pickup'),
                'customer_name' => (string) ($o->customer_name ?: 'Kiosk Guest'),
                'customer_phone' => $o->customer_phone ?? null,
                'subtotal_paise' => (int) ($o->subtotal_paise ?? 0),
                'tax_paise' => (int) ($snap['tax_paise'] ?? ((int) ($snap['cgst_paise'] ?? 0) + (int) ($snap['sgst_paise'] ?? 0) + (int) ($snap['igst_paise'] ?? 0) + (int) ($snap['cess_paise'] ?? 0))),
                'discount_paise' => (int) ($o->discount_paise ?? 0),
                'carry_bag_fee_paise' => (int) ($snap['carry_bag_fee_paise'] ?? 0),
                'total_paise' => (int) ($o->total_paise ?? 0),
                'items_count' => (float) collect($oLines)->sum('qty'),
                'items' => $oLines,
                'lines' => $oLines,
                'created_at' => IsoTime::toIso($o->created_at),
            ];
        })->values()->all();

        return ApiResponse::ok(['orders' => $orders]);
    }

    /** GET /api/v1/kiosk/admin/day-end-report */
    public function adminDayEndReport(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskAdminContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        /** @var Store $store */
        $store = $ctx['store'];
        $tz = $this->safeTimezone((string) ($store->timezone ?: 'Asia/Kolkata'));
        $dateStr = (string) ($request->query('date') ?: now($tz)->toDateString());
        try {
            $dayStart = Carbon::parse($dateStr, $tz)->startOfDay()->setTimezone(config('app.timezone', 'UTC'));
            $dayEnd = Carbon::parse($dateStr, $tz)->endOfDay()->setTimezone(config('app.timezone', 'UTC'));
        } catch (\Throwable) {
            $dateStr = now($tz)->toDateString();
            $dayStart = now($tz)->startOfDay()->setTimezone(config('app.timezone', 'UTC'));
            $dayEnd = now($tz)->endOfDay()->setTimezone(config('app.timezone', 'UTC'));
        }

        // Completed POS / invoiced sales for this store today
        $sales = DB::table('sales')
            ->where('tenant_id', $ctx['tenant_id'])
            ->where('store_id', $ctx['store_id'])
            ->where('status', 'completed')
            ->whereBetween('created_at', [$dayStart, $dayEnd])
            ->get(['id', 'order_id', 'subtotal_paise', 'discount_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'total_paise']);

        // Active / completed store & kiosk orders today
        $orders = DB::table('orders')
            ->where('tenant_id', $ctx['tenant_id'])
            ->where('store_id', $ctx['store_id'])
            ->whereNotIn('status', ['cancelled', 'rejected', 'voided', 'awaiting_payment'])
            ->whereBetween('created_at', [$dayStart, $dayEnd])
            ->get(['id', 'sale_id', 'channel', 'payment_method', 'subtotal_paise', 'discount_paise', 'total_paise', 'address_snapshot']);

        $linkedSaleOrderIds = $sales->pluck('order_id')->filter()->map(fn ($v) => (string) $v)->flip()->all();
        $unlinkedOrders = $orders->filter(fn ($o) => empty($o->sale_id) && ! isset($linkedSaleOrderIds[(string) $o->id]))->values();

        $kioskOrdersCount = $orders->filter(fn ($o) => (string) ($o->channel ?? '') === 'kiosk')->count();
        $ordersCount = $sales->count() + $unlinkedOrders->count();

        $netSalesPaise = 0;
        $discountPaise = 0;
        $taxPaise = 0;
        $cessPaise = 0;
        $byPayment = [];
        $topItemsMap = [];
        $taxSlabsMap = [];

        foreach ($sales as $s) {
            $saleCess = (int) ($s->cess_paise ?? 0);
            $netSalesPaise += (int) ($s->total_paise ?? 0);
            $discountPaise += (int) ($s->discount_paise ?? 0);
            $cessPaise += $saleCess;
            $taxPaise += (int) ($s->cgst_paise ?? 0) + (int) ($s->sgst_paise ?? 0) + (int) ($s->igst_paise ?? 0) + $saleCess;
        }

        $saleIds = $sales->pluck('id')->all();
        if ($saleIds !== []) {
            $salePayments = DB::table('sale_payments')
                ->whereIn('sale_id', $saleIds)
                ->get(['method', 'amount_paise', 'change_paise']);
            foreach ($salePayments as $p) {
                $m = strtolower((string) ($p->method ?: 'cash'));
                $amt = max(0, (int) $p->amount_paise - (int) ($p->change_paise ?? 0));
                if (! isset($byPayment[$m])) {
                    $byPayment[$m] = ['method' => $m, 'count' => 0, 'amount_paise' => 0];
                }
                $byPayment[$m]['count']++;
                $byPayment[$m]['amount_paise'] += $amt;
            }

            $saleLines = DB::table('sale_lines')
                ->whereIn('sale_id', $saleIds)
                ->get(['store_item_id', 'description_snapshot', 'qty', 'taxable_paise', 'gst_bps', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'line_total_paise']);
            foreach ($saleLines as $l) {
                $key = (string) ($l->store_item_id ?: $l->description_snapshot);
                if (! isset($topItemsMap[$key])) {
                    $topItemsMap[$key] = [
                        'store_item_id' => $l->store_item_id ? (string) $l->store_item_id : null,
                        'name' => (string) $l->description_snapshot,
                        'qty' => 0.0,
                        'revenue_paise' => 0,
                    ];
                }
                $topItemsMap[$key]['qty'] += (float) $l->qty;
                $topItemsMap[$key]['revenue_paise'] += (int) ($l->line_total_paise ?? 0);

                $bps = (int) ($l->gst_bps ?? 0);
                if (! isset($taxSlabsMap[$bps])) {
                    $taxSlabsMap[$bps] = [
                        'gst_bps' => $bps,
                        'rate_pct' => round($bps / 100, 2),
                        'taxable_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'igst_paise' => 0,
                        'cess_paise' => 0,
                        'total_tax_paise' => 0,
                    ];
                }
                $lineCess = (int) ($l->cess_paise ?? 0);
                $lineTax = (int) ($l->cgst_paise ?? 0) + (int) ($l->sgst_paise ?? 0) + (int) ($l->igst_paise ?? 0) + $lineCess;
                $taxSlabsMap[$bps]['taxable_paise'] += (int) ($l->taxable_paise ?? 0);
                $taxSlabsMap[$bps]['cgst_paise'] += (int) ($l->cgst_paise ?? 0);
                $taxSlabsMap[$bps]['sgst_paise'] += (int) ($l->sgst_paise ?? 0);
                $taxSlabsMap[$bps]['igst_paise'] += (int) ($l->igst_paise ?? 0);
                $taxSlabsMap[$bps]['cess_paise'] += $lineCess;
                $taxSlabsMap[$bps]['total_tax_paise'] += $lineTax;
            }
        }

        // Aggregate unlinked orders (e.g. prepaid kiosk orders before counter handover/invoicing)
        $unlinkedOrderIds = $unlinkedOrders->pluck('id')->all();
        foreach ($unlinkedOrders as $o) {
            $snap = is_string($o->address_snapshot ?? null)
                ? (json_decode($o->address_snapshot, true) ?: [])
                : (is_array($o->address_snapshot ?? null) ? $o->address_snapshot : []);
            $cgst = (int) ($snap['cgst_paise'] ?? 0);
            $sgst = (int) ($snap['sgst_paise'] ?? 0);
            $igst = (int) ($snap['igst_paise'] ?? 0);
            $cess = (int) ($snap['cess_paise'] ?? 0);
            $orderTax = $cgst + $sgst + $igst + $cess;
            $netSalesPaise += (int) ($o->total_paise ?? 0);
            $discountPaise += (int) ($o->discount_paise ?? 0);
            $cessPaise += $cess;
            $taxPaise += $orderTax;

            $m = strtolower((string) ($o->payment_method ?: 'upi_qr'));
            if (! isset($byPayment[$m])) {
                $byPayment[$m] = ['method' => $m, 'count' => 0, 'amount_paise' => 0];
            }
            $byPayment[$m]['count']++;
            $byPayment[$m]['amount_paise'] += (int) ($o->total_paise ?? 0);

            $ratePct = (float) ($snap['cgst_pct'] ?? 0) + (float) ($snap['sgst_pct'] ?? 0) + (float) ($snap['igst_pct'] ?? 0);
            $bps = (int) round($ratePct * 100);
            if (! isset($taxSlabsMap[$bps])) {
                $taxSlabsMap[$bps] = [
                    'gst_bps' => $bps,
                    'rate_pct' => round($bps / 100, 2),
                    'taxable_paise' => 0,
                    'cgst_paise' => 0,
                    'sgst_paise' => 0,
                    'igst_paise' => 0,
                    'cess_paise' => 0,
                    'total_tax_paise' => 0,
                ];
            }
            $taxSlabsMap[$bps]['taxable_paise'] += max(0, (int) ($o->total_paise ?? 0) - $orderTax);
            $taxSlabsMap[$bps]['cgst_paise'] += $cgst;
            $taxSlabsMap[$bps]['sgst_paise'] += $sgst;
            $taxSlabsMap[$bps]['igst_paise'] += $igst;
            $taxSlabsMap[$bps]['cess_paise'] += $cess;
            $taxSlabsMap[$bps]['total_tax_paise'] += $orderTax;
        }

        if ($unlinkedOrderIds !== []) {
            $orderLines = DB::table('order_lines')
                ->whereIn('order_id', $unlinkedOrderIds)
                ->get(['store_item_id', 'name_snapshot', 'qty', 'unit_price_paise']);
            foreach ($orderLines as $l) {
                $key = (string) ($l->store_item_id ?: $l->name_snapshot);
                if (! isset($topItemsMap[$key])) {
                    $topItemsMap[$key] = [
                        'store_item_id' => $l->store_item_id ? (string) $l->store_item_id : null,
                        'name' => (string) $l->name_snapshot,
                        'qty' => 0.0,
                        'revenue_paise' => 0,
                    ];
                }
                $topItemsMap[$key]['qty'] += (float) $l->qty;
                $topItemsMap[$key]['revenue_paise'] += (int) round((float) $l->qty * (int) $l->unit_price_paise);
            }
        }

        $topItems = array_map(
            static fn (array $item): array => array_merge($item, [
                'total_paise' => (int) ($item['revenue_paise'] ?? 0),
            ]),
            array_values($topItemsMap)
        );
        usort($topItems, static fn (array $a, array $b): int => $b['revenue_paise'] <=> $a['revenue_paise']);
        $topItems = array_slice($topItems, 0, 10);

        $byPaymentList = array_map(
            static fn (array $row): array => array_merge($row, [
                'total_paise' => (int) ($row['amount_paise'] ?? 0),
            ]),
            array_values($byPayment)
        );

        ksort($taxSlabsMap);

        return ApiResponse::ok([
            'date' => $dateStr,
            'store_id' => (string) $store->id,
            'store_name' => (string) $store->name,
            'orders_count' => $ordersCount,
            'kiosk_orders_count' => $kioskOrdersCount,
            'gross_sales_paise' => $netSalesPaise + $discountPaise,
            'tax_paise' => $taxPaise,
            'cess_paise' => $cessPaise,
            'discount_paise' => $discountPaise,
            'discounts_paise' => $discountPaise,
            'net_sales_paise' => $netSalesPaise,
            'today_revenue_paise' => $netSalesPaise,
            'by_payment_method' => $byPaymentList,
            'payment_breakdown' => $byPaymentList,
            'top_items' => $topItems,
            'tax_slabs' => array_values($taxSlabsMap),
        ]);
    }

    /** POST /api/v1/kiosk/admin/ordering-status */
    public function adminOrderingStatus(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskAdminContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $data = $request->validate([
            'enabled' => ['required', 'boolean'],
        ]);

        /** @var Store $store */
        $store = $ctx['store'];
        $settings = is_array($store->settings) ? $store->settings : [];
        $kioskSettings = array_replace_recursive(
            TerminalController::defaultKioskSettings($store),
            is_array($settings['kiosk'] ?? null) ? $settings['kiosk'] : [],
        );
        $kioskSettings['enabled'] = (bool) $data['enabled'];
        $settings['kiosk'] = $kioskSettings;
        $store->settings = $settings;
        $store->save();

        return ApiResponse::ok([
            'store_id' => (string) $store->id,
            'enabled' => (bool) $data['enabled'],
            'ordering_enabled' => (bool) $data['enabled'],
        ]);
    }

    /** POST /api/v1/kiosk/admin/item-availability */
    public function adminItemAvailability(Request $request): JsonResponse
    {
        $ctx = $this->resolveKioskAdminContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }

        $data = $request->validate([
            'item_id' => ['required_without:store_item_id', 'nullable', 'uuid'],
            'store_item_id' => ['required_without:item_id', 'nullable', 'uuid'],
            'is_available' => ['required', 'boolean'],
        ]);

        $itemId = (string) ($data['item_id'] ?? $data['store_item_id']);

        $updated = DB::table('store_items')
            ->where('id', $itemId)
            ->where('store_id', $ctx['store_id'])
            ->where('tenant_id', $ctx['tenant_id'])
            ->whereNull('deleted_at')
            ->update([
                'is_available' => (bool) $data['is_available'],
                'updated_at' => now(),
            ]);

        if (! $updated) {
            return ApiResponse::error('resource.not_found', 'Store item not found.', 404);
        }

        return ApiResponse::ok([
            'item_id' => $itemId,
            'store_item_id' => $itemId,
            'is_available' => (bool) $data['is_available'],
        ]);
    }

    private function safeTimezone(string $raw): string
    {
        $clean = trim(explode(' ', $raw)[0] ?: 'Asia/Kolkata');

        return in_array($clean, timezone_identifiers_list(), true) ? $clean : 'Asia/Kolkata';
    }

    /** Optional Kiosk technician screen visibility toggle (requires Sanctum + terminal PIN) */
    public function updateVisibility(Request $request, SaleController $saleController): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }
        $request->merge([
            'branch_id' => $ctx['store_id'],
            'terminal_id' => $ctx['counter_id'],
        ]);

        return $saleController->publicKioskUpdateVisibility($request);
    }

    /** Optional Kiosk technician screen settings update (requires Sanctum + terminal PIN) */
    public function updateSettings(Request $request, SaleController $saleController): JsonResponse
    {
        $ctx = $this->resolveKioskContext($request);
        if ($ctx instanceof JsonResponse) {
            return $ctx;
        }
        $request->merge([
            'branch_id' => $ctx['store_id'],
            'terminal_id' => $ctx['counter_id'],
        ]);

        return $saleController->publicKioskSaveSettings($request);
    }
}
