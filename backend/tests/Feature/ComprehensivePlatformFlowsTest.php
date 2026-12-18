<?php

namespace Tests\Feature;

use App\Models\User;
use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Tests\TestCase;

class ComprehensivePlatformFlowsTest extends TestCase
{
    use RefreshDatabase;

    private function catalog(string $name): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$name : 'catalog_'.$name;
    }

    private function bootstrapStore(string $slug = 'compflow', string $email = 'owner@compflow.store'): array
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $prod = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Basmati Rice 1kg',
            'gtin' => '8901001009998',
            'category_id' => DB::table($this->catalog('categories'))->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table($this->catalog('tax_classes'))->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 15000,
            'description' => 'Long grain aged Basmati rice 1kg pouch.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$prod->json('data.id').'/publish')->assertOk();

        $tenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Test Owner',
            'email' => $email,
            'password' => 'first-pass-1',
            'business_name' => 'Comprehensive Flow Mart',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenant->json('data.id');
        $storeId = (string) Store::query()->where('tenant_id', $tenantId)->value('id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => $email,
            'password' => 'first-pass-1',
            'slug' => $slug,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $this->postJson("/api/v1/stores/{$storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $prod->json('data.id'), 'opening_qty' => 25]],
        ])->assertOk();
        $itemId = (string) DB::table('store_items')->where('store_id', $storeId)->value('id');

        return [
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'item_id' => $itemId,
            'master_product_id' => (string) $prod->json('data.id'),
            'slug' => $slug,
        ];
    }

    public function test_staff_password_update_works_under_impersonation_while_pin_is_blocked(): void
    {
        $ctx = $this->bootstrapStore('staffimp', 'owner@staffimp.store');

        // Owner creates a cashier first
        $staffRes = $this->postJson('/api/v1/staff', [
            'name' => 'Ramesh Cashier',
            'email' => 'ramesh@staffimp.store',
            'password' => 'TempPass@123',
            'role' => 'cashier',
        ])->assertCreated();
        $staffId = (string) $staffRes->json('data.id');
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Super Admin logs in and impersonates tenant
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
        $ticket = $this->postJson('/api/v1/platform/tenants/'.$ctx['tenant_id'].'/impersonate')
            ->assertOk()
            ->json('data.ticket');
        $this->postJson('/api/v1/auth/impersonation/accept', ['ticket' => $ticket])->assertOk();

        // Updating staff password MUST succeed under impersonation and clear must_change_password
        $this->putJson("/api/v1/staff/{$staffId}", [
            'password' => 'ResetPass@987',
            'pin' => '4567',
        ])->assertOk();

        $staffUser = User::query()->findOrFail($staffId);
        $this->assertFalse((bool) $staffUser->must_change_password);
        $this->assertTrue(Hash::check('ResetPass@987', $staffUser->password));

        // Self PIN endpoint remains forbidden while impersonating
        $this->postJson('/api/v1/staff/pin', ['pin' => '1234'])
            ->assertForbidden()
            ->assertJsonPath('error.code', 'impersonation.denied');
    }

    public function test_khata_credit_limit_customer_portal_otp_utr_approval_and_sale_void_reversal(): void
    {
        $ctx = $this->bootstrapStore('khatamart', 'owner@khatamart.store');
        $storeId = $ctx['store_id'];

        $custRes = $this->postJson('/api/v1/customers', [
            'name' => 'Lakshmi Walkin',
            'phone' => '9876543210',
            'credit_limit_paise' => 50000,
        ])->assertCreated();
        $customerId = (string) $custRes->json('data.id');

        // Exceeding credit limit 50000 -> 422
        $this->postJson("/api/v1/customers/{$customerId}/khata", [
            'direction' => 'charge',
            'amount_paise' => 60000,
            'note' => 'Over limit test',
        ])->assertStatus(422);

        // Valid charge + partial UPI collect
        $this->postJson("/api/v1/customers/{$customerId}/khata", [
            'direction' => 'charge',
            'amount_paise' => 25000,
            'note' => 'Monthly groceries debit',
        ])->assertOk()->assertJsonPath('data.khata_balance_paise', 25000);

        $this->postJson("/api/v1/customers/{$customerId}/khata", [
            'direction' => 'collect',
            'amount_paise' => 5000,
            'payment_method' => 'upi',
            'reference' => 'UTR-PART-01',
            'note' => 'Partial UPI',
        ])->assertOk()->assertJsonPath('data.khata_balance_paise', 20000);

        // Customer Portal OTP login & dashboard
        $otpRes = $this->postJson('/api/v1/customer-portal/request-otp', [
            'phone' => '9876543210',
        ])->assertOk();
        $devOtp = (string) $otpRes->json('data.dev_otp');
        $this->assertNotEmpty($devOtp);

        $verifyRes = $this->postJson('/api/v1/customer-portal/verify-otp', [
            'phone' => '9876543210',
            'otp' => $devOtp,
        ])->assertOk();
        $portalToken = (string) $verifyRes->json('data.token');

        $this->withToken($portalToken)
            ->getJson('/api/v1/customer-portal/dashboard')
            ->assertOk()
            ->assertJsonPath('data.customer.khata_balance_paise', 20000);

        // Initiate QR payment intent + submit manual UTR for approval
        $initRes = $this->withToken($portalToken)
            ->postJson('/api/v1/customer-portal/payments/initiate', [
                'amount_paise' => 20000,
            ])->assertCreated();
        $payId = (string) $initRes->json('data.payment_id');

        $this->withToken($portalToken)
            ->postJson("/api/v1/customer-portal/payments/{$payId}/verify", [
                'payment_method' => 'manual_utr',
                'reference' => 'UTR9988776655',
            ])
            ->assertOk()
            ->assertJsonPath('data.status', 'pending_verification');

        // Store Console verifies and approves UTR -> balance drops to 0
        $this->postJson("/api/v1/customers/{$customerId}/portal-payments/{$payId}/approve")
            ->assertOk()
            ->assertJsonPath('data.khata_balance_paise', 0);

        $this->getJson("/api/v1/customers/{$customerId}/khata/ledger")
            ->assertOk()
            ->assertJsonPath('data.khata_balance_paise', 0);

        // Open cash shift, post POS sale with Khata tender, then Void -> balance returns to 0
        $this->postJson("/api/v1/stores/{$storeId}/shifts/open", [
            'opening_cash_paise' => 50000,
        ])->assertCreated();

        $saleRes = $this->postJson("/api/v1/stores/{$storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'customer_id' => $customerId,
            'cash_tender_paise' => 0,
            'payments' => [['method' => 'khata', 'amount_paise' => 15000]],
            'lines' => [['store_item_id' => $ctx['item_id'], 'qty' => 1]],
        ])->assertCreated();
        $saleId = (string) $saleRes->json('data.id');

        $this->assertSame(15000, (int) DB::table('customers')->where('id', $customerId)->value('khata_balance_paise'));

        $this->postJson("/api/v1/sales/{$saleId}/void", [
            'reason' => 'Wrong customer billed',
        ])->assertOk();

        $this->assertSame(0, (int) DB::table('customers')->where('id', $customerId)->value('khata_balance_paise'));
    }

    public function test_purchase_grn_batch_expiry_and_purchase_return_debit_note(): void
    {
        $ctx = $this->bootstrapStore('purchmart', 'owner@purchmart.store');
        $storeId = $ctx['store_id'];
        $itemId = $ctx['item_id'];
        DB::table('stores')->where('id', $storeId)->update(['location_role' => 'warehouse']);

        $supplierRes = $this->postJson('/api/v1/suppliers', ['name' => 'Green Valley Agro'])->assertCreated();
        $supplierId = (string) $supplierRes->json('data.id');

        $poRes = $this->postJson('/api/v1/purchases', [
            'store_id' => $storeId,
            'supplier_id' => $supplierId,
            'status' => 'approved',
            'lines' => [['store_item_id' => $itemId, 'qty' => 5, 'cost_paise' => 10000]],
        ])->assertCreated();
        $poId = (string) $poRes->json('data.id');

        // GRN with batch_number, expires_on and 1 damaged unit
        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [[
                'store_item_id' => $itemId,
                'received_qty' => 4,
                'exception' => 'damaged',
                'exception_qty' => 1,
                'batch_number' => 'BAT-2026-01',
                'expires_on' => now()->addDays(12)->toDateString(),
            ]],
        ])->assertCreated();

        $this->assertDatabaseHas('stock_batches', [
            'store_item_id' => $itemId,
            'batch_number' => 'BAT-2026-01',
        ]);
        $this->assertDatabaseHas('stock_condition_buckets', [
            'store_item_id' => $itemId,
            'condition' => 'damaged',
        ]);

        // Expiry endpoint returns the newly received batch
        $expiryRes = $this->getJson("/api/v1/stores/{$storeId}/stock/expiry?within_days=30")->assertOk();
        $batches = collect($expiryRes->json('data'))->pluck('batch_number');
        $this->assertTrue($batches->contains('BAT-2026-01'));

        // Purchase return creates Debit Note & reduces PO due_paise
        $retRes = $this->postJson("/api/v1/stores/{$storeId}/purchase-returns", [
            'supplier_id' => $supplierId,
            'store_item_id' => $itemId,
            'purchase_order_id' => $poId,
            'qty' => 1,
            'cost_paise' => 10000,
            'reason' => 'Damaged outer sack',
            'source_condition' => 'saleable',
        ])->assertCreated();
        $debitNote = (string) $retRes->json('data.debit_note_number');
        $this->assertStringStartsWith('DN-', $debitNote);

        // Tenant-wide purchase returns listing (route ordered before purchases/{purchase})
        $listReturns = $this->getJson('/api/v1/purchases/returns')->assertOk();
        $this->assertTrue(collect($listReturns->json('data'))->pluck('debit_note_number')->contains($debitNote));
    }

    public function test_six_stage_reverse_return_transfer_and_variance_discrepancy_resolution(): void
    {
        $ctx = $this->bootstrapStore('trfmart', 'owner@trfmart.store');
        $sourceId = $ctx['store_id'];
        $itemId = $ctx['item_id'];

        $warehouseRes = $this->postJson('/api/v1/stores', [
            'name' => 'Central Return Hub',
            'location_role' => 'warehouse',
        ])->assertCreated();
        $destId = (string) $warehouseRes->json('data.id');

        $trRes = $this->postJson("/api/v1/stores/{$sourceId}/transfer-requests", [
            'to_store_id' => $destId,
            'transfer_type' => 'reverse_return',
            'return_reason' => 'Overstock return to hub',
            'lines' => [['store_item_id' => $itemId, 'requested_qty' => 4]],
        ])->assertCreated();
        $trId = (string) $trRes->json('data.id');
        $lineId = (string) DB::table('stock_transfer_lines')->where('transfer_id', $trId)->value('id');

        $this->postJson("/api/v1/stores/{$sourceId}/transfers/{$trId}/stage", ['stage' => 'approved'])->assertOk();
        $this->postJson("/api/v1/stores/{$sourceId}/transfers/{$trId}/stage", ['stage' => 'picking'])->assertOk();
        $this->postJson("/api/v1/stores/{$sourceId}/transfers/{$trId}/stage", ['stage' => 'in_transit'])->assertOk()
            ->assertJsonPath('data.status', 'in_transit');

        // Receive with variance (2 received, 1 short, 1 damaged) -> discrepancy_open
        $this->postJson("/api/v1/stores/{$destId}/transfers/{$trId}/receive", [
            'client_uuid' => (string) Str::uuid7(),
            'discrepancy_reason' => '1 sack torn, 1 short in transit',
            'lines' => [[
                'line_id' => $lineId,
                'received_qty' => 2,
                'short_qty' => 1,
                'damaged_qty' => 1,
            ]],
        ])->assertOk();

        $this->assertSame('partially_received', DB::table('stock_transfers')->where('id', $trId)->value('status'));
        $this->assertSame('open', DB::table('stock_transfers')->where('id', $trId)->value('discrepancy_status'));

        // Resolve discrepancy -> closed
        $this->postJson("/api/v1/stores/{$destId}/transfers/{$trId}/resolve-discrepancy", [
            'resolution' => 'accept_short',
            'notes' => 'Driver memo signed',
        ])->assertOk()->assertJsonPath('data.status', 'closed');
    }

    public function test_online_order_return_and_refund_restock_damaged_khata(): void
    {
        $ctx = $this->bootstrapStore('rmamart', 'owner@rmamart.store');
        $storeId = $ctx['store_id'];
        $tenantId = $ctx['tenant_id'];
        $itemId = $ctx['item_id'];

        $custRes = $this->postJson('/api/v1/customers', [
            'name' => 'RMA Shopper',
            'phone' => '9123456789',
            'opening_khata_paise' => 50000,
        ])->assertCreated();
        $customerId = (string) $custRes->json('data.id');

        // Open shift and complete a counter/online order linked to customer
        $this->postJson("/api/v1/stores/{$storeId}/shifts/open", ['opening_cash_paise' => 10000])->assertCreated();
        $saleRes = $this->postJson("/api/v1/stores/{$storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'customer_id' => $customerId,
            'cash_tender_paise' => 30000,
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertCreated();
        $saleId = (string) $saleRes->json('data.id');

        $orderId = (string) Str::uuid7();
        $orderNumber = 'ORD-2026-RMA01';
        DB::table('orders')->insert([
            'id' => $orderId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'allocated_store_id' => $storeId,
            'sale_id' => $saleId,
            'number' => $orderNumber,
            'status' => 'delivered',
            'fulfillment' => 'delivery',
            'channel' => 'online',
            'customer_name' => 'RMA Shopper',
            'customer_phone' => '9123456789',
            'payment_method' => 'cod',
            'payment_status' => 'paid',
            'subtotal_paise' => 30000,
            'total_paise' => 30000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('order_lines')->insert([
            'id' => (string) Str::uuid7(),
            'order_id' => $orderId,
            'store_item_id' => $itemId,
            'name_snapshot' => 'Basmati Rice 1kg',
            'qty' => 2,
            'unit_price_paise' => 15000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Enable online returns policy on store before customer requests a return
        $this->putJson("/api/v1/stores/{$storeId}/receipt", [
            'online_store_settings' => [
                'returns' => [
                    'enabled' => true,
                    'returnWindowDays' => 7,
                    'allowedRequestTypes' => ['return_refund', 'refund_only'],
                    'allowedRefundMethods' => ['original_gateway', 'store_wallet'],
                    'eligibleOrderStatuses' => ['delivered', 'completed'],
                    'requirePhotoEvidence' => false,
                    'requireCustomerNote' => true,
                ],
            ],
        ])->assertOk();

        // Public customer return request
        $pubRet = $this->postJson("/api/v1/public/stores/{$ctx['slug']}/orders/{$orderNumber}/returns", [
            'phone' => '9123456789',
            'reason_code' => 'damaged_item',
            'refund_method' => 'store_credit_khata',
            'customer_notes' => 'One bag leaked',
            'lines' => [['store_item_id' => $itemId, 'qty' => 2]],
        ])->assertCreated();
        $returnId = (string) $pubRet->json('data.return.id');
        $returnLineId = (string) $pubRet->json('data.lines.0.id');

        // Console RMA list -> review (approve) -> inspect & refund (1 saleable, 1 damaged)
        $this->getJson('/api/v1/order-returns')
            ->assertOk()
            ->assertJsonPath('data.returns.0.id', $returnId);

        $this->postJson("/api/v1/order-returns/{$returnId}/review", ['decision' => 'approve'])
            ->assertOk()
            ->assertJsonPath('data.status', 'approved');

        $this->postJson("/api/v1/order-returns/{$returnId}/inspect-refund", [
            'refund_method' => 'store_credit_khata',
            'refund_amount_paise' => 30000,
            'lines' => [[
                'line_id' => $returnLineId,
                'qty_restocked' => 1,
                'qty_damaged' => 1,
                'disposition' => 'damaged',
            ]],
        ])->assertOk()->assertJsonPath('data.return.refund_status', 'refunded');

        $this->assertDatabaseHas('stock_condition_buckets', [
            'store_item_id' => $itemId,
            'reference_type' => 'order_return',
            'reference_id' => $returnId,
        ]);
        $this->assertDatabaseHas('sale_credit_notes', [
            'sale_id' => $saleId,
            'total_paise' => 30000,
        ]);
        // Customer had ₹500 opening Khata due; ₹300 store_credit_khata refund offsets Khata first -> ₹200 due, ₹0 surplus wallet
        $this->assertSame(20000, (int) DB::table('customers')->where('id', $customerId)->value('khata_balance_paise'));
        $this->assertSame(0, (int) (DB::table('customer_wallets')->where('customer_id', $customerId)->value('balance_paise') ?? 0));
    }

    public function test_ai_status_support_voice_agent_and_admin_chat_endpoints(): void
    {
        Http::fake([
            'https://api.openai.com/*' => Http::response([
                'choices' => [['message' => ['content' => 'Please share your order number and we will process your return immediately.']]],
            ], 200),
        ]);
        AiConfigStore::update([
            'ai_enabled' => true,
            'active_provider' => 'openai',
            'openai_api_key' => 'sk-test-openai-key',
            'openai_model' => 'gpt-4o-mini',
            'guest_chat_enabled' => true,
            'storefront_ai_enabled' => true,
            'support_ai_enabled' => true,
            'voice_agent_enabled' => true,
            'admin_ai_enabled' => true,
        ]);

        $ctx = $this->bootstrapStore('aimart', 'owner@aimart.store');
        $slug = $ctx['slug'];

        // Verify readiness endpoint
        $this->getJson('/api/v1/public/ai/status')
            ->assertOk()
            ->assertJsonStructure([
                'data' => [
                    'ready',
                    'ai_ready',
                    'storefront_ai_enabled',
                    'voice_agent_enabled',
                    'support_ai_enabled',
                    'admin_ai_enabled',
                ],
            ]);

        // Public Storefront Support AI & Voice Agent
        $this->postJson("/api/v1/public/stores/{$slug}/support/ai", [
            'message' => 'How do I return a damaged item?',
        ])->assertOk()->assertJsonStructure(['data' => ['reply']]);

        $voiceRes = $this->postJson("/api/v1/public/stores/{$slug}/voice-agent", [
            'transcript' => 'find basmati rice',
        ])->assertOk();
        $this->assertIsArray($voiceRes->json('data.actions'));

        // Tenant creates ticket & runs Support AI Assist
        $tktRes = $this->postJson('/api/v1/support/tickets', [
            'category' => 'platform_bug',
            'subject' => 'Need barcode guidance',
            'description' => 'Scanner slow on USB HID.',
        ])->assertCreated();
        $tktId = (string) $tktRes->json('data.id');

        $this->postJson('/api/v1/support/ai-assist', [
            'ticket_id' => $tktId,
            'mode' => 'triage',
        ])->assertOk()->assertJsonStructure(['data' => ['suggestion']]);

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();

        // Super Admin Support AI Assist & Platform Admin AI Chat
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/support/ai-assist', [
            'ticket_id' => $tktId,
            'mode' => 'root_cause',
        ])->assertOk()->assertJsonStructure(['data' => ['suggestion']]);

        $this->postJson('/api/v1/platform/ai/chat', [
            'message' => 'How many tenants are active right now?',
        ])->assertOk()->assertJsonStructure(['data' => ['reply', 'quick_links']]);
    }
}
