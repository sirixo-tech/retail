<?php

namespace Tests\Feature;

use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class WarehouseToStoreTransferFlowTest extends TestCase
{
    use RefreshDatabase;

    public function test_six_stage_warehouse_to_store_transfer_with_quotation_document_and_store_cross_check(): void
    {
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $tenant = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Asha Owner',
            'email' => 'owner@whtransfer.store',
            'password' => 'first-pass-1',
            'business_name' => 'WH Transfer Retail',
            'slug' => 'whtransfer',
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $tenant->json('data.id');
        $retailStore = Store::query()->where('tenant_id', $tenantId)->firstOrFail();

        $warehouseId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $warehouseId,
            'tenant_id' => $tenantId,
            'name' => 'Central Distribution Hub',
            'code' => 'CDH-01',
            'public_slug' => 'cdh-01',
            'location_role' => 'warehouse',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@whtransfer.store',
            'password' => 'first-pass-1',
            'slug' => 'whtransfer',
        ])->assertOk();
        $this->changeRequiredPassword();

        // Warehouse item with 50 on_hand & bin putaway
        $whItem = StoreItem::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $warehouseId,
            'sku' => 'TR-RICE-5KG',
            'name_override' => 'Sona Masoori Rice 5kg',
            'selling_price_paise' => 36000,
            'cost_paise' => 28000,
            'track_stock' => true,
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $warehouseId,
            'store_item_id' => $whItem->id,
            'on_hand' => 50,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $bin = $this->postJson("/api/v1/stores/{$warehouseId}/bins", [
            'zone' => 'Z1',
            'aisle' => 'A1',
            'rack' => 'R1',
            'shelf' => 'S1',
            'bin_code' => 'Z1-A1-R1-S1-B1',
        ])->assertCreated();
        $this->postJson("/api/v1/stores/{$warehouseId}/putaways", [
            'client_uuid' => (string) Str::uuid7(),
            'store_item_id' => $whItem->id,
            'bin_id' => $bin->json('data.id'),
            'qty' => 50,
        ])->assertCreated();

        // Stage 1: Store requests 12 units from Warehouse
        $trRes = $this->postJson("/api/v1/stores/{$warehouseId}/transfer-requests", [
            'to_store_id' => $retailStore->id,
            'transfer_type' => 'replenishment',
            'lines' => [
                ['store_item_id' => $whItem->id, 'requested_qty' => 12],
            ],
        ])->assertCreated();
        $trId = (string) $trRes->json('data.id');

        // Warehouse sees Transfer Quotation Document with bin code & valuation
        $doc1 = $this->getJson("/api/v1/transfers/{$trId}/document")->assertOk();
        $this->assertStringStartsWith('TRQ-', (string) $doc1->json('data.document_number'));
        $this->assertSame('Z1-A1-R1-S1-B1', $doc1->json('data.lines.0.bin_locations.0.bin_code'));
        $this->assertSame(336000, (int) $doc1->json('data.totals.total_requested_value_paise'));
        $lineId = (string) $doc1->json('data.lines.0.id');

        // Stage 2: Warehouse approves 10 units
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$trId}/stage", [
            'stage' => 'approved',
            'approved_quantities' => [$lineId => 10],
        ])->assertOk()->assertJsonPath('data.status', 'approved');

        // Stage 3: Warehouse picks stock
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$trId}/stage", [
            'stage' => 'picking',
        ])->assertOk()->assertJsonPath('data.status', 'picking');

        // Stage 4: Warehouse dispatches stock -> Warehouse drops 50 -> 40, Store STILL has 0 stock!
        $this->postJson("/api/v1/stores/{$warehouseId}/transfers/{$trId}/stage", [
            'stage' => 'in_transit',
            'vehicle_number' => 'KA-01-VAN-99',
            'driver_name' => 'Suresh Driver',
            'route_name' => 'Central to Indiranagar',
        ])->assertOk()->assertJsonPath('data.status', 'in_transit');

        $this->assertEqualsWithDelta(40.0, (float) DB::table('stock_balances')->where('store_item_id', $whItem->id)->value('on_hand'), 0.001);
        $storeMirrorBefore = StoreItem::query()->where('store_id', $retailStore->id)->where('sku', 'TR-RICE-5KG')->first();
        $storeOnHandBefore = $storeMirrorBefore ? (float) (DB::table('stock_balances')->where('store_item_id', $storeMirrorBefore->id)->value('on_hand') ?? 0) : 0.0;
        $this->assertEqualsWithDelta(0.0, $storeOnHandBefore, 0.001);

        // Stage 5: Store Owner cross-checks with Transfer Quotation Document & confirms receipt of 10 good units
        $this->postJson("/api/v1/stores/{$retailStore->id}/transfers/{$trId}/receive", [
            'client_uuid' => (string) Str::uuid7(),
            'lines' => [
                ['line_id' => $lineId, 'received_qty' => 10],
            ],
            'variance_notes' => 'All 10 bags verified against TRQ slip',
        ])->assertOk()->assertJsonPath('data.status', 'received');

        // ONLY NOW does Store on_hand become 10!
        $storeMirrorAfter = StoreItem::query()->where('store_id', $retailStore->id)->where('sku', 'TR-RICE-5KG')->firstOrFail();
        $this->assertEqualsWithDelta(10.0, (float) DB::table('stock_balances')->where('store_item_id', $storeMirrorAfter->id)->value('on_hand'), 0.001);

        // Verify tenant-wide GET /api/v1/transfers lists this transfer cleanly
        $list = $this->getJson('/api/v1/transfers')->assertOk();
        $this->assertTrue(collect($list->json('data'))->pluck('id')->contains($trId));
    }
}
