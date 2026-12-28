<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/**
 * Structured PII-scrubbing error telemetry reporter (OPS-14).
 *
 * Emits machine-parseable context to Laravel's configured log stack (compatible with
 * CloudWatch Logs JSON ingestion) and forwards unhandled 5xx exceptions to Sentry
 * via its lightweight Store API when SENTRY_DSN is configured in production.
 */
class ErrorTelemetry
{
    public static function report(Throwable $e, ?Request $request = null): void
    {
        $req = $request ?? (app()->bound('request') ? request() : null);
        $status = $e instanceof HttpExceptionInterface ? $e->getStatusCode() : 500;
        $eventId = str_replace('-', '', (string) Str::uuid());

        $context = [
            'event_id' => $eventId,
            'exception_class' => get_class($e),
            'http_status' => $status,
            'file' => $e->getFile(),
            'line' => $e->getLine(),
            'url' => $req ? self::scrubUrl((string) $req->fullUrl()) : null,
            'method' => $req?->method(),
            'ip' => $req?->ip(),
            'tenant_id' => $req && $req->hasSession() ? $req->session()->get('tenant_id') : null,
            'user_id' => $req?->user()?->id,
            'environment' => (string) config('observability.environment', config('app.env')),
            'release' => (string) config('observability.release', 'selfx-retail'),
        ];

        Log::error('[SelfX Error Tracker] '.self::scrubText($e->getMessage()), $context);

        if ($status < 500 || app()->runningUnitTests()) {
            return;
        }

        $dsn = trim((string) config('observability.sentry_dsn', ''));
        if ($dsn !== '') {
            self::sendToSentry($dsn, $eventId, $e, $context);
        }
    }

    /**
     * @param  array<string, mixed>  $data
     * @param  list<string>  $extraRedactKeys
     * @return array<string, mixed>
     */
    public static function scrubArray(array $data, array $extraRedactKeys = []): array
    {
        $configured = array_map('strtolower', (array) config('observability.redact_keys', []));
        $defaults = [
            'password',
            'secret',
            'token',
            'api_key',
            'apikey',
            'private_key',
            'webhook_secret',
            'key_secret',
            'salt',
            'passphrase',
            'client_secret',
            'signing_key',
            'authorization',
            'cookie',
            'card_number',
            'cvv',
            'pan_number',
            'aadhaar_or_gov_id',
            'bank_account_no',
        ];
        $extra = array_map('strtolower', $extraRedactKeys);
        $sensitive = array_values(array_unique(array_merge($defaults, $configured, $extra)));

        $out = [];
        foreach ($data as $k => $v) {
            $keyStr = (string) $k;
            if (self::isSensitiveKey($keyStr, $v, $sensitive, $extra)) {
                $out[$k] = '[REDACTED]';
            } elseif (is_array($v)) {
                $out[$k] = self::scrubArray($v, $extraRedactKeys);
            } elseif (is_string($v)) {
                $out[$k] = self::scrubText($v);
            } else {
                $out[$k] = $v;
            }
        }

        return $out;
    }

    /**
     * Determine whether a field key holds sensitive secret/PII material without
     * false-positively redacting benign domain settings like `pincode`, `barcode`,
     * `hsn_code`, `coupon_code`, `store_code`, or boolean toggles like `requireOtp`.
     *
     * @param  list<string>  $sensitive
     * @param  list<string>  $explicitExtra
     */
    public static function isSensitiveKey(string $key, mixed $value = null, array $sensitive = [], array $explicitExtra = []): bool
    {
        $lower = strtolower($key);
        $segments = preg_split('/[.\[\]]+/', $lower) ?: [$lower];
        $leaf = (string) end($segments);

        // Explicit caller-provided redact keys always win.
        foreach ($explicitExtra as $needle) {
            if ($needle !== '' && (str_contains($lower, $needle) || str_contains($leaf, $needle))) {
                return true;
            }
        }

        // Boolean configuration toggles (e.g., requireOtp, enable_pin, has_password) are not secrets.
        if (is_bool($value) && preg_match('/^(is_|has_|allow_|require|enable|disable|use_|show_|enforce_|auto_)|(_enabled|_required|_active|_allowed|_configured|_set)$/', $leaf) === 1) {
            return false;
        }

        if ($sensitive === []) {
            $sensitive = array_values(array_unique(array_merge([
                'password',
                'secret',
                'token',
                'api_key',
                'apikey',
                'private_key',
                'webhook_secret',
                'key_secret',
                'salt',
                'passphrase',
                'client_secret',
                'signing_key',
            ], array_map('strtolower', (array) config('observability.redact_keys', [])))));
        }

        foreach ($sensitive as $needle) {
            if ($needle === '') {
                continue;
            }

            // Ambiguous short needles need boundary-aware matching so pincode/barcode/hsn_code/requireOtp stay intact.
            if ($needle === 'pin') {
                if (is_bool($value)) {
                    continue;
                }
                if (preg_match('/(pincode|pin_code|pincodes|pin_location|pinned|shipping|mapping|recipient|pin_length|pin_expiry|pin_policy|pin_required|require_pin|enable_pin|pin_enabled)/', $leaf) === 1) {
                    continue;
                }
                if (preg_match('/(?:^|[_-])pin(?:$|[_-]|hash)/', $leaf) === 1) {
                    return true;
                }

                continue;
            }

            if ($needle === 'otp') {
                if (is_bool($value)) {
                    continue;
                }
                if (preg_match('/(require_?otp|enable_?otp|otp_enabled|otp_required|otp_length|otp_ttl|otp_expiry|otp_attempts|otp_mode|otp_channel)/', $leaf) === 1) {
                    continue;
                }
                if (preg_match('/(?:^|[_-])otp(?:$|[_-]|code|hash|value)/', $leaf) === 1) {
                    return true;
                }

                continue;
            }

            if ($needle === 'code') {
                // Only redact security/verification/auth codes, never domain identifiers like store_code, hsn_code, coupon_code, barcode.
                if (in_array($leaf, [
                    'otp_code',
                    'auth_code',
                    'oauth_code',
                    'verification_code',
                    'reset_code',
                    'recovery_code',
                    'backup_code',
                    'secret_code',
                    'access_code',
                    'security_code',
                ], true)) {
                    return true;
                }

                continue;
            }

            if (str_contains($leaf, $needle) || str_contains($lower, $needle)) {
                return true;
            }
        }

        return false;
    }

