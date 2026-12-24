<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Support\Facades\Route;
use ReflectionClass;
use ReflectionMethod;

/**
 * Generates a complete, Flutter/TypeScript-codegen-ready OpenAPI 3.1.0 specification
 * directly from Laravel's live registered `/api/v1/*` routes, middleware metadata,
 * FormRequests, controller `$request->validate([...])` rules, and strongly-typed
 * mobile/core DTO schemas so API docs and client SDKs can never drift.
 */
final class OpenApiGenerator
{
    /**
     * @return array<string, mixed>
     */
    public function generate(): array
    {
        $paths = [];
        $tagsSet = [];
        $operationCount = 0;
        $contracts = $this->operationContracts();

        foreach (Route::getRoutes() as $route) {
            $uri = ltrim($route->uri(), '/');
            if (! str_starts_with($uri, 'api/v1/')) {
                continue;
            }

            $openApiPath = '/'.$uri;
            $methods = array_values(array_diff($route->methods(), ['HEAD', 'OPTIONS']));
            $segments = explode('/', substr($uri, strlen('api/v1/')));
            $tag = $this->resolveTag($segments);
            $tagsSet[$tag] = true;

            $middleware = $route->gatherMiddleware();
            $security = $this->resolveSecurity($openApiPath, $middleware);

            $tenantPerms = [];
            $platformPerms = [];
            $rateLimit = null;
            $idempotent = false;
            $deprecated = false;

            foreach ($middleware as $m) {
                if (! is_string($m)) {
                    continue;
                }
                if (str_starts_with($m, 'perm:')) {
                    $tenantPerms = array_merge($tenantPerms, array_filter(array_map('trim', explode(',', substr($m, 5)))));
                } elseif (str_starts_with($m, 'platform.perm:')) {
                    $platformPerms = array_merge($platformPerms, array_filter(array_map('trim', explode(',', substr($m, 14)))));
                } elseif (str_starts_with($m, 'throttle:')) {
                    $rateLimit = substr($m, 9);
                } elseif (str_starts_with($m, 'idempotent')) {
                    $idempotent = true;
                } elseif (str_starts_with($m, 'deprecated')) {
                    $deprecated = true;
                }
            }

            preg_match_all('/\{([^}]+)\}/', $openApiPath, $matches);
            $baseParams = [];
            foreach ($matches[1] ?? [] as $paramName) {
                $cleanName = rtrim($paramName, '?');
                $baseParams[] = [
                    'name' => $cleanName,
                    'in' => 'path',
                    'required' => ! str_ends_with($paramName, '?'),
                    'description' => $this->describePathParam($cleanName),
                    'schema' => $this->pathParamSchema($cleanName),
                ];
            }

            $supportsStoreHeader = $this->supportsStoreIdHeader($openApiPath, $middleware);
            $actionName = $route->getActionName();
            $extractedSchema = $this->extractValidationSchema($actionName);

            foreach ($methods as $method) {
                $m = strtolower($method);
                $upper = strtoupper($method);
                $operationCount++;
                $contractKey = $upper.' '.$openApiPath;
                $contract = $contracts[$contractKey] ?? null;

                $summary = is_array($contract) && isset($contract['summary'])
                    ? (string) $contract['summary']
                    : $this->buildOperationSummary($upper, $openApiPath, $actionName);

                $description = is_array($contract) && isset($contract['description'])
                    ? (string) $contract['description']
                    : $this->buildOperationDescription(
                        $upper,
                        $openApiPath,
                        $tag,
                        $actionName,
                        $security,
                        $tenantPerms,
                        $platformPerms,
                        $idempotent,
                        $deprecated,
                    );

                $opId = $this->buildOperationId($m, $openApiPath);

                $params = $baseParams;
                if ($supportsStoreHeader) {
                    $params[] = ['$ref' => '#/components/parameters/XStoreIdHeader'];
                }
                if ($idempotent || (in_array($m, ['post', 'put', 'patch'], true) && $this->supportsIdempotencyKey($openApiPath))) {
                    $params[] = ['$ref' => '#/components/parameters/IdempotencyKeyHeader'];
                }
                if ($m === 'get' && $openApiPath === '/api/v1/stores/{store}/items') {
                    $params[] = ['$ref' => '#/components/parameters/UpdatedSinceQuery'];
                }

                $successCode = is_array($contract) && isset($contract['statusCode'])
                    ? (string) $contract['statusCode']
                    : '200';
                $successSchema = $this->buildSuccessResponseSchema($contract);

                $responses = [
                    $successCode => [
                        'description' => is_array($contract) && isset($contract['responseDescription'])
                            ? (string) $contract['responseDescription']
                            : 'Successful response envelope',
                        'content' => [
                            'application/json' => [
                                'schema' => $successSchema,
                            ],
                        ],
                    ],
                ];

                if ($security !== []) {
                    $responses['401'] = [
                        'description' => 'Unauthenticated (missing, expired, or revoked Bearer token or session cookie)',
                        'content' => [
                            'application/json' => [
                                'schema' => ['$ref' => '#/components/schemas/ErrorEnvelope'],
                            ],
                        ],
                    ];
                    $responses['403'] = [
                        'description' => 'Forbidden (RBAC permission, branch scope, or module/plan entitlement gate)',
                        'content' => [
                            'application/json' => [
                                'schema' => ['$ref' => '#/components/schemas/ErrorEnvelope'],
                            ],
                        ],
                    ];
                }

                $responses['422'] = [
                    'description' => 'Validation or domain rule error',
                    'content' => [
                        'application/json' => [
                            'schema' => ['$ref' => '#/components/schemas/ErrorEnvelope'],
                        ],
                    ],
                ];

                $op = [
                    'operationId' => $opId,
                    'tags' => [$tag],
                    'summary' => $summary,
                    'description' => $description,
                    'security' => $security,
                    'responses' => $responses,
                ];

                if (in_array($m, ['post', 'put', 'patch'], true)) {
                    [$bodySchema, $bodyRequired] = $this->resolveRequestBodySchema($contract, $extractedSchema);
                    $op['requestBody'] = [
                        'required' => $bodyRequired,
                        'description' => is_array($contract) && isset($contract['requestDescription'])
                            ? (string) $contract['requestDescription']
                            : 'JSON request payload for '.$summary.'.',
                        'content' => [
                            'application/json' => [
                                'schema' => $bodySchema,
                            ],
                        ],
                    ];
                }

                if ($params !== []) {
                    $op['parameters'] = $params;
                }
                if ($tenantPerms !== []) {
                    $op['x-permissions'] = array_values(array_unique($tenantPerms));
                }
                if ($platformPerms !== []) {
                    $op['x-platform-permissions'] = array_values(array_unique($platformPerms));
                }
                if ($rateLimit !== null) {
                    $op['x-rate-limit'] = $rateLimit;
                }
                if ($idempotent) {
                    $op['x-idempotent'] = true;
                }
                if ($deprecated) {
                    $op['deprecated'] = true;
                }

                $paths[$openApiPath][$m] = $op;
            }
        }

        ksort($paths);
        $methodOrder = ['get', 'post', 'put', 'patch', 'delete'];
        $usedOperationIds = [];
        foreach ($paths as $pathKey => $methodMap) {
            $orderedMethods = [];
            foreach ($methodOrder as $verb) {
                if (isset($methodMap[$verb])) {
                    $orderedMethods[$verb] = $methodMap[$verb];
                }
            }
            foreach ($methodMap as $verb => $opDef) {
                if (! isset($orderedMethods[$verb])) {
                    $orderedMethods[$verb] = $opDef;
                }
            }
            foreach ($orderedMethods as $verb => &$opDef) {
                $baseOpId = (string) ($opDef['operationId'] ?? $this->buildOperationId($verb, $pathKey));
                $candidateId = $baseOpId;
                $suffix = 2;
                while (isset($usedOperationIds[$candidateId])) {
                    $candidateId = $baseOpId.'_'.$suffix;
                    $suffix++;
                }
                $usedOperationIds[$candidateId] = true;
                $opDef['operationId'] = $candidateId;
            }
            unset($opDef);
            $paths[$pathKey] = $orderedMethods;
        }
        $tags = array_map(static fn (string $t): array => ['name' => $t], array_keys($tagsSet));
        usort($tags, static fn (array $a, array $b): int => strcmp($a['name'], $b['name']));

        return [
            'openapi' => '3.1.0',
            'info' => [
                'title' => 'SelfX Retail Platform API',
                'version' => '1.2.0',
                'description' => 'Typed OpenAPI 3.1.0 contract frozen across Super Admin, Tenant Console, Flutter POS App, Flutter Kiosk App, Customer App, Driver App, Supplier App, Fleet Dispatch, and Storefront.',
            ],
            'servers' => [
                ['url' => rtrim((string) config('app.url'), '/')],
            ],
            'components' => [
                'securitySchemes' => $this->securitySchemes(),
                'parameters' => $this->sharedParameters(),
                'schemas' => $this->componentSchemas(),
            ],
            'tags' => $tags,
            'paths' => $paths,
            'x-total-endpoints' => count($paths),
            'x-total-paths' => count($paths),
            'x-total-operations' => $operationCount,
            'x-generated-at' => now()->toIso8601String(),
        ];
    }

    /**
     * Determine explicit OpenAPI `security` requirement for every `/api/v1/*` route.
     *
     * @param  array<int, mixed>  $middleware
     * @return array<int, array<string, array<int, string>>>
     */
    private function resolveSecurity(string $openApiPath, array $middleware): array
    {
        // 1. Print Agent machine-to-machine device bearer auth
        if (str_starts_with($openApiPath, '/api/v1/agent/')) {
            return [['bearerAuth' => []]];
        }

        // 2. Explicitly public endpoints (anonymous storefront, health, auth entrypoints)
        if ($this->isPublicRoute($openApiPath, $middleware)) {
            return [];
        }

        // 3. All authenticated routes (Sanctum Bearer, Session Cookie, Portal HMAC Bearer/Cookie, Org Kiosk Bearer)
        return [
            ['bearerAuth' => []],
            ['cookieAuth' => []],
        ];
    }

    /**
     * @param  array<int, mixed>  $middleware
     */
    private function isPublicRoute(string $openApiPath, array $middleware): bool
    {
        if (str_starts_with($openApiPath, '/api/v1/public/')) {
            return true;
        }
        if ($openApiPath === '/api/v1/health' || str_starts_with($openApiPath, '/api/v1/health/')) {
            return true;
        }
        if (str_starts_with($openApiPath, '/api/v1/open/') || str_starts_with($openApiPath, '/api/v1/telematics/ingest/')) {
            return true;
        }

        $hasAuthMiddleware = false;
        foreach ($middleware as $m) {
            if (is_string($m) && ($m === 'auth' || str_starts_with($m, 'auth:'))) {
                $hasAuthMiddleware = true;
                break;
            }
        }
        if ($hasAuthMiddleware) {
            return false;
        }

        $exactPublicPaths = [
            '/api/v1/platform/plans',
            '/api/v1/auth/staff/login',
            '/api/v1/auth/platform/login',
            '/api/v1/auth/staff/two-factor/challenge',
            '/api/v1/auth/platform/two-factor/challenge',
            '/api/v1/auth/forgot-password',
            '/api/v1/auth/reset-password',
            '/api/v1/auth/register-tenant',
            '/api/v1/auth/email/verify',
            '/api/v1/auth/google/verify',
            '/api/v1/auth/impersonation/accept',
            '/api/v1/auth/phone/request',
            '/api/v1/auth/phone/verify',
            '/api/v1/auth/phone/firebase',
            '/api/v1/driver-pwa/auth',
            '/api/v1/customer-portal/login',
            '/api/v1/customer-portal/request-otp',
            '/api/v1/customer-portal/verify-otp',
            '/api/v1/franchise-portal/login',
        ];
        if (in_array($openApiPath, $exactPublicPaths, true)) {
            return true;
        }

        $publicPrefixes = [
            '/api/v1/auth/login',
            '/api/v1/auth/register',
            '/api/v1/customer-portal/auth',
            '/api/v1/franchise-portal/auth',
        ];
        foreach ($publicPrefixes as $prefix) {
            if (str_starts_with($openApiPath, $prefix)) {
                return true;
            }
        }

        if (preg_match('#^/api/v1/staff-qr/\{[^}]+\}/(info|login|otp/request|otp/verify)$#', $openApiPath) === 1) {
            return true;
        }

        return false;
    }

