<?php

namespace App\Modules\Platform\Services;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;

/**
 * Firebase Cloud Messaging (FCM) HTTP v1 client with Service Account OAuth2 JWT exchange (FLOW-13).
 */
class FcmHttpV1Service
{
    private const TOKEN_URI = 'https://oauth2.googleapis.com/token';

    private const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

    /**
     * Exchange a Google Service Account JSON key for a short-lived OAuth2 access token (cached 50m).
     *
     * @param  array<string, mixed>  $serviceAccount
     * @return array{ok: bool, access_token?: string, error?: string}
     */
    public function accessToken(array $serviceAccount): array
    {
        $clientEmail = trim((string) ($serviceAccount['client_email'] ?? ''));
        $privateKey = (string) ($serviceAccount['private_key'] ?? '');
        $projectId = trim((string) ($serviceAccount['project_id'] ?? ''));

        if ($clientEmail === '' || $privateKey === '' || $projectId === '') {
            return ['ok' => false, 'error' => 'Service Account JSON must contain project_id, client_email, and private_key.'];
        }

        if (! preg_match('/^[a-z0-9][a-z0-9._:-]{1,126}$/i', $projectId)) {
            return ['ok' => false, 'error' => 'Invalid Firebase project_id format.'];
        }

        // CRIT-09 / CRIT-23: Strictly allowlist Google OAuth2 token endpoint to prevent SSRF via untrusted service account JSON
        $suppliedTokenUri = trim((string) ($serviceAccount['token_uri'] ?? ''));
        if ($suppliedTokenUri !== '' && $suppliedTokenUri !== self::TOKEN_URI) {
            return ['ok' => false, 'error' => 'Invalid Service Account token_uri. Only https://oauth2.googleapis.com/token is allowed.'];
        }
        $tokenUri = self::TOKEN_URI;

        $cacheKey = 'fcm_oauth2_token:'.hash('sha256', $projectId.'|'.$clientEmail);
        $cached = Cache::get($cacheKey);
        if (is_string($cached) && $cached !== '') {
            return ['ok' => true, 'access_token' => $cached];
        }

        $now = time();
        $header = $this->base64UrlEncode((string) json_encode(['alg' => 'RS256', 'typ' => 'JWT']));
        $claims = $this->base64UrlEncode((string) json_encode([
            'iss' => $clientEmail,
            'scope' => self::SCOPE,
            'aud' => $tokenUri,
            'iat' => $now,
            'exp' => $now + 3600,
        ]));
        $signingInput = "{$header}.{$claims}";

        $signature = '';
        $signed = false;
        try {
            $keyResource = @openssl_pkey_get_private($privateKey);
            if ($keyResource !== false) {
                $signed = @openssl_sign($signingInput, $signature, $keyResource, OPENSSL_ALGO_SHA256);
            }
        } catch (\Throwable) {
            $signed = false;
        }

        if (! $signed || $signature === '') {
            return ['ok' => false, 'error' => 'Failed to sign OAuth2 JWT with the provided Service Account private_key.'];
        }

        $jwt = $signingInput.'.'.$this->base64UrlEncode($signature);

        try {
            $res = Http::asForm()
                ->connectTimeout(3)
                ->timeout(10)
                ->post($tokenUri, [
                    'grant_type' => 'urn:ietf:params:oauth:grant-type:jwt-bearer',
                    'assertion' => $jwt,
                ]);
        } catch (\Throwable $e) {
            Log::warning('[FCM v1] OAuth2 token exchange failed', ['error' => $e->getMessage()]);

            return ['ok' => false, 'error' => 'Unable to reach Google OAuth2 token endpoint.'];
        }

        $token = (string) ($res->json('access_token') ?? '');
        if (! $res->successful() || $token === '') {
            return [
                'ok' => false,
                'error' => (string) ($res->json('error_description') ?? $res->json('error') ?? ('OAuth2 HTTP '.$res->status())),
            ];
        }

        $ttl = max(60, min(3000, ((int) ($res->json('expires_in') ?? 3600)) - 300));
        Cache::put($cacheKey, $token, now()->addSeconds($ttl));

        return ['ok' => true, 'access_token' => $token];
    }

    /**
     * Send a single FCM HTTP v1 message (supports `validate_only` for credential verification).
     *
     * @param  array<string, mixed>  $serviceAccount
     * @param  array<string, string>  $data
     * @return array{ok: bool, message_id?: string, unregistered?: bool, error?: string}
     */
    public function sendToToken(
        array $serviceAccount,
        string $deviceToken,
        string $title,
        string $body,
        array $data = [],
        bool $validateOnly = false
    ): array {
        $projectId = trim((string) ($serviceAccount['project_id'] ?? ''));
        $auth = $this->accessToken($serviceAccount);
        if (! $auth['ok'] || empty($auth['access_token'])) {
            return ['ok' => false, 'error' => $auth['error'] ?? 'OAuth2 authentication failed.'];
        }

        $notification = [
            'title' => $title,
            'body' => $body,
        ];
        if (! empty($data['image_url']) && is_string($data['image_url']) && preg_match('#^https?://#i', trim($data['image_url']))) {
            $notification['image'] = trim($data['image_url']);
        }

        // F-31: Always include Android high-priority notification channel + APNs sound & content-available
        $channelId = (! empty($data['channel_id']) && is_string($data['channel_id']))
            ? trim($data['channel_id'])
            : 'selfx_general';
        $payload = [
            'validate_only' => $validateOnly,
            'message' => [
                'token' => $deviceToken,
                'notification' => $notification,
                'android' => [
                    'priority' => 'HIGH',
                    'notification' => [
                        'channel_id' => $channelId,
                        'sound' => 'default',
                    ],
                ],
                'apns' => [
                    'headers' => [
                        'apns-priority' => '10',
                    ],
                    'payload' => [
                        'aps' => [
                            'sound' => 'default',
                            'content-available' => 1,
                        ],
                    ],
                ],
            ],
        ];
        if ($data !== []) {
            $payload['message']['data'] = array_map('strval', $data);
        }

        $endpoint = 'https://fcm.googleapis.com/v1/projects/'.rawurlencode($projectId).'/messages:send';

        try {
            $res = Http::withToken((string) $auth['access_token'])
                ->acceptJson()
                ->connectTimeout(3)
                ->timeout(10)
                ->post($endpoint, $payload);
        } catch (\Throwable $e) {
            return ['ok' => false, 'error' => $e->getMessage()];
        }

        if ($res->successful()) {
            return [
                'ok' => true,
                'message_id' => (string) ($res->json('name') ?? ''),
            ];
        }

        $errorCode = strtoupper((string) (
            $res->json('error.details.0.errorCode')
            ?? $res->json('error.status')
            ?? ''
        ));
        $unregistered = in_array($errorCode, ['UNREGISTERED', 'INVALID_ARGUMENT', 'NOT_FOUND'], true)
            || $res->status() === 404;

        return [
            'ok' => false,
            'unregistered' => $unregistered,
            'error' => (string) ($res->json('error.message') ?? ('FCM HTTP '.$res->status())),
        ];
    }

    private function base64UrlEncode(string $raw): string
    {
        return rtrim(strtr(base64_encode($raw), '+/', '-_'), '=');
    }
}
