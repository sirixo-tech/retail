<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\OpenApiGenerator;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Route;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\MethodNotAllowedHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Tests\TestCase;

/**
 * Permanent Mobile API v1 Contract Freeze CI Gate (Batch 5 Track C).
 *
 * Locks:
 * 1. ALL 50+ Flutter POS App routes (`pos_app/lib/data/pos_api_client.dart`) against live Laravel router.
 * 2. ALL 32+ Flutter Kiosk App routes (`kiosk_app/lib/data/kiosk_api_client.dart`) against live Laravel router.
 * 3. Live JSON response contract snapshots across POS, Kiosk, Storefront, and Fleet mobile endpoints.
 * 4. OpenAPI 3.1.0 spec completeness: 0 empty request schemas, 0 missing security tags, 0 missing descriptions, >= 30 DTO schemas, 0 drift.
 */
class ApiContractFreezeTest extends TestCase
{
    use RefreshDatabase;

    public function test_all_flutter_pos_app_endpoints_exist_in_live_router(): void
    {
        $dartFile = dirname(base_path()).'/pos_app/lib/data/pos_api_client.dart';
        if (! is_file($dartFile)) {
            $this->markTestSkipped('pos_app Flutter client is not checked out in this environment.');
        }

        $operations = $this->extractDartClientOperations($dartFile);
        $uniquePaths = array_values(array_unique(array_column($operations, 'normalized_path')));

        $this->assertGreaterThanOrEqual(
            50,
            count($uniquePaths),
            sprintf('Expected >= 50 unique Flutter POS App API paths, parsed %d.', count($uniquePaths)),
        );

        $missing = $this->findUnmatchedRouterOperations($operations);
        $this->assertSame(
            [],
            $missing,
            "Flutter POS App contract freeze violated! Unmatched routes:\n".implode("\n", $missing),
        );
    }

    public function test_all_flutter_kiosk_app_endpoints_exist_in_live_router(): void
    {
        $dartFile = dirname(base_path()).'/kiosk_app/lib/data/kiosk_api_client.dart';
        if (! is_file($dartFile)) {
            $this->markTestSkipped('kiosk_app Flutter client is not checked out in this environment.');
        }

        $operations = $this->extractDartClientOperations($dartFile);
        $uniquePaths = array_values(array_unique(array_column($operations, 'normalized_path')));

        $this->assertGreaterThanOrEqual(
            32,
            count($uniquePaths),
            sprintf('Expected >= 32 unique Flutter Kiosk App API paths, parsed %d.', count($uniquePaths)),
        );

        $missing = $this->findUnmatchedRouterOperations($operations);
        $this->assertSame(
            [],
            $missing,
            "Flutter Kiosk App contract freeze violated! Unmatched routes:\n".implode("\n", $missing),
        );
    }

