<?php

namespace App\Support\Licensing;

use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use RuntimeException;

/**
 * Offline-Verifiable Ed25519 Licensing Service (W7.2 — Option A Dedicated Licensed Edition).
 *
 * Uses PHP native `ext-sodium` Ed25519 detached signatures:
 *   Token format: `<base64url(json_payload)>.<base64url(64_byte_ed25519_signature)>`
 *
 * Guarantees:
 * - Zero external dependencies, 100% offline verification at runtime.
 * - Rejects any payload tampering, invalid signature, wrong domain, or expiry beyond `offline_grace_days`.
 * - Graceful retail-safe wind-down during the 14-day offline grace window.
 * - Zero-PII 24h heartbeat payload (strictly license compliance counts, never customer/sales/revenue data).
 */
class Ed25519LicenseService
{
    /**
     * Generate a fresh Ed25519 signing keypair (base64 encoded).
     *
     * @return array{public_key_b64: string, secret_key_b64: string}
     */
    public function generateKeypair(): array
    {
        $kp = sodium_crypto_sign_keypair();

        return [
            'public_key_b64' => base64_encode(sodium_crypto_sign_publickey($kp)),
            'secret_key_b64' => base64_encode(sodium_crypto_sign_secretkey($kp)),
        ];
    }

    /**
     * Sign a structured license payload with the SelfX Control Plane Ed25519 secret key.
     *
     * @param  array<string, mixed>  $payload
     */
    public function issue(array $payload, string $secretKeyB64): string
    {
        $secretKey = base64_decode($secretKeyB64, true);
        if ($secretKey === false || strlen($secretKey) !== SODIUM_CRYPTO_SIGN_SECRETKEYBYTES) {
            throw new RuntimeException('Invalid Ed25519 secret key length.');
        }

        $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
        $sig = sodium_crypto_sign_detached($json, $secretKey);

        return $this->b64urlEncode($json).'.'.$this->b64urlEncode($sig);
    }

    /**
     * Verify a license token offline against the baked Ed25519 public key.
     *
     * @return array{
     *   valid: bool,
     *   status: 'valid'|'grace'|'expired'|'invalid'|'missing',
     *   reason: ?string,
     *   payload: ?array<string, mixed>,
     *   limits: array<string, int>,
     *   modules: list<string>,
     *   expires_at: ?string,
     *   grace_ends_at: ?string
     * }
     */
    public function verify(
        ?string $licenseToken = null,
        ?string $publicKeyB64 = null,
        ?string $currentHost = null,
        ?Carbon $now = null,
    ): array {
        $token = $licenseToken ?? $this->resolveActiveToken();
        $pubB64 = $publicKeyB64 ?? (string) config('license.public_key_b64', '');

        if ($token === null || trim($token) === '') {
            return $this->fail('missing', 'No license key configured for this licensed deployment.');
        }

        $publicKey = base64_decode($pubB64, true);
        if ($publicKey === false || strlen($publicKey) !== SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES) {
            return $this->fail('invalid', 'License verification public key is missing or malformed.');
        }

        $parts = explode('.', trim($token));
        if (count($parts) !== 2) {
            return $this->fail('invalid', 'Malformed license key structure.');
        }

        $json = $this->b64urlDecode($parts[0]);
        $sig = $this->b64urlDecode($parts[1]);

        if ($json === false || $sig === false || strlen($sig) !== SODIUM_CRYPTO_SIGN_BYTES) {
            return $this->fail('invalid', 'Malformed license payload or signature encoding.');
        }

        if (! sodium_crypto_sign_verify_detached($sig, $json, $publicKey)) {
            return $this->fail('invalid', 'Ed25519 signature verification failed (license tampered or wrong issuer).');
        }

        $payload = json_decode($json, true);
        if (! is_array($payload) || empty($payload['license_id'])) {
            return $this->fail('invalid', 'License payload is not a valid JSON object.');
        }

        // Domain binding enforcement
        if ((bool) config('license.enforce_domain', true) && $currentHost !== null && $currentHost !== '') {
            $normHost = strtolower(trim(explode(':', $currentHost)[0] ?? $currentHost));
            $isLocalDev = in_array($normHost, ['localhost', '127.0.0.1'], true) && app()->environment(['local', 'testing']);
            $allowedDomains = array_map(
                static fn ($d) => strtolower(trim((string) $d)),
                is_array($payload['allowed_domains'] ?? null) ? $payload['allowed_domains'] : [],
            );

            if (! $isLocalDev && $allowedDomains !== [] && ! in_array($normHost, $allowedDomains, true)) {
                return $this->fail('invalid', "Host '{$normHost}' is not authorized by license {$payload['license_id']}.");
            }
        }

        $clock = $now ?? now();
        $graceDays = max(0, (int) ($payload['offline_grace_days'] ?? config('license.offline_grace_days', 14)));
        $expiresAt = ! empty($payload['expires_at']) ? Carbon::parse((string) $payload['expires_at']) : null;
        $graceEndsAt = $expiresAt?->copy()->addDays($graceDays);

        $limits = is_array($payload['limits'] ?? null)
            ? array_map(static fn ($v) => (int) $v, $payload['limits'])
            : [];
        $modules = is_array($payload['modules'] ?? null)
            ? array_values(array_map(static fn ($m) => strtolower(trim((string) $m)), $payload['modules']))
            : [];

        if ($expiresAt !== null && $clock->gt($expiresAt)) {
            if ($graceEndsAt !== null && $clock->lte($graceEndsAt)) {
                return [
                    'valid' => true,
                    'status' => 'grace',
                    'reason' => "License expired on {$expiresAt->toDateString()}; operating in {$graceDays}-day offline grace period until {$graceEndsAt->toDateString()}.",
                    'payload' => $payload,
                    'limits' => $limits,
                    'modules' => $modules,
                    'expires_at' => $expiresAt->toIso8601String(),
                    'grace_ends_at' => $graceEndsAt->toIso8601String(),
                ];
            }

            return [
                'valid' => false,
                'status' => 'expired',
                'reason' => "License {$payload['license_id']} expired past offline grace period ({$graceEndsAt?->toDateString()}).",
                'payload' => $payload,
                'limits' => [],
                'modules' => [],
                'expires_at' => $expiresAt->toIso8601String(),
                'grace_ends_at' => $graceEndsAt?->toIso8601String(),
            ];
        }

        return [
            'valid' => true,
            'status' => 'valid',
            'reason' => null,
            'payload' => $payload,
            'limits' => $limits,
            'modules' => $modules,
            'expires_at' => $expiresAt?->toIso8601String(),
            'grace_ends_at' => $graceEndsAt?->toIso8601String(),
        ];
    }

