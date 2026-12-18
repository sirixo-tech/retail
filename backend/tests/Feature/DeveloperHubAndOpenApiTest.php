<?php

declare(strict_types=1);

namespace Tests\Feature;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class DeveloperHubAndOpenApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_developer_hub_and_openapi_reject_unauthenticated_and_tenant_staff_zero_public_leak(): void
    {
        $this->seed();

        // 1. Unauthenticated requests MUST receive 401 (never 200)
        $this->getJson('/api/v1/platform/docs/guides')
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.unauthorized');

        $this->getJson('/api/v1/platform/docs/openapi.json')
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'auth.unauthorized');

        // Public leak paths remain 404
        $this->getJson('/api/v1/public/docs/guides')->assertStatus(404);
        $this->getJson('/api/v1/public/docs/openapi.json')->assertStatus(404);

        // 2. Register & sign in as regular tenant owner (kind=staff) -> MUST receive 403 on both!
        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Tenant No DevHub',
            'owner_name' => 'Store Owner',
            'email' => 'owner@no-devhub.test',
            'phone' => '9811122233',
            'password' => 'first-pass-1',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $reg->json('data.store_id');
        $storeId = (string) $reg->json('data.branch_id');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@no-devhub.test',
            'password' => 'first-pass-1',
            'store_id' => $tenantId,
            'branch_id' => $storeId,
        ])->assertOk();

        $this->changeRequiredPassword();

        $this->getJson('/api/v1/platform/docs/guides')->assertStatus(403);
        $this->getJson('/api/v1/platform/docs/openapi.json')->assertStatus(403);
    }

    public function test_super_admin_developer_hub_guides_are_100_percent_verified_against_live_openapi(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $specRes = $this->getJson('/api/v1/platform/docs/openapi.json')->assertOk();
        $specCacheControl = (string) $specRes->headers->get('Cache-Control');
        $this->assertStringContainsString('private', $specCacheControl);
        $this->assertStringContainsString('max-age=60', $specCacheControl);

        $spec = $specRes->json();
        $this->assertSame('3.1.0', $spec['openapi'] ?? null);

        $guidesRes = $this->getJson('/api/v1/platform/docs/guides')->assertOk();
        $guidesCacheControl = (string) $guidesRes->headers->get('Cache-Control');
        $this->assertStringContainsString('private', $guidesCacheControl);
        $this->assertStringContainsString('max-age=60', $guidesCacheControl);

        $payload = $guidesRes->json('data');
        $this->assertIsArray($payload);

        // 1. Live stats computed directly from spec
        $stats = $payload['stats'] ?? [];
        $this->assertSame(11, (int) ($stats['applications'] ?? 0));
        $this->assertGreaterThan(1000, (int) ($stats['documented_endpoints'] ?? 0));
        $this->assertSame(count($spec['components']['schemas'] ?? []), (int) ($stats['named_schemas'] ?? 0));
        $this->assertSame(count($payload['api_groups'] ?? []), (int) ($stats['api_groups'] ?? 0));
        $this->assertSame((int) ($stats['total_steps'] ?? -1), (int) ($stats['verified_steps'] ?? -2));

        // 2. All 3 categories and all 11 retail guides present
        $categoryIds = array_column($payload['categories'] ?? [], 'id');
        $this->assertSame(['storefront_kiosk', 'counter_hardware', 'logistics_b2b'], $categoryIds);

        $guides = $payload['guides'] ?? [];
        $this->assertCount(11, $guides);

        $expectedGuideIds = [
            'customer-storefront',
            'org-directory',
            'kiosk-app',
            'pos-app',
            'store-display',
            'customer-display',
            'print-agent',
            'driver-app',
            'fleet-dispatch',
            'supplier-portal',
            'retailer-console',
        ];
        $this->assertSame($expectedGuideIds, array_column($guides, 'id'));

        $categoriesSeen = [];
        $livePaths = $spec['paths'] ?? [];
        $brokenSteps = [];

        foreach ($guides as $guide) {
            $categoriesSeen[$guide['category']] = true;
            $this->assertNotEmpty($guide['steps'], "Guide {$guide['id']} must define workflow steps.");
            $this->assertSame($guide['step_count'], $guide['verified_step_count']);

            foreach ($guide['steps'] as $step) {
                $method = strtolower((string) $step['method']);
                $path = (string) $step['path'];
                $liveOp = $livePaths[$path][$method] ?? null;

                if ($step['verified'] !== true || ! is_array($liveOp)) {
                    $brokenSteps[] = "{$guide['id']} #{$step['step']}: {$step['method']} {$path}";

                    continue;
                }

                $this->assertSame($liveOp['operationId'], $step['operation_id']);
                $this->assertSame($liveOp['tags'][0] ?? null, $step['tag']);
                $this->assertStringEndsWith($path, (string) $step['full_url']);
            }
        }

        $this->assertSame([], $brokenSteps, 'Found broken/unverified Developer Hub guide URLs: '.implode('; ', $brokenSteps));
        $this->assertCount(3, $categoriesSeen);

        // 3. API groups sum cleanly to live OpenAPI operation total
        $totalGroupEndpoints = 0;
        foreach ($payload['api_groups'] ?? [] as $group) {
            $count = (int) $group['endpoint_count'];
            $totalGroupEndpoints += $count;
            $this->assertSame($count, (int) $group['public_count'] + (int) $group['protected_count']);
            $this->assertSame($count, array_sum($group['methods']));
            $this->assertStringStartsWith('/api/v1', (string) $group['prefix']);
        }
        $this->assertSame($totalGroupEndpoints, (int) $stats['documented_endpoints']);

        // 4. Platform conventions structure
        $conventions = $payload['conventions'] ?? [];
        $this->assertCount(4, $conventions['auth_schemes'] ?? []);
        $headerNames = array_column($conventions['headers'] ?? [], 'name');
        $this->assertSame(['Authorization', 'X-Store-Id', 'Idempotency-Key', 'Accept-Language'], $headerNames);
        $this->assertArrayHasKey('success_example', $conventions['response_envelope'] ?? []);
        $this->assertArrayHasKey('error_example', $conventions['response_envelope'] ?? []);
        $this->assertNotEmpty($conventions['rate_limits'] ?? []);
        $this->assertArrayHasKey('updated_since_param', $conventions['pagination_and_sync'] ?? []);
        $this->assertSame('X-SelfX-Signature', $conventions['webhooks']['signature_header'] ?? null);

        // 5. Deterministic, unique, polished operationIds across the entire live OpenAPI spec
        $seenOpIds = [];
        $duplicateOpIds = [];
        $malformedOpIds = [];
        foreach ($livePaths as $path => $methods) {
            foreach (['get', 'post', 'put', 'patch', 'delete'] as $verb) {
                if (! isset($methods[$verb])) {
                    continue;
                }
                $opId = (string) ($methods[$verb]['operationId'] ?? '');
                if ($opId === '' || str_contains($opId, '__') || str_ends_with($opId, '_') || preg_match('/^[a-z][a-z0-9_]*$/', $opId) !== 1) {
                    $malformedOpIds[] = "{$verb} {$path} => {$opId}";
                }
                if (isset($seenOpIds[$opId])) {
                    $duplicateOpIds[] = "{$opId} ({$seenOpIds[$opId]} vs {$verb} {$path})";
                }
                $seenOpIds[$opId] = "{$verb} {$path}";
            }
        }

        $this->assertSame([], $malformedOpIds, 'Malformed operationIds detected: '.implode(', ', array_slice($malformedOpIds, 0, 10)));
        $this->assertSame([], $duplicateOpIds, 'Duplicate operationIds detected: '.implode(', ', array_slice($duplicateOpIds, 0, 10)));

        // Specific new endpoints have clean OpenAPI contracts
        $guidesOp = $livePaths['/api/v1/platform/docs/guides']['get'] ?? null;
        $this->assertIsArray($guidesOp);
        $this->assertSame('get_platform_docs_guides', $guidesOp['operationId']);

        $dupOp = $livePaths['/api/v1/stores/{store}/recommendation-rules/{rule}/duplicate']['post'] ?? null;
        $this->assertIsArray($dupOp);
        $this->assertSame('post_stores_by_store_recommendation_rules_by_rule_duplicate', $dupOp['operationId']);
        $this->assertSame('#/components/schemas/GenericMutationPayload', $dupOp['requestBody']['content']['application/json']['schema']['$ref'] ?? null);
    }
}
