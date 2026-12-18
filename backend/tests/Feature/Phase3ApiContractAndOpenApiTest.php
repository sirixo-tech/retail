<?php

namespace Tests\Feature;

use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase3ApiContractAndOpenApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_w3_1_uniform_api_response_envelope_on_401_404_405(): void
    {
        $unauth = $this->getJson('/api/v1/auth/me')->assertStatus(401);
        $unauth->assertJsonStructure(['data', 'meta' => ['request_id'], 'error' => ['code', 'message', 'request_id']]);
        $unauth->assertJsonPath('error.code', 'auth.unauthorized');
        $this->assertArrayNotHasKey('exception', $unauth->json());

        $notFound = $this->getJson('/api/v1/non-existent-endpoint-check')->assertStatus(404);
        $notFound->assertJsonPath('error.code', 'resource.not_found');
        $notFound->assertJsonStructure(['data', 'meta' => ['request_id'], 'error' => ['code', 'message', 'request_id']]);
        $this->assertArrayNotHasKey('exception', $notFound->json());

        $methodNotAllowed = $this->deleteJson('/api/v1/public/auth/methods')->assertStatus(405);
        $methodNotAllowed->assertJsonPath('error.code', 'http.method_not_allowed');
        $methodNotAllowed->assertJsonStructure(['data', 'meta' => ['request_id'], 'error' => ['code', 'message', 'request_id']]);
    }

    public function test_w3_1_idempotency_key_replays_refund_safely_and_rejects_mismatch(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenantRes = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Billing Owner',
            'email' => 'owner@idem-shop.test',
            'password' => 'first-pass-1',
            'business_name' => 'Idem Shop',
            'slug' => 'idem-shop',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $tenantId = (string) $tenantRes->json('data.id');
        $subId = (string) DB::table('subscriptions')->where('tenant_id', $tenantId)->value('id');

        $invoiceId = (string) Str::uuid7();
        DB::table('billing_invoices')->insert([
            'id' => $invoiceId,
            'tenant_id' => $tenantId,
            'subscription_id' => $subId,
            'number' => 'INV-IDEM-001',
            'period_start' => now()->toDateString(),
            'period_end' => now()->addMonth()->toDateString(),
            'subtotal_paise' => 100000,
            'cgst_paise' => 9000,
            'sgst_paise' => 9000,
            'igst_paise' => 0,
            'total_paise' => 118000,
            'refunded_paise' => 0,
            'status' => 'paid',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $payload = [
            'amount_paise' => 50000,
            'refund_method' => 'manual_offline',
            'bank_utr' => 'UTR9876543210',
            'reason' => 'Partial goodwill refund',
        ];

        // 1st call succeeds
        $first = $this->withHeader('Idempotency-Key', 'idem-refund-001')
            ->postJson("/api/v1/platform/invoices/{$invoiceId}/refund", $payload)
            ->assertOk()
            ->assertJsonPath('data.refunded_paise', 50000)
            ->assertJsonPath('data.bank_utr', 'UTR9876543210');

        // 2nd identical replay returns cached response with X-Idempotent-Replayed: true and does NOT double-refund
        $replay = $this->withHeader('Idempotency-Key', 'idem-refund-001')
            ->postJson("/api/v1/platform/invoices/{$invoiceId}/refund", $payload)
            ->assertOk()
            ->assertHeader('X-Idempotent-Replayed', 'true')
            ->assertJsonPath('data.refunded_paise', 50000);

        $this->assertSame(50000, (int) DB::table('billing_invoices')->where('id', $invoiceId)->value('refunded_paise'));

        // 3rd call with SAME key but DIFFERENT payload returns 409 conflict.idempotency_mismatch
        $this->withHeader('Idempotency-Key', 'idem-refund-001')
            ->postJson("/api/v1/platform/invoices/{$invoiceId}/refund", [
                'amount_paise' => 60000,
                'refund_method' => 'manual_offline',
                'bank_utr' => 'UTR9876543210',
            ])
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.idempotency_mismatch');
    }

    public function test_w3_1_soft_deleted_tenants_excluded_from_mrr_and_gateway_refund_succeeds(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $paidPlan = DB::table('plans')
            ->join('plan_prices', 'plan_prices.plan_id', '=', 'plans.id')
            ->where('plan_prices.amount_paise', '>', 0)
            ->where('plan_prices.active', true)
            ->first(['plans.code', 'plan_prices.cycle', 'plan_prices.amount_paise']);

        $t1 = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Deleted Store Owner',
            'email' => 'del@mrr-shop.test',
            'password' => 'first-pass-1',
            'business_name' => 'Deleted Store',
            'slug' => 'deleted-mrr-store',
            'kind' => 'single_store',
            'plan_code' => $paidPlan->code,
            'cycle' => $paidPlan->cycle,
        ])->assertCreated();
        $tenantId = (string) $t1->json('data.id');

        DB::table('subscriptions')->where('tenant_id', $tenantId)->update(['status' => 'active']);
        DB::table('tenants')->where('id', $tenantId)->update(['deleted_at' => now()]);

        $overview = $this->getJson('/api/v1/platform/payments-overview')->assertOk();
        $this->assertSame(0, (int) $overview->json('data.summary.mrr_paise'));
        $subTenantSlugs = collect($overview->json('data.subscriptions'))->pluck('tenant_slug')->all();
        $this->assertNotContains('deleted-mrr-store', $subTenantSlugs);

        // Test Gateway Refund via Razorpay with Http::fake
        PlatformConfig::put([
            'gateways' => [
                'razorpay' => ['key_id' => 'rzp_test_1', 'key_secret' => 'rzp_secret_1'],
            ],
        ]);
        Http::fake([
            'https://api.razorpay.com/v1/payments/pay_live_99/refund' => Http::response([
                'id' => 'rfnd_test_777',
                'status' => 'processed',
                'amount' => 118000,
            ], 200),
        ]);

        $subId = (string) DB::table('subscriptions')->where('tenant_id', $tenantId)->value('id');
        $invId = (string) Str::uuid7();
        DB::table('billing_invoices')->insert([
            'id' => $invId,
            'tenant_id' => $tenantId,
            'subscription_id' => $subId,
            'number' => 'INV-GW-001',
            'period_start' => now()->toDateString(),
            'period_end' => now()->addMonth()->toDateString(),
            'subtotal_paise' => 100000,
            'cgst_paise' => 9000,
            'sgst_paise' => 9000,
            'igst_paise' => 0,
            'total_paise' => 118000,
            'refunded_paise' => 0,
            'status' => 'paid',
            'payment_gateway' => 'razorpay',
            'payment_reference' => 'pay_live_99',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson("/api/v1/platform/invoices/{$invId}/refund", [
            'refund_method' => 'gateway',
            'reason' => 'Duplicate charge',
        ])->assertOk()
            ->assertJsonPath('data.status', 'refunded')
            ->assertJsonPath('data.gateway_refund_id', 'rfnd_test_777');
    }

    public function test_w3_2_canonical_routes_deprecation_headers_and_openapi_31_schemas(): void
    {
        $this->seed();

        // Canonical REST pairing route + legacy alias deprecation header
        $pair = $this->postJson('/api/v1/public/terminal-pairings')->assertOk();
        $rawCode = (string) $pair->json('data.raw_code');
        $this->getJson("/api/v1/public/terminal-pairings/{$rawCode}")->assertOk()->assertJsonPath('data.paired', false);

        $this->postJson('/api/v1/public/terminals/generate-pair-code')
            ->assertOk()
            ->assertHeader('Deprecation', 'true');

        // Public OpenAPI leak returns 404
        $this->getJson('/api/v1/public/docs/openapi.json')->assertStatus(404);

        // Authenticated OpenAPI 3.1.0 includes bearerSanctum, ErrorCode enum, and extracted requestBody properties
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $spec = $this->getJson('/api/v1/platform/docs/openapi.json')->assertOk()->json();
        $this->assertSame('3.1.0', $spec['openapi']);
        $this->assertArrayHasKey('bearerSanctum', $spec['components']['securitySchemes']);
        $this->assertContains('conflict.idempotency_mismatch', $spec['components']['schemas']['ErrorCode']['enum']);

        // Verify AST-extracted requestBody schema on POST /api/v1/auth/tokens
        $tokenOp = $spec['paths']['/api/v1/auth/tokens']['post'] ?? null;
        $this->assertNotNull($tokenOp);
        $this->assertArrayHasKey('device_name', $tokenOp['requestBody']['content']['application/json']['schema']['properties']);
        $this->assertContains('device_name', $tokenOp['requestBody']['content']['application/json']['schema']['required']);
    }
}