    /**
     * Resolve an Entitlement feature/limit key directly from the verified Ed25519 license.
     */
    public function entitlementValue(string $featureKey): int
    {
        $currentHost = null;
        if (app()->bound('request')) {
            try {
                $currentHost = request()->getHost();
            } catch (\Throwable) {
                $currentHost = null;
            }
        }

        $state = $this->verify(currentHost: $currentHost);
        if (! $state['valid']) {
            return 0;
        }

        $limits = $state['limits'];
        $modules = $state['modules'];

        if (str_starts_with($featureKey, 'limit.')) {
            $short = substr($featureKey, strlen('limit.'));
            $map = [
                'stores' => $limits['stores'] ?? 1,
                'warehouses' => $limits['warehouses'] ?? 1,
                'counters' => $limits['terminals'] ?? ($limits['counters'] ?? 5),
                'terminals' => $limits['terminals'] ?? ($limits['counters'] ?? 5),
                'staff' => $limits['staff'] ?? 25,
                'products' => $limits['products'] ?? -1,
                'orders_per_month' => $limits['orders_per_month'] ?? -1,
                'storage_mb' => $limits['storage_mb'] ?? -1,
                'sms_per_month' => $limits['sms_per_month'] ?? -1,
                'ai_credits_per_month' => $limits['ai_credits_per_month'] ?? -1,
            ];

            return (int) ($map[$short] ?? -1);
        }

        if (str_starts_with($featureKey, 'module.')) {
            $mod = strtolower(substr($featureKey, strlen('module.')));
            if (in_array('*', $modules, true) || in_array($mod, $modules, true)) {
                return 1;
            }
            // Alias groups (e.g. "ai" covers ai_reports/ai_assistant/ai_product_create)
            if (str_starts_with($mod, 'ai_') && in_array('ai', $modules, true)) {
                return 1;
            }

            return 0;
        }

        if (str_starts_with($featureKey, 'apps.')) {
            return in_array('*', $modules, true) || in_array('apps', $modules, true) || in_array($featureKey, $modules, true)
                ? 1
                : 0;
        }

        return 0;
    }

    /**
     * Zero-PII 24-hour license compliance heartbeat payload.
     * Strictly contains infrastructure & seat counts — NEVER customer, order, or revenue data.
     *
     * @return array<string, mixed>
     */
    public function buildHeartbeatPayload(): array
    {
        $state = $this->verify();
        $activeStores = Schema::hasTable('stores')
            ? DB::table('stores')->where('status', 'active')->whereNull('deleted_at')->count()
            : 0;
        $activeTerminals = Schema::hasTable('counters')
            ? DB::table('counters')->where('status', 'active')->count()
            : 0;

        return [
            'license_id' => $state['payload']['license_id'] ?? null,
            'deployment_mode' => (string) config('deployment.mode', 'saas'),
            'release_channel' => (string) config('deployment.release_channel', 'stable'),
            'php_version' => PHP_VERSION,
            'active_stores_count' => $activeStores,
            'active_terminals_count' => $activeTerminals,
            'status' => $state['status'],
            'reported_at' => now()->toIso8601String(),
        ];
    }

    public function resolveActiveToken(): ?string
    {
        if (Schema::hasTable('platform_config_store')) {
            $stored = DB::table('platform_config_store')->where('key', 'licensed_edition_key')->value('value');
            if (is_string($stored) && trim($stored) !== '') {
                return trim($stored);
            }
        }

        $envKey = config('license.license_key');

        return is_string($envKey) && trim($envKey) !== '' ? trim($envKey) : null;
    }

    /**
     * @return array{
     *   valid: bool,
     *   status: 'invalid'|'missing',
     *   reason: string,
     *   payload: null,
     *   limits: array<string, int>,
     *   modules: list<string>,
     *   expires_at: null,
     *   grace_ends_at: null
     * }
     */
    private function fail(string $status, string $reason): array
    {
        return [
            'valid' => false,
            'status' => $status,
            'reason' => $reason,
            'payload' => null,
            'limits' => [],
            'modules' => [],
            'expires_at' => null,
            'grace_ends_at' => null,
        ];
    }

    private function b64urlEncode(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }

    private function b64urlDecode(string $encoded): string|false
    {
        $pad = strlen($encoded) % 4;
        if ($pad > 0) {
            $encoded .= str_repeat('=', 4 - $pad);
        }

        return base64_decode(strtr($encoded, '-_', '+/'), true);
    }
}