    /**
     * @param  array<int, mixed>  $middleware
     */
    private function supportsStoreIdHeader(string $openApiPath, array $middleware): bool
    {
        if (str_starts_with($openApiPath, '/api/v1/public/') || str_starts_with($openApiPath, '/api/v1/platform/')) {
            return false;
        }
        if (in_array('kind:staff', $middleware, true)) {
            return true;
        }

        foreach (['/api/v1/stores/', '/api/v1/pos/', '/api/v1/orders', '/api/v1/fleet/', '/api/v1/warehouses/', '/api/v1/inventory/', '/api/v1/supplier-workspace/', '/api/v1/print-jobs', '/api/v1/printers'] as $prefix) {
            if (str_starts_with($openApiPath, $prefix)) {
                return true;
            }
        }

        return false;
    }

    private function supportsIdempotencyKey(string $openApiPath): bool
    {
        foreach (['/checkout', '/sales', '/kiosk/orders', '/returns', '/void', '/capture', '/refund', '/quick-restock'] as $needle) {
            if (str_contains($openApiPath, $needle)) {
                return true;
            }
        }

        return false;
    }

    /**
     * @param  array<string, mixed>|null  $contract
     * @param  array<string, mixed>|null  $extractedSchema
     * @return array{0: array<string, mixed>, 1: bool}
     */
    private function resolveRequestBodySchema(?array $contract, ?array $extractedSchema): array
    {
        if (is_array($contract) && isset($contract['requestSchema']) && is_string($contract['requestSchema'])) {
            return [
                ['$ref' => '#/components/schemas/'.$contract['requestSchema']],
                (bool) ($contract['requestRequired'] ?? true),
            ];
        }

        if (is_array($extractedSchema) && ! empty($extractedSchema['properties']) && is_array($extractedSchema['properties'])) {
            return [
                $extractedSchema,
                ! empty($extractedSchema['required']),
            ];
        }

        return [
            ['$ref' => '#/components/schemas/GenericMutationPayload'],
            false,
        ];
    }

    /**
     * @param  array<string, mixed>|null  $contract
     * @return array<string, mixed>
     */
    private function buildSuccessResponseSchema(?array $contract): array
    {
        if (! is_array($contract) || ! isset($contract['responseSchema'])) {
            return ['$ref' => '#/components/schemas/ApiEnvelope'];
        }

        $target = $contract['responseSchema'];
        if (is_string($target)) {
            $dataSchema = ['$ref' => '#/components/schemas/'.$target];
        } elseif (is_array($target) && isset($target['array']) && is_string($target['array'])) {
            $dataSchema = [
                'type' => 'array',
                'items' => ['$ref' => '#/components/schemas/'.$target['array']],
            ];
        } else {
            return ['$ref' => '#/components/schemas/ApiEnvelope'];
        }

        $metaRef = ! empty($contract['paginated'])
            ? '#/components/schemas/PaginatedMeta'
            : '#/components/schemas/ApiMeta';

        return [
            'type' => 'object',
            'required' => ['data', 'meta', 'error'],
            'properties' => [
                'data' => $dataSchema,
                'meta' => ['$ref' => $metaRef],
                'error' => ['type' => 'null'],
            ],
        ];
    }

    private function describePathParam(string $name): string
    {
        return match ($name) {
            'store' => 'Store or branch UUID identifier.',
            'warehouse' => 'Warehouse or dark-store location UUID identifier.',
            'slug' => 'Public URL slug identifying the store or organization.',
            'order' => 'Order UUID identifier.',
            'sale' => 'POS Sale UUID identifier.',
            'item', 'storeItemId' => 'Store item UUID identifier.',
            'vehicle' => 'Fleet vehicle UUID identifier.',
            'trip' => 'Fleet trip UUID identifier.',
            'stop' => 'Fleet trip stop UUID identifier.',
            'driver' => 'Staff driver profile UUID identifier.',
            'job' => 'Cloud print job UUID identifier.',
            'po' => 'Purchase order UUID identifier.',
            'quotation' => 'Supplier quotation UUID identifier.',
            'terminal', 'terminalId' => 'POS or Kiosk terminal UUID identifier.',
            'customer' => 'Customer UUID identifier.',
            'rule' => 'Recommendation rule UUID identifier.',
            'code' => 'Short pairing or lookup code.',
            default => 'Resource identifier (`'.$name.'`).',
        };
    }

    /**
     * @return array<string, mixed>
     */
    private function pathParamSchema(string $name): array
    {
        if (in_array($name, ['store', 'warehouse', 'order', 'sale', 'vehicle', 'trip', 'stop', 'driver', 'job', 'po', 'quotation', 'customer', 'storeItemId', 'rule', 'device', 'geofence', 'alert', 'promotion', 'priceList', 'review', 'card', 'subscription', 'transfer'], true)) {
            return ['type' => 'string', 'format' => 'uuid'];
        }

        return ['type' => 'string'];
    }

    /**
     * Build a clean, deterministic snake_case OpenAPI operationId with no double or trailing underscores.
     */
    private function buildOperationId(string $method, string $openApiPath): string
    {
        $cleanPath = preg_replace('#^/api/v1/#', '', $openApiPath) ?? ltrim($openApiPath, '/');
        $rawSegments = array_values(array_filter(explode('/', $cleanPath), static fn (string $s): bool => $s !== ''));

        $parts = [strtolower($method)];
        foreach ($rawSegments as $segment) {
            if (preg_match('/^\{([^}?]+)\??\}$/', $segment, $m) === 1) {
                $snakeParam = strtolower((string) preg_replace('/([a-z0-9])([A-Z])/', '$1_$2', $m[1]));
                $snakeParam = trim((string) preg_replace('/[^a-z0-9]+/', '_', $snakeParam), '_');
                if ($snakeParam !== '') {
                    $parts[] = 'by_'.$snakeParam;
                }
            } else {
                $snakeSeg = strtolower((string) preg_replace('/([a-z0-9])([A-Z])/', '$1_$2', $segment));
                $snakeSeg = trim((string) preg_replace('/[^a-z0-9]+/', '_', $snakeSeg), '_');
                if ($snakeSeg !== '') {
                    $parts[] = $snakeSeg;
                }
            }
        }

        $joined = trim((string) preg_replace('/_+/', '_', implode('_', $parts)), '_');

        return $joined !== '' ? $joined : strtolower($method).'_operation';
    }

    private function buildOperationSummary(string $method, string $openApiPath, mixed $actionName): string
    {
        $cleanPath = preg_replace('#^/api/v1/#', '', $openApiPath) ?? $openApiPath;
        $parts = array_values(array_filter(explode('/', $cleanPath), static fn (string $s): bool => $s !== '' && ! str_starts_with($s, '{')));
        $resource = $parts !== [] ? implode(' ', array_slice($parts, -2)) : 'resource';
        $resource = str_replace(['-', '_'], ' ', $resource);

        $verb = match ($method) {
            'GET' => str_ends_with($openApiPath, '}') ? 'Get' : 'List',
            'POST' => 'Create or execute',
            'PUT', 'PATCH' => 'Update',
            'DELETE' => 'Delete',
            default => ucfirst(strtolower($method)),
        };

        if (is_string($actionName) && str_contains($actionName, '@')) {
            [$controller, $action] = explode('@', $actionName, 2);
            $humanAction = trim((string) preg_replace('/([a-z])([A-Z])/', '$1 $2', $action));
            $humanController = str_replace('Controller', '', class_basename($controller));
            $humanController = trim((string) preg_replace('/([a-z])([A-Z])/', '$1 $2', $humanController));
            if ($humanAction !== '' && $humanController !== '') {
                return ucfirst(strtolower($humanAction)).' ('.$humanController.')';
            }
        }

        return $verb.' '.$resource;
    }

    /**
     * @param  array<int, array<string, array<int, string>>>  $security
     * @param  array<int, string>  $tenantPerms
     * @param  array<int, string>  $platformPerms
     */
    private function buildOperationDescription(
        string $method,
        string $openApiPath,
        string $tag,
        mixed $actionName,
        array $security,
        array $tenantPerms,
        array $platformPerms,
        bool $idempotent,
        bool $deprecated,
    ): string {
        $actionVerb = match ($method) {
            'GET' => 'Retrieves',
            'POST' => 'Processes or creates',
            'PUT', 'PATCH' => 'Updates',
            'DELETE' => 'Removes or revokes',
            default => 'Handles',
        };

        $handler = is_string($actionName) && str_contains($actionName, '@')
            ? class_basename($actionName)
            : $method.' '.$openApiPath;

        $authNote = $security === []
            ? 'Public endpoint (no authentication required).'
            : (isset($security[0]['bearerAuth']) && count($security) === 1
                ? 'Requires device Bearer authentication.'
                : 'Requires authenticated Bearer token or session cookie.');

        $parts = [
            sprintf('%s `%s` under %s (`%s`).', $actionVerb, $openApiPath, $tag, $handler),
            $authNote,
        ];

        if ($tenantPerms !== []) {
            $parts[] = 'Required tenant permissions: '.implode(', ', array_values(array_unique($tenantPerms))).'.';
        }
        if ($platformPerms !== []) {
            $parts[] = 'Required platform permissions: '.implode(', ', array_values(array_unique($platformPerms))).'.';
        }
        if ($idempotent) {
            $parts[] = 'Supports `Idempotency-Key` header for safe retry deduplication.';
        }
        if ($deprecated) {
            $parts[] = 'Deprecated alias — migrate clients to the canonical replacement route.';
        }

        return implode(' ', $parts);
    }

    /**
     * @return array<string, array<string, mixed>>
     */
    private function securitySchemes(): array
    {
        $sessionCookieName = (string) config('session.cookie', 'laravel_session');

        return [
            'bearerAuth' => [
                'type' => 'http',
                'scheme' => 'bearer',
                'bearerFormat' => 'Sanctum / Portal / Device Token',
                'description' => 'Bearer token authentication for Flutter POS, Kiosk App, Customer App, Driver App, Supplier App, and Go Print Agent (`Authorization: Bearer <token>`).',
            ],
            'cookieAuth' => [
                'type' => 'apiKey',
                'in' => 'cookie',
                'name' => $sessionCookieName,
                'description' => 'HttpOnly web session cookie with `X-XSRF-TOKEN` CSRF header for Console, Super Admin, and Storefront web clients.',
            ],
            'bearerSanctum' => [
                'type' => 'http',
                'scheme' => 'bearer',
                'bearerFormat' => 'Sanctum PersonalAccessToken',
                'description' => 'Legacy alias of `bearerAuth` issued via `POST /api/v1/auth/tokens` or device pairing.',
            ],
            'sessionCookie' => [
                'type' => 'apiKey',
                'in' => 'cookie',
                'name' => $sessionCookieName,
                'description' => 'Legacy alias of `cookieAuth` browser session cookie.',
            ],
        ];
    }

    /**
     * @return array<string, array<string, mixed>>
     */
    private function sharedParameters(): array
    {
        return [
            'XStoreIdHeader' => [
                'name' => 'X-Store-Id',
                'in' => 'header',
                'required' => false,
                'description' => 'Optional active store/branch UUID header for stateless Bearer mobile clients operating across multi-branch tenants.',
                'schema' => ['type' => 'string', 'format' => 'uuid'],
            ],
            'IdempotencyKeyHeader' => [
                'name' => 'Idempotency-Key',
                'in' => 'header',
                'required' => false,
                'description' => 'UUIDv4/v7 deduplication key (24h TTL) preventing duplicate charges, orders, or stock writes on flaky mobile retries.',
                'schema' => ['type' => 'string', 'maxLength' => 160],
            ],
            'UpdatedSinceQuery' => [
                'name' => 'updated_since',
                'in' => 'query',
                'required' => false,
                'description' => 'ISO-8601 UTC timestamp for incremental catalog delta sync (returns rows modified since cursor plus `meta.deleted_ids`).',
                'schema' => ['type' => 'string', 'format' => 'date-time'],
            ],
        ];
    }

