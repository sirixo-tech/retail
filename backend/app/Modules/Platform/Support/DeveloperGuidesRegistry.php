<?php

declare(strict_types=1);

namespace App\Modules\Platform\Support;

use App\Support\OpenApiGenerator;
use App\Support\UrlResolver;

/**
 * Super Admin Developer Hub registry.
 *
 * Composes 11 end-to-end SelfX Retail application integration guides, live API group
 * tallies, dynamic stats, and platform conventions directly against the live OpenAPI 3.1.0
 * specification generated from Laravel's registered `/api/v1/*` routes so every step URL
 * and count stays 100% drift-free.
 */
final class DeveloperGuidesRegistry
{
    private const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

    public function __construct(private readonly OpenApiGenerator $openApiGenerator) {}

    /**
     * Build the full Developer Hub payload anchored to the supplied base URL.
     *
     * @return array<string, mixed>
     */
    public function build(string $baseUrl): array
    {
        $cleanBaseUrl = rtrim($baseUrl, '/');
        if ($cleanBaseUrl === '') {
            $cleanBaseUrl = UrlResolver::primaryOrigin();
        }

        $spec = $this->openApiGenerator->generate();
        /** @var array<string, array<string, array<string, mixed>>> $paths */
        $paths = is_array($spec['paths'] ?? null) ? $spec['paths'] : [];
        /** @var array<string, mixed> $schemas */
        $schemas = is_array($spec['components']['schemas'] ?? null) ? $spec['components']['schemas'] : [];

        $categories = $this->categories();
        $categoryLabels = [];
        foreach ($categories as $cat) {
            $categoryLabels[$cat['id']] = $cat['label'];
        }

        $apiGroups = $this->buildApiGroups($paths);
        $apiGroupsByTag = [];
        $documentedEndpoints = 0;
        foreach ($apiGroups as $group) {
            $documentedEndpoints += (int) $group['endpoint_count'];
            $apiGroupsByTag[(string) $group['tag']] = $group;
        }

        $guides = [];
        $totalSteps = 0;
        $verifiedSteps = 0;

        foreach ($this->rawGuideDefinitions() as $def) {
            $enrichedSteps = [];
            $guideVerifiedCount = 0;
            $guideTags = [];

            foreach ($def['steps'] as $index => $step) {
                $upperMethod = strtoupper($step['method']);
                $lowerMethod = strtolower($step['method']);
                $path = $step['path'];
                $op = $paths[$path][$lowerMethod] ?? null;
                $verified = is_array($op);

                $totalSteps++;
                if ($verified) {
                    $verifiedSteps++;
                    $guideVerifiedCount++;
                }

                $opTags = ($verified && is_array($op['tags'] ?? null)) ? $op['tags'] : [];
                $opTag = isset($opTags[0]) && is_string($opTags[0]) ? $opTags[0] : null;
                if ($opTag !== null && ! isset($guideTags[$opTag])) {
                    $guideTags[$opTag] = true;
                }
                $operationId = ($verified && isset($op['operationId']) && is_string($op['operationId']))
                    ? $op['operationId']
                    : null;
                $opSummary = ($verified && isset($op['summary']) && is_string($op['summary']))
                    ? $op['summary']
                    : null;
                $requiresAuth = $verified && is_array($op['security'] ?? null) && $op['security'] !== [];
                $idempotent = $verified && ! empty($op['x-idempotent']);

                $enrichedSteps[] = [
                    'step' => $index + 1,
                    'title' => $step['title'],
                    'description' => $step['notes'],
                    'method' => $upperMethod,
                    'path' => $path,
                    'full_url' => $cleanBaseUrl.$path,
                    'notes' => $step['notes'],
                    'sample_headers' => $step['sample_headers'] ?? [],
                    'operation_id' => $operationId,
                    'tag' => $opTag,
                    'summary' => $opSummary,
                    'requires_auth' => $requiresAuth,
                    'idempotent' => $idempotent,
                    'verified' => $verified,
                ];
            }

            $relatedGroups = [];
            foreach (array_keys($guideTags) as $tagName) {
                $matchedGroup = $apiGroupsByTag[$tagName] ?? null;
                if (is_array($matchedGroup)) {
                    $relatedGroups[] = [
                        'tag' => (string) $matchedGroup['tag'],
                        'prefix' => (string) $matchedGroup['prefix'],
                        'endpoint_count' => (int) $matchedGroup['endpoint_count'],
                    ];
                }
            }

            $guideMeta = $this->guideUiMetadata($def['id'], $def['auth_mode'], $def['key_headers']);

            $guides[] = [
                'id' => $def['id'],
                'name' => $def['name'],
                'category' => $def['category'],
                'category_label' => $categoryLabels[$def['category']] ?? $def['category'],
                'platform' => $def['platform'],
                'icon' => $guideMeta['icon'],
                'summary' => $def['summary'],
                'short_description' => $def['summary'],
                'auth_mode' => $def['auth_mode'],
                'auth_scheme' => $def['auth_mode'],
                'auth_header' => $guideMeta['auth_header'],
                'auth_notes' => $guideMeta['auth_notes'],
                'key_headers' => $def['key_headers'],
                'required_headers' => $guideMeta['required_headers'],
                'related_groups' => $relatedGroups,
                'step_count' => count($enrichedSteps),
                'verified_step_count' => $guideVerifiedCount,
                'steps' => $enrichedSteps,
                'best_practices' => $def['best_practices'],
            ];
        }

        return [
            'base_url' => $cleanBaseUrl,
            'openapi_version' => (string) ($spec['openapi'] ?? '3.1.0'),
            'spec_version' => (string) ($spec['info']['version'] ?? '1.2.0'),
            'openapi_url' => $cleanBaseUrl.'/api/v1/platform/docs/openapi.json',
            'generated_at' => now()->toIso8601String(),
            'stats' => [
                'applications' => count($guides),
                'api_groups' => count($apiGroups),
                'documented_endpoints' => $documentedEndpoints,
                'documented_paths' => count($paths),
                'named_schemas' => count($schemas),
                'total_steps' => $totalSteps,
                'verified_steps' => $verifiedSteps,
            ],
            'categories' => $categories,
            'guides' => $guides,
            'api_groups' => $apiGroups,
            'conventions' => $this->conventions($cleanBaseUrl),
        ];
    }

    /**
     * @return list<array{id: string, label: string, description: string}>
     */
    private function categories(): array
    {
        return [
            [
                'id' => 'storefront_kiosk',
                'label' => 'Customer & Storefront',
                'description' => 'Public retail storefronts, multi-outlet organization directories, and self-checkout kiosks.',
            ],
            [
                'id' => 'counter_hardware',
                'label' => 'Counter & Hardware',
                'description' => 'In-store POS billing counters, fulfillment displays, customer pole screens, and ESC/POS print agents.',
            ],
            [
                'id' => 'logistics_b2b',
                'label' => 'Delivery, Fleet & B2B',
                'description' => 'Last-mile driver apps, multi-stop fleet dispatch, supplier procurement portals, and retailer admin console.',
            ],
        ];
    }