    public function test_core_mobile_api_response_contract_snapshots(): void
    {
        $this->seed();

        $slug = 'contract-freeze-mart';
        $email = "owner@{$slug}.test";
        $password = 'ContractPass!123';

        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Contract Owner',
            'email' => $email,
            'password' => $password,
            'business_name' => 'Contract Freeze Mart',
            'legal_name' => 'Contract Freeze Mart Pvt Ltd',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'professional',
            'cycle' => 'monthly',
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $store->update([
            'city' => 'Bengaluru',
            'state_code' => 'KA',
            'pincode' => '560034',
            'lat' => 12.9352,
            'lng' => 77.6245,
            'accepts_online_orders' => true,
            'delivery_radius_km' => 15,
            'serviceable_pincodes' => ['560034'],
        ]);

        // Seed 1 sellable store item with active price + available stock
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => (string) $tenant->id,
            'store_id' => (string) $store->id,
            'sku' => 'CF-MILK-01',
            'name_override' => 'Organic Milk 1L',
            'cost_paise' => 4500,
            'gst_bps' => 500,
            'track_stock' => true,
            'online_visible' => true,
            'is_available' => true,
            'status' => 'active',
            'reorder_point' => 5,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $priceListId = (string) DB::table('price_lists')
            ->where('tenant_id', (string) $tenant->id)
            ->value('id');
        if ($priceListId === '') {
            $priceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => (string) $tenant->id,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'price_list_id' => $priceListId,
            'store_item_id' => $itemId,
            'mrp_paise' => 7500,
            'selling_price_paise' => 6500,
            'starts_at' => now()->subDay(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => (string) $store->id,
            'store_item_id' => $itemId,
            'on_hand' => 25,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 0. Error envelope contract snapshot (401 unauthenticated)
        $unauth = $this->getJson('/api/v1/fleet/dispatch')->assertStatus(401);
        $unauth->assertJsonStructure([
            'data',
            'meta' => ['request_id'],
            'error' => ['code', 'message', 'request_id'],
        ]);
        $this->assertNull($unauth->json('data'));
        $this->assertSame('auth.unauthorized', $unauth->json('error.code'));

        // Issue real POS Bearer token via public token-login (mobile auth contract)
        $loginRes = $this->postJson('/api/v1/public/pos/token-login', [
            'identifier' => $email,
            'password' => $password,
            'device_name' => 'Contract Freeze POS',
        ])->assertOk();
        $staffToken = (string) $loginRes->json('data.token');
        $this->assertNotSame('', $staffToken);

        // 1. POS Bootstrap snapshot: GET /api/v1/stores/{store}/pos-bootstrap
        $this->app['auth']->forgetGuards();
        $bootstrap = $this->withHeader('Authorization', 'Bearer '.$staffToken)
            ->getJson("/api/v1/stores/{$store->id}/pos-bootstrap")
            ->assertOk();
        $bootstrap->assertJsonStructure([
            'data' => [
                'store' => ['id', 'name', 'code', 'gst_pricing_mode', 'round_to_rupee', 'printer', 'tender_flags'],
                'tenant' => ['id', 'name', 'slug', 'currency'],
                'user' => ['id', 'name', 'email', 'role', 'is_owner', 'permissions'],
                'stores',
                'terminals',
                'printers',
                'categories',
                'sync_pulse',
            ],
            'meta' => ['request_id'],
            'error',
        ]);
        $this->assertNull($bootstrap->json('error'));

        // 2. POS Catalog Items snapshot (with delta sync metadata): GET /api/v1/stores/{store}/items
        $itemsRes = $this->withHeader('Authorization', 'Bearer '.$staffToken)
            ->getJson("/api/v1/stores/{$store->id}/items?page=1&per_page=25")
            ->assertOk();
        $itemsRes->assertJsonStructure([
            'data' => [
                [
                    'id',
                    'sku',
                    'name',
                    'mrp_paise',
                    'selling_price_paise',
                    'cost_paise',
                    'gst_bps',
                    'on_hand',
                    'reserved',
                    'available',
                    'online_visible',
                    'is_available',
                    'kiosk_visible',
                    'track_stock',
                    'status',
                ],
            ],
            'meta' => ['request_id', 'sync_cursor', 'has_more', 'deleted_ids'],
            'error',
        ]);
        $this->assertNull($itemsRes->json('error'));
        $this->assertSame($itemId, $itemsRes->json('data.0.id'));

        // 3. Kiosk Admin Item Availability snapshot: POST /api/v1/kiosk/admin/item-availability
        $kioskId = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $kioskId,
            'tenant_id' => (string) $tenant->id,
            'store_id' => (string) $store->id,
            'name' => 'Freeze Kiosk #1',
            'code' => 'K1',
            'kind' => 'kiosk',
            'pin_hash' => Hash::make('2580'),
            'pairing_code' => '665544',
            'pairing_expires_at' => now()->addMinutes(10),
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $claimRes = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => '665544',
            'device_name' => 'Contract Freeze Kiosk',
        ])->assertCreated();
        $kioskToken = (string) $claimRes->json('data.token');
        $this->assertNotSame('', $kioskToken);

        $this->app['auth']->forgetGuards();
        $kioskToggle = $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'X-Kiosk-Admin-Pin' => '2580',
        ])->postJson('/api/v1/kiosk/admin/item-availability', [
            'store_item_id' => $itemId,
            'is_available' => false,
        ])->assertOk();
        $kioskToggle->assertJsonStructure([
            'data' => ['item_id', 'store_item_id', 'is_available'],
            'meta' => ['request_id'],
            'error',
        ]);
        $this->assertNull($kioskToggle->json('error'));
        $this->assertSame($itemId, $kioskToggle->json('data.store_item_id'));
        $this->assertFalse((bool) $kioskToggle->json('data.is_available'));

        // Restore availability so Storefront cart quote sees available stock
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'X-Kiosk-Admin-Pin' => '2580',
        ])->postJson('/api/v1/kiosk/admin/item-availability', [
            'store_item_id' => $itemId,
            'is_available' => true,
        ])->assertOk();

        // 4. Storefront Serviceability snapshot: GET /api/v1/public/stores/{slug}/serviceability
        $this->app['auth']->forgetGuards();
        $serviceability = $this->getJson("/api/v1/public/stores/{$store->public_slug}/serviceability?pincode=560034&lat=12.9352&lng=77.6245")
            ->assertOk();
        $serviceability->assertJsonStructure([
            'data' => [
                'serviceable',
                'pincode',
                'delivery_charge_paise',
                'delivery_fee_paise',
                'estimated_promise',
                'nearest_location',
                'all_closed_now',
                'message',
            ],
            'meta' => ['request_id'],
            'error',
        ]);
        $this->assertNull($serviceability->json('error'));
        $this->assertTrue((bool) $serviceability->json('data.serviceable'));

        // 5. Storefront Cart Quote snapshot: POST /api/v1/public/stores/{slug}/cart/quote
        $cartQuote = $this->postJson("/api/v1/public/stores/{$store->public_slug}/cart/quote", [
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 2],
            ],
            'pincode' => '560034',
            'lat' => 12.9352,
            'lng' => 77.6245,
        ])->assertOk();
        $cartQuote->assertJsonStructure([
            'data' => [
                'available_lines',
                'unavailable_lines',
                'can_checkout',
                'item_count',
                'subtotal_paise',
                'delivery_fee_paise',
                'tax_paise',
                'discount_paise',
                'grand_total_paise',
                'delivery_promise',
            ],
            'meta' => ['request_id'],
            'error',
        ]);
        $this->assertNull($cartQuote->json('error'));
        $this->assertTrue((bool) $cartQuote->json('data.can_checkout'));
        $this->assertSame(13000, (int) $cartQuote->json('data.subtotal_paise'));

        // 6. Fleet Live Dispatch snapshot: GET /api/v1/fleet/dispatch
        $this->app['auth']->forgetGuards();
        $fleet = $this->withHeader('Authorization', 'Bearer '.$staffToken)
            ->getJson('/api/v1/fleet/dispatch')
            ->assertOk();
        $fleet->assertJsonStructure([
            'data' => [
                'region_label',
                'center' => ['lat', 'lng'],
                'server_time_iso',
                'timezone',
                'summary' => [
                    'all',
                    'in_transit',
                    'delayed',
                    'idle',
                    'maintenance',
                    'unassigned_orders_count',
                    'pending_transfers_count',
                ],
                'vehicles',
            ],
            'meta' => ['request_id'],
            'error',
        ]);
        $this->assertNull($fleet->json('error'));
    }

    public function test_openapi_spec_has_zero_empty_schemas_missing_security_or_missing_descriptions(): void
    {
        $liveSpec = app(OpenApiGenerator::class)->generate();
        $this->assertOpenApiSpecIntegrity($liveSpec, 'live OpenApiGenerator::generate()');

        $committedPath = dirname(base_path()).'/docs/api/openapi.json';
        $this->assertFileExists($committedPath, 'Committed docs/api/openapi.json must exist.');

        $committedJson = file_get_contents($committedPath);
        $this->assertIsString($committedJson);
        $committedSpec = json_decode($committedJson, true, 512, JSON_THROW_ON_ERROR);
        $this->assertIsArray($committedSpec);
        $this->assertOpenApiSpecIntegrity($committedSpec, 'committed docs/api/openapi.json');

        $livePaths = array_keys($liveSpec['paths'] ?? []);
        $committedPaths = array_keys($committedSpec['paths'] ?? []);
        sort($livePaths);
        sort($committedPaths);
        $this->assertSame(
            $livePaths,
            $committedPaths,
            'Committed docs/api/openapi.json paths drifted from live registered routes! Re-run: php artisan openapi:export',
        );
    }

    /**
     * @param  array<string, mixed>  $spec
     */
    private function assertOpenApiSpecIntegrity(array $spec, string $label): void
    {
        $this->assertSame('3.1.0', $spec['openapi'] ?? null, "{$label} must be OpenAPI 3.1.0.");

        $schemas = $spec['components']['schemas'] ?? [];
        $this->assertIsArray($schemas);
        $this->assertGreaterThanOrEqual(30, count($schemas), "{$label} must declare >= 30 named DTO schemas.");

        $requiredDtos = [
            'ApiMeta',
            'ApiError',
            'ApiEnvelope',
            'ErrorEnvelope',
            'PaginatedMeta',
            'TokenRefreshResponse',
            'PushTokenRequest',
            'PushTokenResponse',
            'StoreItemDto',
            'PosQuoteRequest',
            'PosQuoteResponse',
            'SaleCreateRequest',
            'SaleDto',
            'CartQuoteRequest',
            'CartQuoteResponse',
            'CheckoutRequest',
            'OrderDto',
            'ServiceabilityResponse',
            'KioskOrderRequest',
            'KioskItemAvailabilityRequest',
            'DeliveryTaskDto',
            'DriverLocationRequest',
            'QuotationDto',
            'SupplierOrderDto',
            'FleetVehicleDto',
            'FleetVehicleUpsertRequest',
            'FleetTripDto',
            'FleetTripCreateRequest',
            'FleetTripUpdateRequest',
            'FleetDriverRowDto',
            'FleetDispatchResponse',
            'FleetPerformanceResponse',
            'WarehouseQuickRestockRequest',
            'BulkImportResponse',
            'PrintJobDto',
            'GenericMutationPayload',
        ];
        foreach ($requiredDtos as $dto) {
            $this->assertArrayHasKey($dto, $schemas, "{$label} missing required DTO schema: {$dto}");
        }

        $parameters = $spec['components']['parameters'] ?? [];
        $this->assertArrayHasKey('XStoreIdHeader', $parameters, "{$label} missing XStoreIdHeader component parameter.");
        $this->assertArrayHasKey('IdempotencyKeyHeader', $parameters, "{$label} missing IdempotencyKeyHeader component parameter.");

        $securitySchemes = $spec['components']['securitySchemes'] ?? [];
        $this->assertArrayHasKey('bearerAuth', $securitySchemes);
        $this->assertArrayHasKey('cookieAuth', $securitySchemes);

        $emptyRequestSchemas = [];
        $missingSecurity = [];
        $missingDescriptions = [];
        $missingSummaries = [];

        foreach ($spec['paths'] ?? [] as $path => $methods) {
            if (! is_array($methods)) {
                continue;
            }
            foreach ($methods as $verb => $op) {
                if (! in_array($verb, ['get', 'post', 'put', 'patch', 'delete'], true) || ! is_array($op)) {
                    continue;
                }
                $opLabel = strtoupper($verb).' '.$path;

                if (! isset($op['description']) || ! is_string($op['description']) || trim($op['description']) === '') {
                    $missingDescriptions[] = $opLabel;
                }
                if (! isset($op['summary']) || ! is_string($op['summary']) || trim($op['summary']) === '') {
                    $missingSummaries[] = $opLabel;
                }
                if (! array_key_exists('security', $op) || ! is_array($op['security'])) {
                    $missingSecurity[] = $opLabel;
                } elseif (str_starts_with($path, '/api/v1/agent/')) {
                    $this->assertSame([['bearerAuth' => []]], $op['security'], "{$opLabel} must enforce bearerAuth security.");
                }

                if (in_array($verb, ['post', 'put', 'patch'], true)) {
                    $reqSchema = $op['requestBody']['content']['application/json']['schema'] ?? null;
                    if (! is_array($reqSchema) || $reqSchema === []) {
                        $emptyRequestSchemas[] = $opLabel;
                    } elseif (isset($reqSchema['$ref'])) {
                        $refName = basename((string) $reqSchema['$ref']);
                        $target = $schemas[$refName] ?? null;
                        if (! is_array($target) || ($target['type'] ?? null) !== 'object' || empty($target['properties'])) {
                            $emptyRequestSchemas[] = "{$opLabel} (empty \$ref {$refName})";
                        }
                    } else {
                        if (($reqSchema['type'] ?? null) !== 'object' || empty($reqSchema['properties'])) {
                            $emptyRequestSchemas[] = "{$opLabel} (inline empty properties)";
                        }
                    }
                }
            }
        }

        $this->assertSame([], $emptyRequestSchemas, "{$label} has empty requestBody schemas: ".implode(', ', array_slice($emptyRequestSchemas, 0, 10)));
        $this->assertSame([], $missingSecurity, "{$label} has operations missing security: ".implode(', ', array_slice($missingSecurity, 0, 10)));
        $this->assertSame([], $missingDescriptions, "{$label} has operations missing description: ".implode(', ', array_slice($missingDescriptions, 0, 10)));
        $this->assertSame([], $missingSummaries, "{$label} has operations missing summary: ".implode(', ', array_slice($missingSummaries, 0, 10)));
    }

    /**
     * Dynamically parses all HTTP method + `/api/v1/...` paths invoked inside a Flutter Dio API client file.
     *
     * @return list<array{method: string, raw_path: string, normalized_path: string, sample_uri: string}>
     */
    private function extractDartClientOperations(string $dartFile): array
    {
        $source = file_get_contents($dartFile);
        $this->assertIsString($source);

        $dedup = [];

        // 1. Direct _dio.<verb>('/path/...') calls
        if (preg_match_all('/_dio\.(get|post|put|patch|delete)\s*\(\s*[\'"](\/[^\'"]+)[\'"]/m', $source, $matches, PREG_SET_ORDER)) {
            foreach ($matches as $m) {
                $this->recordParsedOperation($dedup, strtoupper($m[1]), '/api/v1'.$m[2]);
            }
        }

        // 2. Ternary path variables: final path = cond ? '/a' : '/b'; ... _dio.<verb>(path, ...)
        if (preg_match_all('/final\s+path\s*=\s*[^?]+\?\s*[\'"](\/[^\'"]+)[\'"]\s*:\s*[\'"](\/[^\'"]+)[\'"];.*?_dio\.(get|post|put|patch|delete)\s*\(\s*path\b/s', $source, $matches, PREG_SET_ORDER)) {
            foreach ($matches as $m) {
                $verb = strtoupper($m[3]);
                $this->recordParsedOperation($dedup, $verb, '/api/v1'.$m[1]);
                $this->recordParsedOperation($dedup, $verb, '/api/v1'.$m[2]);
            }
        }

        // 3. Direct URL getters such as `$baseUrl/api/v1/sales/${Uri.encodeComponent(saleId)}/invoice-pdf`
        if (preg_match_all('/\$baseUrl(\/api\/v1\/[^\'"\s]+)/m', $source, $matches, PREG_SET_ORDER)) {
            foreach ($matches as $m) {
                $this->recordParsedOperation($dedup, 'GET', $m[1]);
            }
        }

        return array_values($dedup);
    }

    /**
     * @param  array<string, array{method: string, raw_path: string, normalized_path: string, sample_uri: string}>  $dedup
     */
    private function recordParsedOperation(array &$dedup, string $method, string $rawPath): void
    {
        $normalized = (string) preg_replace('/\$\{[^}]+\}/', '{param}', $rawPath);
        $normalized = (string) preg_replace('/\$[a-zA-Z_][a-zA-Z0-9_]*/', '{param}', $normalized);

        $sampleUuid = '01960000-0000-7000-8000-000000000001';
        $sampleUri = (string) preg_replace_callback(
            '/\$\{([^}]+)\}|\$([a-zA-Z_][a-zA-Z0-9_]*)/',
            static function (array $m) use ($sampleUuid): string {
                $var = strtolower($m[1] !== '' ? $m[1] : ($m[2] ?? ''));
                $var = str_replace('uri.encodecomponent', '', $var);
                if (str_contains($var, 'report')) {
                    return 'sales';
                }
                if (str_contains($var, 'code') || str_contains($var, 'clean')) {
                    return '123456';
                }

                return $sampleUuid;
            },
            $rawPath,
        );

        $key = $method.' '.$normalized;
        $dedup[$key] = [
            'method' => $method,
            'raw_path' => $rawPath,
            'normalized_path' => $normalized,
            'sample_uri' => $sampleUri,
        ];
    }

    /**
     * @param  list<array{method: string, raw_path: string, normalized_path: string, sample_uri: string}>  $operations
     * @return list<string>
     */
    private function findUnmatchedRouterOperations(array $operations): array
    {
        $routes = Route::getRoutes();
        $missing = [];

        foreach ($operations as $op) {
            try {
                $matched = $routes->match(Request::create($op['sample_uri'], $op['method']));
                if ($matched->uri() === '' || ! str_starts_with(ltrim($matched->uri(), '/'), 'api/v1/')) {
                    $missing[] = sprintf('%s %s (matched non-api route: %s)', $op['method'], $op['normalized_path'], $matched->uri());
                }
            } catch (NotFoundHttpException|MethodNotAllowedHttpException $e) {
                $missing[] = sprintf('%s %s (sample: %s -> %s)', $op['method'], $op['normalized_path'], $op['sample_uri'], $e->getMessage());
            }
        }

        return $missing;
    }
}
