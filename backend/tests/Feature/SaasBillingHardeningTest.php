<?php

namespace Tests\Feature;

use App\Modules\Billing\Services\SaasBillingService;
use App\Support\PlatformConfig;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

class SaasBillingHardeningTest extends TestCase
{
    use RefreshDatabase;

    public function test_platform_config_encrypts_and_masks_all_gateway_secrets(): void
    {
        PlatformConfig::put([
            'gateways' => [
                'payu' => ['enabled' => true, 'merchant_key' => 'pk_test', 'merchant_salt' => 'super_secret_salt_999'],
                'paypal' => ['enabled' => true, 'client_id' => 'cid', 'client_secret' => 'paypal_secret_xyz123'],
                'flutterwave' => ['enabled' => true, 'encryption_key' => 'flw_enc_secret_abc456'],
            ],
        ]);

        $rawRow = DB::table('platform_config_store')->first();
        if ($rawRow) {
            $this->assertStringNotContainsString('super_secret_salt_999', (string) $rawRow->value);
            $this->assertStringNotContainsString('paypal_secret_xyz123', (string) $rawRow->value);
            $this->assertStringNotContainsString('flw_enc_secret_abc456', (string) $rawRow->value);
        }

        $masked = PlatformConfig::maskSecrets(PlatformConfig::all());
        $this->assertStringContainsString('••••', (string) $masked['gateways']['payu']['merchant_salt']);
        $this->assertStringContainsString('••••', (string) $masked['gateways']['paypal']['client_secret']);
        $this->assertStringContainsString('••••', (string) $masked['gateways']['flutterwave']['encryption_key']);
    }

    public function test_saas_billing_service_rejects_forged_signature_and_verifies_razorpay_server_to_server(): void
    {
        $service = app(SaasBillingService::class);
        $gwConfig = ['key_id' => 'rzp_test_123', 'key_secret' => 'rzp_secret_abc'];
        $pending = [
            'reference_id' => 'SUB-TEST01',
            'gateway_order_id' => 'order_RzpTest1',
            'amount_paise' => 118000,
        ];

        // 1. Forged signature fails immediately without trusting any client token
        $forged = $service->verifyGatewayPayment('razorpay', $gwConfig, $pending, 'pay_fake123', 'forged_sig_12345678');
        $this->assertFalse($forged['ok']);

        // 2. Valid HMAC + captured Razorpay server-to-server response succeeds
        Http::fake([
            'https://api.razorpay.com/v1/payments/pay_live999' => Http::response([
                'id' => 'pay_live999',
                'status' => 'captured',
                'amount' => 118000,
                'order_id' => 'order_RzpTest1',
            ], 200),
        ]);

        $validSig = hash_hmac('sha256', 'order_RzpTest1|pay_live999', 'rzp_secret_abc');
        $ok = $service->verifyGatewayPayment('razorpay', $gwConfig, $pending, 'pay_live999', $validSig);
        $this->assertTrue($ok['ok']);
    }

    public function test_tax_calculation_supports_intra_state_cgst_sgst_and_inter_state_igst(): void
    {
        $service = app(SaasBillingService::class);

        // Same state (29 Karnataka -> 29 Karnataka): CGST 9% + SGST 9%
        $intra = $service->computeTax(100000, '29ABCDE1234F1Z5', '29ZZZZZ9999Z1Z1');
        $this->assertSame(9000, $intra['cgst_paise']);
        $this->assertSame(9000, $intra['sgst_paise']);
        $this->assertSame(0, $intra['igst_paise']);
        $this->assertSame(18000, $intra['tax_paise']);
        $this->assertSame(118000, $intra['total_paise']);

        // Different state (27 Maharashtra vs 29 Karnataka): IGST 18%
        $inter = $service->computeTax(100000, '27ABCDE1234F1Z5', '29ZZZZZ9999Z1Z1');
        $this->assertSame(0, $inter['cgst_paise']);
        $this->assertSame(0, $inter['sgst_paise']);
        $this->assertSame(18000, $inter['igst_paise']);
        $this->assertSame(18000, $inter['tax_paise']);
        $this->assertSame(118000, $inter['total_paise']);
    }

    public function test_atomic_invoice_sequence_and_proration_credit(): void
    {
        $service = app(SaasBillingService::class);

        $n1 = $service->nextInvoiceNumber();
        $n2 = $service->nextInvoiceNumber();
        $this->assertSame('SFX-000001', $n1);
        $this->assertSame('SFX-000002', $n2);

        $sub = (object) [
            'status' => 'active',
            'amount_paise' => 100000,
            'current_period_start' => now()->subDays(15)->toDateTimeString(),
            'current_period_end' => now()->addDays(15)->toDateTimeString(),
        ];
        $credit = $service->computeUpgradeProration($sub, 300000);
        $this->assertGreaterThan(45000, $credit);
        $this->assertLessThanOrEqual(55000, $credit);
    }

    public function test_saas_razorpay_webhook_verifies_signature_and_is_idempotent(): void
    {
        PlatformConfig::put([
            'gateways' => [
                'razorpay' => [
                    'enabled' => true,
                    'key_id' => 'rzp_test_1',
                    'key_secret' => 'rzp_sec_1',
                    'webhook_secret' => 'whsec_test_12345',
                ],
            ],
        ]);

        $payload = json_encode([
            'event' => 'payment.captured',
            'payload' => [
                'payment' => [
                    'entity' => [
                        'id' => 'pay_wh_001',
                        'notes' => ['reference_id' => 'SUB-UNKNOWN'],
                    ],
                ],
            ],
        ]);

        // Bad signature -> 401
        $bad = $this->call('POST', '/api/v1/public/webhooks/billing/razorpay', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_RAZORPAY_SIGNATURE' => 'invalid_sig',
        ], $payload);
        $bad->assertStatus(401);

        // Valid signature -> 200
        $sig = hash_hmac('sha256', (string) $payload, 'whsec_test_12345');
        $good = $this->call('POST', '/api/v1/public/webhooks/billing/razorpay', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_RAZORPAY_SIGNATURE' => $sig,
            'HTTP_X_RAZORPAY_EVENT_ID' => 'evt_001',
        ], $payload);
        $good->assertStatus(200)->assertJsonPath('data.received', true);

        // Replay -> idempotent duplicate=true
        $replay = $this->call('POST', '/api/v1/public/webhooks/billing/razorpay', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_RAZORPAY_SIGNATURE' => $sig,
            'HTTP_X_RAZORPAY_EVENT_ID' => 'evt_001',
        ], $payload);
        $replay->assertStatus(200)->assertJsonPath('data.duplicate', true);
    }
}