    /**
     * Aggregate live OpenAPI paths into per-tag API groups with exact counts and method breakdowns.
     *
     * @param  array<string, array<string, array<string, mixed>>>  $paths
     * @return list<array<string, mixed>>
     */
    private function buildApiGroups(array $paths): array
    {
        /** @var array<string, array{endpoint_count: int, public_count: int, protected_count: int, methods: array<string, int>, prefixes: array<string, int>}> $groups */
        $groups = [];

        foreach ($paths as $path => $operations) {
            if (! is_array($operations)) {
                continue;
            }

            $prefix = $this->derivePathPrefix($path);

            foreach (self::HTTP_METHODS as $lowerMethod) {
                if (! isset($operations[$lowerMethod]) || ! is_array($operations[$lowerMethod])) {
                    continue;
                }

                $op = $operations[$lowerMethod];
                $upperMethod = strtoupper($lowerMethod);
                $tag = (is_array($op['tags'] ?? null) && isset($op['tags'][0]) && is_string($op['tags'][0]))
                    ? $op['tags'][0]
                    : 'General';

                if (! isset($groups[$tag])) {
                    $groups[$tag] = [
                        'endpoint_count' => 0,
                        'public_count' => 0,
                        'protected_count' => 0,
                        'methods' => [
                            'GET' => 0,
                            'POST' => 0,
                            'PUT' => 0,
                            'PATCH' => 0,
                            'DELETE' => 0,
                        ],
                        'prefixes' => [],
                    ];
                }

                $groups[$tag]['endpoint_count']++;
                $isPublic = ! is_array($op['security'] ?? null) || $op['security'] === [];
                if ($isPublic) {
                    $groups[$tag]['public_count']++;
                } else {
                    $groups[$tag]['protected_count']++;
                }

                $groups[$tag]['methods'][$upperMethod]++;
                $groups[$tag]['prefixes'][$prefix] = ($groups[$tag]['prefixes'][$prefix] ?? 0) + 1;
            }
        }

        ksort($groups);

        $result = [];
        foreach ($groups as $tag => $meta) {
            arsort($meta['prefixes']);
            $primaryPrefix = (string) (array_key_first($meta['prefixes']) ?? '/api/v1');

            $result[] = [
                'tag' => $tag,
                'prefix' => $primaryPrefix,
                'endpoint_count' => $meta['endpoint_count'],
                'public_count' => $meta['public_count'],
                'protected_count' => $meta['protected_count'],
                'methods' => $meta['methods'],
            ];
        }

        return $result;
    }

    private function derivePathPrefix(string $openApiPath): string
    {
        $trimmed = ltrim(preg_replace('#^/api/v1/#', '', $openApiPath) ?? $openApiPath, '/');
        $segments = array_values(array_filter(explode('/', $trimmed), static fn (string $s): bool => $s !== ''));

        if ($segments === []) {
            return '/api/v1';
        }

        if ($segments[0] === 'platform' && isset($segments[1]) && ! str_starts_with($segments[1], '{')) {
            return '/api/v1/platform/'.$segments[1];
        }

        return '/api/v1/'.$segments[0];
    }

    /**
     * Platform-wide authentication, header, envelope, rate-limit, pagination, delta-sync, and webhook conventions.
     *
     * @return array<string, mixed>
     */
    private function conventions(string $baseUrl): array
    {
        return [
            'auth_schemes' => [
                [
                    'id' => 'sanctum_bearer',
                    'name' => 'Sanctum Bearer Token',
                    'header' => 'Authorization: Bearer <token>',
                    'token_source' => 'POST /api/v1/auth/tokens or POST /api/v1/public/pos/token-login (rotate via POST /api/v1/auth/tokens/refresh)',
                    'used_by' => ['POS Desktop & Android App', 'Retailer Console & Mobile Admin API', 'Driver Delivery App', 'Supplier Portal & PO/GRN API'],
                    'audience' => 'POS Desktop & Android · Mobile Admin · Driver App · Supplier Portal',
                    'notes' => 'Stateless sliding-window token for native Flutter/mobile and server integrations. Pair with X-Store-Id on multi-branch tenants.',
                ],
                [
                    'id' => 'terminal_device',
                    'name' => 'TerminalDevice Paired Token',
                    'header' => 'Authorization: Bearer <terminal_token>',
                    'token_source' => 'POST /api/v1/public/kiosk-unified/session + poll, POST /api/v1/public/kiosk-pairings/claim, or POST /api/v1/public/terminal-pairings/claim',
                    'used_by' => ['Self-Checkout Kiosk App', 'POS Desktop & Android App', 'Customer Pole Display Sync'],
                    'audience' => 'Self-Checkout Kiosk · Paired POS Terminals · Pole Displays',
                    'notes' => 'Hardware-bound device token scoped to a single store and terminal/kiosk counter. Validated against hashed device credentials and revocable remotely from Console.',
                ],
                [
                    'id' => 'session_cookie',
                    'name' => 'Session Cookie + XSRF',
                    'header' => 'Cookie: laravel-session=... + X-XSRF-TOKEN: <xsrf_token>',
                    'token_source' => 'GET /sanctum/csrf-cookie followed by POST /api/v1/auth/staff/login or POST /api/v1/auth/platform/login',
                    'used_by' => ['Retailer Console & Mobile Admin API', 'Store Fulfillment Display', 'Customer Storefront Web & App'],
                    'audience' => 'Web Console · Store Fulfillment Display · Web Storefront',
                    'notes' => 'HttpOnly SameSite browser session with CSRF protection for first-party web apps and Super Admin Console.',
                ],
                [
                    'id' => 'print_agent',
                    'name' => 'Print Agent Token',
                    'header' => 'Authorization: Bearer <printer_device_token>',
                    'token_source' => 'POST /api/v1/printers/pair-code followed by POST /api/v1/printers/pair',
                    'used_by' => ['Print Agent (USB / LAN / BT)'],
                    'audience' => 'Go Print Agent v2 (USB / LAN / Bluetooth)',
                    'notes' => 'Machine-to-machine bearer credential hashed in printers.device_token_hash for autonomous /api/v1/agent/* long-poll and heartbeat traffic.',
                ],
            ],
            'headers' => [
                [
                    'name' => 'Authorization',
                    'format' => 'Bearer <token>',
                    'required' => 'All protected stateless endpoints',
                    'description' => 'Carries Sanctum Personal Access Token, TerminalDevice token, Driver/Customer portal token, or Print Agent device token.',
                ],
                [
                    'name' => 'X-Store-Id',
                    'format' => '<store-uuid>',
                    'required' => 'Optional (recommended for multi-branch Bearer clients)',
                    'description' => 'Pins the active branch/store UUID on stateless mobile and API requests without mutating web session state.',
                ],
                [
                    'name' => 'Idempotency-Key',
                    'format' => '<uuid-v4-or-v7> (max 160 chars)',
                    'required' => 'Recommended on checkout, POS sales, kiosk orders, returns, voids, refunds, and stock adjustments',
                    'description' => '24-hour deduplication window preventing double charges or duplicate stock deductions on flaky retail networks. Replays include X-Idempotent-Replayed: true; mismatched payloads return 409 conflict.idempotency_mismatch.',
                ],
                [
                    'name' => 'Accept-Language',
                    'format' => 'BCP-47 locale (e.g. en, hi, ta, kn, ar)',
                    'required' => 'Optional',
                    'description' => 'Selects preferred catalog translations and localized messages for Storefront, Kiosk, and mobile clients.',
                ],
            ],
            'response_envelope' => [
                'description' => 'Every /api/v1/* JSON response uses the uniform { data, meta, error } envelope and emits an X-Request-Id correlation header.',
                'success_example' => [
                    'data' => [
                        'id' => '01960000-0000-7000-8000-000000000001',
                        'status' => 'ok',
                    ],
                    'meta' => [
                        'request_id' => '01960000-0000-7000-8000-000000000099',
                    ],
                    'error' => null,
                ],
                'error_example' => [
                    'data' => null,
                    'meta' => [
                        'request_id' => '01960000-0000-7000-8000-000000000099',
                    ],
                    'error' => [
                        'code' => 'validation.failed',
                        'message' => 'The given data was invalid.',
                        'details' => [
                            'lines' => ['At least one line item is required.'],
                        ],
                        'request_id' => '01960000-0000-7000-8000-000000000099',
                    ],
                ],
            ],
            'rate_limits' => [
                [
                    'bucket' => 'api',
                    'limit' => '900 req/min (authenticated user+session) / 240 req/min (unauthenticated IP)',
                    'scope' => 'Authenticated tenant staff, POS, console, and general API traffic',
                ],
                [
                    'bucket' => 'login',
                    'limit' => '15 req/min per IP',
                    'scope' => 'Password login, OTP request/verify, PIN verification, and pairing claim endpoints',
                ],
                [
                    'bucket' => 'public-checkout',
                    'limit' => '30 req/min per IP',
                    'scope' => 'Public Storefront checkout (POST /api/v1/public/stores/{slug}/checkout)',
                ],
                [
                    'bucket' => 'webhooks',
                    'limit' => '120 req/min per IP',
                    'scope' => 'Inbound payment gateway, WooCommerce, Shopify, WhatsApp, and catalog webhooks',
                ],
            ],
            'pagination_and_sync' => [
                'page_param' => '?page=1',
                'per_page_param' => '?per_page=50 (max 100 on standard collection endpoints)',
                'updated_since_param' => '?updated_since=2026-12-18T00:00:00Z (ISO-8601 UTC incremental delta sync)',
                'delta_sync_endpoint' => $baseUrl.'/api/v1/stores/{store}/items?updated_since={iso8601}',
                'delta_meta_fields' => ['sync_cursor', 'has_more', 'deleted_ids'],
                'notes' => 'Paginated endpoints populate meta.pagination ({ page, per_page, total, last_page, next_cursor }). Store catalog delta sync emits sync_cursor and deleted_ids so offline POS and Kiosk apps can apply incremental patches cleanly.',
                'params' => [
                    [
                        'param' => '?page=1',
                        'description' => '1-indexed page number for standard collection endpoints. Response meta.pagination exposes total, per_page, and last_page.',
                    ],
                    [
                        'param' => '?per_page=50',
                        'description' => 'Page size (capped at 100 on standard collection endpoints) to keep mobile and store Wi-Fi payloads fast.',
                    ],
                    [
                        'param' => '?updated_since=2026-12-18T00:00:00Z',
                        'description' => 'ISO-8601 UTC incremental delta-sync watermark supported by GET /api/v1/stores/{store}/items.',
                    ],
                    [
                        'param' => 'meta.sync_cursor / meta.deleted_ids',
                        'description' => 'Returned alongside delta-sync pages so offline POS and Kiosk apps apply incremental upserts and tombstone deletions cleanly.',
                    ],
                ],
            ],
            'webhooks' => [
                'signature_header' => 'X-SelfX-Signature',
                'algorithm' => 'HMAC-SHA256 (hex digest over raw JSON request body)',
                'registration_endpoint' => 'POST /api/v1/webhooks',
                'notes' => 'Compute HMAC-SHA256 over the exact raw HTTP request body using your endpoint signing secret, compare against X-SelfX-Signature with constant-time hash_equals(), and respond 2xx within 5 seconds.',
                'verification_steps' => [
                    'Read the exact raw HTTP request body bytes before JSON decoding.',
                    'Compute hash_hmac("sha256", $rawBody, $webhookSecret) using the endpoint signing secret.',
                    'Compare against the X-SelfX-Signature header using constant-time hash_equals().',
                    'Respond with 2xx within 5 seconds and process side-effects asynchronously to avoid duplicate retries.',
                ],
            ],
        ];
    }

