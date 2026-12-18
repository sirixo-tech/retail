<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Phase1KernelTest extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $itemId;

    private string $tenantId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
        $created = $this->postJson('/api/v1/platform/catalog/products', [
            'name' => 'Toor dal 1kg',
            'gtin' => '8901001000018',
            'category_id' => DB::table(DB::getDriverName() === 'pgsql' ? 'catalog.categories' : 'catalog_categories')->where('slug', 'staples')->value('id'),
            'tax_class_id' => DB::table(DB::getDriverName() === 'pgsql' ? 'catalog.tax_classes' : 'catalog_tax_classes')->where('hsn', '1006')->value('id'),
            'reference_mrp_paise' => 10500,
            'description' => 'Split pigeon peas packed for everyday household pantry.',
        ])->assertCreated();
        $this->postJson('/api/v1/platform/catalog/products/'.$created->json('data.id').'/publish')->assertOk();
        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Ananya Shah',
            'email' => 'owner@phase1.store',
            'password' => 'first-pass-1',
            'business_name' => 'Phase One Stores',
            'slug' => 'phase1',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $this->storeId = (string) Store::query()->value('id');
        $this->tenantId = (string) Store::query()->value('tenant_id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@phase1.store',
            'password' => 'first-pass-1',
            'slug' => 'phase1',
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->postJson("/api/v1/stores/{$this->storeId}/items/from-catalog", [
            'margin_bps' => 0,
            'items' => [['master_product_id' => $created->json('data.id'), 'opening_qty' => 5]],
        ])->assertOk();
        $this->itemId = (string) DB::table('store_items')->value('id');
    }

    public function test_existing_items_still_sell(): void
    {
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", ['opening_cash_paise' => 0])->assertCreated();
        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => (string) Str::uuid7(),
            'cash_tender_paise' => 20000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
    }

    public function test_auto_receive_is_rejected_and_receive_posts_transfer_in(): void
    {
        $destId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $destId,
            'tenant_id' => $this->tenantId,
            'name' => 'Warehouse',
            'code' => 'WH1',
            'public_slug' => 'phase1-wh',
            'location_role' => 'warehouse',
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => true,
            'status' => 'active',
            'is_default' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $this->postJson("/api/v1/stores/{$this->storeId}/transfers", [
            'to_store_id' => $destId,
            'store_item_id' => $this->itemId,
            'qty' => 2,
            'auto_receive' => true,
        ])->assertStatus(422)->assertJsonPath('error.code', 'transfer.receipt_required');

        $sent = $this->postJson("/api/v1/stores/{$this->storeId}/transfers", [
            'to_store_id' => $destId,
            'store_item_id' => $this->itemId,
            'qty' => 2,
        ])->assertCreated();
        $transferId = (string) $sent->json('data.id');
        $this->assertSame('in_transit', DB::table('stock_transfers')->where('id', $transferId)->value('status'));
        $destItem = DB::table('store_items')->where('store_id', $destId)->first();
        $this->assertNotNull($destItem);
        $destOnHand = DB::table('stock_balances')->where('store_item_id', $destItem->id)->value('on_hand');
        $this->assertTrue($destOnHand === null || (float) $destOnHand == 0.0);

        $lineId = (string) DB::table('stock_transfer_lines')->where('transfer_id', $transferId)->value('id');
        $uuid = (string) Str::uuid7();
        $this->postJson("/api/v1/stores/{$destId}/transfers/{$transferId}/receive", [
            'client_uuid' => $uuid,
            'lines' => [['line_id' => $lineId, 'received_qty' => 2]],
        ])->assertOk();
        $this->postJson("/api/v1/stores/{$destId}/transfers/{$transferId}/receive", [
            'client_uuid' => $uuid,
            'lines' => [['line_id' => $lineId, 'received_qty' => 2]],
        ])->assertOk();
        $this->assertEqualsWithDelta(2, (float) DB::table('stock_balances')->where('store_item_id', $destItem->id)->value('on_hand'), 0.001);
        $this->assertSame(1, DB::table('stock_ledger_entries')->where('store_item_id', $destItem->id)->where('reason', 'transfer_in')->count());
    }

    public function test_another_tenant_cannot_read_stock(): void
    {
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();
        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Other Owner',
            'email' => 'owner@phase1b.store',
            'password' => 'first-pass-1',
            'business_name' => 'Other Stores',
            'slug' => 'phase1b',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@phase1b.store',
            'password' => 'first-pass-1',
            'slug' => 'phase1b',
        ])->assertOk();
        $this->changeRequiredPassword('first-pass-1', 'second-pass-2');
        $this->getJson("/api/v1/stores/{$this->storeId}/stock")->assertStatus(404);
    }
}
