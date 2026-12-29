<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class RecordApiResponse
{
    public function handle(Request $request, Closure $next): Response
    {
        $started = microtime(true);
        $response = $next($request);

        if (! $request->is('api/*')) {
            return $response;
        }

        // Skip public binary asset downloads and SSE realtime streams so streaming never touches api_request_logs.
        if (
            $request->is('api/v1/public/asset/*') ||
            $request->is('api/v1/realtime/stream') ||
            $request->is('api/v1/public/orders/*/stream')
        ) {
            return $response;
        }

        // Skip high-frequency Print Agent / device polling (POST) so it never contends on SQLite write locks.
        if (
            $request->is('api/v1/agent/print-jobs/poll') ||
            $request->is('api/v1/agent/heartbeat') ||
            $request->is('api/v1/agent/print-jobs/*/ack') ||
            $request->is('api/v1/print-jobs/*/ack')
        ) {
            return $response;
        }

        // Skip high-frequency read-only polling routes so polling does not contend on SQLite write locks.
        if (
            $request->isMethod('GET') &&
            (
                $request->is('api/v1/health') ||
                $request->is('api/v1/orders') ||
                $request->is('api/v1/orders/poll-summary') ||
                $request->is('api/v1/approvals/pending-summary') ||
                $request->is('api/v1/notifications') ||
                $request->is('api/v1/delivery/orders') ||
                $request->is('api/v1/store-display/holds') ||
                $request->is('api/v1/print-jobs') ||
                $request->is('api/v1/printers') ||
                $request->is('api/v1/auth/staff/me')
            )
        ) {
            return $response;
        }

        try {
            $excerpt = $this->excerpt($response);
            DB::table('api_request_logs')->insert([
                'id' => (string) Str::uuid7(),
                'method' => substr($request->method(), 0, 12),
                'path' => substr('/'.$request->path(), 0, 255),
                'status' => $response->getStatusCode(),
                'duration_ms' => (int) round((microtime(true) - $started) * 1000),
                'ip' => $request->ip(),
                'actor_id' => $request->user()?->id,
                'response_excerpt' => $excerpt,
                'created_at' => now(),
            ]);
            if (random_int(1, 50) === 1) {
                $extra = DB::table('api_request_logs')->count() - 400;
                if ($extra > 0) {
                    $ids = DB::table('api_request_logs')->orderBy('created_at')->limit($extra)->pluck('id');
                    DB::table('api_request_logs')->whereIn('id', $ids)->delete();
                }
            }
        } catch (\Throwable) {
            // A log write must not change the API response.
        }

        return $response;
    }

    private const SENSITIVE_KEY_PATTERN = '/(token|secret|password|pin|otp|key|code|auth|qr|ticket|cookie|signature|phone|email|address|gstin|pan|totp|recovery)/i';

    private function excerpt(Response $response): string
    {
        $body = $response->getContent();
        $length = is_string($body) ? strlen($body) : 0;
        $summary = [
            'status' => $response->getStatusCode(),
            'ok' => $response->isSuccessful(),
            'content_length' => $length,
        ];

        if (is_string($body) && $body !== '' && $length <= 65536) {
            $decoded = json_decode($body, true);
            if (is_array($decoded)) {
                if (isset($decoded['meta']['request_id']) && is_string($decoded['meta']['request_id'])) {
                    $summary['request_id'] = $decoded['meta']['request_id'];
                }
                if (isset($decoded['error']) && is_array($decoded['error'])) {
                    if (isset($decoded['error']['code']) && is_string($decoded['error']['code'])) {
                        $summary['error_code'] = $decoded['error']['code'];
                    }
                    if (isset($decoded['error']['message']) && is_string($decoded['error']['message'])) {
                        $summary['error_message'] = mb_substr($this->redactString($decoded['error']['message']), 0, 240);
                    }
                } elseif (isset($decoded['error']) && is_string($decoded['error'])) {
                    $summary['error_code'] = $decoded['error'];
                }
                $summary['has_data'] = array_key_exists('data', $decoded) && $decoded['data'] !== null;
            }
        }

        $encoded = json_encode($this->redact($summary)) ?: '';

        return mb_substr($encoded, 0, 1500);
    }

    private function redact(mixed $value, ?string $key = null): mixed
    {
        if ($key !== null && $key !== 'error_code' && preg_match(self::SENSITIVE_KEY_PATTERN, $key) === 1) {
            return '[redacted]';
        }
        if (is_string($value)) {
            return $this->redactString($value);
        }
        if (! is_array($value)) {
            return $value;
        }
        $clean = [];
        foreach ($value as $childKey => $child) {
            $clean[$childKey] = $this->redact($child, is_string($childKey) ? $childKey : null);
        }

        return $clean;
    }

    private function redactString(string $value): string
    {
        $value = preg_replace('/\bBearer\s+[A-Za-z0-9\-._~+\/]+=*/i', 'Bearer [redacted]', $value) ?? $value;
        $value = preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', '[redacted-email]', $value) ?? $value;

        return $value;
    }
}
