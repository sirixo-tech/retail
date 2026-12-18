<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class KioskPwaFlowTest extends TestCase
{
    use RefreshDatabase;

    public function test_kiosk_app_sanctum_bootstrap_visibility_pin_strict_prepaid_qr_and_receipt_flow(): void
    {
        $this->seed();

        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Kiosk Craft Retail',
            'owner_name' => 'Meera Nair',
            'email' => 'meera@kioskcraft.in',
            'phone' => '9876501234',
            'password' => 'first-pass-1',
            'plan_code' => 'professional',
        ])->assertCreated();

        $storeId = (string) $reg->json('data.store_id');
        $branchId = (string) $reg->json('data.branch_id');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'meera@kioskcraft.in',
            'password' => 'first-pass-1',
            'store_id' => $storeId,
            'branch_id' => $branchId,
        ])->assertOk();

        $this->changeRequiredPassword();

        $kioskRes = $this->postJson("/api/v1/stores/{$branchId}/terminals", [
            'name' => 'Front Lobby Kiosk #1',
            'code' => 'K1',
            'kind' => 'kiosk',
            'pin' => '2580',
        ])->assertCreated();
        $kioskId = (string) $kioskRes->json('data.id');

        // Legacy public Kiosk PWA endpoints are removed (404)
        $this->getJson("/api/v1/public/kiosk/bootstrap?branch_id={$branchId}&terminal_id={$kioskId}")
            ->assertStatus(404);

        // Pair Kiosk App via 6-digit pairing code -> scoped Sanctum Bearer token
        $pairGen = $this->postJson("/api/v1/stores/{$branchId}/terminals/{$kioskId}/pair", [])->assertOk();
        $rawCode = (string) $pairGen->json('data.raw_code');
        $claim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => $rawCode,
            'device_name' => 'Lobby Android Kiosk',
        ])->assertCreated();
        $kioskToken = (string) $claim->json('data.token');
        $this->assertNotEmpty($kioskToken);

        // Create two categories & two products
        $snacksCatRes = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Snacks',
            'code' => 'SNACKS',
            'kiosk_visible' => true,
        ])->assertCreated();
        $snacksCatId = (string) $snacksCatRes->json('data.id');

        $drinksCatRes = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Cold Drinks',
            'code' => 'DRINKS',
            'kiosk_visible' => true,
        ])->assertCreated();
        $drinksCatId = (string) $drinksCatRes->json('data.id');

        $snackItemRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $branchId,
            'name' => 'Roasted Almonds Pack',
            'sku' => 'SNK-001',
            'category_id' => $snacksCatId,
            'selling_price_paise' => 19900,
            'cost_paise' => 9500,
            'gst_bps' => 500,
            'opening_qty' => 20,
            'kiosk_visible' => true,
        ])->assertCreated();
        $snackItemId = (string) $snackItemRes->json('data.id');

        $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $branchId,
            'name' => 'Craft Cola',
            'sku' => 'DRK-001',
            'category_id' => $drinksCatId,
            'selling_price_paise' => 7500,
            'cost_paise' => 3000,
            'gst_bps' => 500,
            'opening_qty' => 30,
            'kiosk_visible' => true,
        ])->assertCreated();

        // 1. Authenticated Kiosk App bootstrap & ETag catalog
        $bootstrap1 = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $this->assertCount(2, $bootstrap1->json('data.categories'));
        $this->assertCount(2, $bootstrap1->json('data.products'));

        $cat1 = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/catalog')
            ->assertOk();
        $etag = (string) $cat1->headers->get('ETag');
        $this->assertNotEmpty($etag);
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'If-None-Match' => $etag,
        ])->getJson('/api/v1/kiosk/catalog')->assertStatus(304);
        $this->flushHeaders();

        // 2. Toggle kiosk_visible OFF via catalog API
        $this->putJson("/api/v1/catalog/own/products/{$snackItemId}", ['kiosk_visible' => false])->assertOk();
        $this->putJson("/api/v1/catalog/own/categories/{$drinksCatId}", ['kiosk_visible' => false])->assertOk();

        $bootstrap2 = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();
        $this->assertCount(1, $bootstrap2->json('data.categories'));
        $this->assertCount(0, $bootstrap2->json('data.products'));

        // Ordering a hidden item on kiosk must fail
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/orders', [
                'payment_method' => 'upi_qr',
                'payment_captured' => true,
                'lines' => [['store_item_id' => $snackItemId, 'qty' => 1]],
            ])->assertStatus(422);

        // 3. Kiosk admin PIN verification
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/admin/verify-pin', ['pin' => '9999'])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'auth.invalid_pin');

        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/admin/verify-pin', ['pin' => '2580'])
            ->assertOk()
            ->assertJsonPath('data.verified', true);

        // 4. Technician screen visibility restore
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/admin/visibility', [
                'pin' => '2580',
                'target_type' => 'product',
                'target_id' => $snackItemId,
                'kiosk_visible' => true,
            ])->assertOk()->assertJsonPath('data.kiosk_visible', true);

        // 5. Log out staff session — kiosk device continues cleanly with Sanctum token only
        $this->flushHeaders();
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Strict prepaid guard
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/orders', [
                'payment_method' => 'upi_qr',
                'payment_captured' => false,
                'lines' => [['store_item_id' => $snackItemId, 'qty' => 1]],
            ])->assertStatus(422)->assertJsonPath('error.code', 'payment.required');

        // 6. Configure store UPI VPA (no dummy kiosk@selfx fallback), then Generate QR -> Check Pending -> Simulate Paid -> Place Order -> Reprint -> Heartbeat
        $storeModel = Store::withoutGlobalScopes()->findOrFail($branchId);
        $storeSettings = is_array($storeModel->settings) ? $storeModel->settings : [];
        $storeSettings['online_store']['payments']['upiQr'] = [
            'enabled' => true,
            'vpa' => 'kioskcraft@okicici',
            'payeeName' => 'Kiosk Craft Retail',
        ];
        $storeModel->settings = $storeSettings;
        $storeModel->save();

        $qrRes = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/orders/draft/payment-qr', [
                'amount_paise' => 19900,
                'order_ref' => 'KSK-TEST-001',
            ])->assertOk();

        $txnId = (string) $qrRes->json('data.transaction_id');
        $provider = (string) $qrRes->json('data.provider');
        $this->assertNotEmpty($txnId);

        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson("/api/v1/kiosk/orders/draft/payment-status?transaction_id={$txnId}&provider={$provider}")
            ->assertOk()
            ->assertJsonPath('data.paid', false);

        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson("/api/v1/kiosk/orders/draft/payment-status?transaction_id={$txnId}&provider={$provider}&simulate_paid=1")
            ->assertOk()
            ->assertJsonPath('data.paid', true);

        $orderRes = $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'kiosk-order-key-001',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'in_store',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'transaction_id' => $txnId,
            'lines' => [['store_item_id' => $snackItemId, 'qty' => 1]],
        ])->assertCreated();

        $orderId = (string) ($orderRes->json('data.order.id') ?: $orderRes->json('data.kiosk_receipt.order_id') ?: $orderRes->json('data.id'));
        $this->assertNotEmpty($orderId);

        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson("/api/v1/kiosk/orders/{$orderId}/reprint")
            ->assertOk()
            ->assertJsonPath('data.reprinted', true);

        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/heartbeat', [
                'app_version' => '1.0.0',
                'platform' => 'android',
                'battery_pct' => 95,
                'printer_online' => true,
            ])->assertOk()->assertJsonPath('data.ok', true);

        // 7. Technician settings save
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/admin/settings', [
                'pin' => '2580',
                'kiosk_settings' => [
                    'idle_timeout_seconds' => 45,
                ],
            ])->assertOk()->assertJsonPath('data.saved', true);
    }
}