    /**
     * Build canonical frontend UI metadata (icon, auth header template, auth notes, structured required headers)
     * for each Developer Hub integration guide (`CRIT-26`).
     *
     * @param  list<string>  $keyHeaders
     * @return array{
     *     icon: string,
     *     auth_header: string,
     *     auth_notes: string,
     *     required_headers: list<array{name: string, example: string, required: bool, description: string}>
     * }
     */
    private function guideUiMetadata(string $guideId, string $authMode, array $keyHeaders): array
    {
        $icons = [
            'customer-storefront' => 'storefront',
            'org-directory' => 'building2',
            'kiosk-app' => 'kiosk',
            'pos-app' => 'pos',
            'store-display' => 'display',
            'customer-display' => 'tv',
            'print-agent' => 'printer',
            'driver-app' => 'driver',
            'fleet-dispatch' => 'fleet',
            'supplier-portal' => 'supplier',
            'retailer-console' => 'console',
        ];

        $authHeaders = [
            'customer-storefront' => 'Authorization: Bearer <customer_token> (optional for public browse)',
            'org-directory' => 'Accept-Language: en (public discovery; Bearer for admin banners)',
            'kiosk-app' => 'Authorization: Bearer <terminal_token>',
            'pos-app' => 'Authorization: Bearer <sanctum_or_terminal_token>',
            'store-display' => 'Authorization: Bearer <staff_token> (or Session Cookie)',
            'customer-display' => 'Authorization: Bearer <terminal_or_staff_token>',
            'print-agent' => 'Authorization: Bearer <printer_device_token>',
            'driver-app' => 'Authorization: Bearer <driver_token>',
            'fleet-dispatch' => 'Authorization: Bearer <staff_token>',
            'supplier-portal' => 'Authorization: Bearer <supplier_token>',
            'retailer-console' => 'Authorization: Bearer <staff_token> (or Session Cookie + XSRF)',
        ];

        $authNotesMap = [
            'customer-storefront' => 'Storefront bootstrap, catalog, and serviceability are public; authenticated customer sessions or Bearer tokens unlock saved addresses, order history, loyalty redemption, and push registration.',
            'org-directory' => 'Organization discovery endpoints are publicly cacheable by slug; HQ banner management endpoints require authenticated organization staff credentials.',
            'kiosk-app' => 'Self-checkout kiosks obtain a hardware-bound TerminalDevice Bearer token via 6-digit unified pairing, revocable remotely from the Console.',
            'pos-app' => 'POS clients sign in with Sanctum Bearer tokens or paired TerminalDevice tokens and pass X-Store-Id for deterministic multi-branch routing.',
            'store-display' => 'Packing wall and KDS displays authenticate via staff Sanctum Bearer token or browser session cookie scoped to assigned branches.',
            'customer-display' => 'Secondary pole screens pair with the counter terminal token or staff Bearer token to render live cart totals and dynamic UPI QR confirmations.',
            'print-agent' => 'Go Print Agent authenticates exclusively with its hashed printer device token issued via /api/v1/printers/pair.',
            'driver-app' => 'Delivery riders authenticate via /api/v1/driver-pwa/auth to obtain a driver-scoped Bearer token for feeds, GPS pings, and POD updates.',
            'fleet-dispatch' => 'Fleet dispatchers use staff Sanctum Bearer tokens or Console sessions with delivery.dispatch / fleet permissions.',
            'supplier-portal' => 'Vendors authenticate with supplier-role credentials scoped strictly to their own purchase orders, RFQs, and quotations.',
            'retailer-console' => 'Web Console uses HttpOnly session cookies with X-XSRF-TOKEN; mobile admin and headless integrations use rotatable Sanctum Bearer tokens.',
        ];

        $headerCatalog = [
            'Authorization' => [
                'example' => 'Bearer <token>',
                'required' => ! in_array($guideId, ['customer-storefront', 'org-directory'], true),
                'description' => 'Carries the Sanctum staff, TerminalDevice, Driver, Supplier, Customer, or Print Agent Bearer credential.',
            ],
            'X-Store-Id' => [
                'example' => '01960000-0000-7000-8000-000000000001',
                'required' => false,
                'description' => 'Pins the active branch or warehouse UUID on stateless multi-branch API requests.',
            ],
            'Idempotency-Key' => [
                'example' => '01960000-0000-7000-8000-000000000099',
                'required' => true,
                'description' => 'UUIDv7 deduplication key (24h window) preventing duplicate orders, sales, payments, or stock mutations on network retries.',
            ],
            'Accept-Language' => [
                'example' => 'en',
                'required' => false,
                'description' => 'BCP-47 locale code (e.g. en, hi, ta, kn, ar) selecting localized catalog copy and messages.',
            ],
            'X-Kiosk-Admin-Pin' => [
                'example' => '4829',
                'required' => false,
                'description' => 'Supervisor PIN header required for protected kiosk exit, diagnostics, or reprint overrides.',
            ],
        ];

        $requiredHeaders = [];
        foreach ($keyHeaders as $hdrName) {
            $meta = $headerCatalog[$hdrName] ?? [
                'example' => '<value>',
                'required' => false,
                'description' => "Custom request header used by {$authMode}.",
            ];
            $requiredHeaders[] = [
                'name' => $hdrName,
                'example' => (string) $meta['example'],
                'required' => (bool) $meta['required'],
                'description' => (string) $meta['description'],
            ];
        }

        return [
            'icon' => $icons[$guideId] ?? 'code2',
            'auth_header' => $authHeaders[$guideId] ?? 'Authorization: Bearer <token>',
            'auth_notes' => $authNotesMap[$guideId] ?? $authMode,
            'required_headers' => $requiredHeaders,
        ];
    }

