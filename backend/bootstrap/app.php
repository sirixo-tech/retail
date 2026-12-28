<?php

use App\Http\Middleware\CheckPlatformMaintenance;
use App\Http\Middleware\DeprecatedRoute;
use App\Http\Middleware\EnforceLicenseValidity;
use App\Http\Middleware\EnforceSessionLifetime;
use App\Http\Middleware\EnforceTenantContext;
use App\Http\Middleware\EnsureDeploymentMode;
use App\Http\Middleware\EnsureKind;
use App\Http\Middleware\EnsurePasswordChanged;
use App\Http\Middleware\HydrateSessionFromHeader;
use App\Http\Middleware\IdempotencyMiddleware;
use App\Http\Middleware\PerformanceMonitoring;
use App\Http\Middleware\RecordApiResponse;
use App\Http\Middleware\RequireBusinessFeature;
use App\Http\Middleware\RequireBusinessModule;
use App\Http\Middleware\RequireEntitlement;
use App\Http\Middleware\RequirePermission;
use App\Http\Middleware\RequirePlatformPermission;
use App\Http\Middleware\SecurityHeaders;
use App\Http\Middleware\VerifyBrowserCsrf;
use App\Support\ApiResponse;
use App\Support\ErrorCode;
use App\Support\Observability\ErrorReporter;
use Illuminate\Auth\Access\AuthorizationException;
use Illuminate\Auth\AuthenticationException;
use Illuminate\Auth\Middleware\Authorize;
use Illuminate\Contracts\Auth\Middleware\AuthenticatesRequests;
use Illuminate\Contracts\Session\Middleware\AuthenticatesSessions;
use Illuminate\Cookie\Middleware\AddQueuedCookiesToResponse;
use Illuminate\Cookie\Middleware\EncryptCookies;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\HandlePrecognitiveRequests;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Http\Exceptions\PostTooLargeException;
use Illuminate\Http\Exceptions\ThrottleRequestsException;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Illuminate\Routing\Middleware\SubstituteBindings;
use Illuminate\Routing\Middleware\ThrottleRequests;
use Illuminate\Routing\Middleware\ThrottleRequestsWithRedis;
use Illuminate\Session\Middleware\StartSession;
use Illuminate\Session\TokenMismatchException;
use Illuminate\Support\Facades\Route;
use Illuminate\Validation\ValidationException;
use Illuminate\View\Middleware\ShareErrorsFromSession;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

$defaultTrustedProxies = '127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16';
$resolveTrustedProxies = static function (mixed $raw): array|string {
    if ($raw === null) {
        return [];
    }
    if (is_array($raw)) {
        return array_values(array_filter(
            array_map(static fn ($value): string => trim((string) $value), $raw),
            static fn (string $value): bool => $value !== ''
        ));
    }
    $trimmed = trim((string) $raw);
    if ($trimmed === '') {
        return [];
    }
    if ($trimmed === '*' || $trimmed === '**') {
        return $trimmed;
    }

    return array_values(array_filter(
        array_map('trim', explode(',', $trimmed)),
        static fn (string $value): bool => $value !== ''
    ));
};