    /**
     * Curated strongly-typed OpenAPI 3.1.0 request/response contracts for top mobile & core endpoints.
     *
     * @return array<string, array<string, mixed>>
     */
    private function operationContracts(): array
    {
        return [
            // Authentication, Token Rotation & Push Notifications
            'POST /api/v1/auth/tokens' => [
                'summary' => 'Issue personal access token',
                'description' => 'Issues a scoped Sanctum Personal Access Token for native mobile or desktop clients with device metadata.',
                'responseSchema' => 'TokenRefreshResponse',
                'statusCode' => '200',
            ],
            'POST /api/v1/auth/tokens/refresh' => [
                'summary' => 'Rotate and refresh Bearer token',
                'description' => 'Atomically revokes the current Sanctum Bearer token and returns a fresh sliding-window Bearer token for mobile apps.',
                'requestSchema' => 'GenericMutationPayload',
                'requestRequired' => false,
                'responseSchema' => 'TokenRefreshResponse',
            ],
            'GET /api/v1/auth/staff/me' => [
                'summary' => 'Fetch authenticated staff profile & capabilities',
                'description' => 'Returns the authenticated staff user, active tenant/store context, role, effective RBAC permissions, enabled modules, and plan entitlements.',
                'responseSchema' => 'StaffProfileDto',
            ],
            'POST /api/v1/public/pos/token-login' => [
                'summary' => 'POS/Kiosk staff email or phone password login',
                'description' => 'Authenticates an existing tenant staff account with email/phone and password and returns a Sanctum Bearer token plus accessible branches.',
                'responseSchema' => 'TokenRefreshResponse',
            ],
            'POST /api/v1/push/tokens' => [
                'summary' => 'Register staff push notification token',
                'description' => 'Registers or updates an FCM/APNs device token for authenticated staff or platform users.',
                'requestSchema' => 'PushTokenRequest',
                'responseSchema' => 'PushTokenResponse',
            ],
            'DELETE /api/v1/push/tokens' => [
                'summary' => 'Unregister staff push notification token',
                'description' => 'Deactivates a previously registered staff FCM/APNs push device token on sign-out.',
                'responseSchema' => 'PushTokenResponse',
            ],
            'POST /api/v1/driver-pwa/push-tokens' => [
                'summary' => 'Register driver app push token',
                'description' => 'Registers an FCM/APNs device token for the authenticated Delivery Driver to receive dispatch and stop alerts.',
                'requestSchema' => 'PushTokenRequest',
                'responseSchema' => 'PushTokenResponse',
            ],
            'DELETE /api/v1/driver-pwa/push-tokens' => [
                'summary' => 'Unregister driver app push token',
                'description' => 'Deactivates a driver push device token when logging out of the Driver App.',
                'responseSchema' => 'PushTokenResponse',
            ],
            'POST /api/v1/public/stores/{slug}/customer/push-tokens' => [
                'summary' => 'Register storefront customer push token',
                'description' => 'Registers an FCM/APNs device token for an authenticated Storefront / Customer App user for live order status alerts.',
                'requestSchema' => 'PushTokenRequest',
                'responseSchema' => 'PushTokenResponse',
            ],
            'DELETE /api/v1/public/stores/{slug}/customer/push-tokens' => [
                'summary' => 'Unregister storefront customer push token',
                'description' => 'Deactivates a customer push token when signing out of the Customer App.',
                'responseSchema' => 'PushTokenResponse',
            ],

            // POS App & Counter Checkout
            'GET /api/v1/stores/{store}/pos-bootstrap' => [
                'summary' => 'Bootstrap POS terminal state',
                'description' => 'Returns complete store settings, receipt/printer channels, accessible branches, terminals, categories, active shift, payment gateways, and sync pulse for Flutter/Web POS.',
                'responseSchema' => 'PosBootstrapResponse',
            ],
            'GET /api/v1/stores/{store}/pos-sync-pulse' => [
                'summary' => 'Poll POS catalog & order sync pulse',
                'description' => 'Lightweight watermark endpoint enabling POS clients to detect catalog, price, shift, or order changes without full polling.',
                'responseSchema' => 'PosSyncPulseResponse',
            ],
            'GET /api/v1/stores/{store}/items' => [
                'summary' => 'List store catalog items (with delta sync)',
                'description' => 'Returns paginated store items with prices, GST rates, live stock balances, canonical stock_status, and incremental `?updated_since=` delta sync metadata (`sync_cursor`, `has_more`, `deleted_ids`).',
                'responseSchema' => ['array' => 'StoreItemDto'],
                'paginated' => true,
            ],
            'POST /api/v1/stores/{store}/pos/quote' => [
                'summary' => 'Compute authoritative POS cart quote',
                'description' => 'Calculates penny-exact POS line totals, GST inclusive/exclusive breakdown, bill/coupon discounts, round-off, and grand total so Web and Flutter POS share identical math.',
                'requestSchema' => 'PosQuoteRequest',
                'responseSchema' => 'PosQuoteResponse',
            ],
            'POST /api/v1/stores/{store}/sales' => [
                'summary' => 'Complete POS counter sale',
                'description' => 'Commits a POS counter sale atomically with stock deduction, GST invoice numbering, split tenders, loyalty accrual, and optional cloud receipt printing. Supports `Idempotency-Key`.',
                'requestSchema' => 'SaleCreateRequest',
                'responseSchema' => 'SaleDto',
            ],
            'POST /api/v1/stores/{store}/sales/sync' => [
                'summary' => 'Sync offline POS sales batch',
                'description' => 'Replays queued offline POS sales using client-generated `client_uuid` idempotency keys and quarantines stock/price conflicts for review.',
                'requestSchema' => 'SaleOfflineSyncRequest',
                'responseSchema' => 'SaleDto',
            ],
            'GET /api/v1/stores/{store}/sales/find' => [
                'summary' => 'Search recent store sales',
                'description' => 'Searches recent POS bills by invoice number, customer phone, or barcode for reprints, returns, and voids.',
                'responseSchema' => ['array' => 'SaleDto'],
            ],
            'GET /api/v1/sales/{sale}/receipt' => [
                'summary' => 'Fetch POS sale thermal receipt payload',
                'description' => 'Returns structured receipt header, line items, GST split, tenders, and footer metadata for 58mm/80mm ESC/POS or A4 rendering.',
                'responseSchema' => 'SaleDto',
            ],
            'POST /api/v1/sales/{sale}/void' => [
                'summary' => 'Void a POS sale',
                'description' => 'Voids an eligible POS sale, reverses stock ledger entries, records audit trail, and honors cashier PIN verification.',
                'responseSchema' => 'SaleDto',
            ],
            'POST /api/v1/sales/{sale}/returns' => [
                'summary' => 'Create POS sale return or credit note',
                'description' => 'Processes partial or full line-item returns against a completed sale, restocks inventory, and issues cash/wallet/original-mode refund.',
                'responseSchema' => 'SaleDto',
            ],
            'GET /api/v1/orders' => [
                'summary' => 'List unified orders (POS, Online, Kiosk)',
                'description' => 'Lists store or tenant orders filtered by context (`pos`, `store_display`, `online`, `kiosk`), status, and date range.',
                'responseSchema' => ['array' => 'OrderDto'],
                'paginated' => true,
            ],
            'GET /api/v1/orders/{order}' => [
                'summary' => 'Get order detail',
                'description' => 'Returns full order header, fulfillment source, picked/substituted line items, payment ledger, and delivery assignment.',
                'responseSchema' => 'OrderDto',
            ],
            'POST /api/v1/orders/{order}/transitions' => [
                'summary' => 'Transition order lifecycle status',
                'description' => 'Advances an order along valid fulfillment state transitions (e.g., accepted -> packing -> ready -> dispatched -> delivered).',
                'responseSchema' => 'OrderDto',
            ],
            'POST /api/v1/orders/{order}/cancel' => [
                'summary' => 'Cancel order and trigger refund',
                'description' => 'Cancels an uncompleted order, releases reserved stock, and triggers configured prepaid/wallet refund workflow.',
                'responseSchema' => 'OrderDto',
            ],

            // Kiosk App & Org Hub Kiosk
            'GET /api/v1/kiosk/bootstrap' => [
                'summary' => 'Bootstrap Store Kiosk terminal',
                'description' => 'Returns paired store branding, kiosk theme, payment providers, print settings, and ordering availability for the Flutter Kiosk App.',
                'responseSchema' => 'KioskBootstrapResponse',
            ],
            'GET /api/v1/kiosk/catalog' => [
                'summary' => 'Fetch Kiosk menu catalog (ETag cached)',
                'description' => 'Returns kiosk-visible categories and products with prices, availability flags, and `ETag` conditional caching support.',
                'responseSchema' => 'KioskBootstrapResponse',
            ],
            'POST /api/v1/kiosk/orders' => [
                'summary' => 'Place self-service Kiosk order',
                'description' => 'Creates a paid or pay-at-counter Kiosk order with token number, pickup QR code, and `Idempotency-Key` deduplication.',
                'requestSchema' => 'KioskOrderRequest',
                'responseSchema' => 'OrderDto',
            ],
            'POST /api/v1/kiosk/admin/item-availability' => [
                'summary' => 'Toggle Kiosk item sold-out availability',
                'description' => 'PIN-gated Kiosk Admin action accepting either `store_item_id` or `item_id` to toggle live item availability.',
                'requestSchema' => 'KioskItemAvailabilityRequest',
                'responseSchema' => 'KioskItemAvailabilityResponse',
            ],
            'GET /api/v1/kiosk/admin/orders' => [
                'summary' => 'List Kiosk Admin orders',
                'description' => 'PIN-gated list of recent orders placed through the store Kiosk terminal.',
                'responseSchema' => ['array' => 'OrderDto'],
            ],
            'POST /api/v1/kiosk/validate-qr' => [
                'summary' => 'Validate customer Kiosk pickup QR at counter',
                'description' => 'Verifies and redeems a customer `KSK-...` pickup QR code at the POS counter, optionally collecting pay-at-counter tender.',
                'responseSchema' => 'OrderDto',
            ],
            'GET /api/v1/org-kiosk/bootstrap' => [
                'summary' => 'Bootstrap Organization Hub Kiosk',
                'description' => 'Returns multi-store organization kiosk hub configuration, theme, slideshow, and linked store directory.',
                'responseSchema' => 'KioskBootstrapResponse',
            ],
            'POST /api/v1/org-kiosk/stores/{store}/orders' => [
                'summary' => 'Place order from Organization Hub Kiosk',
                'description' => 'Submits a self-service order routed to a selected branch from a shared Organization Hub Kiosk.',
                'requestSchema' => 'KioskOrderRequest',
                'responseSchema' => 'OrderDto',
            ],

            // Storefront & Customer App
            'GET /api/v1/public/stores/{slug}/serviceability' => [
                'summary' => 'Check storefront delivery serviceability',
                'description' => 'Evaluates delivery zones, serviceable pincodes, proximity radius, and active fulfillment nodes (stores/warehouses) for a customer pincode or GPS coordinate.',
                'responseSchema' => 'ServiceabilityResponse',
            ],
            'GET /api/v1/public/stores/{slug}/items' => [
                'summary' => 'List public storefront catalog items',
                'description' => 'Returns online-visible storefront items with effective prices, variants, stock availability, and category metadata.',
                'responseSchema' => ['array' => 'StoreItemDto'],
                'paginated' => true,
            ],
            'POST /api/v1/public/stores/{slug}/cart/quote' => [
                'summary' => 'Compute authoritative storefront cart quote',
                'description' => 'Evaluates live multi-node stock, GST tax split, coupon/loyalty discounts, delivery fees, free-delivery threshold, and delivery promise for a customer cart.',
                'requestSchema' => 'CartQuoteRequest',
                'responseSchema' => 'CartQuoteResponse',
            ],
            'POST /api/v1/public/stores/{slug}/checkout' => [
                'summary' => 'Place online storefront order',
                'description' => 'Validates serviceability, reserves stock via proximity fulfillment routing, creates the order, and initializes COD or prepaid payment gateway intent. Supports `Idempotency-Key`.',
                'requestSchema' => 'CheckoutRequest',
                'responseSchema' => 'OrderDto',
            ],
            'GET /api/v1/public/stores/{slug}/customer/orders' => [
                'summary' => 'List authenticated customer orders',
                'description' => 'Returns order history and live fulfillment status for the signed-in storefront customer.',
                'responseSchema' => ['array' => 'OrderDto'],
            ],
            'POST /api/v1/public/orders/track' => [
                'summary' => 'Track public order by order number & phone',
                'description' => 'Returns live fulfillment timeline, delivery promise, and driver ETA for an order number and customer phone lookup.',
                'responseSchema' => 'OrderDto',
            ],

            // Driver PWA / Native Driver App
            'GET /api/v1/driver-pwa/feed' => [
                'summary' => 'Fetch Driver App delivery task feed',
                'description' => 'Returns active, assigned, and claimable delivery orders and fleet stops for the authenticated delivery driver.',
                'responseSchema' => ['array' => 'DeliveryTaskDto'],
            ],
            'POST /api/v1/driver-pwa/location' => [
                'summary' => 'Stream driver live GPS telemetry',
                'description' => 'Records live latitude, longitude, heading, speed, and battery telemetry for fleet dispatch tracking and customer ETA updates.',
                'requestSchema' => 'DriverLocationRequest',
                'responseSchema' => 'DeliveryTaskDto',
            ],
            'POST /api/v1/driver-pwa/orders/{order}/accept' => [
                'summary' => 'Accept delivery assignment',
                'description' => 'Claims or acknowledges an assigned delivery order from the Driver App feed.',
                'requestSchema' => 'GenericMutationPayload',
                'requestRequired' => false,
                'responseSchema' => 'DeliveryTaskDto',
            ],
            'POST /api/v1/driver-pwa/orders/{order}/status' => [
                'summary' => 'Update delivery stop status & proof',
                'description' => 'Updates driver delivery progress (`picked_up`, `out_for_delivery`, `delivered`, `failed`) with optional OTP, signature, or photo proof.',
                'requestSchema' => 'DriverStatusRequest',
                'responseSchema' => 'DeliveryTaskDto',
            ],

            // Supplier Workspace / Native Supplier App
            'GET /api/v1/supplier-workspace/orders' => [
                'summary' => 'List supplier purchase orders',
                'description' => 'Returns purchase orders visible to the authenticated supplier or procurement desk with canonical `ui_stage`, `allowed_actions`, and `next_step_label`.',
                'responseSchema' => ['array' => 'SupplierOrderDto'],
            ],
            'GET /api/v1/supplier-workspace/orders/{po}' => [
                'summary' => 'Get supplier purchase order detail',
                'description' => 'Returns line-level purchase order detail, delivery schedule, GRN receipt status, and allowed supplier workflow actions.',
                'responseSchema' => 'SupplierOrderDto',
            ],
            'GET /api/v1/supplier-workspace/quotations' => [
                'summary' => 'List supplier RFQ quotations',
                'description' => 'Lists supplier quotations and RFQ responses with lead time, unit prices, and approval status.',
                'responseSchema' => ['array' => 'QuotationDto'],
            ],
            'POST /api/v1/supplier-workspace/quotations' => [
                'summary' => 'Submit supplier quotation',
                'description' => 'Submits a formal price and lead-time quotation against a tenant purchase inquiry.',
                'responseSchema' => 'QuotationDto',
            ],

            // Fleet Management Suite
            'GET /api/v1/fleet/dispatch' => [
                'summary' => 'Get live fleet dispatch overview',
                'description' => 'Returns regional map center, live vehicle positions, active trip routes, KPI summary counts, and unassigned order/transfer backlog.',
                'responseSchema' => 'FleetDispatchResponse',
            ],
            'GET /api/v1/fleet/performance' => [
                'summary' => 'Get fleet performance analytics',
                'description' => 'Returns on-time SLA percentage, active utilization, daily distance/trip trends, vehicle-type utilization, and driver leaderboard.',
                'responseSchema' => 'FleetPerformanceResponse',
            ],
            'GET /api/v1/fleet/vehicles' => [
                'summary' => 'List fleet vehicles',
                'description' => 'Lists all tenant fleet vehicles with type, status, capacity, assigned driver, and latest GPS telemetry.',
                'responseSchema' => ['array' => 'FleetVehicleDto'],
            ],
            'POST /api/v1/fleet/vehicles' => [
                'summary' => 'Register a fleet vehicle',
                'description' => 'Creates a new delivery or inter-branch transfer vehicle with registration number, capacity limits, and optional driver assignment.',
                'requestSchema' => 'FleetVehicleUpsertRequest',
                'responseSchema' => 'FleetVehicleDto',
            ],
            'PUT /api/v1/fleet/vehicles/{vehicle}' => [
                'summary' => 'Update fleet vehicle',
                'description' => 'Updates vehicle specifications, maintenance status, home hub, or assigned driver.',
                'requestSchema' => 'FleetVehicleUpsertRequest',
                'responseSchema' => 'FleetVehicleDto',
            ],
            'GET /api/v1/fleet/trips' => [
                'summary' => 'List fleet dispatch trips',
                'description' => 'Returns planned, active, delayed, and completed multi-stop fleet trips with stop progress and route polyline metadata.',
                'responseSchema' => ['array' => 'FleetTripDto'],
            ],
            'POST /api/v1/fleet/trips' => [
                'summary' => 'Create and dispatch a fleet trip',
                'description' => 'Creates a multi-stop delivery or warehouse-to-store transfer trip, assigns vehicle and driver, and optimizes stop sequence.',
                'requestSchema' => 'FleetTripCreateRequest',
                'responseSchema' => 'FleetTripDto',
            ],
            'POST /api/v1/fleet/trips/{trip}/update' => [
                'summary' => 'Update fleet trip or stop status',
                'description' => 'Transitions trip lifecycle status, marks individual stops completed/failed, or updates ETA and telemetry.',
                'requestSchema' => 'FleetTripUpdateRequest',
                'responseSchema' => 'FleetTripDto',
            ],
            'GET /api/v1/fleet/drivers' => [
                'summary' => 'List fleet drivers & assignments',
                'description' => 'Lists delivery staff with vehicle assignment, live online availability, active trip state, and on-time completion metrics.',
                'responseSchema' => ['array' => 'FleetDriverRowDto'],
            ],

            // Warehouse Quick Restock, Bulk Import & Printing
            'POST /api/v1/warehouses/{warehouse}/quick-restock' => [
                'summary' => 'Execute 1-click warehouse quick restock',
                'description' => 'Creates and optionally dispatches an instant inter-location stock transfer from a warehouse/backroom to a linked retail store.',
                'requestSchema' => 'WarehouseQuickRestockRequest',
                'responseSchema' => 'WarehouseQuickRestockResponse',
            ],
            'POST /api/v1/catalog/own/products/import' => [
                'summary' => 'Bulk import products (CSV/XLSX)',
                'description' => 'Parses, validates, auto-generates EAN-13 barcodes where missing, and imports tenant store products with row-level error reporting.',
                'responseSchema' => 'BulkImportResponse',
            ],
            'POST /api/v1/catalog/own/categories/import' => [
                'summary' => 'Bulk import categories (CSV/XLSX)',
                'description' => 'Imports hierarchical product categories and subcategories with idempotent slug matching and row-level diagnostics.',
                'responseSchema' => 'BulkImportResponse',
            ],
            'GET /api/v1/catalog/own/imports/{id}/status' => [
                'summary' => 'Poll bulk catalog import job status',
                'description' => 'Returns live progress counts, created/updated tallies, and failed row diagnostics for an asynchronous catalog import batch.',
                'responseSchema' => 'BulkImportResponse',
            ],
            'GET /api/v1/print-jobs' => [
                'summary' => 'List cloud print jobs',
                'description' => 'Lists queued, claimed, printed, expired, and failed thermal/A4 print jobs for a store.',
                'responseSchema' => ['array' => 'PrintJobDto'],
            ],
            'POST /api/v1/print-jobs' => [
                'summary' => 'Enqueue cloud print job',
                'description' => 'Enqueues a receipt, KOT, label, or raw ESC/POS print job for pickup by the Go Print Agent.',
                'requestSchema' => 'PrintJobCreateRequest',
                'responseSchema' => 'PrintJobDto',
            ],
            'POST /api/v1/print-jobs/{job}/cancel' => [
                'summary' => 'Cancel queued or in-progress print job',
                'description' => 'Cancels an active queued, pending, claimed, or printing job (marks status as failed with failure_reason = "Cancelled by staff"). Returns 409 if already printed.',
                'requestSchema' => 'GenericMutationPayload',
                'requestRequired' => false,
                'responseSchema' => 'PrintJobDto',
            ],
            'POST /api/v1/print-jobs/purge' => [
                'summary' => 'Purge completed or failed print jobs',
                'description' => 'Clears completed, expired, failed, or dead-letter print jobs for a store without ever deleting active queued jobs. Returns { deleted }.',
                'requestSchema' => 'GenericMutationPayload',
                'requestRequired' => false,
                'responseDescription' => 'Purge summary with deleted count.',
            ],
            'POST /api/v1/agent/print-jobs/poll' => [
                'summary' => 'Long-poll pending print jobs (Print Agent)',
                'description' => 'Machine-to-machine long-poll endpoint (`?wait=20`) allowing Go Print Agent v2.2 to atomically claim pending ESC/POS jobs.',
                'requestSchema' => 'GenericMutationPayload',
                'requestRequired' => false,
                'responseSchema' => ['array' => 'PrintJobDto'],
            ],

            // Super Admin Developer Hub & OpenAPI
            'GET /api/v1/platform/docs/openapi.json' => [
                'summary' => 'Fetch live OpenAPI 3.1.0 specification (Super Admin)',
                'description' => 'Generates and serves the live OpenAPI 3.1.0 contract directly from Laravel registered `/api/v1/*` routes, middleware permissions, and validation schemas. Restricted to Super Admin staff (`platform.perm:settings.view,settings.manage`).',
            ],
            'GET /api/v1/platform/docs/guides' => [
                'summary' => 'Fetch Super Admin Developer Hub integration guides',
                'description' => 'Returns 11 verified SelfX Retail application integration guides, live OpenAPI tag group summaries, dynamic endpoint/schema stats, and platform auth/header/webhook conventions. Restricted to Super Admin staff (`platform.perm:settings.view,settings.manage`).',
                'responseSchema' => 'DeveloperGuidesResponse',
            ],

            // Retail Cross-Sell & Recommendation Rules
            'POST /api/v1/stores/{store}/recommendation-rules/{rule}/duplicate' => [
                'summary' => 'Duplicate recommendation rule as paused copy',
                'description' => 'Clones an existing store recommendation rule (including trigger configuration, min_cart_paise, headline, hide_out_of_stock, channels, and suggested items) as a paused (`is_active: false`) draft copy with ` (Copy)` appended.',
                'requestSchema' => 'GenericMutationPayload',
                'requestRequired' => false,
                'statusCode' => '201',
                'responseDescription' => 'Duplicated paused recommendation rule envelope.',
            ],
        ];
    }