    /**
     * Canonical workflow definitions for all 11 SelfX Retail platform applications.
     *
     * @return list<array{
     *     id: string,
     *     name: string,
     *     category: string,
     *     platform: string,
     *     summary: string,
     *     auth_mode: string,
     *     key_headers: list<string>,
     *     best_practices: list<string>,
     *     steps: list<array{title: string, method: string, path: string, notes: string, sample_headers?: array<string, string>}>
     * }>
     */
    private function rawGuideDefinitions(): array
    {
        return [
            [
                'id' => 'customer-storefront',
                'name' => 'Customer Storefront Web & App',
                'category' => 'storefront_kiosk',
                'platform' => 'Web / Flutter Customer App',
                'summary' => 'End-to-end consumer shopping flow covering store bootstrap, pincode/GPS serviceability, catalog browse, cart recommendations, authoritative quote, idempotent checkout, prepaid verification, live order tracking, and push notifications.',
                'auth_mode' => 'Public Storefront + Optional Customer Session / Bearer Token',
                'key_headers' => ['Idempotency-Key', 'Accept-Language', 'Authorization'],
                'best_practices' => [
                    'Always re-quote via /cart/quote before checkout so GST, coupons, delivery fee, and free-delivery threshold match server math.',
                    'Send a fresh UUIDv7 Idempotency-Key on /checkout and /verify-payment to prevent duplicate orders on retries.',
                    'Pass cart_subtotal_paise to /recommendations so cart_value cross-sell rules activate in real time.',
                ],
                'steps' => [
                    [
                        'title' => 'Bootstrap public store config & active merchandising rules',
                        'method' => 'GET',
                        'path' => '/api/v1/public/stores/{slug}',
                        'notes' => 'Loads branding, hours, localization, categories, active payment gateways, delivery promise, and online recommendation rules.',
                    ],
                    [
                        'title' => 'Verify delivery serviceability by pincode or GPS',
                        'method' => 'GET',
                        'path' => '/api/v1/public/stores/{slug}/serviceability',
                        'notes' => 'Pass ?pincode=560034&lat=12.9352&lng=77.6245 to resolve nearest fulfillment node, delivery charge, and ETA promise.',
                    ],
                    [
                        'title' => 'Browse online-visible catalog items',
                        'method' => 'GET',
                        'path' => '/api/v1/public/stores/{slug}/items',
                        'notes' => 'Supports ?q=, ?category_id=, ?brand_id=, ?pincode=, ?page=, and ?per_page= with multi-node stock availability.',
                    ],
                    [
                        'title' => 'Resolve cart-aware cross-sell & threshold recommendations',
                        'method' => 'POST',
                        'path' => '/api/v1/public/stores/{slug}/recommendations',
                        'notes' => 'Send { channel: "online", cart_item_ids, cart_subtotal_paise, limit } for rule-backed and order-history suggestions.',
                    ],
                    [
                        'title' => 'Compute authoritative storefront cart quote',
                        'method' => 'POST',
                        'path' => '/api/v1/public/stores/{slug}/cart/quote',
                        'notes' => 'Calculates live stock availability, GST split, coupon/loyalty discounts, delivery fee, and can_checkout status.',
                    ],
                    [
                        'title' => 'Submit idempotent online checkout',
                        'method' => 'POST',
                        'path' => '/api/v1/public/stores/{slug}/checkout',
                        'notes' => 'Reserves stock, routes fulfillment, and creates COD or prepaid gateway order intent.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>'],
                    ],
                    [
                        'title' => 'Poll prepaid order payment status',
                        'method' => 'GET',
                        'path' => '/api/v1/public/orders/{order}/payment-status',
                        'notes' => 'Polls gateway capture state while awaiting UPI or hosted checkout completion.',
                    ],
                    [
                        'title' => 'Verify and finalize gateway payment',
                        'method' => 'POST',
                        'path' => '/api/v1/public/orders/{order}/verify-payment',
                        'notes' => 'Submits gateway signature/payment reference for server-side verification and capture.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>'],
                    ],
                    [
                        'title' => 'Track live order status & driver ETA',
                        'method' => 'POST',
                        'path' => '/api/v1/public/orders/track',
                        'notes' => 'Looks up fulfillment timeline and delivery ETA by order number and customer phone.',
                    ],
                    [
                        'title' => 'Register customer FCM / APNs push token',
                        'method' => 'POST',
                        'path' => '/api/v1/public/stores/{slug}/customer/push-tokens',
                        'notes' => 'Registers signed-in customer device token for real-time order accepted, packed, dispatched, and delivered alerts.',
                    ],
                ],
            ],
            [
                'id' => 'org-directory',
                'name' => 'Organization Directory Storefront',
                'category' => 'storefront_kiosk',
                'platform' => 'Web / Mall & Multi-Outlet Directory',
                'summary' => 'Multi-brand organization portal for listing member outlets, displaying organization-wide promotional banners, searching cross-outlet catalogs, and handing off shoppers into individual store storefronts.',
                'auth_mode' => 'Public Organization Discovery + Staff Auth for Banner Management',
                'key_headers' => ['Accept-Language', 'Authorization'],
                'best_practices' => [
                    'Cache /public/organizations/{slug} briefly on CDN/edge and hand off directly to /public/stores/{slug} when a shopper picks an outlet.',
                    'Use /public/organizations/{slug}/items to enable unified cross-outlet product discovery before outlet selection.',
                ],
                'steps' => [
                    [
                        'title' => 'Load public organization hub, hierarchy & promo banners',
                        'method' => 'GET',
                        'path' => '/api/v1/public/organizations/{slug}',
                        'notes' => 'Returns organization branding, hierarchical locations tree, active promotional banners, and featured outlets.',
                    ],
                    [
                        'title' => 'List active member outlets under organization',
                        'method' => 'GET',
                        'path' => '/api/v1/public/orgs/{slug}/stores',
                        'notes' => 'Lists member retail outlets with city, open-now status, address, and storefront handoff slug.',
                    ],
                    [
                        'title' => 'Search products across organization outlets',
                        'method' => 'GET',
                        'path' => '/api/v1/public/organizations/{slug}/items',
                        'notes' => 'Aggregates online-visible products across linked member stores for directory-wide search.',
                    ],
                    [
                        'title' => 'Discover public storefront directory',
                        'method' => 'GET',
                        'path' => '/api/v1/public/stores',
                        'notes' => 'Lists publicly discoverable storefronts for global outlet discovery.',
                    ],
                    [
                        'title' => 'Hand off shopper to selected outlet storefront',
                        'method' => 'GET',
                        'path' => '/api/v1/public/stores/{slug}',
                        'notes' => 'Transitions shopper cleanly into the chosen branch storefront bootstrap using the outlet public_slug.',
                    ],
                    [
                        'title' => 'List organization promo banners (Admin Console)',
                        'method' => 'GET',
                        'path' => '/api/v1/organization/banners',
                        'notes' => 'Authenticated HQ endpoint managing hero and carousel banners rendered in the Organization Directory.',
                    ],
                ],
            ],
            [
                'id' => 'kiosk-app',
                'name' => 'Self-Checkout Kiosk App',
                'category' => 'storefront_kiosk',
                'platform' => 'Flutter Self-Checkout Kiosk (Android / Desktop / Tablet)',
                'summary' => 'Unattended self-ordering kiosk lifecycle: unified 6-digit TerminalDevice pairing, kiosk bootstrap & ETag catalog sync, kiosk-channel cross-sell recommendations, idempotent prepaid ordering, dynamic UPI QR capture, thermal slip reprint, and counter pickup QR validation.',
                'auth_mode' => 'TerminalDevice Paired Bearer Token (`counters.device_token_hash`)',
                'key_headers' => ['Authorization', 'Idempotency-Key', 'X-Kiosk-Admin-Pin'],
                'best_practices' => [
                    'Start pairing with /public/kiosk-unified/session and poll /public/kiosk-unified/poll so either a Store Console or Organization Hub Admin can pair the same kiosk binary.',
                    'Honor If-None-Match / ETag on GET /api/v1/kiosk/catalog to keep touch menus fast on store Wi-Fi.',
                    'Always generate a fresh Idempotency-Key per cart attempt before POST /api/v1/kiosk/orders.',
                ],
                'steps' => [
                    [
                        'title' => 'Start unified 6-digit kiosk pairing session',
                        'method' => 'POST',
                        'path' => '/api/v1/public/kiosk-unified/session',
                        'notes' => 'Returns a 6-digit screen code and poll_token usable by both Store Kiosks and Organization Hub Kiosks.',
                    ],
                    [
                        'title' => 'Poll pairing approval and receive TerminalDevice token',
                        'method' => 'POST',
                        'path' => '/api/v1/public/kiosk-unified/poll',
                        'notes' => 'Polls until Console admin approves the code and yields the scoped Sanctum/TerminalDevice Bearer token.',
                    ],
                    [
                        'title' => 'Bootstrap paired kiosk store, settings & kiosk rules',
                        'method' => 'GET',
                        'path' => '/api/v1/kiosk/bootstrap',
                        'notes' => 'Loads kiosk theme, order types, payment config, available products, and active kiosk recommendation_rules.',
                    ],
                    [
                        'title' => 'Refresh ETag-cached kiosk catalog',
                        'method' => 'GET',
                        'path' => '/api/v1/kiosk/catalog',
                        'notes' => 'Lightweight menu refresh honoring conditional ETag headers for low-latency touch browsing.',
                    ],
                    [
                        'title' => 'Fetch kiosk cart cross-sell & threshold suggestions',
                        'method' => 'POST',
                        'path' => '/api/v1/public/stores/{slug}/recommendations',
                        'notes' => 'Pass { channel: "kiosk", cart_item_ids, cart_subtotal_paise } to display stock-aware kiosk upsell strips.',
                    ],
                    [
                        'title' => 'Create idempotent self-checkout kiosk order',
                        'method' => 'POST',
                        'path' => '/api/v1/kiosk/orders',
                        'notes' => 'Commits prepaid kiosk order, allocates queue token number, and generates KSK-... pickup QR code.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>'],
                    ],
                    [
                        'title' => 'Generate dynamic payment QR for kiosk order',
                        'method' => 'POST',
                        'path' => '/api/v1/kiosk/orders/{order}/payment-qr',
                        'notes' => 'Generates live dynamic UPI/gateway QR payload for on-screen customer scan.',
                    ],
                    [
                        'title' => 'Poll dynamic QR payment capture status',
                        'method' => 'GET',
                        'path' => '/api/v1/kiosk/orders/{order}/payment-status',
                        'notes' => 'Polls gateway confirmation before showing token banner and triggering receipt print.',
                    ],
                    [
                        'title' => 'Reprint customer token & pickup QR slip',
                        'method' => 'POST',
                        'path' => '/api/v1/kiosk/orders/{order}/reprint',
                        'notes' => 'Re-enqueues ESC/POS thermal receipt slip with queue token and pickup validation QR.',
                    ],
                    [
                        'title' => 'Validate customer pickup QR at POS counter',
                        'method' => 'POST',
                        'path' => '/api/v1/kiosk/validate-qr',
                        'notes' => 'Counter cashier scans KSK-... slip to verify payment and complete order handover.',
                    ],
                    [
                        'title' => 'Report kiosk device heartbeat',
                        'method' => 'POST',
                        'path' => '/api/v1/kiosk/heartbeat',
                        'notes' => 'Periodic device liveness, app version, and paper/printer status ping for Console monitoring.',
                    ],
                ],
            ],
            [
                'id' => 'pos-app',
                'name' => 'POS Desktop & Android App',
                'category' => 'counter_hardware',
                'platform' => 'Flutter Desktop (macOS / Windows) & Android POS',
                'summary' => 'High-speed counter billing engine supporting auth discovery, terminal pairing, staff PIN quick-switch, register shifts, incremental ?updated_since= catalog delta sync, penny-exact GST quotes, cash/split sales, offline batch sync, returns/exchanges/voids, and Z-report shift close.',
                'auth_mode' => 'Sanctum Bearer Token + Optional Paired Terminal Context',
                'key_headers' => ['Authorization', 'X-Store-Id', 'Idempotency-Key'],
                'best_practices' => [
                    'Store the last meta.sync_cursor from GET /api/v1/stores/{store}/items and pass ?updated_since= on reconnect for sub-second delta sync.',
                    'Attach a client-generated client_uuid plus Idempotency-Key on every sale so offline reconnect replays never double-bill.',
                    'Use POST /api/v1/stores/{store}/pos/quote to guarantee identical tax and round-off math across Web and Flutter POS.',
                ],
                'steps' => [
                    [
                        'title' => 'Discover enabled login & pairing options',
                        'method' => 'GET',
                        'path' => '/api/v1/public/auth/methods',
                        'notes' => 'Checks enabled authentication flows (email/password, mobile OTP, Google, terminal pairing).',
                    ],
                    [
                        'title' => 'Generate POS terminal pairing code',
                        'method' => 'POST',
                        'path' => '/api/v1/public/terminal-pairings',
                        'notes' => 'Generates a 6-digit pairing code displayed on counter hardware for Console approval.',
                    ],
                    [
                        'title' => 'Poll terminal pairing approval status',
                        'method' => 'GET',
                        'path' => '/api/v1/public/terminal-pairings/{code}',
                        'notes' => 'Checks whether a Store Admin approved the counter code before claiming the terminal token.',
                    ],
                    [
                        'title' => 'Sign in staff with email/phone password for Bearer token',
                        'method' => 'POST',
                        'path' => '/api/v1/public/pos/token-login',
                        'notes' => 'Authenticates staff directly on POS devices and returns a Sanctum Bearer token + accessible stores.',
                    ],
                    [
                        'title' => 'Fast cashier switch via staff PIN',
                        'method' => 'POST',
                        'path' => '/api/v1/pos/staff-pin-login',
                        'notes' => 'Switches active cashier on a paired counter terminal using their 4-6 digit staff PIN.',
                    ],
                    [
                        'title' => 'Bootstrap POS terminal state',
                        'method' => 'GET',
                        'path' => '/api/v1/stores/{store}/pos-bootstrap',
                        'notes' => 'Loads store GST mode, printers, terminals, categories, tender flags, active shift, and sync_pulse.',
                    ],
                    [
                        'title' => 'Open cashier register shift',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/shifts/open',
                        'notes' => 'Opens a counter shift with opening cash float before recording counter sales.',
                    ],
                    [
                        'title' => 'Run incremental catalog delta sync',
                        'method' => 'GET',
                        'path' => '/api/v1/stores/{store}/items',
                        'notes' => 'Pass ?updated_since=<ISO-8601>&page=1&per_page=100 to fetch only modified SKUs plus meta.deleted_ids.',
                    ],
                    [
                        'title' => 'Compute authoritative POS cart quote',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/pos/quote',
                        'notes' => 'Evaluates exact line taxes, inclusive/exclusive GST, coupon/bill discounts, loyalty, and rupee round-off.',
                    ],
                    [
                        'title' => 'Complete cash, UPI, card, or split counter sale',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/sales',
                        'notes' => 'Atomically commits sale invoice, deducts stock, accrues loyalty, and enqueues receipt print job.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>', 'X-Store-Id' => '<store-uuid>'],
                    ],
                    [
                        'title' => 'Replay offline POS sales batch on reconnect',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/sales/sync',
                        'notes' => 'Synchronizes queued offline sales with client_uuid deduplication and quarantines conflicts safely.',
                    ],
                    [
                        'title' => 'Process partial/full sale return & credit note',
                        'method' => 'POST',
                        'path' => '/api/v1/sales/{sale}/returns',
                        'notes' => 'Restocks returned quantities and records cash, gift card, or original-mode refund.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>'],
                    ],
                    [
                        'title' => 'Process counter product exchange',
                        'method' => 'POST',
                        'path' => '/api/v1/sales/{sale}/exchange',
                        'notes' => 'Atomically swaps returned items for replacement SKUs and settles net balance.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>'],
                    ],
                    [
                        'title' => 'Void an eligible POS sale',
                        'method' => 'POST',
                        'path' => '/api/v1/sales/{sale}/void',
                        'notes' => 'Reverses stock ledger entries with audit reason and supervisor PIN verification.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>'],
                    ],
                    [
                        'title' => 'Close register shift & generate Z-report',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/shifts/close',
                        'notes' => 'Reconciles expected vs counted drawer cash, tender totals, and tax summary for shift close.',
                    ],
                ],
            ],
            [
                'id' => 'store-display',
                'name' => 'Store Fulfillment Display',
                'category' => 'counter_hardware',
                'platform' => 'Tablet / Web Kitchen & Packing Wall Display',
                'summary' => 'Real-time store order fulfillment board for polling online/kiosk queues, inspecting proximity routing audits, picking/packing/substituting lines, transitioning order readiness, assigning delivery riders, and printing packing slips.',
                'auth_mode' => 'Sanctum Bearer Token or Staff Web Session Cookie',
                'key_headers' => ['Authorization', 'X-Store-Id'],
                'best_practices' => [
                    'Poll GET /api/v1/orders/poll-summary every 5-10 seconds and only reload GET /api/v1/orders when the watermark or counts change.',
                    'Use POST /api/v1/orders/{order}/lines/{line}/pick to capture exact picked weights/substitutions before marking ready.',
                ],
                'steps' => [
                    [
                        'title' => 'Poll lightweight order queue watermark',
                        'method' => 'GET',
                        'path' => '/api/v1/orders/poll-summary',
                        'notes' => 'Low-bandwidth change detector returning active queue counts and latest order update watermark.',
                    ],
                    [
                        'title' => 'Fetch live online & kiosk order fulfillment queue',
                        'method' => 'GET',
                        'path' => '/api/v1/orders',
                        'notes' => 'Filter by ?context=store_display, ?status=, and branch via X-Store-Id.',
                    ],
                    [
                        'title' => 'Inspect order detail & fulfillment routing audit',
                        'method' => 'GET',
                        'path' => '/api/v1/orders/{order}',
                        'notes' => 'Loads customer notes, payment state, assigned warehouse/store node, and line-level pick progress.',
                    ],
                    [
                        'title' => 'Generate consolidated aisle/bin pick list',
                        'method' => 'GET',
                        'path' => '/api/v1/pick-list',
                        'notes' => 'Groups active orders into an efficient pick sheet for store floor staff.',
                    ],
                    [
                        'title' => 'Record line item pick / pack / substitution',
                        'method' => 'POST',
                        'path' => '/api/v1/orders/{order}/lines/{line}/pick',
                        'notes' => 'Marks individual order lines picked or substituted prior to sealing the bag.',
                    ],
                    [
                        'title' => 'Transition order status to packing / ready',
                        'method' => 'POST',
                        'path' => '/api/v1/orders/{order}/transitions',
                        'notes' => 'Advances lifecycle state (accepted -> packing -> ready -> dispatched) and notifies customer.',
                    ],
                    [
                        'title' => 'Assign delivery driver to ready order',
                        'method' => 'POST',
                        'path' => '/api/v1/delivery/orders/{order}/assign',
                        'notes' => 'Dispatches order to a store driver and pushes the task into the Driver App feed.',
                    ],
                    [
                        'title' => 'Enqueue packing slip / thermal ticket print job',
                        'method' => 'POST',
                        'path' => '/api/v1/print-jobs',
                        'notes' => 'Queues thermal packing slip, KOT, or tax invoice for the local Go Print Agent.',
                    ],
                ],
            ],
            [
                'id' => 'customer-display',
                'name' => 'Customer Pole Display Sync',
                'category' => 'counter_hardware',
                'platform' => 'Secondary Counter Screen / Android Pole Display',
                'summary' => 'Customer-facing counter screen showing store branding, live cart sync watermarks, dynamic UPI payment QR codes with real-time confirmation polling, and finalized sale receipt summaries.',
                'auth_mode' => 'Sanctum Bearer Token or Paired POS Terminal Token',
                'key_headers' => ['Authorization', 'X-Store-Id'],
                'best_practices' => [
                    'Render the dynamic UPI QR immediately from /pos/dynamic-qr and poll /pos/dynamic-qr/{transactionId}/status every 2 seconds until captured or expired.',
                    'Display loyalty savings and itemized receipt totals from GET /api/v1/sales/{sale}/receipt on payment confirmation.',
                ],
                'steps' => [
                    [
                        'title' => 'Bootstrap store branding & terminal config',
                        'method' => 'GET',
                        'path' => '/api/v1/stores/{store}/pos-bootstrap',
                        'notes' => 'Loads store logo, currency formatting, loyalty branding, and paired terminal metadata.',
                    ],
                    [
                        'title' => 'Sync lightweight terminal pulse',
                        'method' => 'GET',
                        'path' => '/api/v1/stores/{store}/pos-sync-pulse',
                        'notes' => 'Detects store config, active shift, or queue updates for idle screen refresh.',
                    ],
                    [
                        'title' => 'Generate dynamic UPI payment QR for active bill',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/pos/dynamic-qr',
                        'notes' => 'Creates an exact-amount UPI QR URI and transactionId for customer scanning.',
                    ],
                    [
                        'title' => 'Poll live UPI QR payment confirmation',
                        'method' => 'GET',
                        'path' => '/api/v1/stores/{store}/pos/dynamic-qr/{transactionId}/status',
                        'notes' => 'Polls payment settlement so the pole screen transitions cleanly to Payment Received.',
                    ],
                    [
                        'title' => 'Display finalized digital receipt summary',
                        'method' => 'GET',
                        'path' => '/api/v1/sales/{sale}/receipt',
                        'notes' => 'Fetches structured totals, GST split, tenders, and footer message for customer thank-you view.',
                    ],
                ],
            ],
            [
                'id' => 'print-agent',
                'name' => 'Print Agent (USB / LAN / BT)',
                'category' => 'counter_hardware',
                'platform' => 'Go Print Agent v2.2 (Windows / macOS / Linux / Raspberry Pi)',
                'summary' => 'Autonomous hardware print bridge managing 6-digit printer pairing, 58mm/80mm/A4 paper width profiles, heartbeat telemetry, atomic long-poll job claiming, printed/failed acknowledgement, and RJ11 cash drawer kicks.',
                'auth_mode' => 'Print Agent Device Bearer Token (`printers.device_token_hash`)',
                'key_headers' => ['Authorization'],
                'best_practices' => [
                    'Use long-polling (?wait=20) on POST /api/v1/agent/print-jobs/poll to minimize idle HTTP chatter while keeping receipt latency sub-second.',
                    'Always call POST /api/v1/agent/print-jobs/{job}/ack with status=printed or status=failed + error message so permanent failures alert cashiers.',
                ],
                'steps' => [
                    [
                        'title' => 'Initiate 6-digit Print Agent pairing code (Console)',
                        'method' => 'POST',
                        'path' => '/api/v1/printers/pair-code',
                        'notes' => 'Console admin initiates a short-lived pairing code for a store printer agent.',
                    ],
                    [
                        'title' => 'Pair Print Agent and bind device token',
                        'method' => 'POST',
                        'path' => '/api/v1/printers/pair',
                        'notes' => 'Exchanges pairing code for hashed device bearer credentials stored on the printer record.',
                    ],
                    [
                        'title' => 'Fetch configured USB, LAN & Bluetooth printers',
                        'method' => 'GET',
                        'path' => '/api/v1/printers',
                        'notes' => 'Retrieves printer transport type (USB/TCP-9100/BT), IP/port, and active assignment.',
                    ],
                    [
                        'title' => 'Load 58mm / 80mm / A4 paper width & copy profile matrix',
                        'method' => 'GET',
                        'path' => '/api/v1/print-profiles',
                        'notes' => 'Returns paper width, character columns, cut mode, and auto-drawer rules per receipt purpose.',
                    ],
                    [
                        'title' => 'Send Print Agent device heartbeat',
                        'method' => 'POST',
                        'path' => '/api/v1/agent/heartbeat',
                        'notes' => 'Reports local spooler availability, connected USB/LAN printers, and agent version.',
                    ],
                    [
                        'title' => 'Long-poll & atomically claim pending print jobs',
                        'method' => 'POST',
                        'path' => '/api/v1/agent/print-jobs/poll',
                        'notes' => 'Claims queued ESC/POS, ZPL/TSPL, or drawer jobs atomically so multiple agents never double-print.',
                    ],
                    [
                        'title' => 'Acknowledge print job printed or failed',
                        'method' => 'POST',
                        'path' => '/api/v1/agent/print-jobs/{job}/ack',
                        'notes' => 'Marks job printed on hardware completion or reports spooler error details for retry/alerting.',
                    ],
                    [
                        'title' => 'Trigger cash drawer kick pulse',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/cash-drawer/kick',
                        'notes' => 'Enqueues a dedicated ESC/POS drawer-kick command plan for the counter thermal printer.',
                    ],
                ],
            ],
            [
                'id' => 'driver-app',
                'name' => 'Driver Delivery App',
                'category' => 'logistics_b2b',
                'platform' => 'Flutter / PWA Driver Mobile App (Android & iOS)',
                'summary' => 'Last-mile delivery app workflow covering portal auth configuration, driver login, shift availability toggle, assigned order feed, live GPS telemetry streaming, POD OTP & status updates, and push token registration.',
                'auth_mode' => 'Driver Bearer Token (via `POST /api/v1/driver-pwa/auth`)',
                'key_headers' => ['Authorization'],
                'best_practices' => [
                    'Throttle POST /api/v1/driver-pwa/location to every 10-15 seconds while on active trips and pause when off-duty to conserve battery.',
                    'Collect customer delivery OTP and optional POD photo URL before posting status=delivered.',
                ],
                'steps' => [
                    [
                        'title' => 'Fetch driver portal login configuration',
                        'method' => 'GET',
                        'path' => '/api/v1/public/portals/auth-config',
                        'notes' => 'Discovers whether email/password or mobile OTP login is enabled for driver accounts.',
                    ],
                    [
                        'title' => 'Authenticate delivery driver',
                        'method' => 'POST',
                        'path' => '/api/v1/driver-pwa/auth',
                        'notes' => 'Verifies credentials & delivery permission and returns driver Bearer token plus profile.',
                    ],
                    [
                        'title' => 'Toggle driver online/offline shift duty',
                        'method' => 'POST',
                        'path' => '/api/v1/driver-pwa/availability',
                        'notes' => 'Updates driver dispatch availability visible in Delivery Desk and Fleet Dispatch.',
                    ],
                    [
                        'title' => 'Fetch assigned & claimable delivery orders queue',
                        'method' => 'GET',
                        'path' => '/api/v1/driver-pwa/feed',
                        'notes' => 'Returns active delivery tasks, customer addresses, COD collect amounts, and navigation coordinates.',
                    ],
                    [
                        'title' => 'Accept delivery order assignment',
                        'method' => 'POST',
                        'path' => '/api/v1/driver-pwa/orders/{order}/accept',
                        'notes' => 'Acknowledges dispatch assignment and locks the order to the authenticated driver.',
                    ],
                    [
                        'title' => 'Stream live GPS telemetry ping',
                        'method' => 'POST',
                        'path' => '/api/v1/driver-pwa/location',
                        'notes' => 'Publishes lat, lng, heading_deg, speed_kmh, and battery_pct to Fleet Dispatch live maps and customer ETA.',
                    ],
                    [
                        'title' => 'Update stop status with POD OTP & proof',
                        'method' => 'POST',
                        'path' => '/api/v1/driver-pwa/orders/{order}/status',
                        'notes' => 'Transitions order through picked_up -> out_for_delivery -> delivered/failed with OTP, photo, and COD capture.',
                    ],
                    [
                        'title' => 'Register driver push notification token',
                        'method' => 'POST',
                        'path' => '/api/v1/driver-pwa/push-tokens',
                        'notes' => 'Registers FCM/APNs token for instant new-assignment and dispatch-change push alerts.',
                    ],
                ],
            ],
            [
                'id' => 'fleet-dispatch',
                'name' => 'Fleet Dispatch & Telemetry API',
                'category' => 'logistics_b2b',
                'platform' => 'Fleet Dispatch Console & Logistics Integrations',
                'summary' => 'Multi-vehicle logistics command center API providing real-time regional dispatch snapshots, vehicle registry CRUD, multi-stop delivery & transfer trip creation, live stop updates, driver roster reassignment, and SLA performance analytics.',
                'auth_mode' => 'Sanctum Bearer Token or Staff Web Session Cookie',
                'key_headers' => ['Authorization', 'X-Store-Id'],
                'best_practices' => [
                    'Render regional map markers and KPI cards from GET /api/v1/fleet/dispatch without issuing per-vehicle queries.',
                    'Batch unassigned orders and inter-branch transfers from /fleet/dispatchable-items into optimized multi-stop trips via POST /api/v1/fleet/trips.',
                ],
                'steps' => [
                    [
                        'title' => 'Fetch live regional fleet dispatch snapshot',
                        'method' => 'GET',
                        'path' => '/api/v1/fleet/dispatch',
                        'notes' => 'Returns map center, live vehicle GPS markers, active trip routes, and status summary counts.',
                    ],
                    [
                        'title' => 'List unassigned orders & transfers ready for dispatch',
                        'method' => 'GET',
                        'path' => '/api/v1/fleet/dispatchable-items',
                        'notes' => 'Lists unbatched customer deliveries and warehouse-to-store transfers awaiting trip assignment.',
                    ],
                    [
                        'title' => 'List registered fleet vehicles',
                        'method' => 'GET',
                        'path' => '/api/v1/fleet/vehicles',
                        'notes' => 'Lists two-wheelers, vans, reefers, and trucks with capacities, maintenance state, and assigned drivers.',
                    ],
                    [
                        'title' => 'Register a new fleet vehicle',
                        'method' => 'POST',
                        'path' => '/api/v1/fleet/vehicles',
                        'notes' => 'Adds a delivery or branch-transfer vehicle with registration number, payload capacity, and home hub.',
                    ],
                    [
                        'title' => 'List multi-stop fleet trips',
                        'method' => 'GET',
                        'path' => '/api/v1/fleet/trips',
                        'notes' => 'Returns planned, dispatched, in_transit, delayed, and completed trips with stop progress.',
                    ],
                    [
                        'title' => 'Create and dispatch a multi-stop trip',
                        'method' => 'POST',
                        'path' => '/api/v1/fleet/trips',
                        'notes' => 'Combines orders and/or transfers onto a vehicle+driver with optional route optimization and instant dispatch.',
                    ],
                    [
                        'title' => 'Update trip or stop status & telemetry',
                        'method' => 'POST',
                        'path' => '/api/v1/fleet/trips/{trip}/update',
                        'notes' => 'Advances trip lifecycle, marks individual stops completed/failed, or logs delay reasons.',
                    ],
                    [
                        'title' => 'Fetch fleet driver roster & utilization',
                        'method' => 'GET',
                        'path' => '/api/v1/fleet/drivers',
                        'notes' => 'Lists delivery staff with live availability, vehicle bindings, and on-time completion metrics.',
                    ],
                    [
                        'title' => 'Reassign driver to vehicle or active trip',
                        'method' => 'POST',
                        'path' => '/api/v1/fleet/drivers/{driver}/reassign',
                        'notes' => 'Atomically transfers driver assignment during shift handovers or vehicle breakdowns.',
                    ],
                    [
                        'title' => 'Query fleet SLA & performance analytics',
                        'method' => 'GET',
                        'path' => '/api/v1/fleet/performance',
                        'notes' => 'Returns on-time percentage, utilization by vehicle type, daily distance trends, and driver leaderboard.',
                    ],
                ],
            ],
            [
                'id' => 'supplier-portal',
                'name' => 'Supplier Portal & PO/GRN API',
                'category' => 'logistics_b2b',
                'platform' => 'Supplier Web Workspace & Flutter Supplier App',
                'summary' => 'B2B vendor procurement and dock-receiving API covering supplier workspace dashboards, assigned purchase orders, RFQ quotation submissions, dispatch/delivery stage updates with delivery QR codes, QR-driven GRN receiving, and damage/short-supply claims.',
                'auth_mode' => 'Sanctum Bearer Token or Supplier Role Session Cookie',
                'key_headers' => ['Authorization', 'X-Store-Id'],
                'best_practices' => [
                    'Drive Supplier UI buttons directly from the canonical ui_stage and allowed_actions fields returned by /supplier-workspace/orders.',
                    'Scan the supplier delivery QR via GET /api/v1/purchases/grn-by-qr/{token} at the receiving dock to prefill GRN quantities accurately.',
                ],
                'steps' => [
                    [
                        'title' => 'Load supplier workspace dashboard KPIs',
                        'method' => 'GET',
                        'path' => '/api/v1/supplier-workspace/dashboard',
                        'notes' => 'Returns open POs, pending quotations, upcoming deliveries, and payable balances.',
                    ],
                    [
                        'title' => 'List assigned purchase orders',
                        'method' => 'GET',
                        'path' => '/api/v1/supplier-workspace/orders',
                        'notes' => 'Returns supplier POs with canonical ui_stage, allowed_actions, and next_step_label.',
                    ],
                    [
                        'title' => 'Inspect PO lines & delivery QR payload',
                        'method' => 'GET',
                        'path' => '/api/v1/supplier-workspace/orders/{po}',
                        'notes' => 'Loads line-level ordered/received quantities, expected delivery schedule, and dock QR token.',
                    ],
                    [
                        'title' => 'Advance supplier order stage to dispatched / delivered',
                        'method' => 'POST',
                        'path' => '/api/v1/supplier-workspace/orders/{po}/stage',
                        'notes' => 'Moves PO through accepted -> preparing -> dispatched -> delivered with dispatch remarks.',
                    ],
                    [
                        'title' => 'List RFQ requests & supplier quotations',
                        'method' => 'GET',
                        'path' => '/api/v1/supplier-workspace/quotations',
                        'notes' => 'Lists open RFQs and previously submitted vendor price/lead-time quotations.',
                    ],
                    [
                        'title' => 'Submit formal supplier quotation',
                        'method' => 'POST',
                        'path' => '/api/v1/supplier-workspace/quotations',
                        'notes' => 'Submits line unit costs, tax terms, validity date, and promised lead time.',
                    ],
                    [
                        'title' => 'Resolve receiving GRN from supplier delivery QR',
                        'method' => 'GET',
                        'path' => '/api/v1/purchases/grn-by-qr/{token}',
                        'notes' => 'Receiving clerk scans the supplier QR token to open the matching Purchase Order for intake.',
                    ],
                    [
                        'title' => 'Post Goods Receipt Note (GRN) into inventory',
                        'method' => 'POST',
                        'path' => '/api/v1/purchases/{purchase}/goods-receipts',
                        'notes' => 'Receives verified stock quantities, updates weighted cost, and links batch/expiry lots.',
                    ],
                    [
                        'title' => 'Create damaged / short-supply return-replacement claim',
                        'method' => 'POST',
                        'path' => '/api/v1/procurement/return-replacements',
                        'notes' => 'Logs dock inspection discrepancies and initiates vendor replacement or debit-note tracking.',
                    ],
                ],
            ],
            [
                'id' => 'retailer-console',
                'name' => 'Retailer Console & Mobile Admin API',
                'category' => 'logistics_b2b',
                'platform' => 'React Web Console & Mobile Store Manager App',
                'summary' => 'Complete store operations & executive control plane: staff auth and token rotation, multi-branch X-Store-Id context switching, catalog overview & merchandising reorder, cross-sell recommendation rules, idempotent stock adjustments, and reconciled financial reports.',
                'auth_mode' => 'Sanctum Bearer Token (Mobile) or Session Cookie + XSRF (Web Console)',
                'key_headers' => ['Authorization', 'X-Store-Id', 'Idempotency-Key'],
                'best_practices' => [
                    'Rotate mobile admin tokens proactively using POST /api/v1/auth/tokens/refresh before expiration without forcing re-login.',
                    'Send X-Store-Id on every branch-scoped Bearer call instead of calling PUT /api/v1/auth/context repeatedly.',
                    'Check permissions and enabled_modules from GET /api/v1/auth/staff/me to gate navigation cleanly.',
                ],
                'steps' => [
                    [
                        'title' => 'Authenticate staff account',
                        'method' => 'POST',
                        'path' => '/api/v1/auth/staff/login',
                        'notes' => 'Authenticates store owner/manager with email or phone, password, and optional branch selection.',
                    ],
                    [
                        'title' => 'Issue scoped Sanctum Bearer token for mobile/API client',
                        'method' => 'POST',
                        'path' => '/api/v1/auth/tokens',
                        'notes' => 'Mints a device-labeled Personal Access Token for mobile admin apps and headless integrations.',
                    ],
                    [
                        'title' => 'Rotate active Bearer token cleanly',
                        'method' => 'POST',
                        'path' => '/api/v1/auth/tokens/refresh',
                        'notes' => 'Atomically revokes the current token and returns a fresh sliding-window Bearer token.',
                    ],
                    [
                        'title' => 'Load authenticated staff profile, RBAC & entitlements',
                        'method' => 'GET',
                        'path' => '/api/v1/auth/staff/me',
                        'notes' => 'Returns user profile, accessible branches, effective permissions, enabled modules, and plan limits.',
                    ],
                    [
                        'title' => 'Switch active branch context (or pass X-Store-Id)',
                        'method' => 'PUT',
                        'path' => '/api/v1/auth/context',
                        'notes' => 'Updates session branch context for web clients; stateless mobile clients can also pass X-Store-Id per request.',
                    ],
                    [
                        'title' => 'Inspect catalog overview, availability & low-stock health',
                        'method' => 'GET',
                        'path' => '/api/v1/stores/{store}/catalog-overview',
                        'notes' => 'Aggregates category counts, unavailable items, low-stock SKUs, time slots, and active upsell rule totals.',
                    ],
                    [
                        'title' => 'Persist merchandising product display order',
                        'method' => 'PUT',
                        'path' => '/api/v1/stores/{store}/items/reorder',
                        'notes' => 'Updates sort_order across Storefront, POS, and Kiosk menus in one atomic call.',
                    ],
                    [
                        'title' => 'Manage cross-sell, upsell & cart-threshold rules',
                        'method' => 'GET',
                        'path' => '/api/v1/stores/{store}/recommendation-rules',
                        'notes' => 'Lists store recommendation rules with per-rule stock_health and channel coverage stats.',
                    ],
                    [
                        'title' => 'Post idempotent inventory stock adjustment',
                        'method' => 'POST',
                        'path' => '/api/v1/stores/{store}/adjustments',
                        'notes' => 'Records audited stock count corrections, shrinkage, or wastage into the immutable stock ledger.',
                        'sample_headers' => ['Idempotency-Key' => '<uuid-v7>', 'X-Store-Id' => '<store-uuid>'],
                    ],
                    [
                        'title' => 'Fetch executive store dashboard KPIs',
                        'method' => 'GET',
                        'path' => '/api/v1/reports/dashboard',
                        'notes' => 'Summarizes revenue, orders, POS bills, low-stock alerts, and channel split for the selected period.',
                    ],
                    [
                        'title' => 'Fetch reconciled Profit & Loss executive report',
                        'method' => 'GET',
                        'path' => '/api/v1/reports/v2/profit-loss',
                        'notes' => 'Reconciles net sales, COGS, GST, operating expenses, and gross/net margins across POS and Online.',
                    ],
                ],
            ],
        ];
    }
}