$app = Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
        then: function () {
            Route::middleware('web')
                ->prefix('api/v1')
                ->group(base_path('routes/api.php'));
        },
    )
    ->withMiddleware(function (Middleware $middleware) use ($defaultTrustedProxies, $resolveTrustedProxies): void {
        $rawTrustedProxies = app()->bound('config')
            ? config('app.trusted_proxies', $defaultTrustedProxies)
            : env('TRUSTED_PROXIES', $defaultTrustedProxies);
        $trustedProxies = $resolveTrustedProxies($rawTrustedProxies);
        $middleware->trustProxies(
            at: $trustedProxies,
            headers: Request::HEADER_X_FORWARDED_FOR
                | Request::HEADER_X_FORWARDED_HOST
                | Request::HEADER_X_FORWARDED_PORT
                | Request::HEADER_X_FORWARDED_PROTO
                | Request::HEADER_X_FORWARDED_AWS_ELB,
        );

        $trustedHosts = app()->bound('config')
            ? (array) config('app.trusted_hosts', [])
            : array_values(array_filter(array_map('trim', explode(',', (string) env('APP_TRUSTED_HOSTS', '')))));
        if ($trustedHosts !== []) {
            $middleware->trustHosts(at: fn () => (array) config('app.trusted_hosts', $trustedHosts));
        }

        $middleware->replaceInGroup(
            'web',
            PreventRequestForgery::class,
            VerifyBrowserCsrf::class,
        );
        $middleware->alias([
            'kind' => EnsureKind::class,
            'password.changed' => EnsurePasswordChanged::class,
            'tenant.enforce' => EnforceTenantContext::class,
            'session.lifetime' => EnforceSessionLifetime::class,
            'perm' => RequirePermission::class,
            'platform.perm' => RequirePlatformPermission::class,
            'module' => RequireBusinessModule::class,
            'feature' => RequireBusinessFeature::class,
            'entitlement' => RequireEntitlement::class,
            'idempotent' => IdempotencyMiddleware::class,
            'deprecated' => DeprecatedRoute::class,
            'deployment.saas' => EnsureDeploymentMode::class,
        ]);
        $middleware->prependToGroup('web', HydrateSessionFromHeader::class);
        $middleware->append(SecurityHeaders::class);
        $middleware->append(CheckPlatformMaintenance::class);
        $middleware->append(EnforceLicenseValidity::class);
        $middleware->append(PerformanceMonitoring::class);
        $middleware->append(RecordApiResponse::class);
        // Critical for PostgreSQL FORCE ROW LEVEL SECURITY: EnforceTenantContext MUST run
        // strictly BEFORE SubstituteBindings so Eloquent route-model binding (e.g. Store::find)
        // executes with app.current_tenant_id / app.bypass_rls already set on the connection.
        $middleware->insertBeforeInGroup('web', SubstituteBindings::class, [
            EnforceTenantContext::class,
            EnforceSessionLifetime::class,
        ]);
        $middleware->priority([
            HandlePrecognitiveRequests::class,
            HydrateSessionFromHeader::class,
            EncryptCookies::class,
            AddQueuedCookiesToResponse::class,
            StartSession::class,
            ShareErrorsFromSession::class,
            VerifyBrowserCsrf::class,
            EnforceTenantContext::class,
            EnforceSessionLifetime::class,
            AuthenticatesRequests::class,
            ThrottleRequests::class,
            ThrottleRequestsWithRedis::class,
            AuthenticatesSessions::class,
            SubstituteBindings::class,
            Authorize::class,
        ]);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->report(function (Throwable $e) {
            ErrorReporter::report($e);
        });

        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );

        $exceptions->render(function (ValidationException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::VALIDATION_FAILED,
                    'Check the highlighted fields.',
                    422,
                    $e->errors(),
                );
            }
        });

        $exceptions->render(function (AuthenticationException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::AUTH_UNAUTHORIZED,
                    'Authentication required.',
                    401,
                );
            }
        });

        $exceptions->render(function (AuthorizationException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::PERMISSION_DENIED,
                    $e->getMessage() ?: 'You do not have permission to perform this action.',
                    403,
                );
            }
        });

        $exceptions->render(function (TokenMismatchException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::CSRF_MISMATCH,
                    'Session security token expired. Please refresh and try again.',
                    419,
                );
            }
        });

        $exceptions->render(function (NotFoundHttpException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::RESOURCE_NOT_FOUND,
                    'The requested resource was not found.',
                    404,
                );
            }
        });

        $exceptions->render(function (MethodNotAllowedHttpException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::HTTP_METHOD_NOT_ALLOWED,
                    'HTTP method not allowed for this endpoint.',
                    405,
                );
            }
        });

        $exceptions->render(function (PostTooLargeException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::PAYLOAD_TOO_LARGE,
                    'Upload exceeds server POST limit. Use chunked upload or raise PHP post_max_size / upload_max_filesize.',
                    413,
                );
            }
        });

        $exceptions->render(function (ThrottleRequestsException $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                $response = ApiResponse::error(
                    ErrorCode::RATE_LIMIT_EXCEEDED,
                    'Too many requests. Please slow down and try again shortly.',
                    429,
                );
                foreach ($e->getHeaders() as $k => $v) {
                    $response->headers->set((string) $k, (string) $v);
                }

                return $response;
            }
        });

        $exceptions->render(function (HttpExceptionInterface $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                $status = $e->getStatusCode();
                $code = match ($status) {
                    401 => ErrorCode::AUTH_UNAUTHORIZED,
                    403 => ErrorCode::PERMISSION_DENIED,
                    404 => ErrorCode::RESOURCE_NOT_FOUND,
                    405 => ErrorCode::HTTP_METHOD_NOT_ALLOWED,
                    413 => ErrorCode::PAYLOAD_TOO_LARGE,
                    419 => ErrorCode::CSRF_MISMATCH,
                    429 => ErrorCode::RATE_LIMIT_EXCEEDED,
                    503 => ErrorCode::PLATFORM_MAINTENANCE,
                    default => ErrorCode::SERVER_ERROR,
                };

                return ApiResponse::error(
                    $code,
                    $e->getMessage() ?: 'Request could not be completed.',
                    $status,
                );
            }
        });

        $exceptions->render(function (Throwable $e, Request $request) {
            if ($request->is('api/*') || $request->expectsJson()) {
                return ApiResponse::error(
                    ErrorCode::SERVER_ERROR,
                    config('app.debug') ? $e->getMessage() : 'An unexpected server error occurred.',
                    500,
                );
            }
        });
    })->create();

// Enforce fail-closed TrustProxies after service providers boot so blank TRUSTED_PROXIES=""
// always trusts zero proxies instead of falling back to wildcard '*'.
$app->booted(static function (Application $application) use ($resolveTrustedProxies): void {
    $configured = $application->bound('config')
        ? $application->make('config')->get('app.trusted_proxies')
        : env('TRUSTED_PROXIES');

    TrustProxies::at($resolveTrustedProxies($configured));
});

return $app;