    /**
     * Complete library of 50 strongly-typed OpenAPI 3.1.0 component schemas.
     *
     * @return array<string, array<string, mixed>>
     */
    private function componentSchemas(): array
    {
        return [
            'ErrorCode' => [
                'type' => 'string',
                'description' => 'Canonical machine-readable SelfX Retail API error code.',
                'enum' => ErrorCode::values(),
            ],
            'ApiMeta' => [
                'type' => 'object',
                'description' => 'Standard response metadata present on every API response.',
                'required' => ['request_id'],
                'properties' => [
                    'request_id' => ['type' => 'string', 'format' => 'uuid'],
                    'server_time' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                    'pagination' => ['$ref' => '#/components/schemas/PaginatedMeta'],
                ],
                'additionalProperties' => true,
            ],
            'PaginatedMeta' => [
                'type' => 'object',
                'description' => 'Standard pagination and delta-sync metadata for collection endpoints.',
                'required' => ['request_id'],
                'properties' => [
                    'request_id' => ['type' => 'string', 'format' => 'uuid'],
                    'page' => ['type' => 'integer', 'minimum' => 1],
                    'per_page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 500],
                    'total' => ['type' => 'integer', 'minimum' => 0],
                    'last_page' => ['type' => 'integer', 'minimum' => 1],
                    'has_more' => ['type' => 'boolean'],
                    'next_cursor' => ['type' => ['string', 'null']],
                    'sync_cursor' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                    'deleted_ids' => ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid']],
                ],
                'additionalProperties' => true,
            ],
            'PaginationMeta' => [
                'type' => 'object',
                'description' => 'Legacy alias of `PaginatedMeta` describing page/cursor bounds.',
                'properties' => [
                    'page' => ['type' => 'integer', 'minimum' => 1],
                    'per_page' => ['type' => 'integer', 'minimum' => 1, 'maximum' => 500],
                    'total' => ['type' => 'integer', 'minimum' => 0],
                    'last_page' => ['type' => 'integer', 'minimum' => 1],
                    'next_cursor' => ['type' => ['string', 'null']],
                ],
            ],
            'ApiError' => [
                'type' => 'object',
                'description' => 'Structured error object returned whenever an API call fails.',
                'required' => ['code', 'message', 'request_id'],
                'properties' => [
                    'code' => ['type' => 'string', 'description' => 'Canonical error code (see `ErrorCode`).'],
                    'message' => ['type' => 'string', 'description' => 'Human-readable error explanation.'],
                    'details' => ['type' => 'object', 'additionalProperties' => true],
                    'request_id' => ['type' => 'string', 'format' => 'uuid'],
                ],
            ],
            'ApiEnvelope' => [
                'type' => 'object',
                'description' => 'Standard SelfX Retail success response envelope.',
                'required' => ['data', 'meta', 'error'],
                'properties' => [
                    'data' => ['description' => 'Endpoint payload (object, array, or null).'],
                    'meta' => ['$ref' => '#/components/schemas/ApiMeta'],
                    'error' => ['type' => 'null'],
                ],
            ],
            'ErrorEnvelope' => [
                'type' => 'object',
                'description' => 'Standard SelfX Retail error response envelope.',
                'required' => ['data', 'meta', 'error'],
                'properties' => [
                    'data' => ['type' => 'null'],
                    'meta' => ['$ref' => '#/components/schemas/ApiMeta'],
                    'error' => ['$ref' => '#/components/schemas/ApiError'],
                ],
            ],
            'ApiErrorEnvelope' => [
                'type' => 'object',
                'description' => 'Backward-compatible alias of `ErrorEnvelope`.',
                'required' => ['data', 'meta', 'error'],
                'properties' => [
                    'data' => ['type' => 'null'],
                    'meta' => ['$ref' => '#/components/schemas/ApiMeta'],
                    'error' => ['$ref' => '#/components/schemas/ApiError'],
                ],
            ],
            'GenericMutationPayload' => [
                'type' => 'object',
                'description' => 'Typed JSON mutation payload for action or administrative endpoints accepting optional fields.',
                'properties' => [
                    'reason' => ['type' => ['string', 'null'], 'maxLength' => 500, 'description' => 'Optional audit reason or operator note.'],
                    'notes' => ['type' => ['string', 'null'], 'maxLength' => 1000, 'description' => 'Optional supplementary note.'],
                    'metadata' => ['type' => 'object', 'additionalProperties' => true, 'description' => 'Optional action-specific key-value metadata.'],
                ],
                'additionalProperties' => true,
            ],
            'TokenRefreshResponse' => [
                'type' => 'object',
                'description' => 'Issued or rotated Sanctum Bearer token payload for mobile clients.',
                'required' => ['token', 'token_type'],
                'properties' => [
                    'token' => ['type' => 'string', 'description' => 'Plaintext Bearer token (shown once).'],
                    'access_token' => ['type' => ['string', 'null']],
                    'token_type' => ['type' => 'string', 'enum' => ['Bearer']],
                    'token_id' => ['type' => ['integer', 'string', 'null']],
                    'device_name' => ['type' => ['string', 'null']],
                    'abilities' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'expires_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                    'rotated_from_token_id' => ['type' => ['integer', 'string', 'null']],
                ],
            ],
            'StaffProfileDto' => [
                'type' => 'object',
                'description' => 'Authenticated staff user context, role, RBAC permissions, and module entitlements.',
                'required' => ['user', 'tenant', 'permissions'],
                'properties' => [
                    'user' => ['type' => 'object', 'additionalProperties' => true],
                    'tenant' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'active_store' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'stores' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'permissions' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'enabled_modules' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'entitlements' => ['type' => 'object', 'additionalProperties' => true],
                ],
            ],
            'PushTokenRequest' => [
                'type' => 'object',
                'description' => 'Request payload to register an FCM or APNs push notification device token.',
                'required' => ['token', 'platform'],
                'properties' => [
                    'token' => ['type' => 'string', 'minLength' => 10, 'maxLength' => 512],
                    'platform' => ['type' => 'string', 'enum' => ['android', 'ios', 'web', 'windows', 'macos']],
                    'device_id' => ['type' => ['string', 'null'], 'maxLength' => 160],
                    'device_name' => ['type' => ['string', 'null'], 'maxLength' => 160],
                    'app_version' => ['type' => ['string', 'null'], 'maxLength' => 40],
                    'topics' => ['type' => 'array', 'items' => ['type' => 'string']],
                ],
            ],
            'PushTokenResponse' => [
                'type' => 'object',
                'description' => 'Result of registering or unregistering a mobile push notification token.',
                'required' => ['registered'],
                'properties' => [
                    'id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'registered' => ['type' => 'boolean'],
                    'platform' => ['type' => ['string', 'null']],
                    'actor_type' => ['type' => ['string', 'null'], 'enum' => ['staff', 'platform', 'driver', 'customer', 'supplier', null]],
                    'updated_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'StoreItemDto' => [
                'type' => 'object',
                'description' => 'Store-scoped sellable catalog item with pricing in paise, GST rate, and live inventory balances.',
                'required' => ['id', 'sku', 'name', 'selling_price_paise', 'is_available'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'sku' => ['type' => 'string'],
                    'name' => ['type' => 'string'],
                    'master_product_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'mrp_paise' => ['type' => ['integer', 'null'], 'minimum' => 0],
                    'selling_price_paise' => ['type' => ['integer', 'null'], 'minimum' => 0],
                    'cost_paise' => ['type' => 'integer', 'minimum' => 0],
                    'stock_value_paise' => ['type' => 'integer', 'minimum' => 0],
                    'gst_bps' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 10000],
                    'category_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'category' => ['type' => ['string', 'null']],
                    'brand_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'brand' => ['type' => ['string', 'null']],
                    'unit' => ['type' => ['string', 'null']],
                    'unit_short' => ['type' => ['string', 'null']],
                    'on_hand' => ['type' => 'string'],
                    'reserved' => ['type' => 'string'],
                    'available' => ['type' => 'string'],
                    'in_transit_qty' => ['type' => 'string'],
                    'reorder_point' => ['type' => 'string'],
                    'stock_status' => ['type' => ['string', 'null'], 'enum' => ['in_stock', 'low_stock', 'out_of_stock', null]],
                    'online_visible' => ['type' => 'boolean'],
                    'is_available' => ['type' => 'boolean'],
                    'kiosk_visible' => ['type' => 'boolean'],
                    'track_stock' => ['type' => 'boolean'],
                    'status' => ['type' => 'string'],
                    'image_url' => ['type' => ['string', 'null']],
                    'details' => ['type' => 'object', 'additionalProperties' => true],
                ],
            ],
            'PosBootstrapResponse' => [
                'type' => 'object',
                'description' => 'Complete initialization bundle for Flutter POS and Web POS terminals.',
                'required' => ['store', 'tenant', 'user', 'stores', 'terminals', 'printers', 'categories', 'sync_pulse'],
                'properties' => [
                    'store' => ['type' => 'object', 'additionalProperties' => true],
                    'channels' => ['type' => 'object', 'additionalProperties' => true],
                    'tenant' => ['type' => 'object', 'additionalProperties' => true],
                    'user' => ['type' => 'object', 'additionalProperties' => true],
                    'stores' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'terminals' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'printers' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'departments' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'categories' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'brands' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'units' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'active_shift' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'payment_gateways' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'tender_flags' => ['type' => 'object', 'additionalProperties' => true],
                    'sync_pulse' => ['$ref' => '#/components/schemas/PosSyncPulseResponse'],
                ],
            ],
            'PosSyncPulseResponse' => [
                'type' => 'object',
                'description' => 'Lightweight sync watermark indicating catalog, order, or shift updates.',
                'properties' => [
                    'catalog_version' => ['type' => ['string', 'integer', 'null']],
                    'catalog_updated_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                    'pending_orders_count' => ['type' => 'integer', 'minimum' => 0],
                    'server_time' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
                'additionalProperties' => true,
            ],
            'PosQuoteRequest' => [
                'type' => 'object',
                'description' => 'Authoritative server-side POS cart calculation request.',
                'required' => ['lines'],
                'properties' => [
                    'lines' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'items' => [
                            'type' => 'object',
                            'required' => ['store_item_id', 'qty'],
                            'properties' => [
                                'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                                'qty' => ['type' => 'number', 'exclusiveMinimum' => 0],
                                'unit_price_paise' => ['type' => ['integer', 'null'], 'minimum' => 0],
                                'discount_paise' => ['type' => 'integer', 'minimum' => 0],
                            ],
                        ],
                    ],
                    'bill_discount_paise' => ['type' => 'integer', 'minimum' => 0],
                    'bill_discount_pct' => ['type' => 'number', 'minimum' => 0, 'maximum' => 100],
                    'coupon_code' => ['type' => ['string', 'null'], 'maxLength' => 40],
                    'customer_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'loyalty_points' => ['type' => 'integer', 'minimum' => 0],
                    'round_off' => ['type' => 'boolean'],
                ],
            ],
            'PosQuoteResponse' => [
                'type' => 'object',
                'description' => 'Penny-exact server-side POS quote breakdown matching Web and Flutter POS.',
                'required' => ['subtotal_paise', 'discount_paise', 'tax_paise', 'round_off_paise', 'grand_total_paise', 'lines'],
                'properties' => [
                    'subtotal_paise' => ['type' => 'integer'],
                    'taxable_subtotal_paise' => ['type' => 'integer'],
                    'discount_paise' => ['type' => 'integer'],
                    'coupon_discount_paise' => ['type' => 'integer'],
                    'loyalty_discount_paise' => ['type' => 'integer'],
                    'cgst_paise' => ['type' => 'integer'],
                    'sgst_paise' => ['type' => 'integer'],
                    'igst_paise' => ['type' => 'integer'],
                    'cess_paise' => ['type' => 'integer'],
                    'tax_paise' => ['type' => 'integer'],
                    'tax_inclusive' => ['type' => 'boolean'],
                    'round_off_paise' => ['type' => 'integer'],
                    'grand_total_paise' => ['type' => 'integer'],
                    'lines' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/SaleLineDto']],
                ],
            ],
            'SaleLineDto' => [
                'type' => 'object',
                'description' => 'Individual line item on a POS sale or quote.',
                'required' => ['store_item_id', 'qty', 'unit_price_paise', 'line_total_paise'],
                'properties' => [
                    'id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                    'name' => ['type' => 'string'],
                    'sku' => ['type' => ['string', 'null']],
                    'qty' => ['type' => 'number'],
                    'unit_price_paise' => ['type' => 'integer'],
                    'mrp_paise' => ['type' => ['integer', 'null']],
                    'discount_paise' => ['type' => 'integer'],
                    'gst_bps' => ['type' => 'integer'],
                    'tax_paise' => ['type' => 'integer'],
                    'line_total_paise' => ['type' => 'integer'],
                ],
            ],
            'SaleCreateRequest' => [
                'type' => 'object',
                'description' => 'Request payload for completing a POS counter sale.',
                'required' => ['lines', 'tenders'],
                'properties' => [
                    'client_uuid' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'shift_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'terminal_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'customer_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'coupon_code' => ['type' => ['string', 'null'], 'maxLength' => 40],
                    'bill_discount_paise' => ['type' => 'integer', 'minimum' => 0],
                    'loyalty_points' => ['type' => 'integer', 'minimum' => 0],
                    'skip_cloud_customer_receipt' => ['type' => 'boolean'],
                    'notes' => ['type' => ['string', 'null'], 'maxLength' => 500],
                    'lines' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'items' => [
                            'type' => 'object',
                            'required' => ['store_item_id', 'qty'],
                            'properties' => [
                                'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                                'qty' => ['type' => 'number', 'exclusiveMinimum' => 0],
                                'unit_price_paise' => ['type' => ['integer', 'null'], 'minimum' => 0],
                                'discount_paise' => ['type' => 'integer', 'minimum' => 0],
                            ],
                        ],
                    ],
                    'tenders' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'items' => [
                            'type' => 'object',
                            'required' => ['method', 'amount_paise'],
                            'properties' => [
                                'method' => ['type' => 'string', 'enum' => ['cash', 'upi', 'card', 'wallet', 'gift_voucher', 'other']],
                                'amount_paise' => ['type' => 'integer', 'minimum' => 0],
                                'reference' => ['type' => ['string', 'null']],
                            ],
                        ],
                    ],
                ],
            ],
            'SaleOfflineSyncRequest' => [
                'type' => 'object',
                'description' => 'Batch of offline-queued POS sales submitted during reconnect sync.',
                'required' => ['sales'],
                'properties' => [
                    'sales' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'items' => ['$ref' => '#/components/schemas/SaleCreateRequest'],
                    ],
                ],
            ],
            'SaleDto' => [
                'type' => 'object',
                'description' => 'Completed POS sale invoice with GST breakdown, line items, and tender summary.',
                'required' => ['id', 'invoice_number', 'status', 'total_paise'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'client_uuid' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'store_id' => ['type' => 'string', 'format' => 'uuid'],
                    'invoice_number' => ['type' => 'string'],
                    'status' => ['type' => 'string', 'enum' => ['completed', 'voided', 'returned', 'partially_returned']],
                    'subtotal_paise' => ['type' => 'integer'],
                    'discount_paise' => ['type' => 'integer'],
                    'tax_paise' => ['type' => 'integer'],
                    'cgst_paise' => ['type' => 'integer'],
                    'sgst_paise' => ['type' => 'integer'],
                    'igst_paise' => ['type' => 'integer'],
                    'round_off_paise' => ['type' => 'integer'],
                    'total_paise' => ['type' => 'integer'],
                    'customer_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'lines' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/SaleLineDto']],
                    'created_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'CartQuoteRequest' => [
                'type' => 'object',
                'description' => 'Storefront cart quote request evaluating stock, taxes, delivery fees, coupons, and loyalty.',
                'required' => ['lines'],
                'properties' => [
                    'lines' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'maxItems' => 100,
                        'items' => [
                            'type' => 'object',
                            'required' => ['store_item_id', 'qty'],
                            'properties' => [
                                'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                                'qty' => ['type' => 'number', 'exclusiveMinimum' => 0, 'maximum' => 999],
                                'size' => ['type' => ['string', 'null'], 'maxLength' => 60],
                                'color' => ['type' => ['string', 'null'], 'maxLength' => 60],
                                'note' => ['type' => ['string', 'null'], 'maxLength' => 160],
                            ],
                        ],
                    ],
                    'coupon_code' => ['type' => ['string', 'null'], 'maxLength' => 40],
                    'loyalty_points' => ['type' => 'integer', 'minimum' => 0, 'maximum' => 1000000],
                    'delivery_slot_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'delivery_slot_date' => ['type' => ['string', 'null'], 'format' => 'date'],
                    'delivery_slot_label' => ['type' => ['string', 'null'], 'maxLength' => 120],
                    'is_scheduled' => ['type' => 'boolean'],
                    'pincode' => ['type' => ['string', 'null'], 'maxLength' => 12],
                    'lat' => ['type' => ['number', 'null'], 'minimum' => -90, 'maximum' => 90],
                    'lng' => ['type' => ['number', 'null'], 'minimum' => -180, 'maximum' => 180],
                    'state_code' => ['type' => ['string', 'null'], 'maxLength' => 16],
                    'gstin' => ['type' => ['string', 'null'], 'maxLength' => 20],
                    'fulfillment_type' => ['type' => ['string', 'null'], 'enum' => ['delivery', 'pickup', 'takeaway', null]],
                    'tip_paise' => ['type' => ['integer', 'null'], 'minimum' => 0, 'maximum' => 50000],
                ],
            ],
            'CartQuoteResponse' => [
                'type' => 'object',
                'description' => 'Authoritative Storefront cart calculation with fulfillment preview, GST breakdown, savings, and delivery promise.',
                'required' => ['available_lines', 'unavailable_lines', 'can_checkout', 'subtotal_paise', 'delivery_fee_paise', 'tax_paise', 'discount_paise', 'grand_total_paise'],
                'properties' => [
                    'available_lines' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'unavailable_lines' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'can_checkout' => ['type' => 'boolean'],
                    'stock_warnings' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'unavailable_reason' => ['type' => ['string', 'null']],
                    'failure_code' => ['type' => ['string', 'null']],
                    'fulfillment_preview' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'item_count' => ['type' => 'integer', 'minimum' => 0],
                    'subtotal_paise' => ['type' => 'integer'],
                    'taxable_subtotal_paise' => ['type' => 'integer'],
                    'mrp_total_paise' => ['type' => 'integer'],
                    'mrp_savings_paise' => ['type' => 'integer'],
                    'delivery_fee_paise' => ['type' => 'integer'],
                    'standard_delivery_fee_paise' => ['type' => 'integer'],
                    'free_delivery_above_paise' => ['type' => 'integer'],
                    'free_delivery_gap_paise' => ['type' => 'integer'],
                    'packaging_fee_paise' => ['type' => 'integer'],
                    'tip_paise' => ['type' => 'integer', 'minimum' => 0],
                    'cgst_paise' => ['type' => 'integer'],
                    'sgst_paise' => ['type' => 'integer'],
                    'igst_paise' => ['type' => 'integer'],
                    'cess_paise' => ['type' => 'integer'],
                    'is_interstate' => ['type' => 'boolean'],
                    'tax_paise' => ['type' => 'integer'],
                    'tax_inclusive' => ['type' => 'boolean'],
                    'coupon_discount_paise' => ['type' => 'integer'],
                    'applied_coupon' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'coupon_error' => ['type' => ['string', 'null']],
                    'loyalty_discount_paise' => ['type' => 'integer'],
                    'discount_paise' => ['type' => 'integer'],
                    'total_savings_paise' => ['type' => 'integer'],
                    'grand_total_paise' => ['type' => 'integer'],
                    'min_order_paise' => ['type' => 'integer'],
                    'max_order_paise' => ['type' => 'integer'],
                    'meets_min_order' => ['type' => 'boolean'],
                    'exceeds_max_order' => ['type' => 'boolean'],
                    'delivery_promise' => ['type' => 'object', 'additionalProperties' => true],
                ],
            ],
            'CheckoutRequest' => [
                'type' => 'object',
                'description' => 'Storefront / Customer App checkout submission payload.',
                'required' => ['lines', 'customer_name', 'customer_phone', 'payment_method'],
                'properties' => [
                    'lines' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'items' => [
                            'type' => 'object',
                            'required' => ['store_item_id', 'qty'],
                            'properties' => [
                                'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                                'qty' => ['type' => 'number', 'exclusiveMinimum' => 0],
                                'size' => ['type' => ['string', 'null']],
                                'color' => ['type' => ['string', 'null']],
                                'note' => ['type' => ['string', 'null']],
                            ],
                        ],
                    ],
                    'customer_name' => ['type' => 'string', 'maxLength' => 120],
                    'customer_phone' => ['type' => 'string', 'maxLength' => 24],
                    'customer_email' => ['type' => ['string', 'null'], 'format' => 'email'],
                    'fulfillment_type' => ['type' => 'string', 'enum' => ['delivery', 'pickup', 'dine_in']],
                    'payment_method' => ['type' => 'string', 'enum' => ['cod', 'online', 'upi', 'razorpay', 'phonepe', 'paytm', 'stripe', 'wallet']],
                    'delivery_address' => ['type' => ['string', 'null'], 'maxLength' => 500],
                    'pincode' => ['type' => ['string', 'null'], 'maxLength' => 12],
                    'lat' => ['type' => ['number', 'null']],
                    'lng' => ['type' => ['number', 'null']],
                    'coupon_code' => ['type' => ['string', 'null'], 'maxLength' => 40],
                    'loyalty_points' => ['type' => 'integer', 'minimum' => 0],
                    'tip_paise' => ['type' => ['integer', 'null'], 'minimum' => 0, 'maximum' => 50000],
                    'delivery_slot_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'notes' => ['type' => ['string', 'null'], 'maxLength' => 500],
                ],
            ],
            'OrderLineDto' => [
                'type' => 'object',
                'description' => 'Line item inside a unified retail order (online, kiosk, or POS).',
                'required' => ['id', 'store_item_id', 'name', 'qty', 'unit_price_paise', 'line_total_paise'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                    'name' => ['type' => 'string'],
                    'qty' => ['type' => 'number'],
                    'picked_qty' => ['type' => ['number', 'null']],
                    'pick_status' => ['type' => ['string', 'null'], 'enum' => ['pending', 'picked', 'substituted', 'unavailable', null]],
                    'unit_price_paise' => ['type' => 'integer'],
                    'tax_paise' => ['type' => 'integer'],
                    'line_total_paise' => ['type' => 'integer'],
                ],
            ],
            'OrderDto' => [
                'type' => 'object',
                'description' => 'Unified SelfX Retail order spanning Online Storefront, Kiosk, and Counter Delivery.',
                'required' => ['id', 'order_number', 'status', 'total_paise'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'order_number' => ['type' => 'string'],
                    'token_number' => ['type' => ['string', 'integer', 'null']],
                    'source' => ['type' => ['string', 'null'], 'enum' => ['online', 'kiosk', 'pos', 'whatsapp', 'marketplace', null]],
                    'status' => ['type' => 'string'],
                    'payment_status' => ['type' => ['string', 'null']],
                    'payment_method' => ['type' => ['string', 'null']],
                    'store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'fulfillment_store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'customer_name' => ['type' => ['string', 'null']],
                    'customer_phone' => ['type' => ['string', 'null']],
                    'subtotal_paise' => ['type' => 'integer'],
                    'tax_paise' => ['type' => 'integer'],
                    'delivery_fee_paise' => ['type' => 'integer'],
                    'tip_paise' => ['type' => 'integer', 'minimum' => 0],
                    'discount_paise' => ['type' => 'integer'],
                    'total_paise' => ['type' => 'integer'],
                    'pickup_qr_code' => ['type' => ['string', 'null']],
                    'lines' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/OrderLineDto']],
                    'created_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'ServiceabilityResponse' => [
                'type' => 'object',
                'description' => 'Storefront proximity & pincode delivery serviceability evaluation.',
                'required' => ['serviceable', 'delivery_charge_paise', 'delivery_fee_paise', 'all_closed_now', 'message'],
                'properties' => [
                    'serviceable' => ['type' => 'boolean'],
                    'pincode' => ['type' => ['string', 'null']],
                    'delivery_charge_paise' => ['type' => 'integer', 'minimum' => 0],
                    'delivery_fee_paise' => ['type' => 'integer', 'minimum' => 0],
                    'estimated_promise' => ['type' => ['string', 'null']],
                    'nearest_location' => [
                        'type' => ['object', 'null'],
                        'properties' => [
                            'id' => ['type' => 'string', 'format' => 'uuid'],
                            'name' => ['type' => 'string'],
                            'location_role' => ['type' => 'string', 'enum' => ['store', 'warehouse']],
                            'distance_km' => ['type' => ['number', 'null']],
                        ],
                    ],
                    'out_of_area_nearest_km' => ['type' => ['number', 'null']],
                    'all_closed_now' => ['type' => 'boolean'],
                    'message' => ['type' => 'string'],
                ],
            ],
            'KioskBootstrapResponse' => [
                'type' => 'object',
                'description' => 'Bootstrap configuration returned to paired Store Kiosk and Org Hub Kiosk terminals.',
                'properties' => [
                    'store' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'terminal' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'theme' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'ordering_enabled' => ['type' => 'boolean'],
                    'categories' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'products' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/StoreItemDto']],
                ],
            ],
            'KioskOrderRequest' => [
                'type' => 'object',
                'description' => 'Self-service Kiosk order creation payload.',
                'required' => ['order_type', 'payment_method', 'lines'],
                'properties' => [
                    'order_type' => ['type' => 'string', 'enum' => ['dine_in', 'takeaway', 'pickup']],
                    'payment_method' => ['type' => 'string', 'enum' => ['upi', 'card', 'pay_at_counter', 'cash', 'online']],
                    'payment_captured' => ['type' => 'boolean'],
                    'transaction_id' => ['type' => ['string', 'null']],
                    'payment_reference' => ['type' => ['string', 'null']],
                    'customer_name' => ['type' => ['string', 'null'], 'maxLength' => 120],
                    'customer_phone' => ['type' => ['string', 'null'], 'maxLength' => 24],
                    'coupon_code' => ['type' => ['string', 'null'], 'maxLength' => 40],
                    'carry_bag_fee_paise' => ['type' => 'integer', 'minimum' => 0],
                    'lines' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'items' => [
                            'type' => 'object',
                            'required' => ['store_item_id', 'qty'],
                            'properties' => [
                                'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                                'qty' => ['type' => 'number', 'exclusiveMinimum' => 0],
                            ],
                        ],
                    ],
                ],
            ],
            'KioskItemAvailabilityRequest' => [
                'type' => 'object',
                'description' => 'PIN-gated Kiosk Admin toggle accepting `store_item_id` or `item_id`.',
                'required' => ['is_available'],
                'properties' => [
                    'pin' => ['type' => ['string', 'null'], 'description' => 'Kiosk Admin PIN (or supplied via `X-Kiosk-Admin-Pin` header).'],
                    'store_item_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'item_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'is_available' => ['type' => 'boolean'],
                ],
            ],
            'KioskItemAvailabilityResponse' => [
                'type' => 'object',
                'description' => 'Updated item availability confirmation returned to Kiosk Admin.',
                'required' => ['item_id', 'store_item_id', 'is_available'],
                'properties' => [
                    'item_id' => ['type' => 'string', 'format' => 'uuid'],
                    'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                    'is_available' => ['type' => 'boolean'],
                ],
            ],
            'DeliveryTaskDto' => [
                'type' => 'object',
                'description' => 'Delivery task or order assignment shown inside the Driver PWA / Native Driver App.',
                'required' => ['id', 'status'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'order_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'order_number' => ['type' => ['string', 'null']],
                    'status' => ['type' => 'string'],
                    'customer_name' => ['type' => ['string', 'null']],
                    'customer_phone' => ['type' => ['string', 'null']],
                    'delivery_address' => ['type' => ['string', 'null']],
                    'lat' => ['type' => ['number', 'null']],
                    'lng' => ['type' => ['number', 'null']],
                    'cod_collect_paise' => ['type' => 'integer', 'minimum' => 0],
                    'eta_iso' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'DriverLocationRequest' => [
                'type' => 'object',
                'description' => 'Real-time GPS telemetry ping from the Driver App.',
                'required' => ['lat', 'lng'],
                'properties' => [
                    'lat' => ['type' => 'number', 'minimum' => -90, 'maximum' => 90],
                    'lng' => ['type' => 'number', 'minimum' => -180, 'maximum' => 180],
                    'heading_deg' => ['type' => ['number', 'null'], 'minimum' => 0, 'maximum' => 360],
                    'speed_kmh' => ['type' => ['number', 'null'], 'minimum' => 0],
                    'accuracy_m' => ['type' => ['number', 'null'], 'minimum' => 0],
                    'battery_pct' => ['type' => ['integer', 'null'], 'minimum' => 0, 'maximum' => 100],
                    'trip_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'order_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                ],
            ],
            'DriverStatusRequest' => [
                'type' => 'object',
                'description' => 'Driver stop / order delivery status update with optional proof of delivery.',
                'required' => ['status'],
                'properties' => [
                    'status' => ['type' => 'string', 'enum' => ['accepted', 'picked_up', 'out_for_delivery', 'arrived', 'delivered', 'failed']],
                    'otp' => ['type' => ['string', 'null'], 'maxLength' => 12],
                    'proof_photo_url' => ['type' => ['string', 'null']],
                    'note' => ['type' => ['string', 'null'], 'maxLength' => 500],
                    'cod_collected_paise' => ['type' => ['integer', 'null'], 'minimum' => 0],
                ],
            ],
            'QuotationDto' => [
                'type' => 'object',
                'description' => 'Supplier RFQ quotation with line pricing, lead time, and acceptance status.',
                'required' => ['id', 'status'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'quotation_number' => ['type' => ['string', 'null']],
                    'supplier_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'supplier_name' => ['type' => ['string', 'null']],
                    'status' => ['type' => 'string', 'enum' => ['draft', 'pending', 'sent', 'submitted', 'received', 'accepted', 'selected', 'rejected']],
                    'lead_time_days' => ['type' => ['integer', 'null'], 'minimum' => 0],
                    'total_paise' => ['type' => 'integer', 'minimum' => 0],
                    'valid_until' => ['type' => ['string', 'null'], 'format' => 'date'],
                    'created_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'SupplierOrderDto' => [
                'type' => 'object',
                'description' => 'Supplier-facing Purchase Order with canonical pipeline stage and allowed actions.',
                'required' => ['id', 'status', 'total_paise'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'po_number' => ['type' => ['string', 'null']],
                    'supplier_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'status' => ['type' => 'string'],
                    'supplier_stage' => ['type' => ['string', 'null']],
                    'ui_stage' => ['type' => ['string', 'null'], 'enum' => ['new', 'accepted', 'preparing', 'dispatched', 'delivered', null]],
                    'allowed_actions' => ['type' => 'array', 'items' => ['type' => 'string']],
                    'next_step_label' => ['type' => ['string', 'null']],
                    'expected_delivery_date' => ['type' => ['string', 'null'], 'format' => 'date'],
                    'total_paise' => ['type' => 'integer'],
                    'paid_paise' => ['type' => 'integer'],
                    'due_paise' => ['type' => 'integer'],
                    'created_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'FleetVehicleDto' => [
                'type' => 'object',
                'description' => 'Fleet vehicle record with type, capacity, assigned driver, and live GPS telemetry.',
                'required' => ['id', 'code', 'vehicle_type', 'status'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'code' => ['type' => 'string'],
                    'name' => ['type' => ['string', 'null']],
                    'registration_number' => ['type' => ['string', 'null']],
                    'vehicle_type' => ['type' => 'string', 'enum' => ['two_wheeler', 'three_wheeler', 'mini_van', 'box_truck', 'reefer_truck', 'heavy_truck']],
                    'status' => ['type' => 'string', 'enum' => ['in_transit', 'delayed', 'idle', 'maintenance', 'inactive']],
                    'capacity_kg' => ['type' => ['number', 'null']],
                    'capacity_parcels' => ['type' => ['integer', 'null']],
                    'assigned_driver_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'assigned_driver_name' => ['type' => ['string', 'null']],
                    'home_store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'lat' => ['type' => ['number', 'null']],
                    'lng' => ['type' => ['number', 'null']],
                    'heading_deg' => ['type' => ['number', 'null']],
                    'speed_kmh' => ['type' => ['number', 'null']],
                    'active_trip' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                ],
            ],
            'FleetVehicleUpsertRequest' => [
                'type' => 'object',
                'description' => 'Create or update request for a fleet delivery/transfer vehicle.',
                'required' => ['code', 'vehicle_type'],
                'properties' => [
                    'code' => ['type' => 'string', 'maxLength' => 40],
                    'name' => ['type' => ['string', 'null'], 'maxLength' => 120],
                    'registration_number' => ['type' => ['string', 'null'], 'maxLength' => 40],
                    'vehicle_type' => ['type' => 'string', 'enum' => ['two_wheeler', 'three_wheeler', 'mini_van', 'box_truck', 'reefer_truck', 'heavy_truck']],
                    'status' => ['type' => 'string', 'enum' => ['idle', 'in_transit', 'delayed', 'maintenance', 'inactive']],
                    'home_store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'assigned_driver_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'capacity_kg' => ['type' => ['number', 'null'], 'minimum' => 0],
                    'capacity_parcels' => ['type' => ['integer', 'null'], 'minimum' => 0],
                    'fuel_type' => ['type' => ['string', 'null']],
                ],
            ],
            'FleetTripDto' => [
                'type' => 'object',
                'description' => 'Multi-stop fleet delivery or warehouse transfer trip.',
                'required' => ['id', 'trip_code', 'kind', 'status'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'trip_code' => ['type' => 'string'],
                    'kind' => ['type' => 'string', 'enum' => ['customer_delivery', 'branch_transfer', 'mixed']],
                    'status' => ['type' => 'string', 'enum' => ['planned', 'dispatched', 'in_transit', 'delayed', 'completed', 'cancelled']],
                    'vehicle_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'driver_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'origin_store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'total_distance_km' => ['type' => ['number', 'null']],
                    'estimated_minutes' => ['type' => ['integer', 'null']],
                    'load_factor_pct' => ['type' => ['number', 'null']],
                    'encoded_polyline' => ['type' => ['string', 'null']],
                    'stops' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'started_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                    'completed_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'FleetTripCreateRequest' => [
                'type' => 'object',
                'description' => 'Payload to create and dispatch a new multi-stop fleet trip.',
                'required' => ['vehicle_id', 'kind'],
                'properties' => [
                    'vehicle_id' => ['type' => 'string', 'format' => 'uuid'],
                    'driver_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'origin_store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'kind' => ['type' => 'string', 'enum' => ['customer_delivery', 'branch_transfer', 'mixed']],
                    'order_ids' => ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid']],
                    'transfer_ids' => ['type' => 'array', 'items' => ['type' => 'string', 'format' => 'uuid']],
                    'optimize_route' => ['type' => 'boolean'],
                    'dispatch_now' => ['type' => 'boolean'],
                    'notes' => ['type' => ['string', 'null'], 'maxLength' => 500],
                ],
            ],
            'FleetTripUpdateRequest' => [
                'type' => 'object',
                'description' => 'Payload to update fleet trip lifecycle, stop completion, or delay status.',
                'properties' => [
                    'status' => ['type' => ['string', 'null'], 'enum' => ['planned', 'dispatched', 'in_transit', 'delayed', 'completed', 'cancelled', null]],
                    'stop_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'stop_status' => ['type' => ['string', 'null'], 'enum' => ['pending', 'en_route', 'arrived', 'completed', 'failed', 'skipped', null]],
                    'delay_reason' => ['type' => ['string', 'null'], 'maxLength' => 255],
                    'lat' => ['type' => ['number', 'null']],
                    'lng' => ['type' => ['number', 'null']],
                    'notes' => ['type' => ['string', 'null'], 'maxLength' => 500],
                ],
            ],
            'FleetDriverRowDto' => [
                'type' => 'object',
                'description' => 'Fleet driver roster row with vehicle assignment and live performance stats.',
                'required' => ['driver_id', 'name'],
                'properties' => [
                    'driver_id' => ['type' => 'string', 'format' => 'uuid'],
                    'name' => ['type' => 'string'],
                    'phone' => ['type' => ['string', 'null']],
                    'availability' => ['type' => ['string', 'null']],
                    'assigned_vehicle_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'assigned_vehicle_code' => ['type' => ['string', 'null']],
                    'active_trip_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'trips_completed' => ['type' => 'integer', 'minimum' => 0],
                    'on_time_pct' => ['type' => 'number', 'minimum' => 0, 'maximum' => 100],
                ],
            ],
            'FleetDispatchResponse' => [
                'type' => 'object',
                'description' => 'Live regional fleet dispatch snapshot powering the Live Map and mobile dispatcher view.',
                'required' => ['region_label', 'center', 'server_time_iso', 'timezone', 'summary', 'vehicles'],
                'properties' => [
                    'region_label' => ['type' => 'string'],
                    'center' => [
                        'type' => 'object',
                        'required' => ['lat', 'lng'],
                        'properties' => [
                            'lat' => ['type' => 'number'],
                            'lng' => ['type' => 'number'],
                        ],
                    ],
                    'server_time_iso' => ['type' => 'string', 'format' => 'date-time'],
                    'timezone' => ['type' => 'string'],
                    'google_maps_api_key' => ['type' => ['string', 'null']],
                    'summary' => [
                        'type' => 'object',
                        'required' => ['all', 'in_transit', 'delayed', 'idle', 'maintenance', 'unassigned_orders_count', 'pending_transfers_count'],
                        'properties' => [
                            'all' => ['type' => 'integer', 'minimum' => 0],
                            'in_transit' => ['type' => 'integer', 'minimum' => 0],
                            'delayed' => ['type' => 'integer', 'minimum' => 0],
                            'idle' => ['type' => 'integer', 'minimum' => 0],
                            'maintenance' => ['type' => 'integer', 'minimum' => 0],
                            'unassigned_orders_count' => ['type' => 'integer', 'minimum' => 0],
                            'pending_transfers_count' => ['type' => 'integer', 'minimum' => 0],
                        ],
                    ],
                    'vehicles' => ['type' => 'array', 'items' => ['$ref' => '#/components/schemas/FleetVehicleDto']],
                ],
            ],
            'FleetPerformanceResponse' => [
                'type' => 'object',
                'description' => 'Fleet SLA, utilization, daily trends, and driver leaderboard analytics.',
                'required' => ['kpis', 'daily_trend', 'utilization_by_type', 'trip_kind_split', 'driver_leaderboard'],
                'properties' => [
                    'kpis' => [
                        'type' => 'object',
                        'properties' => [
                            'on_time_pct' => ['type' => 'number'],
                            'active_utilization_pct' => ['type' => 'number'],
                            'avg_trip_minutes' => ['type' => 'number'],
                            'total_distance_km' => ['type' => 'number'],
                            'delayed_stops_count' => ['type' => 'integer'],
                            'completed_trips_count' => ['type' => 'integer'],
                            'active_trips_count' => ['type' => 'integer'],
                            'avg_load_factor_pct' => ['type' => 'number'],
                        ],
                    ],
                    'daily_trend' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'utilization_by_type' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'trip_kind_split' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'driver_leaderboard' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                ],
            ],
            'WarehouseQuickRestockRequest' => [
                'type' => 'object',
                'description' => '1-Click Quick Restock transfer payload from a warehouse/backroom to a linked retail store.',
                'required' => ['lines'],
                'properties' => [
                    'target_store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'lines' => [
                        'type' => 'array',
                        'minItems' => 1,
                        'maxItems' => 200,
                        'items' => [
                            'type' => 'object',
                            'required' => ['store_item_id', 'qty'],
                            'properties' => [
                                'store_item_id' => ['type' => 'string', 'format' => 'uuid'],
                                'qty' => ['type' => 'number', 'exclusiveMinimum' => 0],
                            ],
                        ],
                    ],
                    'notes' => ['type' => ['string', 'null'], 'maxLength' => 500],
                ],
            ],
            'WarehouseQuickRestockResponse' => [
                'type' => 'object',
                'description' => 'Result of a Warehouse Quick Restock transfer creation.',
                'required' => ['transfer_id', 'status'],
                'properties' => [
                    'transfer_id' => ['type' => 'string', 'format' => 'uuid'],
                    'transfer_number' => ['type' => ['string', 'null']],
                    'status' => ['type' => 'string'],
                    'source_warehouse_id' => ['type' => 'string', 'format' => 'uuid'],
                    'target_store_id' => ['type' => 'string', 'format' => 'uuid'],
                    'line_count' => ['type' => 'integer', 'minimum' => 0],
                ],
            ],
            'BulkImportResponse' => [
                'type' => 'object',
                'description' => 'Bulk product or category CSV/XLSX import summary and row-level error report.',
                'required' => ['status'],
                'properties' => [
                    'import_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'status' => ['type' => 'string', 'enum' => ['queued', 'processing', 'completed', 'completed_with_errors', 'failed']],
                    'total_rows' => ['type' => 'integer', 'minimum' => 0],
                    'created' => ['type' => 'integer', 'minimum' => 0],
                    'updated' => ['type' => 'integer', 'minimum' => 0],
                    'skipped' => ['type' => 'integer', 'minimum' => 0],
                    'failed' => ['type' => 'integer', 'minimum' => 0],
                    'errors' => [
                        'type' => 'array',
                        'items' => [
                            'type' => 'object',
                            'properties' => [
                                'row' => ['type' => 'integer'],
                                'field' => ['type' => ['string', 'null']],
                                'message' => ['type' => 'string'],
                            ],
                        ],
                    ],
                ],
            ],
            'PrintJobDto' => [
                'type' => 'object',
                'description' => 'Cloud thermal/A4 print job queued for the SelfX Print Agent.',
                'required' => ['id', 'kind', 'status'],
                'properties' => [
                    'id' => ['type' => 'string', 'format' => 'uuid'],
                    'store_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'printer_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'sale_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'order_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'kind' => ['type' => 'string', 'enum' => ['receipt', 'kot', 'label', 'invoice', 'drawer', 'test']],
                    'purpose' => ['type' => ['string', 'null']],
                    'status' => ['type' => 'string', 'enum' => ['queued', 'claimed', 'printed', 'failed', 'expired']],
                    'attempts' => ['type' => 'integer', 'minimum' => 0],
                    'last_error' => ['type' => ['string', 'null']],
                    'command_plan' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                    'created_at' => ['type' => ['string', 'null'], 'format' => 'date-time'],
                ],
            ],
            'PrintJobCreateRequest' => [
                'type' => 'object',
                'description' => 'Request payload to enqueue a cloud receipt, KOT, or raw ESC/POS print job.',
                'required' => ['store_id', 'kind'],
                'properties' => [
                    'store_id' => ['type' => 'string', 'format' => 'uuid'],
                    'printer_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'sale_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'order_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
                    'kind' => ['type' => 'string', 'enum' => ['receipt', 'kot', 'label', 'invoice', 'drawer', 'test']],
                    'purpose' => ['type' => ['string', 'null']],
                    'copy_type' => ['type' => ['string', 'null']],
                    'cut' => ['type' => ['string', 'null'], 'enum' => ['partial', 'full', 'none', null]],
                    'drawer' => ['type' => 'boolean'],
                    'command_plan' => ['type' => ['object', 'null'], 'additionalProperties' => true],
                ],
            ],
            'DeveloperGuidesResponse' => [
                'type' => 'object',
                'description' => 'Super Admin Developer Hub payload containing verified integration guides, live API group counts, stats, and platform conventions.',
                'required' => ['base_url', 'openapi_version', 'spec_version', 'stats', 'categories', 'guides', 'api_groups', 'conventions'],
                'properties' => [
                    'base_url' => ['type' => 'string', 'format' => 'uri'],
                    'openapi_version' => ['type' => 'string'],
                    'spec_version' => ['type' => 'string'],
                    'openapi_url' => ['type' => 'string', 'format' => 'uri'],
                    'generated_at' => ['type' => 'string', 'format' => 'date-time'],
                    'stats' => [
                        'type' => 'object',
                        'required' => ['applications', 'api_groups', 'documented_endpoints', 'named_schemas'],
                        'properties' => [
                            'applications' => ['type' => 'integer', 'minimum' => 0],
                            'api_groups' => ['type' => 'integer', 'minimum' => 0],
                            'documented_endpoints' => ['type' => 'integer', 'minimum' => 0],
                            'documented_paths' => ['type' => 'integer', 'minimum' => 0],
                            'named_schemas' => ['type' => 'integer', 'minimum' => 0],
                            'total_steps' => ['type' => 'integer', 'minimum' => 0],
                            'verified_steps' => ['type' => 'integer', 'minimum' => 0],
                        ],
                    ],
                    'categories' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'guides' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'api_groups' => ['type' => 'array', 'items' => ['type' => 'object', 'additionalProperties' => true]],
                    'conventions' => ['type' => 'object', 'additionalProperties' => true],
                ],
            ],
        ];
    }

    /**
     * Statically extract JSON Schema properties from FormRequest::rules() or inline `$request->validate([...])`.
     *
     * @return array<string, mixed>|null
     */
    private function extractValidationSchema(mixed $actionName): ?array
    {
        if (! is_string($actionName) || ! str_contains($actionName, '@')) {
            return null;
        }
        [$class, $method] = explode('@', $actionName, 2);
        if (! class_exists($class) || ! method_exists($class, $method)) {
            return null;
        }

        try {
            $ref = new ReflectionMethod($class, $method);

            // 1. Check FormRequest parameter first
            foreach ($ref->getParameters() as $param) {
                $type = $param->getType();
                if ($type instanceof \ReflectionNamedType && ! $type->isBuiltin()) {
                    $typeName = $type->getName();
                    if (is_subclass_of($typeName, FormRequest::class)) {
                        $instance = null;
                        try {
                            $instance = new $typeName;
                        } catch (\Throwable) {
                            $instance = (new ReflectionClass($typeName))->newInstanceWithoutConstructor();
                        }
                        if (is_object($instance) && method_exists($instance, 'rules')) {
                            $rules = $instance->rules();
                            if (is_array($rules) && $rules !== []) {
                                return $this->rulesToJsonSchema($rules);
                            }
                        }
                    }
                }
            }

            // 2. Parse inline `$request->validate([ ... ])` or `Validator::make(..., [ ... ])`
            $file = $ref->getFileName();
            if (! $file || ! is_file($file)) {
                return null;
            }
            $lines = file($file);
            if (! is_array($lines)) {
                return null;
            }
            $start = max(0, $ref->getStartLine() - 1);
            $length = max(1, $ref->getEndLine() - $start);
            $source = implode('', array_slice($lines, $start, $length));

            $rulesBlock = null;
            if (preg_match('/->validate\s*\(\s*\[/s', $source, $m, PREG_OFFSET_CAPTURE)) {
                $openPos = $m[0][1] + strlen($m[0][0]) - 1;
                $rulesBlock = $this->extractBracketedBlock($source, $openPos);
            } elseif (preg_match('/Validator::make\s*\([^,]+,\s*\[/s', $source, $m, PREG_OFFSET_CAPTURE)) {
                $openPos = $m[0][1] + strlen($m[0][0]) - 1;
                $rulesBlock = $this->extractBracketedBlock($source, $openPos);
            }

            if ($rulesBlock === null || trim($rulesBlock) === '') {
                return null;
            }

            $parsedRules = [];
            if (preg_match_all('/[\'"]([a-zA-Z0-9_.*-]+)[\'"]\s*=>\s*(\[[^\]]*\]|[\'"][^\'"]*[\'"])/s', $rulesBlock, $entries, PREG_SET_ORDER)) {
                foreach ($entries as $entry) {
                    $field = $entry[1];
                    $rawRule = $entry[2];
                    if (str_contains($field, '.*')) {
                        continue;
                    }
                    $ruleParts = [];
                    if (preg_match_all('/[\'"]([^\'"]+)[\'"]/', $rawRule, $tokens)) {
                        foreach ($tokens[1] as $tok) {
                            foreach (explode('|', $tok) as $sub) {
                                $sub = trim($sub);
                                if ($sub !== '') {
                                    $ruleParts[] = $sub;
                                }
                            }
                        }
                    }
                    $parsedRules[$field] = $ruleParts;
                }
            }

            return $parsedRules !== [] ? $this->rulesToJsonSchema($parsedRules) : null;
        } catch (\Throwable) {
            return null;
        }
    }

    /**
     * Extract the contents inside a balanced `[...]` PHP array literal starting at `$openBracketPos`.
     */
    private function extractBracketedBlock(string $source, int $openBracketPos): ?string
    {
        $len = strlen($source);
        if ($openBracketPos < 0 || $openBracketPos >= $len || $source[$openBracketPos] !== '[') {
            return null;
        }

        $depth = 0;
        $inQuote = null;
        $escaped = false;

        for ($i = $openBracketPos; $i < $len; $i++) {
            $ch = $source[$i];
            if ($inQuote !== null) {
                if ($escaped) {
                    $escaped = false;
                } elseif ($ch === '\\') {
                    $escaped = true;
                } elseif ($ch === $inQuote) {
                    $inQuote = null;
                }

                continue;
            }

            if ($ch === '\'' || $ch === '"') {
                $inQuote = $ch;
            } elseif ($ch === '[') {
                $depth++;
            } elseif ($ch === ']') {
                $depth--;
                if ($depth === 0) {
                    return substr($source, $openBracketPos + 1, $i - $openBracketPos - 1);
                }
            }
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $rules
     * @return array<string, mixed>|null
     */
    private function rulesToJsonSchema(array $rules): ?array
    {
        $properties = [];
        $required = [];

        foreach ($rules as $field => $ruleDef) {
            if (! is_string($field) || str_contains($field, '.*')) {
                continue;
            }
            $parts = is_array($ruleDef)
                ? array_values(array_filter(array_map(static fn ($r) => is_string($r) ? $r : '', $ruleDef)))
                : (is_string($ruleDef) ? array_filter(array_map('trim', explode('|', $ruleDef))) : []);

            $prop = ['type' => 'string'];
            $nullable = false;

            foreach ($parts as $p) {
                $lower = strtolower($p);
                if ($lower === 'required') {
                    $required[] = $field;
                } elseif ($lower === 'nullable') {
                    $nullable = true;
                } elseif ($lower === 'integer' || $lower === 'int') {
                    $prop['type'] = 'integer';
                } elseif ($lower === 'numeric') {
                    $prop['type'] = 'number';
                } elseif ($lower === 'boolean' || $lower === 'bool') {
                    $prop['type'] = 'boolean';
                } elseif ($lower === 'array') {
                    $prop['type'] = 'array';
                } elseif ($lower === 'email') {
                    $prop['format'] = 'email';
                } elseif ($lower === 'uuid') {
                    $prop['format'] = 'uuid';
                } elseif ($lower === 'date') {
                    $prop['format'] = 'date';
                } elseif ($lower === 'url') {
                    $prop['format'] = 'uri';
                } elseif (str_starts_with($lower, 'in:')) {
                    $prop['enum'] = array_values(array_filter(array_map('trim', explode(',', substr($p, 3)))));
                } elseif (str_starts_with($lower, 'max:') && is_numeric(substr($lower, 4))) {
                    $val = (int) substr($lower, 4);
                    if (in_array($prop['type'], ['integer', 'number'], true)) {
                        $prop['maximum'] = $val;
                    } elseif ($prop['type'] === 'string') {
                        $prop['maxLength'] = $val;
                    }
                } elseif (str_starts_with($lower, 'min:') && is_numeric(substr($lower, 4))) {
                    $val = (int) substr($lower, 4);
                    if (in_array($prop['type'], ['integer', 'number'], true)) {
                        $prop['minimum'] = $val;
                    } elseif ($prop['type'] === 'string') {
                        $prop['minLength'] = $val;
                    }
                }
            }

            if ($nullable && is_string($prop['type'])) {
                $prop['type'] = [$prop['type'], 'null'];
            }

            $properties[$field] = $prop;
        }

        if ($properties === []) {
            return null;
        }

        $schema = [
            'type' => 'object',
            'properties' => $properties,
            'additionalProperties' => true,
        ];
        if ($required !== []) {
            $schema['required'] = array_values(array_unique($required));
        }

        return $schema;
    }

    /**
     * @param  array<int, string>  $segments
     */
    private function resolveTag(array $segments): string
    {
        $first = strtolower($segments[0] ?? 'general');
        $second = strtolower($segments[1] ?? '');

        return match (true) {
            $first === 'auth' => 'Authentication',
            $first === 'platform' => 'Super Admin ('.ucfirst($second ?: 'core').')',
            $first === 'public' => 'Public & Storefront',
            $first === 'pos' => 'POS & Reports',
            $first === 'kiosk' || $first === 'org-kiosk' => 'Kiosk App',
            $first === 'reports' => 'Reports & Analytics',
            $first === 'purchases' || $first === 'procurement' => 'Purchases & Procurement',
            $first === 'suppliers' || $first === 'supplier-workspace' => 'Suppliers',
            $first === 'inventory' || $first === 'transfers' || $first === 'opening-stock' => 'Inventory & Transfers',
            $first === 'warehouses' || $first === 'stores' => 'Stores & Warehouses',
            $first === 'orders' => 'Orders',
            $first === 'customers' || $first === 'customer-portal' => 'Customers',
            $first === 'hrm' || $first === 'staff' || $first === 'staff-qr' => 'Staff & HRM',
            $first === 'franchises' || $first === 'franchise-portal' => 'Franchises',
            $first === 'driver-pwa' || $first === 'delivery' => 'Delivery & Drivers',
            $first === 'fleet' => 'Fleet & Logistics',
            $first === 'agent' => 'Print Agent',
            $first === 'print-jobs' || $first === 'printers' => 'Printing & Hardware',
            $first === 'push' => 'Notifications & Push',
            $first === 'billing' => 'Billing & Subscriptions',
            $first === 'ai' => 'AI Assistant & Media',
            default => ucfirst($first),
        };
    }
}
