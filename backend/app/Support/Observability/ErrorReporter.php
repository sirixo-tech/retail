<?php

declare(strict_types=1);

namespace App\Support\Observability;

use App\Modules\Pos\Models\TerminalDevice;
use App\Support\ErrorTelemetry;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Throwable;

/**
 * Production exception reporter with strict PII/secret protection.
 *
 * Enriches exceptions with non-PII operational identifiers (`tenant_id`, `store_id`,
 * `terminal_id`, `request_id`) and forwards to Sentry (`sentry/sentry-laravel`) when
 * installed and configured via `SENTRY_LARAVEL_DSN`, falling back cleanly to structured
 * JSON error logs via `Log::channel('stack')` with zero crashes when optional SDKs
 * are not installed.
 */
final class ErrorReporter
{
    /**
     * Capture and report an exception safely.
     *
     * @return array<string, mixed> Sanitized operational telemetry payload recorded.
     */
    public static function report(Throwable $e, ?Request $request = null): array
    {
        $req = $request ?? (app()->bound('request') ? request() : null);
        $context = self::buildContext($e, $req);

        $dsn = trim((string) config('sentry.dsn', ''));
        $sentryClass = '\\Sentry\\Laravel\\Facade';
        $forwardedToSentry = false;

        if ($dsn !== '' && class_exists($sentryClass)) {
            try {
                if (function_exists('\\Sentry\\configureScope')) {
                    \Sentry\configureScope(static function (object $scope) use ($context): void {
                        if (method_exists($scope, 'setTag')) {
                            foreach (['tenant_id', 'store_id', 'terminal_id', 'request_id'] as $tagKey) {
                                $val = $context[$tagKey] ?? null;
                                if (is_string($val) && $val !== '') {
                                    $scope->setTag($tagKey, $val);
                                }
                            }
                            $scope->setTag('http_status', (string) $context['http_status']);
                        }
                    });
                }

                $sentryClass::captureException($e);
                $forwardedToSentry = true;
            } catch (Throwable) {
                $forwardedToSentry = false;
            }
        }

        if (! $forwardedToSentry) {
            try {
                Log::channel('stack')->error(
                    '[SelfX ErrorReporter] '.$context['message'],
                    $context,
                );
            } catch (Throwable) {
                // Telemetry logging must never interrupt exception rendering.
            }
        }

        return $context;
    }

    /**
     * Assemble strictly non-PII operational context for an exception.
     *
     * @return array<string, mixed>
     */
    public static function buildContext(Throwable $e, ?Request $request = null): array
    {
        $status = $e instanceof HttpExceptionInterface ? $e->getStatusCode() : 500;
        $tenantCtx = app()->bound(TenantContext::class) ? app(TenantContext::class) : null;
        $actor = $request?->user();

        $tenantId = self::firstNonEmpty([
            $tenantCtx?->id(),
            $request?->attributes->get('token_tenant_id'),
            $actor instanceof TerminalDevice ? (string) $actor->tenant_id : null,
            $request && $request->hasSession() ? $request->session()->get('tenant_id') : null,
        ]);

        $storeId = self::firstNonEmpty([
            $tenantCtx?->storeId(),
            $request?->attributes->get('token_store_id'),
            $request?->attributes->get('header_store_id'),
            $actor instanceof TerminalDevice ? (string) $actor->store_id : null,
            $request && $request->hasSession() ? ($request->session()->get('active_store_id') ?: $request->session()->get('store_id')) : null,
        ]);

        $terminalId = self::firstNonEmpty([
            $request?->attributes->get('terminal_id'),
            $request?->attributes->get('token_counter_id'),
            $actor instanceof TerminalDevice ? (string) $actor->id : null,
        ]);

        $requestId = self::firstNonEmpty([
            $request?->attributes->get('request_id'),
            $request?->headers->get('X-Request-Id'),
            (string) Str::uuid7(),
        ]);

        return [
            'request_id' => $requestId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'terminal_id' => $terminalId,
            'exception_class' => $e::class,
            'message' => self::scrubMessage($e->getMessage()),
            'http_status' => $status,
            'file' => $e->getFile(),
            'line' => $e->getLine(),
            'method' => $request?->method(),
            'path' => $request ? '/'.ltrim($request->path(), '/') : null,
            'environment' => (string) config('sentry.environment', config('app.env', 'production')),
            'release' => config('sentry.release') ?: null,
        ];
    }

    private static function scrubMessage(string $message): string
    {
        $clean = ErrorTelemetry::scrubText($message);
        $clean = (string) preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', '[REDACTED_EMAIL]', $clean);
        $clean = (string) preg_replace('/\b(?:\+?\d[\d\s\-]{8,15}\d)\b/', '[REDACTED_PHONE]', $clean);

        return $clean;
    }

    /**
     * @param  list<mixed>  $candidates
     */
    private static function firstNonEmpty(array $candidates): ?string
    {
        foreach ($candidates as $candidate) {
            if (is_string($candidate)) {
                $trimmed = trim($candidate);
                if ($trimmed !== '') {
                    return $trimmed;
                }
            }
        }

        return null;
    }
}
