<?php

namespace Tests\Feature;

use App\Modules\Inventory\Actions\AddStoreItems;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\BusinessModules;
use App\Support\TenantSettings;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class OnlineCheckoutActivationTest extends TestCase
{
    use RefreshDatabase;

    public function test_freshly_provisioned_tenant_can_complete_online_checkout_without_hidden_ecommerce_flag_block(): void
    {
        $this->seed(DatabaseSeeder::class);

        $tenant = app(CreateTenant::class)->handle([
            'kind' => 'single_store',
            'business_name' => 'Fresh Market',
            'owner_name' => 'Owner',
            'slug' => 'fresh-market',
            'email' => 'owner-fresh@example.test',
            'password' => 'SecretPass123!',
            'plan_code' => 'enterprise',
        ], null);

        // Must be enabled by default right after provisioning — zero manual flag hacks!
        $this->assertTrue(TenantSettings::flag((string) $tenant->id, 'ecommerce_enabled'));

        $store = Store::query()->withoutTenancy()->where('tenant_id', $tenant->id)->firstOrFail();

        $item = app(AddStoreItems::class)->manual($store, [
            'name' => 'Toned Milk 1L',
            'sku' => 'MILK-1L-FRESH',
            'selling_price_paise' => 6500,
            'mrp_paise' => 7000,
            'opening_qty' => 20,
            'gst_bps' => 0,
        ]);

        // 1. Fresh tenant succeeds immediately on online checkout
        $res = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Asha',
            'customer_phone' => '+919800001122',
            'fulfillment' => 'delivery',
            'address_line' => '12 Main Rd',
            'pincode' => '560001',
            'payment_method' => 'cod',
            'lines' => [
                ['store_item_id' => $item['id'], 'qty' => 1],
            ],
        ]);

        $res->assertStatus(201);

        // 2. If legacy ecommerce_enabled was stuck false while online_store.basics.enabled is true, checkout STILL succeeds
        TenantSettings::merge((string) $tenant->id, ['ecommerce_enabled' => false]);
        $storeCfg = is_array($store->settings) ? $store->settings : [];
        $storeCfg['online_store']['basics']['enabled'] = true;
        $store->update(['settings' => $storeCfg]);

        $resEnabled = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Asha',
            'customer_phone' => '+919800001122',
            'fulfillment' => 'delivery',
            'address_line' => '12 Main Rd',
            'pincode' => '560001',
            'payment_method' => 'cod',
            'lines' => [
                ['store_item_id' => $item['id'], 'qty' => 1],
            ],
        ]);

        $resEnabled->assertStatus(201);

        // 3. Turning online_store.basics.enabled = false cleanly blocks checkout with 403
        $storeCfg['online_store']['basics']['enabled'] = false;
        $store->update(['settings' => $storeCfg]);

        $resDisabled = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Asha',
            'customer_phone' => '+919800001122',
            'fulfillment' => 'delivery',
            'address_line' => '12 Main Rd',
            'pincode' => '560001',
            'payment_method' => 'cod',
            'lines' => [
                ['store_item_id' => $item['id'], 'qty' => 1],
            ],
        ]);

        $resDisabled->assertStatus(403)->assertJsonPath('error.code', 'ecommerce.disabled');

        // 4. Re-enabling store toggle + disabling Super Admin online_store module blocks checkout with 403
        $storeCfg['online_store']['basics']['enabled'] = true;
        $store->update(['settings' => $storeCfg]);
        DB::table('tenant_module_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'module_key' => 'online_store',
            'enabled' => false,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        BusinessModules::forgetCache((string) $tenant->id);

        $resModuleOff = $this->postJson("/api/v1/public/stores/{$store->public_slug}/checkout", [
            'customer_name' => 'Asha',
            'customer_phone' => '+919800001122',
            'fulfillment' => 'delivery',
            'address_line' => '12 Main Rd',
            'pincode' => '560001',
            'payment_method' => 'cod',
            'lines' => [
                ['store_item_id' => $item['id'], 'qty' => 1],
            ],
        ]);

        $resModuleOff->assertStatus(403)->assertJsonPath('error.code', 'ecommerce.disabled');
    }
}
