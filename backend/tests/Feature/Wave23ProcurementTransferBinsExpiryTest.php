<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class Wave23ProcurementTransferBinsExpiryTest extends TestCase
{
    use RefreshDatabase;

    /**
     * @return array{
     *     tenant: Tenant,
     *     store: Store,
     *     warehouse: Store,
     *     owner: User,
     *     session: array<string, string>,
     *     priceListId: string
     * }
     */
    private function bootWorkspace(string $slug): array
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'organization',
            'business_name' => 'Wave23 '.strtoupper($slug),
            'owner_name' => 'Owner '.strtoupper($slug),
            'slug' => $slug,
            'email' => "owner@{$slug}.test",
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);

        $store = Store::withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();
        $store->update([
            'name' => 'Flagship Retail Branch',
            'city' => 'Bengaluru',
            'address_line' => '100 MG Road',
            'pincode' => '560001',
            'lat' => 12.9716,
            'lng' => 77.5946,
        ]);

        $warehouse = Store::withoutTenancy()->create([
            'tenant_id' => (string) $tenant->id,
            'name' => 'Central Fulfillment Hub',
            'code' => 'WH-MAIN',
            'public_slug' => $slug.'-wh',
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'status' => 'active',
            'is_default' => false,
            'address_line' => '42 Peenya Industrial Area',
            'city' => 'Bengaluru',
            'pincode' => '560058',
            'lat' => 13.0285,
            'lng' => 77.5197,
        ]);

        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->update(['must_change_password' => false]);

        $priceListId = (string) DB::table('price_lists')
            ->where('tenant_id', (string) $tenant->id)
            ->orderByDesc('is_default')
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

        return [
            'tenant' => $tenant,
            'store' => $store->fresh(),
            'warehouse' => $warehouse->fresh(),
            'owner' => $owner->fresh(),
            'priceListId' => $priceListId,
            'session' => [
                'tenant_id' => (string) $tenant->id,
                'active_store_id' => (string) $warehouse->id,
            ],
        ];
    }

    private function createItem(
        string $tenantId,
        string $storeId,
        string $priceListId,
        string $sku,
        string $name,
        int $costPaise = 10000,
        float $openingQty = 0.0,
    ): StoreItem {
        $item = StoreItem::withoutGlobalScopes()->create([
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'cost_paise' => $costPaise,
            'gst_bps' => 500,
            'track_stock' => true,
            'online_visible' => true,
            'is_available' => true,
            'status' => 'active',
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'store_item_id' => $item->id,
            'price_list_id' => $priceListId,
            'selling_price_paise' => $costPaise + 3000,
            'mrp_paise' => $costPaise + 4000,
            'starts_at' => now()->subMinute(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($openingQty > 0) {
            app(PostStock::class)->post($item, $openingQty, 'opening', $costPaise);
        } else {
            DB::table('stock_balances')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'store_id' => $storeId,
                'store_item_id' => $item->id,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $item;
    }

    public function test_1_po_lifecycle_partial_grn_supplier_direction_sse_dashboard_badges_and_delivered_lines(): void
    {
        $ws = $this->bootWorkspace('w23-proc');
        $tenantId = (string) $ws['tenant']->id;
        $whId = (string) $ws['warehouse']->id;

        $item = $this->createItem($tenantId, $whId, $ws['priceListId'], 'SKU-ALMOND-1KG', 'California Almonds 1kg', 50000, 0.0);

        // Create supplier with portal login & bank details
        $supplierEmail = 'vendor@w23-proc.test';
        $supplierPass = 'SupplierPass#99';
        $supRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson('/api/v1/suppliers', [
                'name' => 'Apex Dryfruits Supply',
                'phone' => '9876543210',
                'email' => $supplierEmail,
                'login_password' => $supplierPass,
                'bank_account_holder' => 'Apex Dryfruits Supply',
                'bank_name' => 'HDFC Bank',
                'bank_account_number' => '50100999888777',
                'bank_ifsc' => 'HDFC0001234',
            ])->assertCreated();
        $supplierId = (string) $supRes->json('data.id');
        $supplierUserId = (string) DB::table('suppliers')->where('id', $supplierId)->value('user_id');
        $supplierUser = User::query()->findOrFail($supplierUserId);
        $supplierSession = ['tenant_id' => $tenantId, 'active_store_id' => $whId];

        // A. RFQ creation & send dispatches in-app notification + SSE quotation.updated to supplier
        $cursorBeforeRfq = RealtimeBroker::latestSeq($tenantId);
        $rfqRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson('/api/v1/procurement/rfqs', [
                'store_id' => $whId,
                'title' => 'Monthly Dryfruits RFQ',
                'supplier_ids' => [$supplierId],
                'send_now' => true,
                'lines' => [
                    ['store_item_id' => (string) $item->id, 'item_name' => 'California Almonds 1kg', 'qty' => 10, 'estimated_unit_cost_paise' => 50000],
                ],
            ])->assertCreated();
        $rfqId = (string) $rfqRes->json('data.id');

        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'supplier')
                ->where('recipient_supplier_id', $supplierId)
                ->where('event_key', 'rfq.sent')
                ->where('action_url', '/suppliers/quotations')
                ->exists(),
            'RFQ creation must dispatch an in-app notification to every invited supplier.'
        );
        $supRfqEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeRfq, audience: 'supplier', supplierId: $supplierId);
        $this->assertContains('quotation.updated', array_column($supRfqEvents, 'topic'));

        // Explicit re-send RFQ also emits notification & SSE
        $cursorBeforeResend = RealtimeBroker::latestSeq($tenantId);
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/procurement/rfqs/{$rfqId}/send")
            ->assertOk();
        $supResendEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeResend, audience: 'supplier', supplierId: $supplierId);
        $this->assertContains('quotation.updated', array_column($supResendEvents, 'topic'));

        // B. Create PO -> Supplier notified + SSE po.updated to both staff & supplier
        $cursorBeforePo = RealtimeBroker::latestSeq($tenantId);
        $poRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson('/api/v1/purchases', [
                'store_id' => $whId,
                'supplier_id' => $supplierId,
                'status' => 'quotation_requested',
                'lines' => [
                    ['store_item_id' => (string) $item->id, 'qty' => 10, 'cost_paise' => 50000],
                ],
            ])->assertCreated();
        $poId = (string) ($poRes->json('data.id') ?? $poRes->json('data.purchase_order.id'));

        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'supplier')
                ->where('recipient_supplier_id', $supplierId)
                ->where('category', 'purchase')
                ->where('event_key', 'po.po_created')
                ->where('action_url', "/suppliers/orders/{$poId}")
                ->exists()
        );
        $staffPoEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforePo, audience: 'staff', storeId: $whId);
        $supPoEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforePo, audience: 'supplier', supplierId: $supplierId);
        $this->assertContains('po.updated', array_column($staffPoEvents, 'topic'));
        $this->assertContains('po.updated', array_column($supPoEvents, 'topic'));

        // C. Supplier submits quotation -> Staff notified, Retailer rejects -> Supplier notified + quotation.updated SSE
        $q1Res = $this->actingAs($supplierUser)->withSession($supplierSession)
            ->postJson('/api/v1/supplier-workspace/quotations', [
                'purchase_order_id' => $poId,
                'lines' => [
                    ['store_item_id' => (string) $item->id, 'item_name' => 'California Almonds 1kg', 'qty' => 10, 'unit_cost_paise' => 52000],
                ],
            ])->assertCreated();
        $q1Id = (string) $q1Res->json('data.id');

        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'staff')
                ->where('category', 'purchase')
                ->where('event_key', 'po.quotation_sent')
                ->where('action_url', "/purchases/{$poId}")
                ->exists()
        );

        $cursorBeforeReject = RealtimeBroker::latestSeq($tenantId);
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/supplier-workspace/quotations/{$q1Id}/reject", [
                'note' => 'Rate too high, please revise to Rs 490.',
            ])->assertOk();

        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'supplier')
                ->where('recipient_supplier_id', $supplierId)
                ->where('event_key', 'quotation.rejected')
                ->exists()
        );
        $supRejectEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeReject, audience: 'supplier', supplierId: $supplierId);
        $this->assertContains('quotation.updated', array_column($supRejectEvents, 'topic'));

        // D. Revised quotation -> accepted -> confirmed -> delivery date -> delivered
        $q2Res = $this->actingAs($supplierUser)->withSession($supplierSession)
            ->postJson('/api/v1/supplier-workspace/quotations', [
                'purchase_order_id' => $poId,
                'lines' => [
                    ['store_item_id' => (string) $item->id, 'item_name' => 'California Almonds 1kg', 'qty' => 10, 'unit_cost_paise' => 49000],
                ],
            ])->assertCreated();
        $q2Id = (string) $q2Res->json('data.id');

        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/supplier-workspace/quotations/{$q2Id}/accept")
            ->assertOk();

        $this->actingAs($supplierUser)->withSession($supplierSession)
            ->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", ['stage' => 'order_confirmed'])
            ->assertOk();

        $this->actingAs($supplierUser)->withSession($supplierSession)
            ->postJson("/api/v1/supplier-workspace/orders/{$poId}/delivery-date", [
                'delivery_date' => now()->addDays(2)->toDateString(),
            ])->assertOk();

        $this->actingAs($supplierUser)->withSession($supplierSession)
            ->postJson("/api/v1/supplier-workspace/orders/{$poId}/stage", ['stage' => 'delivered'])
            ->assertOk();

        // E. Partial GRN (4 of 10 units) -> DIRECTION BUG FIX: SUPPLIER (NOT staff) must receive po.partially_received!
        $cursorBeforePartial = RealtimeBroker::latestSeq($tenantId);
        $grn1Res = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
                'client_uuid' => (string) Str::uuid7(),
                'lines' => [
                    [
                        'store_item_id' => (string) $item->id,
                        'received_qty' => 4,
                        'batch_number' => 'ALM-B01',
                        'expiry_date' => now()->addDays(120)->toDateString(),
                    ],
                ],
            ])->assertCreated();
        $grn1Id = (string) $grn1Res->json('data.id');

        $this->assertSame('partially_received', DB::table('purchase_orders')->where('id', $poId)->value('lifecycle_stage'));
        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'supplier')
                ->where('recipient_supplier_id', $supplierId)
                ->where('category', 'purchase')
                ->where('event_key', 'po.partially_received')
                ->where('action_url', "/suppliers/orders/{$poId}")
                ->exists(),
            'Partial GRN must notify the Supplier (not staff)!'
        );
        $this->assertFalse(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'staff')
                ->where('event_key', 'po.partially_received')
                ->exists(),
            'Partial GRN must NOT misroute notification to staff.'
        );
        $supPartialEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforePartial, audience: 'supplier', supplierId: $supplierId);
        $staffPartialEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforePartial, audience: 'staff', storeId: $whId);
        $this->assertContains('po.updated', array_column($supPartialEvents, 'topic'));
        $this->assertContains('po.updated', array_column($staffPartialEvents, 'topic'));

        // F. Supplier Dashboard KPI badge counts match exact DB state
        $expectedUnread = (int) DB::table('in_app_notifications')
            ->where('tenant_id', $tenantId)
            ->where('audience', 'supplier')
            ->where('recipient_supplier_id', $supplierId)
            ->whereNull('read_at')
            ->count();
        $dashRes = $this->actingAs($supplierUser)->withSession($supplierSession)
            ->getJson('/api/v1/supplier-workspace/dashboard')
            ->assertOk();
        $this->assertSame(1, (int) $dashRes->json('data.kpis.pending_action_count'));
        $this->assertSame(0, (int) $dashRes->json('data.kpis.quotations_pending'));
        $this->assertSame($expectedUnread, (int) $dashRes->json('data.kpis.unread_notifications_count'));
        $this->assertGreaterThanOrEqual(4, $expectedUnread);

        // G. Post remaining 6 units GRN -> payment_clearance
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/purchases/{$poId}/goods-receipts", [
                'client_uuid' => (string) Str::uuid7(),
                'lines' => [
                    [
                        'store_item_id' => (string) $item->id,
                        'received_qty' => 6,
                        'batch_number' => 'ALM-B02',
                        'expiry_date' => now()->addDays(150)->toDateString(),
                    ],
                ],
            ])->assertCreated();

        // H. Record PO payment -> Supplier receives po.payment_recorded + po.updated SSE
        $cursorBeforePay = RealtimeBroker::latestSeq($tenantId);
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/purchases/{$poId}/payment", [
                'amount_paise' => 100000,
                'payment_method' => 'bank_transfer',
                'note' => 'First tranche NEFT',
            ])->assertOk();
        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'supplier')
                ->where('recipient_supplier_id', $supplierId)
                ->where('event_key', 'po.payment_recorded')
                ->where('action_url', '/suppliers/orders')
                ->exists()
        );
        $supPayEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforePay, audience: 'supplier', supplierId: $supplierId);
        $this->assertContains('po.updated', array_column($supPayEvents, 'topic'));

        // I. Delivered lines endpoint + exact claimable math excluding rejected claims
        $dl1 = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->getJson("/api/v1/purchases/{$poId}/delivered-lines")
            ->assertOk();
        $dl1->assertJsonPath('data.purchase_order.id', $poId);
        $dl1->assertJsonPath('data.purchase_order.supplier_id', $supplierId);
        $this->assertCount(2, $dl1->json('data.goods_receipts'));
        $this->assertCount(2, $dl1->json('data.lines'));
        $this->assertSame('ALM-B01', $dl1->json('data.lines.0.batch_number'));
        $this->assertNotEmpty($dl1->json('data.lines.0.batch_id'));
        $this->assertEqualsWithDelta(4.0, (float) $dl1->json('data.lines.0.received_qty'), 0.001);
        $this->assertEqualsWithDelta(0.0, (float) $dl1->json('data.lines.0.already_claimed_qty'), 0.001);
        $this->assertEqualsWithDelta(4.0, (float) $dl1->json('data.lines.0.claimable_qty'), 0.001);

        // Create active damage claim for 3 units on GRN-1 -> Supplier notified (category='damage') + damage.updated SSE
        $cursorBeforeClaim = RealtimeBroker::latestSeq($tenantId);
        $claim1 = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson('/api/v1/procurement/return-replacements', [
                'store_id' => $whId,
                'supplier_id' => $supplierId,
                'store_item_id' => (string) $item->id,
                'purchase_order_id' => $poId,
                'goods_receipt_id' => $grn1Id,
                'request_type' => 'replacement',
                'qty' => 3,
                'unit_cost_paise' => 49000,
                'reason' => 'Torn vacuum pouches in carton 1',
                'segregate_from_sellable' => true,
            ])->assertCreated();
        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'supplier')
                ->where('recipient_supplier_id', $supplierId)
                ->where('category', 'damage')
                ->where('action_url', '/suppliers/orders')
                ->exists()
        );
        $supDmgEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeClaim, audience: 'supplier', supplierId: $supplierId);
        $staffDmgEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeClaim, audience: 'staff', storeId: $whId);
        $this->assertContains('damage.updated', array_column($supDmgEvents, 'topic'));
        $this->assertContains('damage.updated', array_column($staffDmgEvents, 'topic'));

        // Create a second claim for 1 unit and have supplier reject it -> Staff notified (category='damage', /inventory/damages), and rejected claim must NOT reduce claimable_qty!
        $claim2 = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson('/api/v1/procurement/return-replacements', [
                'store_id' => $whId,
                'supplier_id' => $supplierId,
                'store_item_id' => (string) $item->id,
                'purchase_order_id' => $poId,
                'goods_receipt_id' => $grn1Id,
                'request_type' => 'return',
                'qty' => 1,
                'unit_cost_paise' => 49000,
                'reason' => 'Minor box dent',
                'segregate_from_sellable' => true,
            ])->assertCreated();
        $claim2Id = (string) $claim2->json('data.id');

        $cursorBeforeClaimStatus = RealtimeBroker::latestSeq($tenantId);
        $this->actingAs($supplierUser)->withSession($supplierSession)
            ->postJson("/api/v1/procurement/return-replacements/{$claim2Id}/status", [
                'status' => 'rejected',
                'note' => 'Outer carton dent does not affect sealed product.',
            ])->assertOk();
        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('audience', 'staff')
                ->where('category', 'damage')
                ->where('action_url', '/inventory/damages')
                ->exists()
        );
        $staffDmgStatusEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeClaimStatus, audience: 'staff', storeId: $whId);
        $this->assertContains('damage.updated', array_column($staffDmgStatusEvents, 'topic'));

        // Re-check deliveredLines math: GRN-1 received=4, non-rejected claimed=3, claimable=1 (rejected 1-unit claim excluded!)
        $dl2 = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->getJson("/api/v1/purchases/{$poId}/delivered-lines")
            ->assertOk();
        $this->assertEqualsWithDelta(4.0, (float) $dl2->json('data.lines.0.received_qty'), 0.001);
        $this->assertEqualsWithDelta(3.0, (float) $dl2->json('data.lines.0.already_claimed_qty'), 0.001);
        $this->assertEqualsWithDelta(1.0, (float) $dl2->json('data.lines.0.claimable_qty'), 0.001);
        $this->assertEqualsWithDelta(6.0, (float) $dl2->json('data.lines.1.claimable_qty'), 0.001);
    }

    public function test_2_transfer_notifications_sse_and_auto_created_linked_fleet_trip_with_stops(): void
    {
        $ws = $this->bootWorkspace('w23-trf');
        $tenantId = (string) $ws['tenant']->id;
        $whId = (string) $ws['warehouse']->id;
        $branchId = (string) $ws['store']->id;

        $whItem = $this->createItem($tenantId, $whId, $ws['priceListId'], 'SKU-OIL-5L', 'Cold Pressed Oil 5L', 85000, 30.0);

        // Seed driver profile + fleet vehicle
        $driverUser = User::query()->create([
            'id' => (string) Str::uuid7(),
            'name' => 'Karthik Driver',
            'email' => 'karthik.driver@w23-trf.test',
            'phone_e164' => '+919900112233',
            'password' => Hash::make('DriverPass123!'),
            'kind' => 'staff',
            'status' => 'active',
            'must_change_password' => false,
        ]);
        $driverProfileId = (string) Str::uuid7();
        DB::table('staff_profiles')->insert([
            'id' => $driverProfileId,
            'tenant_id' => $tenantId,
            'user_id' => $driverUser->id,
            'display_name' => 'Karthik Driver',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $vehicleId = (string) Str::uuid7();
        DB::table('fleet_vehicles')->insert([
            'id' => $vehicleId,
            'tenant_id' => $tenantId,
            'home_store_id' => $whId,
            'code' => 'VH-TRK-01',
            'registration_number' => 'KA-01-TR-2026',
            'name' => 'Tata Ace Gold Hub Shuttle',
            'vehicle_type' => 'mini_truck',
            'assigned_driver_id' => $driverProfileId,
            'status' => 'idle',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $cursorBeforeCreate = RealtimeBroker::latestSeq($tenantId);
        $eta = now()->addHours(4)->toIso8601String();
        $trRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/transfer-requests", [
                'to_store_id' => $branchId,
                'fleet_vehicle_id' => $vehicleId,
                'driver_id' => $driverProfileId,
                'create_fleet_trip' => true,
                'expected_eta_at' => $eta,
                'route_name' => 'Peenya → MG Road Express',
                'carrier_name' => 'In-House Fleet',
                'lines' => [
                    ['store_item_id' => (string) $whItem->id, 'requested_qty' => 8],
                ],
            ])->assertCreated();

        $trId = (string) $trRes->json('data.id');
        $tripId = (string) $trRes->json('data.fleet_trip_id');
        $tripNumber = (string) $trRes->json('data.fleet_trip_number');

        $this->assertNotEmpty($tripId, 'create_fleet_trip=true must create and link a fleet_trip_id on stock_transfers.');
        $this->assertStringStartsWith('TRP-', $tripNumber);

        // Verify real fleet_trips row & 2 fleet_trip_stops rows
        $trip = DB::table('fleet_trips')->where('id', $tripId)->first();
        $this->assertNotNull($trip);
        $this->assertSame('branch_replenishment', $trip->trip_kind);
        $this->assertSame('planned', $trip->status);
        $this->assertSame($vehicleId, (string) $trip->vehicle_id);
        $this->assertSame($driverProfileId, (string) $trip->driver_id);

        $stops = DB::table('fleet_trip_stops')->where('trip_id', $tripId)->orderBy('sequence')->get();
        $this->assertCount(2, $stops);
        $this->assertSame(1, (int) $stops[0]->sequence);
        $this->assertSame('hub_pickup', $stops[0]->stop_type);
        $this->assertSame($whId, (string) $stops[0]->store_id);
        $this->assertSame($trId, (string) $stops[0]->stock_transfer_id);

        $this->assertSame(2, (int) $stops[1]->sequence);
        $this->assertSame('branch_transfer', $stops[1]->stop_type);
        $this->assertSame($branchId, (string) $stops[1]->store_id);
        $this->assertSame($trId, (string) $stops[1]->stock_transfer_id);

        // Verify notification & SSE published on creation
        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('category', 'transfer')
                ->where('action_url', "/warehouse/transfers/{$trId}")
                ->exists()
        );
        $createEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeCreate, audience: 'staff');
        $this->assertContains('transfer.updated', array_column($createEvents, 'topic'));

        // Verify listAllTransfers & transferDocument expose fleet_trip_id + fleet_trip_number
        $listRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->getJson('/api/v1/transfers')
            ->assertOk();
        $listed = collect($listRes->json('data'))->firstWhere('id', $trId);
        $this->assertNotNull($listed);
        $this->assertSame($tripId, $listed['fleet_trip_id']);
        $this->assertSame($tripNumber, $listed['fleet_trip_number']);

        $docRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->getJson("/api/v1/transfers/{$trId}/document")
            ->assertOk();
        $docRes->assertJsonPath('data.fleet_trip_id', $tripId);
        $docRes->assertJsonPath('data.fleet_trip_number', $tripNumber);
        $docRes->assertJsonPath('data.transfer.fleet_trip_id', $tripId);

        // Advance approved -> picking -> in_transit and verify linked trip transitions to in_transit + notifications/SSE
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/transfers/{$trId}/stage", ['stage' => 'approved'])
            ->assertOk();
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/transfers/{$trId}/stage", ['stage' => 'picking'])
            ->assertOk();

        $cursorBeforeDispatch = RealtimeBroker::latestSeq($tenantId);
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/transfers/{$trId}/stage", ['stage' => 'in_transit'])
            ->assertOk();

        $this->assertSame('in_transit', DB::table('fleet_trips')->where('id', $tripId)->value('status'));
        $dispatchEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeDispatch, audience: 'staff');
        $this->assertContains('transfer.updated', array_column($dispatchEvents, 'topic'));
        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('category', 'transfer')
                ->where('event_key', 'transfer.in_transit')
                ->where('action_url', "/warehouse/transfers/{$trId}")
                ->exists()
        );

        // Receive transfer at destination -> notification + SSE + linked fleet trip completes!
        $trLineId = (string) DB::table('stock_transfer_lines')->where('transfer_id', $trId)->value('id');
        $cursorBeforeReceive = RealtimeBroker::latestSeq($tenantId);
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$branchId}/transfers/{$trId}/receive", [
                'client_uuid' => (string) Str::uuid7(),
                'lines' => [['line_id' => $trLineId, 'received_qty' => 8]],
            ])->assertOk();

        $this->assertSame('completed', DB::table('fleet_trips')->where('id', $tripId)->value('status'));
        $recvEvents = RealtimeBroker::eventsSince($tenantId, $cursorBeforeReceive, audience: 'staff');
        $this->assertContains('transfer.updated', array_column($recvEvents, 'topic'));
        $this->assertTrue(
            DB::table('in_app_notifications')
                ->where('tenant_id', $tenantId)
                ->where('category', 'transfer')
                ->where('event_key', 'transfer.received')
                ->where('action_url', "/warehouse/transfers/{$trId}")
                ->exists()
        );
    }

    public function test_3_bins_capacity_unbinned_queue_update_delete_guard_and_atomic_transfer(): void
    {
        $ws = $this->bootWorkspace('w23-bins');
        $tenantId = (string) $ws['tenant']->id;
        $whId = (string) $ws['warehouse']->id;

        $item1 = $this->createItem($tenantId, $whId, $ws['priceListId'], 'SKU-FLOUR-5KG', 'Chakki Atta 5kg', 22000, 20.0);
        $item2 = $this->createItem($tenantId, $whId, $ws['priceListId'], 'SKU-DAL-1KG', 'Toor Dal 1kg', 14000, 10.0);

        // Create two bins with explicit max_capacity_units
        $binARes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/bins", [
                'zone' => 'Zone A',
                'aisle' => 'A1',
                'rack' => 'R1',
                'shelf' => 'S1',
                'bin_code' => 'A1-R1-S1',
                'max_capacity_units' => 25,
            ])->assertCreated();
        $binAId = (string) $binARes->json('data.id');
        $this->assertSame(25, (int) $binARes->json('data.max_capacity_units'));

        $binBRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/bins", [
                'zone' => 'Zone B',
                'aisle' => 'B1',
                'rack' => 'R2',
                'bin_code' => 'B1-R2-S1',
                'max_capacity_units' => 10,
            ])->assertCreated();
        $binBId = (string) $binBRes->json('data.id');

        // GET /bins returns existing data array with max_capacity_units AND unbinned_items sorted by unbinned_qty DESC
        $binsRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->getJson("/api/v1/stores/{$whId}/bins")
            ->assertOk();
        $this->assertIsArray($binsRes->json('data'));
        $this->assertCount(2, $binsRes->json('data'));
        $binAData = collect($binsRes->json('data'))->firstWhere('id', $binAId);
        $this->assertSame(25, (int) $binAData['max_capacity_units']);

        $unbinned = $binsRes->json('unbinned_items');
        $this->assertCount(2, $unbinned);
        $this->assertSame((string) $item1->id, $unbinned[0]['store_item_id']);
        $this->assertEqualsWithDelta(20.0, (float) $unbinned[0]['unbinned_qty'], 0.001);
        $this->assertSame((string) $item2->id, $unbinned[1]['store_item_id']);
        $this->assertEqualsWithDelta(10.0, (float) $unbinned[1]['unbinned_qty'], 0.001);

        // Put away 12 units of Item 1 into Bin A -> unbinned_qty drops from 20 to 8
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/putaways", [
                'client_uuid' => (string) Str::uuid7(),
                'bin_id' => $binAId,
                'store_item_id' => (string) $item1->id,
                'qty' => 12,
            ])->assertCreated();

        $binsAfterPw = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->getJson("/api/v1/stores/{$whId}/bins")
            ->assertOk();
        $unbinnedAfter = collect($binsAfterPw->json('unbinned_items'))->keyBy('store_item_id');
        $this->assertEqualsWithDelta(8.0, (float) $unbinnedAfter[(string) $item1->id]['unbinned_qty'], 0.001);

        // Update Bin A metadata & capacity; verify duplicate bin_code guard
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->putJson("/api/v1/stores/{$whId}/bins/{$binAId}", [
                'zone' => 'Zone A Prime',
                'rack' => 'R10',
                'bin_code' => 'A1-R10-S1',
                'max_capacity_units' => 30,
            ])->assertOk()
            ->assertJsonPath('data.bin_code', 'A1-R10-S1')
            ->assertJsonPath('data.max_capacity_units', 30);

        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->putJson("/api/v1/stores/{$whId}/bins/{$binAId}", [
                'bin_code' => 'B1-R2-S1',
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.duplicate_bin');

        // Delete Bin A while non-empty -> MUST fail with 422 exact message!
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->deleteJson("/api/v1/stores/{$whId}/bins/{$binAId}")
            ->assertStatus(422)
            ->assertJsonPath('error.message', 'Move or clear units out of this bin before deleting.');

        // Transfer 12 units into Bin B (capacity 10) -> blocked by capacity guard (422)
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/bins/transfer", [
                'from_bin_id' => $binAId,
                'to_bin_id' => $binBId,
                'store_item_id' => (string) $item1->id,
                'qty' => 12,
            ])->assertStatus(422)
            ->assertJsonPath('error.code', 'bin.capacity_exceeded');

        // Transfer 8 units from Bin A -> Bin B succeeds atomically
        $tr1 = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/bins/transfer", [
                'from_bin_id' => $binAId,
                'to_bin_id' => $binBId,
                'store_item_id' => (string) $item1->id,
                'qty' => 8,
                'notes' => 'Re-slot fast mover',
            ])->assertOk();
        $this->assertEqualsWithDelta(4.0, (float) $tr1->json('data.from_bin_qty'), 0.001);
        $this->assertEqualsWithDelta(8.0, (float) $tr1->json('data.to_bin_qty'), 0.001);

        // Increase Bin B capacity to 15 and move remaining 4 units out of Bin A
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->putJson("/api/v1/stores/{$whId}/bins/{$binBId}", ['max_capacity_units' => 15])
            ->assertOk();

        $tr2 = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/stores/{$whId}/bins/transfer", [
                'from_bin_id' => $binAId,
                'to_bin_id' => $binBId,
                'store_item_id' => (string) $item1->id,
                'qty' => 4,
            ])->assertOk();
        $this->assertEqualsWithDelta(0.0, (float) $tr2->json('data.from_bin_qty'), 0.001);
        $this->assertEqualsWithDelta(12.0, (float) $tr2->json('data.to_bin_qty'), 0.001);

        // Now Bin A is empty -> DELETE succeeds cleanly!
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->deleteJson("/api/v1/stores/{$whId}/bins/{$binAId}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);
        $this->assertFalse(DB::table('warehouse_bins')->where('id', $binAId)->exists());
    }

    public function test_4_batch_update_and_unrecall_with_mandatory_reason_and_audit_log(): void
    {
        $ws = $this->bootWorkspace('w23-batch');
        $tenantId = (string) $ws['tenant']->id;
        $whId = (string) $ws['warehouse']->id;

        $item = $this->createItem($tenantId, $whId, $ws['priceListId'], 'SKU-YOGURT', 'Greek Yogurt 400g', 9000, 0.0);

        // Create active batch via API (adds 10 units to stock_balances as well)
        $mfg = now()->subDays(5)->toDateString();
        $exp = now()->addDays(45)->toDateString();
        $createRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/inventory/items/{$item->id}/batches", [
                'batch_number' => 'YOG-001',
                'manufacturing_date' => $mfg,
                'expiry_date' => $exp,
                'qty' => 10,
                'cost_paise' => 9000,
            ])->assertCreated();
        $batchId = (string) $createRes->json('data.id');
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // PATCH updateBatch modifies batch_number, dates, unit_cost_paise and logs audit
        $newExp = now()->addDays(60)->toDateString();
        $patchRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->patchJson("/api/v1/inventory/batches/{$batchId}", [
                'batch_number' => 'YOG-001-REV',
                'manufacturing_date' => $mfg,
                'expiry_date' => $newExp,
                'unit_cost_paise' => 9500,
            ])->assertOk();
        $patchRes->assertJsonPath('data.batch_number', 'YOG-001-REV');
        $patchRes->assertJsonPath('data.expiry_date', $newExp);
        $patchRes->assertJsonPath('data.cost_paise', 9500);
        $patchRes->assertJsonPath('data.unit_cost_paise', 9500);

        $this->assertTrue(
            DB::table('audit_logs')
                ->where('tenant_id', $tenantId)
                ->where('action', 'inventory.batch_updated')
                ->where('subject_id', $batchId)
                ->exists(),
            'Updating a batch must record an audit log entry.'
        );

        // Recall batch -> status becomes recalled, qty_remaining = 0, on_hand deducted to 0
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/inventory/batches/{$batchId}/recall", [
                'reason' => 'Cold chain sensor alert pending QA lab check',
            ])->assertOk();
        $this->assertSame('recalled', DB::table('stock_batches')->where('id', $batchId)->value('status'));
        $this->assertEqualsWithDelta(0.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        // Unrecall with short/missing reason -> 422
        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/inventory/batches/{$batchId}/unrecall", [
                'reason' => 'ok',
            ])->assertStatus(422);

        // Unrecall with valid reason -> restores status='active', qty_remaining=10, on_hand=10, clears recall fields + writes audit log
        $unrecallRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/inventory/batches/{$batchId}/unrecall", [
                'reason' => 'QA microbiological lab test passed; batch cleared for sale.',
            ])->assertOk();
        $unrecallRes->assertJsonPath('data.status', 'active');
        $this->assertEqualsWithDelta(10.0, (float) $unrecallRes->json('data.qty_remaining'), 0.001);
        $this->assertNull($unrecallRes->json('data.recalled_at'));
        $this->assertNull($unrecallRes->json('data.recall_reason'));
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);

        $this->assertTrue(
            DB::table('audit_logs')
                ->where('tenant_id', $tenantId)
                ->where('action', 'inventory.batch_unrecalled')
                ->where('subject_id', $batchId)
                ->exists(),
            'Unrecalling a batch must record an audit log entry.'
        );

        // Unrecall of a past-expiry recalled batch must restore to 'expired' (never 'active') and keep sellable on_hand safe!
        $pastBatchRes = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/inventory/items/{$item->id}/batches", [
                'batch_number' => 'YOG-OLD',
                'manufacturing_date' => now()->subDays(30)->toDateString(),
                'expiry_date' => now()->subDays(2)->toDateString(),
                'qty' => 5,
                'cost_paise' => 9000,
            ])->assertCreated();
        $pastBatchId = (string) $pastBatchRes->json('data.id');

        $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/inventory/batches/{$pastBatchId}/recall", [
                'reason' => 'Quarantine check on old lot',
            ])->assertOk();

        $onHandBeforePastRelease = (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');
        $pastRelease = $this->actingAs($ws['owner'])->withSession($ws['session'])
            ->postJson("/api/v1/inventory/batches/{$pastBatchId}/unrecall", [
                'reason' => 'Released from quarantine for expiry disposal',
            ])->assertOk();
        $pastRelease->assertJsonPath('data.status', 'expired');
        $this->assertEqualsWithDelta($onHandBeforePastRelease, (float) DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand'), 0.001);
    }
}
