<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class AutoPrintDefaultsTest extends TestCase
{
    use RefreshDatabase;

    private string $storeId = '';

    private string $slug = 'autoprintdefaults';

    private function bootWorkspace(): void
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Aarav Mehta',
            'email' => 'owner@autoprintdefaults.test',
            'password' => 'first-pass-1',
            'business_name' => 'Auto Print Mart',
            'slug' => $this->slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $store = Store::query()->where('public_slug', $this->slug)->firstOrFail();
        $store->update([
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => false,
            'settings' => array_merge(is_array($store->settings) ? $store->settings : [], [
                'pos' => ['requireOpenShift' => false],
                'online_store' => [
                    'basics' => ['enabled' => true, 'storeName' => 'Auto Print Mart'],
                ],
            ]),
        ]);
        $this->storeId = (string) $store->id;

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@autoprintdefaults.test',
            'password' => 'first-pass-1',
            'slug' => $this->slug,
        ])->assertOk();
        $this->changeRequiredPassword();
    }

    public function test_pos_bootstrap_and_receipt_settings_auto_print_defaults_on_and_honors_explicit_false(): void
    {
        $this->bootWorkspace();

        // Fresh store with no printer config -> auto_print defaults to TRUE for POS & Online (and Kiosk)
        $bootFresh = $this->getJson("/api/v1/stores/{$this->storeId}/pos-bootstrap")->assertOk()->json('data');
        $this->assertTrue($bootFresh['channels']['pos']['auto_print']);
        $this->assertTrue($bootFresh['channels']['online']['auto_print']);
        $this->assertTrue($bootFresh['channels']['kiosk']['auto_print']);
        $this->assertTrue($bootFresh['store']['printer']['channels']['pos']['auto_print']);
        $this->assertTrue($bootFresh['store']['printer']['channels']['online']['auto_print']);
        $this->assertTrue($bootFresh['store']['printer']['channels']['kiosk']['auto_print']);

        $receiptFresh = $this->getJson("/api/v1/stores/{$this->storeId}/receipt")->assertOk()->json('data');
        $this->assertTrue($receiptFresh['printer_settings']['channels']['pos']['auto_print']);
        $this->assertTrue($receiptFresh['printer_settings']['channels']['online']['auto_print']);
        $this->assertTrue($receiptFresh['printer_settings']['channels']['kiosk']['auto_print']);

        // Explicitly turn auto_print OFF -> MUST be honored as false!
        $this->putJson("/api/v1/stores/{$this->storeId}/receipt", [
            'printer_settings' => [
                'channels' => [
                    'pos' => ['auto_print' => false, 'paper_width_mm' => 80],
                    'online' => ['auto_print' => false],
                ],
            ],
        ])->assertOk();

        $bootDisabled = $this->getJson("/api/v1/stores/{$this->storeId}/pos-bootstrap")->assertOk()->json('data');
        $this->assertFalse($bootDisabled['channels']['pos']['auto_print']);
        $this->assertFalse($bootDisabled['channels']['online']['auto_print']);
        $this->assertTrue($bootDisabled['channels']['kiosk']['auto_print']);
        $this->assertFalse($bootDisabled['store']['printer']['channels']['pos']['auto_print']);
        $this->assertFalse($bootDisabled['store']['printer']['channels']['online']['auto_print']);

        $receiptDisabled = $this->getJson("/api/v1/stores/{$this->storeId}/receipt")->assertOk()->json('data');
        $this->assertFalse($receiptDisabled['printer_settings']['channels']['pos']['auto_print']);
        $this->assertFalse($receiptDisabled['printer_settings']['channels']['online']['auto_print']);
        $this->assertTrue($receiptDisabled['printer_settings']['channels']['kiosk']['auto_print']);
    }
}
