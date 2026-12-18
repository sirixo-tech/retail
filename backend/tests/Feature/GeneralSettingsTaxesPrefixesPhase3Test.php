<?php

namespace Tests\Feature;

use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class GeneralSettingsTaxesPrefixesPhase3Test extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Dev Sharma',
            'email' => 'owner@sharma.store',
            'password' => 'first-pass-1',
            'business_name' => 'Sharma Mart',
            'slug' => 'sharma',
            'kind' => 'single_store',
            'plan_code' => 'starter',
        ])->assertCreated();

        $this->storeId = (string) Store::query()->value('id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@sharma.store',
            'password' => 'first-pass-1',
            'slug' => 'sharma',
        ])->assertOk();
        $this->changeRequiredPassword();
    }

    public function test_business_details_gst_statutory_and_theme_sync_to_db_without_overwriting_prefixes(): void
    {
        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'order_prefix' => 'SHM',
            'tenant_settings' => [
                'tradeName' => 'Sharma Supermart',
                'businessName' => 'Sharma Retail Pvt Ltd',
                'supportEmail' => 'care@sharma.store',
                'supportPhone' => '+919876543210',
                'registeredAddress' => '12 MG Road, Bengaluru',
                'stateCode' => '29 - Karnataka',
                'gstin' => '29AABCS1234F1Z5',
                'pan' => 'AABCS1234F',
                'fssai' => '11223344556677',
                'cin' => 'U52100KA2026PTC000001',
                'drugLicense' => 'DL-20B-999',
                'defaultGstPercent' => '18',
                'taxCalculationMethod' => 'Exclusive',
                'isCompositionDealer' => false,
                'reverseChargeDefault' => true,
                'roundToRupee' => true,
                'posBillPrefix' => 'POSX-',
                'onlineOrderPrefix' => 'WEBX-',
                'creditNotePrefix' => 'CRN-',
                'purchaseOrderPrefix' => 'PRX-',
                'themeMode' => 'dark',
                'themeAccent' => 'violet',
            ],
        ])->assertOk();

        $store = Store::query()->findOrFail($this->storeId);
        $this->assertSame('Sharma Supermart', $store->name);
        $this->assertSame('29AABCS1234F1Z5', $store->gstin);
        $this->assertSame('29', $store->state_code);
        $this->assertSame('11223344556677', $store->fssai_number);
        $this->assertSame('AABCS1234F', $store->pan_number);
        $this->assertSame(1800, (int) $store->default_gst_bps);
        $this->assertSame('exclusive', $store->gst_pricing_mode);
        $this->assertTrue((bool) $store->reverse_charge_default);
        $this->assertSame('WEBX-', $store->settings['tenant']['onlineOrderPrefix'] ?? null);

        $tenantJson = json_decode((string) DB::table('tenants')->where('id', $store->tenant_id)->value('settings'), true);
        $this->assertSame('dark', $tenantJson['theme']['mode'] ?? null);
        $this->assertSame('violet', $tenantJson['theme']['accent'] ?? null);

        // Verify distinct POS and Online order prefixes take effect
        $gen = app(OrderNumberGenerator::class);
        $posNum = $gen->next($store, 'pos');
        $webNum = $gen->next($store, 'online');
        $this->assertStringStartsWith('POSX-', $posNum);
        $this->assertStringStartsWith('WEBX-', $webNum);
    }
}
