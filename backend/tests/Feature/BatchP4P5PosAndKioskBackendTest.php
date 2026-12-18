<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Tests\TestCase;

class BatchP4P5PosAndKioskBackendTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{
     *     tenant_id: string,
     *     store_id: string,
     *     store_slug: string,
     *     pos_terminal_id: string,
     *     pos_token: string,
     *     kiosk_id: string,
     *     kiosk_token: string
     * }
     */
    private function bootstrapStoreAndTerminals(): array
    {
        $this->seed();

        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Batch P45 Retail',
            'owner_name' => 'Aarav Sharma',
            'email' => 'aarav@p45retail.in',
            'phone' => '9876543210',
            'password' => 'first-pass-1',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $reg->json('data.store_id');
        $storeId = (string) $reg->json('data.branch_id');

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'aarav@p45retail.in',
            'password' => 'first-pass-1',
            'store_id' => $tenantId,
            'branch_id' => $storeId,
        ])->assertOk();

        $this->changeRequiredPassword();

        // Ensure store has public_slug & state_code for tax + hub routing
        $store = Store::withoutGlobalScopes()->findOrFail($storeId);
        $store->public_slug = 'batch-p45-retail';
        $store->state_code = 'KA';
        $store->save();

        // Create & pair POS terminal via official reverse 6-digit code pairing flow
        $posRes = $this->postJson("/api/v1/stores/{$storeId}/terminals", [
            'name' => 'Main Counter POS #1',
            'code' => 'POS-1',
            'kind' => 'pos',
            'auto_lock_enabled' => true,
            'auto_lock_minutes' => 10,
        ])->assertCreated();
        $posTerminalId = (string) $posRes->json('data.id');

        $genPair = $this->postJson('/api/v1/public/terminal-pairings', [])->assertOk();
        $posCode = (string) $genPair->json('data.raw_code');
        $posPollToken = (string) ($genPair->json('data.token') ?: $genPair->json('data.poll_token'));

        $this->postJson("/api/v1/stores/{$storeId}/terminals/{$posTerminalId}/pair", [
            'code' => $posCode,
            'device_name' => 'Counter iPad POS',
        ])->assertOk()
            ->assertJsonPath('data.auto_lock_enabled', true)
            ->assertJsonPath('data.auto_lock_minutes', 10);

        $posClaim = $this->postJson('/api/v1/public/terminal-pairings/claim', [
            'code' => $posCode,
            'poll_token' => $posPollToken,
            'device_name' => 'Counter iPad POS',
            'platform' => 'android',
        ])->assertOk()
            ->assertJsonPath('data.counter.auto_lock_enabled', true)
            ->assertJsonPath('data.counter.auto_lock_minutes', 10);
        $posToken = (string) $posClaim->json('data.token');
        $this->assertNotEmpty($posToken);

        // Create & pair Store Kiosk terminal via official 6-digit code pairing flow
        $kioskRes = $this->postJson("/api/v1/stores/{$storeId}/terminals", [
            'name' => 'Lobby Self-Order Kiosk #1',
            'code' => 'KSK-1',
            'kind' => 'kiosk',
            'pin' => '2580',
        ])->assertCreated();
        $kioskId = (string) $kioskRes->json('data.id');

        $kioskPairGen = $this->postJson("/api/v1/stores/{$storeId}/terminals/{$kioskId}/pair", [])
            ->assertOk();
        $kioskCode = (string) $kioskPairGen->json('data.raw_code');
        $kioskClaim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => $kioskCode,
            'device_name' => 'Lobby Android Kiosk',
            'platform' => 'android',
        ])->assertCreated();
        $kioskToken = (string) $kioskClaim->json('data.token');
        $this->assertNotEmpty($kioskToken);

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'store_slug' => 'batch-p45-retail',
            'pos_terminal_id' => $posTerminalId,
            'pos_token' => $posToken,
            'kiosk_id' => $kioskId,
            'kiosk_token' => $kioskToken,
        ];
    }

    /**
     * @return array{org_id: string, org_kiosk_id: string, org_kiosk_token: string}
     */
    private function attachOrgHubKiosk(string $memberTenantId, ?string $pin = '4826'): array
    {
        $orgId = (string) Str::uuid7();
        $orgRow = [
            'id' => $orgId,
            'name' => 'Phoenix Retail Hub',
            'slug' => 'phoenix-retail-hub-'.strtolower(Str::random(4)),
            'email' => 'hub@phoenixretail.in',
            'kind' => 'organization',
            'status' => 'active',
            'currency' => 'INR',
            'settings' => json_encode(['billing' => ['mode' => 'vendor_pays']]),
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('tenants', 'billing_mode')) {
            $orgRow['billing_mode'] = 'vendor_pays';
        }
        DB::table('tenants')->insert($orgRow);

        if (Schema::hasTable('organization_members')) {
            DB::table('organization_members')->insert([
                'id' => (string) Str::uuid7(),
                'organization_id' => $orgId,
                'member_tenant_id' => $memberTenantId,
                'role' => 'franchise',
                'status' => 'active',
                'joined_at' => now(),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        DB::table('tenants')->where('id', $memberTenantId)->update(['organization_id' => $orgId]);

        $orgKioskId = (string) Str::uuid7();
        $rawToken = 'orgksk_'.Str::random(48);
        DB::table('organization_kiosks')->insert([
            'id' => $orgKioskId,
            'tenant_id' => $orgId,
            'name' => 'Atrium Hub Kiosk #1',
            'code' => 'HK-01',
            'status' => 'connected',
            'paired_at' => now(),
            'device_token_hash' => hash('sha256', $rawToken),
            'has_pin' => $pin !== null,
            'pin_hash' => $pin !== null ? Hash::make($pin) : null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return [
            'org_id' => $orgId,
            'org_kiosk_id' => $orgKioskId,
            'org_kiosk_token' => $rawToken,
        ];
    }

    public function test_p4a_terminal_auto_lock_crud_security_sync_and_notification_allowlist_with_sec03_blocks(): void
    {
        $env = $this->bootstrapStoreAndTerminals();
        $storeId = $env['store_id'];
        $tenantId = $env['tenant_id'];
        $posId = $env['pos_terminal_id'];
        $posToken = $env['pos_token'];

        // 1. Create a second POS terminal with default auto_lock values & verify GET /stores/{store}/terminals includes them on EVERY terminal
        $secondRes = $this->postJson("/api/v1/stores/{$storeId}/terminals", [
            'name' => 'Back Office POS #2',
            'code' => 'POS-2',
            'kind' => 'pos',
        ])->assertCreated();
        $secondId = (string) $secondRes->json('data.id');
        $secondRes->assertJsonPath('data.auto_lock_enabled', false)
            ->assertJsonPath('data.auto_lock_minutes', 5);

        // Update second terminal via Web Console PUT
        $this->putJson("/api/v1/stores/{$storeId}/terminals/{$secondId}", [
            'auto_lock_enabled' => true,
            'auto_lock_minutes' => 20,
        ])->assertOk()
            ->assertJsonPath('data.auto_lock_enabled', true)
            ->assertJsonPath('data.auto_lock_minutes', 20);

        // Validation bounds: min 1, max 120
        $this->putJson("/api/v1/stores/{$storeId}/terminals/{$secondId}", [
            'auto_lock_minutes' => 0,
        ])->assertStatus(422);
        $this->putJson("/api/v1/stores/{$storeId}/terminals/{$secondId}", [
            'auto_lock_minutes' => 121,
        ])->assertStatus(422);

        $listRes = $this->getJson("/api/v1/stores/{$storeId}/terminals")->assertOk();
        $this->assertNotEmpty($listRes->json('data.terminals'));
        foreach ($listRes->json('data.terminals') as $terminalRow) {
            $this->assertArrayHasKey('auto_lock_enabled', $terminalRow);
            $this->assertArrayHasKey('auto_lock_minutes', $terminalRow);
            $this->assertIsBool($terminalRow['auto_lock_enabled']);
            $this->assertIsInt($terminalRow['auto_lock_minutes']);
        }

        // Seed two notification_logs rows for this tenant
        $notifId1 = (string) Str::uuid7();
        $notifId2 = (string) Str::uuid7();
        DB::table('notification_logs')->insert([
            [
                'id' => $notifId1,
                'tenant_id' => $tenantId,
                'channel' => 'system',
                'template' => 'order_new',
                'status' => 'sent',
                'detail' => 'New pickup order #1001',
                'created_at' => now(),
            ],
            [
                'id' => $notifId2,
                'tenant_id' => $tenantId,
                'channel' => 'system',
                'template' => 'low_stock',
                'status' => 'sent',
                'detail' => 'Low stock alert on Coffee',
                'created_at' => now(),
            ],
        ]);

        // Log out staff session so all subsequent calls authenticate STRICTLY as paired POS TerminalDevice Bearer token
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->flushHeaders();

        // 2. Paired POS TerminalDevice GET & PATCH /api/v1/pos/terminals/{terminal}/security
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->getJson("/api/v1/pos/terminals/{$posId}/security")
            ->assertOk()
            ->assertJsonPath('data.terminal_id', $posId)
            ->assertJsonPath('data.auto_lock_enabled', true)
            ->assertJsonPath('data.auto_lock_minutes', 10)
            ->assertJsonPath('data.has_pin', false);

        // Reject invalid non-4-digit PIN
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->patchJson("/api/v1/pos/terminals/{$posId}/security", [
                'pin' => '12ab',
            ])->assertStatus(422);

        // Set 4-digit PIN + update auto-lock settings from POS App
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->patchJson("/api/v1/pos/terminals/{$posId}/security", [
                'auto_lock_enabled' => true,
                'auto_lock_minutes' => 15,
                'pin' => '4321',
            ])->assertOk()
            ->assertJsonPath('data.auto_lock_enabled', true)
            ->assertJsonPath('data.auto_lock_minutes', 15)
            ->assertJsonPath('data.has_pin', true);

        // Heartbeat echoes synced auto_lock_enabled, auto_lock_minutes, has_pin
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->postJson("/api/v1/pos/terminals/{$posId}/heartbeat", [
                'app_version' => '2.0.0',
                'platform' => 'android',
            ])->assertOk()
            ->assertJsonPath('data.auto_lock_enabled', true)
            ->assertJsonPath('data.auto_lock_minutes', 15)
            ->assertJsonPath('data.has_pin', true);

        // Cross-terminal guard: paired POS #1 CANNOT read or mutate POS #2's security
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->getJson("/api/v1/pos/terminals/{$secondId}/security")
            ->assertStatus(403);
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->patchJson("/api/v1/pos/terminals/{$secondId}/security", ['auto_lock_minutes' => 3])
            ->assertStatus(403);

        // Clear PIN with wrong current_pin fails (401), then succeeds with matching current_pin
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->patchJson("/api/v1/pos/terminals/{$posId}/security", [
                'current_pin' => '9999',
                'clear_pin' => true,
            ])->assertStatus(401);

        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->patchJson("/api/v1/pos/terminals/{$posId}/security", [
                'current_pin' => '4321',
                'clear_pin' => true,
                'auto_lock_enabled' => false,
                'auto_lock_minutes' => 7,
            ])->assertOk()
            ->assertJsonPath('data.has_pin', false)
            ->assertJsonPath('data.auto_lock_enabled', false)
            ->assertJsonPath('data.auto_lock_minutes', 7);

        // 3. Paired POS TerminalDevice CAN access /notifications (GET, DELETE, POST /clear)
        $notifList = $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->getJson('/api/v1/notifications')
            ->assertOk();
        $notifIds = collect($notifList->json('data'))->pluck('id')->all();
        $this->assertContains($notifId1, $notifIds);
        $this->assertContains($notifId2, $notifIds);

        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->deleteJson("/api/v1/notifications/{$notifId1}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);

        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->postJson('/api/v1/notifications/clear')
            ->assertOk()
            ->assertJsonPath('data.cleared', true);

        $this->assertSame(0, DB::table('notification_logs')->where('tenant_id', $tenantId)->count());

        // 4. SEC-03 STRICT BLOCK: Paired POS TerminalDevice MUST still be blocked from /billing* and /settings* (403)
        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->getJson('/api/v1/billing/subscription')
            ->assertStatus(403);

        $this->withHeader('Authorization', 'Bearer '.$posToken)
            ->getJson('/api/v1/settings/portal-auth')
            ->assertStatus(403);

        // 5. Log back in as Web Console staff and confirm POS App changes synced to GET /stores/{store}/terminals!
        $this->flushHeaders();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'aarav@p45retail.in',
            'password' => 'second-pass-1',
            'store_id' => $tenantId,
            'branch_id' => $storeId,
        ])->assertOk();

        $syncedList = $this->getJson("/api/v1/stores/{$storeId}/terminals")->assertOk();
        $syncedPos = collect($syncedList->json('data.terminals'))->firstWhere('id', $posId);
        $this->assertNotNull($syncedPos);
        $this->assertFalse($syncedPos['auto_lock_enabled']);
        $this->assertSame(7, $syncedPos['auto_lock_minutes']);
        $this->assertFalse($syncedPos['has_pin']);
    }

    public function test_p4a_pos_sale_shipping_paise_included_accurately_without_double_discounting(): void
    {
        $env = $this->bootstrapStoreAndTerminals();
        $storeId = $env['store_id'];
        $tenantId = $env['tenant_id'];

        // Create a 0% GST item at ₹200.00 (20000 paise) with stock
        $itemRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $storeId,
            'name' => 'Artisan Tea Tin',
            'sku' => 'TEA-001',
            'selling_price_paise' => 20000,
            'cost_paise' => 10000,
            'gst_bps' => 0,
            'opening_qty' => 25,
        ])->assertCreated();
        $itemId = (string) ($itemRes->json('data.store_item_id') ?: $itemRes->json('data.id'));

        // Create a 10% coupon (applies only to items subtotal: 10% of 40000 = 4000, NEVER to shipping)
        DB::table('coupons')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'code' => 'POS10',
            'kind' => 'percent',
            'value' => 10,
            'status' => 'active',
            'redeemed_count' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Quote: 2 x 20000 = 40000 subtotal; 10% coupon = 4000 + manual 1000 = 5000 discount; + 7500 shipping => 42500 total
        $quoteRes = $this->postJson("/api/v1/stores/{$storeId}/pos/quote", [
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
            'coupon_code' => 'POS10',
            'discount_paise' => 1000,
            'shipping_paise' => 7500,
        ])->assertOk();

        $quoteRes->assertJsonPath('data.subtotal_paise', 40000)
            ->assertJsonPath('data.coupon_discount_paise', 4000)
            ->assertJsonPath('data.manual_discount_paise', 1000)
            ->assertJsonPath('data.total_discount_paise', 5000)
            ->assertJsonPath('data.shipping_paise', 7500)
            ->assertJsonPath('data.total_paise', 42500);

        // Open a POS shift before completing cash sale
        $this->postJson("/api/v1/stores/{$storeId}/shifts/open", [
            'opening_cash_paise' => 10000,
        ])->assertCreated();

        // Complete POS sale with exact same parameters
        $saleRes = $this->withHeader('Idempotency-Key', 'p45-pos-shipping-001')
            ->postJson("/api/v1/stores/{$storeId}/sales", [
                'client_uuid' => (string) Str::uuid7(),
                'cash_tender_paise' => 42500,
                'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
                'coupon_code' => 'POS10',
                'discount_paise' => 1000,
                'discount_reason' => 'Loyalty goodwill adjustment',
                'shipping_paise' => 7500,
                'payments' => [['method' => 'cash', 'amount_paise' => 42500]],
            ])->assertCreated();

        $saleId = (string) $saleRes->json('data.id');
        $saleRes->assertJsonPath('data.discount_paise', 5000)
            ->assertJsonPath('data.shipping_paise', 7500)
            ->assertJsonPath('data.total_paise', 42500);

        // Confirm DB persistence & receipt JSON parity (subtotal_paise = 35000 net taxable = 40000 gross - 5000 discount; + 7500 shipping = 42500)
        $saleRow = DB::table('sales')->where('id', $saleId)->first();
        $this->assertNotNull($saleRow);
        $this->assertSame(35000, (int) $saleRow->subtotal_paise);
        $this->assertSame(5000, (int) $saleRow->discount_paise);
        $this->assertSame(7500, (int) $saleRow->shipping_paise);
        $this->assertSame(42500, (int) $saleRow->total_paise);

        $this->getJson("/api/v1/sales/{$saleId}/receipt")
            ->assertOk()
            ->assertJsonPath('data.shipping_paise', 7500)
            ->assertJsonPath('data.total_paise', 42500);
    }

    public function test_p5a_kiosk_payment_qr_refuses_dummy_kiosk_selfx_when_unconfigured_and_uses_real_store_vpa(): void
    {
        $env = $this->bootstrapStoreAndTerminals();
        $storeId = $env['store_id'];
        $tenantId = $env['tenant_id'];
        $kioskToken = $env['kiosk_token'];
        $org = $this->attachOrgHubKiosk($tenantId);

        // Unconfigured store: bootstrap payment_config MUST NOT fake 'upi'
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk()
            ->assertJsonPath('data.payment_config.active_provider', null)
            ->assertJsonPath('data.payment_config.active_providers', []);

        // Store Kiosk payment-qr MUST return 422 payment.gateway_unavailable (never dummy kiosk@selfx / upi_test)
        $unconfiguredRes = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/orders/draft/payment-qr', [
                'amount_paise' => 15000,
                'order_ref' => 'KSK-NO-GW',
            ]);
        $unconfiguredRes->assertStatus(422)
            ->assertJsonPath('error.code', 'payment.gateway_unavailable')
            ->assertJsonPath('error.message', 'No active UPI payment gateway is configured for this store.');
        $this->assertStringNotContainsString('kiosk@selfx', $unconfiguredRes->getContent());
        $this->assertStringNotContainsString('upi_test', $unconfiguredRes->getContent());

        // Org Hub Kiosk payment-qr MUST also return 422 payment.gateway_unavailable when unconfigured
        $this->withHeader('Authorization', 'Bearer '.$org['org_kiosk_token'])
            ->postJson("/api/v1/org-kiosk/stores/{$storeId}/payment-qr", [
                'amount_paise' => 15000,
                'order_ref' => 'HUB-NO-GW',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'payment.gateway_unavailable');

        // Now configure real store UPI VPA
        $store = Store::withoutGlobalScopes()->findOrFail($storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['payments']['upiQr'] = [
            'enabled' => true,
            'vpa' => 'batchp45@okhdfcbank',
            'payeeName' => 'Batch P45 Retail',
        ];
        $store->settings = $settings;
        $store->save();

        // Store Kiosk & Org Hub Kiosk now return valid store UPI QR (and forward requested provider)
        $storeQr = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/orders/draft/payment-qr', [
                'amount_paise' => 15000,
                'order_ref' => 'KSK-REAL-01',
                'provider' => 'upi_qr',
            ])->assertOk();
        $storeQr->assertJsonPath('data.provider', 'upi')
            ->assertJsonPath('data.vpa', 'batchp45@okhdfcbank');
        $this->assertStringContainsString('pa=batchp45@okhdfcbank', (string) $storeQr->json('data.qr_string'));
        $this->assertStringNotContainsString('kiosk@selfx', (string) $storeQr->json('data.qr_string'));

        $hubQr = $this->withHeader('Authorization', 'Bearer '.$org['org_kiosk_token'])
            ->postJson("/api/v1/org-kiosk/stores/{$env['store_slug']}/payment-qr", [
                'amount_paise' => 15000,
                'order_ref' => 'HUB-REAL-01',
                'provider' => 'upi_qr',
            ])->assertOk();
        $hubQr->assertJsonPath('data.provider', 'upi')
            ->assertJsonPath('data.vpa', 'batchp45@okhdfcbank');
    }

    public function test_p5a_kiosk_coupons_cart_quote_matches_order_1_to_1_in_exclusive_and_inclusive_modes_plus_catalog_enrichment(): void
    {
        $env = $this->bootstrapStoreAndTerminals();
        $storeId = $env['store_id'];
        $tenantId = $env['tenant_id'];
        $kioskToken = $env['kiosk_token'];
        $org = $this->attachOrgHubKiosk($tenantId);

        // 1. Category with multilingual translations map
        $catRes = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Beverages',
            'code' => 'BEV',
            'kiosk_visible' => true,
            'translations' => [
                'hi' => ['name' => 'पेय पदार्थ'],
                'kn' => ['name' => 'ಪಾನೀಯಗಳು'],
            ],
        ])->assertCreated();
        $catId = (string) $catRes->json('data.id');

        // 2. Unit product (₹100.00 = 10000 paise, 18% GST) with extra barcodes in store_item_barcodes
        $coffeeRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $storeId,
            'name' => 'Cold Brew Bottle',
            'sku' => 'COF-100',
            'category_id' => $catId,
            'selling_price_paise' => 10000,
            'cost_paise' => 5000,
            'gst_bps' => 1800,
            'opening_qty' => 20,
        ])->assertCreated();
        $coffeeId = (string) ($coffeeRes->json('data.store_item_id') ?: $coffeeRes->json('data.id'));

        DB::table('store_item_barcodes')->insert([
            [
                'id' => (string) Str::uuid7(),
                'store_item_id' => $coffeeId,
                'tenant_id' => $tenantId,
                'value_normalised' => '8901234567890',
                'type' => 'ean13',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'store_item_id' => $coffeeId,
                'tenant_id' => $tenantId,
                'value_normalised' => '8901234567891',
                'type' => 'ean13',
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        // 3. Weighted product (sold_by = weight) + Combo BOM product (needs 3x coffee -> max buildable = 6 when coffee has 20)
        $fruitRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $storeId,
            'name' => 'Fresh Apples',
            'sku' => 'APL-KG',
            'category_id' => $catId,
            'sold_by' => 'weight',
            'selling_price_paise' => 20000,
            'cost_paise' => 12000,
            'gst_bps' => 0,
            'opening_qty' => 10,
        ])->assertCreated();
        $fruitId = (string) ($fruitRes->json('data.store_item_id') ?: $fruitRes->json('data.id'));

        $comboRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $storeId,
            'name' => 'Coffee Party 3-Pack',
            'sku' => 'CMB-COF3',
            'category_id' => $catId,
            'selling_price_paise' => 27000,
            'cost_paise' => 14000,
            'gst_bps' => 1800,
            'opening_qty' => 0,
        ])->assertCreated();
        $comboId = (string) ($comboRes->json('data.store_item_id') ?: $comboRes->json('data.id'));

        DB::table('store_items')->where('id', $comboId)->update([
            'track_stock' => true,
            'details' => json_encode([
                'product_type' => 'Combo',
                'gst_rate' => 18,
                'combo_components' => [
                    ['store_item_id' => $coffeeId, 'qty' => 3],
                ],
            ]),
        ]);

        // Verify Kiosk bootstrap includes category translations, item barcodes array, and sold_by
        $bootRes = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();

        $bootCat = collect($bootRes->json('data.categories'))->firstWhere('id', $catId);
        $this->assertNotNull($bootCat);
        $this->assertSame('पेय पदार्थ', $bootCat['translations']['hi']['name'] ?? null);
        $this->assertSame('ಪಾನೀಯಗಳು', $bootCat['translations']['kn']['name'] ?? null);

        $bootCoffee = collect($bootRes->json('data.products'))->firstWhere('id', $coffeeId);
        $this->assertNotNull($bootCoffee);
        $this->assertContains('8901234567890', $bootCoffee['barcodes']);
        $this->assertContains('8901234567891', $bootCoffee['barcodes']);
        $this->assertSame('unit', $bootCoffee['sold_by']);

        $bootFruit = collect($bootRes->json('data.products'))->firstWhere('id', $fruitId);
        $this->assertNotNull($bootFruit);
        $this->assertSame('weight', $bootFruit['sold_by']);

        // 4. Configure carry bag fee (₹15 = 1500 paise) + store UPI VPA + Coupons (SAVE10 & EXPIRED50)
        $store = Store::withoutGlobalScopes()->findOrFail($storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['kiosk'] = array_replace_recursive($settings['kiosk'] ?? [], [
            'enabled' => true,
            'carry_bag_enabled' => true,
            'carry_bag_price_paise' => 1500,
        ]);
        $settings['online_store']['payments']['upiQr'] = [
            'enabled' => true,
            'vpa' => 'batchp45@okhdfcbank',
            'payeeName' => 'Batch P45 Retail',
        ];
        $settings['online_store']['taxSettings'] = [
            'inclusiveInMrp' => false,
            'defaultCgstPct' => 9,
            'defaultSgstPct' => 9,
        ];
        $store->gst_pricing_mode = 'exclusive';
        $store->settings = $settings;
        $store->save();

        DB::table('coupons')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'code' => 'SAVE10',
                'kind' => 'percent',
                'value' => 10,
                'status' => 'active',
                'min_order_paise' => 15000,
                'max_redemptions' => 50,
                'redeemed_count' => 0,
                'expires_at' => now()->addDays(10)->toDateString(),
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'code' => 'EXPIRED50',
                'kind' => 'flat',
                'value' => 5000,
                'status' => 'active',
                'min_order_paise' => 0,
                'max_redemptions' => 50,
                'redeemed_count' => 0,
                'expires_at' => now()->subDay()->toDateString(),
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        // 5. Coupon validation tests (Store Kiosk & Org Hub Kiosk)
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/coupons/validate', [
                'code' => 'SAVE10',
                'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
            ])->assertOk()
            ->assertJsonPath('data.valid', true)
            ->assertJsonPath('data.code', 'SAVE10')
            ->assertJsonPath('data.discount_paise', 2000);

        // Below min_order_paise (10000 < 15000) -> 422
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/coupons/validate', [
                'code' => 'SAVE10',
                'lines' => [['store_item_id' => $coffeeId, 'qty' => 1]],
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'coupon.min_order');

        // Expired coupon -> 422
        $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/coupons/validate', [
                'code' => 'EXPIRED50',
                'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'coupon.expired');

        // Org Hub coupon validate works with store slug too
        $this->withHeader('Authorization', 'Bearer '.$org['org_kiosk_token'])
            ->postJson("/api/v1/org-kiosk/stores/{$env['store_slug']}/coupons/validate", [
                'code' => 'SAVE10',
                'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
            ])->assertOk()
            ->assertJsonPath('data.valid', true)
            ->assertJsonPath('data.discount_paise', 2000);

        // 6. Tax-EXCLUSIVE quoteCart + kioskOrder 1:1 parity (2x Coffee @10000 = 20000, 10% coupon = 2000, 18% GST on 18000 = 3240, carry_bag = 1500 => total 22740)
        $exclQuote = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/cart/quote', [
                'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
                'coupon_code' => 'SAVE10',
                'carry_bag' => true,
            ])->assertOk();

        $exclQuote->assertJsonPath('data.subtotal_paise', 20000)
            ->assertJsonPath('data.discount_paise', 2000)
            ->assertJsonPath('data.tax_inclusive', false)
            ->assertJsonPath('data.carry_bag_paise', 1500)
            ->assertJsonPath('data.coupon_code', 'SAVE10')
            ->assertJsonPath('data.coupon_error', null)
            ->assertJsonPath('data.all_in_stock', true);

        $exclExpectedTotal = (int) $exclQuote->json('data.total_paise');
        $exclExpectedTax = (int) $exclQuote->json('data.tax_paise');
        $this->assertGreaterThan(0, $exclExpectedTax);
        $this->assertSame(20000 - 2000 + $exclExpectedTax + 1500, $exclExpectedTotal);

        $exclOrder = $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'p45-excl-order-001',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'transaction_id' => 'TXN-EXCL-001',
            'coupon_code' => 'SAVE10',
            'carry_bag' => true,
            'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
        ])->assertCreated();

        $this->assertSame($exclExpectedTotal, (int) $exclOrder->json('data.order.total_paise'));
        $this->assertSame(2000, (int) $exclOrder->json('data.order.discount_paise'));
        $this->assertSame(1500, (int) $exclOrder->json('data.kiosk_receipt.carry_bag_paise'));
        $this->assertSame($exclExpectedTax, (int) $exclOrder->json('data.kiosk_receipt.tax_paise'));

        // 7. Tax-INCLUSIVE quoteCart + Org Hub kioskOrder 1:1 parity
        $settings['online_store']['taxSettings']['inclusiveInMrp'] = true;
        $store->gst_pricing_mode = 'inclusive';
        $store->settings = $settings;
        $store->save();

        $inclQuote = $this->withHeader('Authorization', 'Bearer '.$org['org_kiosk_token'])
            ->postJson("/api/v1/org-kiosk/stores/{$env['store_slug']}/cart/quote", [
                'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
                'coupon_code' => 'SAVE10',
                'carry_bag' => true,
            ])->assertOk();

        $inclQuote->assertJsonPath('data.subtotal_paise', 20000)
            ->assertJsonPath('data.discount_paise', 2000)
            ->assertJsonPath('data.tax_inclusive', true)
            ->assertJsonPath('data.carry_bag_paise', 1500)
            ->assertJsonPath('data.total_paise', 19500);

        $inclExpectedTotal = (int) $inclQuote->json('data.total_paise');

        $inclOrder = $this->withHeaders([
            'Authorization' => 'Bearer '.$org['org_kiosk_token'],
            'Idempotency-Key' => 'p45-incl-hub-order-001',
        ])->postJson("/api/v1/org-kiosk/stores/{$env['store_slug']}/orders", [
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'transaction_id' => 'TXN-INCL-001',
            'coupon_code' => 'SAVE10',
            'carry_bag' => true,
            'lines' => [['store_item_id' => $coffeeId, 'qty' => 2]],
        ])->assertCreated();

        $this->assertSame($inclExpectedTotal, (int) $inclOrder->json('data.order.total_paise'));
        $this->assertSame(2000, (int) $inclOrder->json('data.order.discount_paise'));

        // 8. Combo BOM stock availability check inside quoteCart (16 coffee available -> max 5 combos; asking for 8 flags unavailable!)
        $comboQuote = $this->withHeader('Authorization', 'Bearer '.$kioskToken)
            ->postJson('/api/v1/kiosk/cart/quote', [
                'lines' => [['store_item_id' => $comboId, 'qty' => 8]],
            ])->assertOk();

        $comboQuote->assertJsonPath('data.all_in_stock', false)
            ->assertJsonPath('data.lines.0.in_stock', false);
        $this->assertNotEmpty($comboQuote->json('data.unavailable_lines'));
        $this->assertLessThan(8.0, (float) $comboQuote->json('data.lines.0.available_qty'));
    }

    public function test_p5a_kiosk_and_org_kiosk_token_refresh_rotates_hash_and_revokes_old_token(): void
    {
        $env = $this->bootstrapStoreAndTerminals();
        $kioskId = $env['kiosk_id'];
        $oldKioskToken = $env['kiosk_token'];
        $org = $this->attachOrgHubKiosk($env['tenant_id']);
        $oldOrgToken = $org['org_kiosk_token'];

        // Log out staff session so Sanctum auth strictly uses Bearer token
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->flushHeaders();

        // 1. Store Kiosk POST /api/v1/kiosk/token/refresh
        $refreshRes = $this->withHeader('Authorization', 'Bearer '.$oldKioskToken)
            ->postJson('/api/v1/kiosk/token/refresh')
            ->assertOk();

        $newKioskToken = (string) $refreshRes->json('data.token');
        $expiresAt = (string) $refreshRes->json('data.expires_at');
        $this->assertNotEmpty($newKioskToken);
        $this->assertNotSame($oldKioskToken, $newKioskToken);
        $this->assertNotEmpty($expiresAt);

        // counters.device_token_hash updated atomically to hash('sha256', newToken)
        $storedHash = (string) DB::table('counters')->where('id', $kioskId)->value('device_token_hash');
        $this->assertSame(hash('sha256', $newKioskToken), $storedHash);

        // New token works on /api/v1/kiosk/bootstrap
        $this->withHeader('Authorization', 'Bearer '.$newKioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk();

        // Old token is strictly revoked (401)
        $this->withHeader('Authorization', 'Bearer '.$oldKioskToken)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertStatus(401);

        // 2. Org Hub Kiosk POST /api/v1/org-kiosk/token/refresh
        $orgRefreshRes = $this->withHeader('Authorization', 'Bearer '.$oldOrgToken)
            ->postJson('/api/v1/org-kiosk/token/refresh')
            ->assertOk();

        $newOrgToken = (string) $orgRefreshRes->json('data.token');
        $this->assertStringStartsWith('orgksk_', $newOrgToken);
        $this->assertNotSame($oldOrgToken, $newOrgToken);

        $storedOrgHash = (string) DB::table('organization_kiosks')->where('id', $org['org_kiosk_id'])->value('device_token_hash');
        $this->assertSame(hash('sha256', $newOrgToken), $storedOrgHash);

        $this->withHeader('Authorization', 'Bearer '.$newOrgToken)
            ->getJson('/api/v1/org-kiosk/bootstrap')
            ->assertOk();

        $this->withHeader('Authorization', 'Bearer '.$oldOrgToken)
            ->getJson('/api/v1/org-kiosk/bootstrap')
            ->assertStatus(401);
    }

    public function test_p5a_kiosk_admin_pin_header_canonical_json_status_filters_org_hub_423_lockout_and_ota_heartbeat(): void
    {
        $env = $this->bootstrapStoreAndTerminals();
        $storeId = $env['store_id'];
        $tenantId = $env['tenant_id'];
        $kioskToken = $env['kiosk_token'];
        $org = $this->attachOrgHubKiosk($tenantId, '4826');

        // Seed a product and 3 orders in distinct statuses (accepted/paid, delivered/paid, cancelled/unpaid)
        $itemRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $storeId,
            'name' => 'Filter Coffee Cup',
            'sku' => 'FLT-01',
            'selling_price_paise' => 12000,
            'cost_paise' => 4000,
            'gst_bps' => 0,
            'opening_qty' => 50,
        ])->assertCreated();
        $itemId = (string) ($itemRes->json('data.store_item_id') ?: $itemRes->json('data.id'));

        // Place 3 kiosk orders via real API, then transition statuses for filter coverage
        $o1 = $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'p45-adm-ord-1',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'transaction_id' => 'ADM-TXN-1',
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertCreated();
        $order1Id = (string) $o1->json('data.order.id'); // stays accepted + captured (pending + paid)

        $o2 = $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'p45-adm-ord-2',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'transaction_id' => 'ADM-TXN-2',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $order2Id = (string) $o2->json('data.order.id');
        DB::table('orders')->where('id', $order2Id)->update(['status' => 'picked_up']);

        $o3 = $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'Idempotency-Key' => 'p45-adm-ord-3',
        ])->postJson('/api/v1/kiosk/orders', [
            'order_type' => 'express_pickup',
            'payment_method' => 'upi_qr',
            'payment_captured' => true,
            'transaction_id' => 'ADM-TXN-3',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();
        $order3Id = (string) $o3->json('data.order.id');
        DB::table('orders')->where('id', $order3Id)->update(['status' => 'cancelled', 'payment_status' => 'unpaid']);

        // Log out staff session
        $this->flushHeaders();
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        $adminHeaders = [
            'Authorization' => 'Bearer '.$kioskToken,
            'X-Kiosk-Admin-Pin' => '2580',
        ];

        // 1. Admin Dashboard via X-Kiosk-Admin-Pin header (no ?pin= query)
        $dash = $this->withHeaders($adminHeaders)
            ->getJson('/api/v1/kiosk/admin/dashboard')
            ->assertOk();
        $dash->assertJsonPath('data.today_orders_count', 2)
            ->assertJsonPath('data.today_revenue_paise', 36000)
            ->assertJsonPath('data.pending_orders_count', 1)
            ->assertJsonPath('data.paid_orders_count', 2)
            ->assertJsonPath('data.kiosk_orders_count', 2);

        // 2. Admin Orders status filters + eagerly loaded `items`
        $allOrders = $this->withHeaders($adminHeaders)
            ->getJson('/api/v1/kiosk/admin/orders?status=all')
            ->assertOk();
        $this->assertCount(3, $allOrders->json('data.orders'));
        $firstOrder = collect($allOrders->json('data.orders'))->firstWhere('id', $order1Id);
        $this->assertNotNull($firstOrder);
        $this->assertNotEmpty($firstOrder['items']);
        $this->assertSame('Filter Coffee Cup', $firstOrder['items'][0]['name']);
        $this->assertEquals(2.0, (float) $firstOrder['items'][0]['qty']);
        $this->assertSame(12000, $firstOrder['items'][0]['unit_price_paise']);
        $this->assertSame(24000, $firstOrder['items'][0]['line_total_paise']);

        $pendingOrders = $this->withHeaders($adminHeaders)
            ->getJson('/api/v1/kiosk/admin/orders?status=pending')
            ->assertOk();
        $this->assertSame([$order1Id], collect($pendingOrders->json('data.orders'))->pluck('id')->all());

        $paidOrders = $this->withHeaders($adminHeaders)
            ->getJson('/api/v1/kiosk/admin/orders?status=paid')
            ->assertOk();
        $this->assertCount(2, $paidOrders->json('data.orders'));

        $completedOrders = $this->withHeaders($adminHeaders)
            ->getJson('/api/v1/kiosk/admin/orders?status=completed')
            ->assertOk();
        $this->assertSame([$order2Id], collect($completedOrders->json('data.orders'))->pluck('id')->all());

        $cancelledOrders = $this->withHeaders($adminHeaders)
            ->getJson('/api/v1/kiosk/admin/orders?status=cancelled')
            ->assertOk();
        $this->assertSame([$order3Id], collect($cancelledOrders->json('data.orders'))->pluck('id')->all());

        // 3. Admin Day-End Report returns by_payment_method & top_items with revenue_paise
        $report = $this->withHeaders($adminHeaders)
            ->getJson('/api/v1/kiosk/admin/day-end-report')
            ->assertOk();
        $report->assertJsonPath('data.orders_count', 2)
            ->assertJsonPath('data.net_sales_paise', 36000)
            ->assertJsonPath('data.by_payment_method.0.method', 'upi_qr')
            ->assertJsonPath('data.by_payment_method.0.amount_paise', 36000)
            ->assertJsonPath('data.top_items.0.name', 'Filter Coffee Cup')
            ->assertJsonPath('data.top_items.0.revenue_paise', 36000);

        // 4. Visibility & Settings accept X-Kiosk-Admin-Pin header without pin in body
        $this->withHeaders($adminHeaders)
            ->postJson('/api/v1/kiosk/admin/visibility', [
                'target_type' => 'product',
                'target_id' => $itemId,
                'kiosk_visible' => false,
            ])->assertOk()
            ->assertJsonPath('data.kiosk_visible', false);

        $this->withHeaders($adminHeaders)
            ->postJson('/api/v1/kiosk/admin/settings', [
                'kiosk_settings' => [
                    'accent_color' => '#2563eb',
                ],
            ])->assertOk();

        // 5. Org Hub Kiosk PIN verify via X-Kiosk-Admin-Pin header + 5-fail 423 lockout with retry_after_seconds
        RateLimiter::clear('org_kiosk_pin:'.$org['org_kiosk_id'].':127.0.0.1');

        $this->withHeaders([
            'Authorization' => 'Bearer '.$org['org_kiosk_token'],
            'X-Kiosk-Admin-Pin' => '4826',
        ])->postJson('/api/v1/org-kiosk/verify-pin', [])
            ->assertOk()
            ->assertJsonPath('data.verified', true);

        for ($attempt = 1; $attempt <= 5; $attempt++) {
            $this->withHeaders([
                'Authorization' => 'Bearer '.$org['org_kiosk_token'],
                'X-Kiosk-Admin-Pin' => '9999',
            ])->postJson('/api/v1/org-kiosk/verify-pin', [])
                ->assertStatus(422)
                ->assertJsonPath('error.code', 'auth.invalid_pin');
        }

        // 6th attempt MUST return HTTP 423 with retry_after_seconds + Retry-After header (even with valid PIN!)
        $locked = $this->withHeaders([
            'Authorization' => 'Bearer '.$org['org_kiosk_token'],
            'X-Kiosk-Admin-Pin' => '4826',
        ])->postJson('/api/v1/org-kiosk/verify-pin', []);

        $locked->assertStatus(423)
            ->assertJsonPath('error.code', 'auth.locked');
        $this->assertGreaterThan(0, (int) $locked->json('error.details.retry_after_seconds'));
        $this->assertNotEmpty($locked->headers->get('Retry-After'));

        // 6. Org Hub Kiosk Heartbeat embeds OTA app_update payload from platform_apps
        DB::table('platform_apps')->updateOrInsert(
            ['key' => 'selfx-kiosk'],
            [
                'id' => (string) Str::uuid7(),
                'name' => 'SelfX Kiosk',
                'tag' => 'System',
                'category' => 'kiosk',
                'is_active' => true,
                'platforms' => json_encode(['android']),
                'download_links' => json_encode([
                    ['platform' => 'android', 'url' => 'https://cdn.selfx.in/kiosk-2.5.0.apk', 'sha256' => 'abc123'],
                ]),
                'in_app_updates' => json_encode([
                    ['platform' => 'android', 'version' => '2.5.0', 'min_version' => '1.5.0', 'force' => false, 'notes' => 'OTA release'],
                ]),
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );

        $hb = $this->withHeader('Authorization', 'Bearer '.$org['org_kiosk_token'])
            ->postJson('/api/v1/org-kiosk/heartbeat', [
                'platform' => 'android',
                'app_version' => '1.0.0',
                'printer_online' => true,
            ])->assertOk();

        $hb->assertJsonPath('data.app_update.update_available', true)
            ->assertJsonPath('data.app_update.latest_version', '2.5.0')
            ->assertJsonPath('data.app_update.force_update', true)
            ->assertJsonPath('data.app_update.download_url', 'https://cdn.selfx.in/kiosk-2.5.0.apk')
            ->assertJsonPath('data.update.latest_version', '2.5.0');
    }
}