    public static function scrubUrl(string $url): string
    {
        $parts = parse_url($url);
        if (! is_array($parts)) {
            return '[URL_UNPARSEABLE]';
        }
        $clean = ($parts['scheme'] ?? 'https').'://'.($parts['host'] ?? '')
            .(isset($parts['port']) ? ':'.$parts['port'] : '')
            .($parts['path'] ?? '/');
        if (! empty($parts['query'])) {
            parse_str($parts['query'], $qs);
            $scrubbed = self::scrubArray($qs);
            if (array_key_exists('code', $scrubbed)) {
                $scrubbed['code'] = '[REDACTED]';
            }
            $clean .= '?'.http_build_query($scrubbed);
        }

        return $clean;
    }

    public static function scrubText(string $text): string
    {
        // Redact Bearer tokens, JWTs, and common API secret prefixes in exception messages
        $text = (string) preg_replace('/Bearer\s+[A-Za-z0-9\-._~+\/]+=*/i', 'Bearer [REDACTED]', $text);
        $text = (string) preg_replace('/\b(sk_live_|sk_test_|rzp_live_|rzp_test_|AIza[0-9A-Za-z\-_]{10,})[A-Za-z0-9_\-]*/', '[REDACTED_KEY]', $text);

        return mb_substr($text, 0, 1000);
    }

    /**
     * @param  array<string, mixed>  $context
     */
    private static function sendToSentry(string $dsn, string $eventId, Throwable $e, array $context): void
    {
        try {
            $parsed = parse_url($dsn);
            if (! is_array($parsed) || empty($parsed['scheme']) || empty($parsed['host']) || empty($parsed['user'])) {
                return;
            }
            $projectId = trim((string) ($parsed['path'] ?? ''), '/');
            if ($projectId === '' || ! ctype_digit($projectId)) {
                return;
            }
            $port = isset($parsed['port']) ? ':'.$parsed['port'] : '';
            $storeUrl = "{$parsed['scheme']}://{$parsed['host']}{$port}/api/{$projectId}/store/";
            $publicKey = (string) $parsed['user'];

            $payload = [
                'event_id' => $eventId,
                'timestamp' => now()->toIso8601String(),
                'platform' => 'php',
                'level' => 'error',
                'environment' => $context['environment'],
                'release' => $context['release'],
                'exception' => [
                    'values' => [[
                        'type' => get_class($e),
                        'value' => self::scrubText($e->getMessage()),
                    ]],
                ],
                'tags' => [
                    'http_status' => (string) $context['http_status'],
                    'method' => (string) ($context['method'] ?? 'CLI'),
                ],
                'extra' => [
                    'file' => $context['file'],
                    'line' => $context['line'],
                    'url' => $context['url'],
                    'tenant_id' => $context['tenant_id'],
                ],
            ];

            Http::withHeaders([
                'X-Sentry-Auth' => sprintf(
                    'Sentry sentry_version=7, sentry_client=selfx-telemetry/1.0, sentry_key=%s',
                    $publicKey
                ),
            ])->connectTimeout(1)->timeout(2)->post($storeUrl, $payload);
        } catch (Throwable) {
            // Telemetry must never break exception handling
        }
    }
}
