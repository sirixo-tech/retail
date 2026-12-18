<?php

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class SupplierOnboardingAndBankPaymentTest extends TestCase
{
    use RefreshDatabase;

    private function bootstrapWarehouseTenant(): array
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Rohan Mehta',
            'email' => 'owner@supbank.store',
            'password' => 'first-pass-1',
            'business_name' => 'SupBank Retail',
            'slug' => 'supbank',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenant->json('data.id');
        $store = Store::query()->where('tenant_id', $tenantId)->firstOrFail();
        DB::table('stores')->where('id', $store->id)->update(['location_role' => 'warehouse']);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@supbank.store',
            'password' => 'first-pass-1',
            'slug' => 'supbank',
        ])->assertOk();
        $this->changeRequiredPassword();

        $item = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'sku' => 'SUP-ITEM-01',
            'name_override' => 'Organic Toor Dal 1kg',
            'selling_price_paise' => 18000,
            'cost_paise' => 12000,
            'track_stock' => true,
        ]);

        return [$tenantId, $store->id, $item->id];
    }

    public function test_supplier_onboarding_360_profile_grn_payable_and_real_bank_payout(): void
    {
        [$tenantId, $warehouseId, $itemId] = $this->bootstrapWarehouseTenant();

        // 1. Onboard supplier with full industry-standard details + bank account
        $supRes = $this->postJson('/api/v1/suppliers', [
            'name' => 'Sahyadri Agro Mills',
            'legal_name' => 'Sahyadri Agro Mills Pvt Ltd',
            'trade_name' => 'Sahyadri Agro',
            'category' => 'Staples & Pulses',
            'supplier_type' => 'manufacturer',
            'onboarding_status' => 'approved',
            'tax_registration_type' => 'regular',
            'gstin' => '29AABCS1429B1ZB',
            'pan' => 'AABCS1429B',
            'msme_number' => 'UDYAM-KA-01-0012345',
            'contact_name' => 'Prakash Kulkarni',
            'contact_designation' => 'Sales Director',
            'phone' => '+919845012345',
            'whatsapp_number' => '+919845012345',
            'email' => 'orders@sahyadriagro.in',
            'accounts_email' => 'accounts@sahyadriagro.in',
            'address_line1' => 'Plot 14, APMC Yard',
            'city' => 'Bengaluru',
            'state' => 'Karnataka',
            'postal_code' => '560022',
            'payment_terms' => 'Net 15',
            'lead_time_days' => 3,
            'min_order_paise' => 500000,
            'preferred_notify_channel' => 'both',
            'bank_account_holder' => 'Sahyadri Agro Mills Pvt Ltd',
            'bank_name' => 'HDFC Bank',
            'bank_branch' => 'Yeshwanthpur',
            'bank_account_number' => '50200012345678',
            'bank_ifsc' => 'HDFC0000123',
            'bank_account_type' => 'current',
            'upi_id' => 'sahyadri@hdfcbank',
        ])->assertCreated();

        $supplierId = (string) $supRes->json('data.id');
        $this->assertNotEmpty($supRes->json('data.supplier_code'));
        $this->assertSame('HDFC0000123', $supRes->json('data.bank_ifsc'));
        $this->assertArrayNotHasKey('credit_limit_paise', $supRes->json('data'));

        // 2. Map product to supplier
        $this->postJson("/api/v1/suppliers/{$supplierId}/products", [
            'store_item_id' => $itemId,
            'supplier_sku' => 'SAH-TD-1KG',
            'purchase_price_paise' => 10000,
            'lead_time_days' => 3,
            'moq' => 10,
            'is_preferred' => true,
        ])->assertCreated();

        // 3. Create PO (status = sent) -> MUST have zero due_paise and zero stock until GRN
        $poRes = $this->postJson('/api/v1/purchases', [
            'store_id' => $warehouseId,
            'supplier_id' => $supplierId,
            'status' => 'sent',
            'lines' => [
                ['store_item_id' => $itemId, 'qty' => 10, 'cost_paise' => 10000],
            ],
        ])->assertCreated();
        $poId = (string) $poRes->json('data.id');
        $this->assertSame(100000, (int) $poRes->json('data.total_paise'));
        $this->assertSame(0, (int) $poRes->json('data.due_paise'));
        $this->assertEqualsWithDelta(0.0, (float) (DB::table('stock_balances')->where('store_item_id', $itemId)->value('on_hand') ?? 0), 0.001);

        // 4. Post GRN: 8 good units + 2 damaged units -> ONLY 8 good units add stock & ₹800 payable
        $grnRes = $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [
                [
                    'store_item_id' => $itemId,
                    'received_qty' => 8,
                    'exception' => 'damaged',
                    'exception_qty' => 2,
                    'batch_number' => 'BATCH-001',
                    'notes' => '2 torn bags',
                ],
            ],
        ])->assertCreated();

        $this->assertSame(80000, (int) $grnRes->json('data.good_total_paise'));
        $this->assertSame(20000, (int) $grnRes->json('data.damaged_total_paise'));
        $this->assertSame(80000, (int) $grnRes->json('data.po_due_paise'));
        $this->assertEqualsWithDelta(8.0, (float) DB::table('stock_balances')->where('store_item_id', $itemId)->value('on_hand'), 0.001);
        $this->assertEqualsWithDelta(2.0, (float) DB::table('stock_condition_buckets')->where('store_item_id', $itemId)->where('condition', 'damaged')->value('qty'), 0.001);

        // 5. Overpayment blocked (NO supplier credit balance allowed)
        $this->postJson("/api/v1/suppliers/{$supplierId}/payments", [
            'amount_paise' => 90000,
            'payment_mode' => 'neft',
            'utr_reference' => 'NEFT999999',
            'purchase_order_id' => $poId,
        ])->assertStatus(422)->assertJsonPath('error.code', 'supplier.overpay');

        // 6. Real bank transfer payout for ₹800 succeeds with UTR & bank snapshot
        $payRes = $this->postJson("/api/v1/suppliers/{$supplierId}/payments", [
            'amount_paise' => 80000,
            'payment_mode' => 'neft',
            'utr_reference' => 'HDFCN202612010001',
            'paid_from_account' => 'Company HDFC Current A/C',
            'purchase_order_id' => $poId,
            'notes' => 'Settled GRN good units',
        ])->assertCreated();

        $this->assertSame(0, (int) $payRes->json('data.due_paise'));
        $this->assertSame('HDFC0000123', $payRes->json('data.bank_snapshot.ifsc'));

        // 7. 360-degree Supplier Detail view reflects all metrics cleanly
        $detail = $this->getJson("/api/v1/suppliers/{$supplierId}")->assertOk();
        $this->assertSame(80000, (int) $detail->json('data.summary.good_received_paise'));
        $this->assertSame(80000, (int) $detail->json('data.summary.paid_paise'));
        $this->assertSame(0, (int) $detail->json('data.summary.payable_due_paise'));
        $this->assertCount(1, $detail->json('data.payments'));
        $this->assertCount(1, $detail->json('data.goods_receipts'));
        $this->assertCount(1, $detail->json('data.products'));
    }

    public function test_bank_transfer_blocked_when_supplier_bank_details_missing(): void
    {
        [$tenantId, $warehouseId, $itemId] = $this->bootstrapWarehouseTenant();

        $supId = (string) $this->postJson('/api/v1/suppliers', [
            'name' => 'No Bank Supplier',
        ])->assertCreated()->json('data.id');

        $poId = (string) $this->postJson('/api/v1/purchases', [
            'store_id' => $warehouseId,
            'supplier_id' => $supId,
            'status' => 'sent',
            'lines' => [['store_item_id' => $itemId, 'qty' => 2, 'cost_paise' => 5000]],
        ])->assertCreated()->json('data.id');

        $this->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [['store_item_id' => $itemId, 'received_qty' => 2]],
        ])->assertCreated();

        $this->postJson("/api/v1/suppliers/{$supId}/payments", [
            'amount_paise' => 10000,
            'payment_mode' => 'neft',
            'utr_reference' => 'NEFT00001',
        ])->assertStatus(422)->assertJsonPath('error.code', 'supplier.bank_details_required');
    }
}
