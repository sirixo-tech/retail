<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Tests\TestCase;

class HoursAvailabilityTest extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $slug;

    private string $itemId;

    private string $kioskId;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $reg = $this->postJson('/api/v1/auth/register-tenant', [
            'business_name' => 'Metro Fresh Market',
            'owner_name' => 'Aarav Mehta',
            'email' => 'aarav@metrofresh.in',
            'phone' => '9876543210',
            'password' => 'first-pass-1',
            'plan_code' => 'professional',
        ])->assertCreated();

        $this->storeId = (string) ($reg->json('data.branch_id') ?: $reg->json('data.store_id'));
        $store = Store::query()->findOrFail($this->storeId);
        $this->slug = (string) $store->public_slug;

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'aarav@metrofresh.in',
            'password' => 'first-pass-1',
            'store_id' => $this->storeId,
            'branch_id' => $this->storeId,
        ])->assertOk();
        $this->changeRequiredPassword();
        $this->enableStorefront();

        $catRes = $this->postJson('/api/v1/catalog/own/categories', [
            'name' => 'Bakery',
            'code' => 'BAKERY',
            'kiosk_visible' => true,
        ])->assertCreated();

        $itemRes = $this->postJson('/api/v1/catalog/own/products', [
            'store_id' => $this->storeId,
            'name' => 'Sourdough Loaf',
            'sku' => 'BAK-001',
            'category_id' => (string) $catRes->json('data.id'),
            'selling_price_paise' => 15000,
            'cost_paise' => 6000,
            'gst_bps' => 500,
            'opening_qty' => 25,
            'kiosk_visible' => true,
        ])->assertCreated();
        $this->itemId = (string) $itemRes->json('data.id');

        $kioskRes = $this->postJson("/api/v1/stores/{$this->storeId}/terminals", [
            'name' => 'Entrance Kiosk #1',
            'code' => 'K1',
            'kind' => 'kiosk',
            'pin' => '1234',
        ])->assertCreated();
        $this->kioskId = (string) $kioskRes->json('data.id');
    }

    protected function tearDown(): void
    {
        CarbonImmutable::setTestNow();
        parent::tearDown();
    }

    public function test_default_open_state_and_manual_close_enforces_storefront_and_kiosk_while_pos_remains_open(): void
    {
        $this->getJson("/api/v1/stores/{$this->storeId}/hours")
            ->assertOk()
            ->assertJsonPath('data.open_now', true)
            ->assertJsonPath('data.is_open', true)
            ->assertJsonPath('data.enforce_weekly_schedule', false);

        $this->getJson("/api/v1/public/stores/{$this->slug}")
            ->assertOk()
            ->assertJsonPath('data.open_now', true)
            ->assertJsonPath('data.availability.open_now', true);

        // Save custom manually closed message
        $schedule = $this->getJson("/api/v1/stores/{$this->storeId}/hours")->json('data.weekly_schedule');
        $this->putJson("/api/v1/stores/{$this->storeId}/hours", [
            'is_open' => true,
            'enforce_weekly_schedule' => false,
            'timezone' => 'Asia/Kolkata',
            'weekly_schedule' => $schedule,
            'manually_closed_message' => 'Closed for emergency stock count — back at 5 PM.',
        ])->assertOk();

        // Quick 1-click toggle to Closed
        $this->patchJson("/api/v1/stores/{$this->storeId}/ordering-status", [
            'is_open' => false,
        ])
            ->assertOk()
            ->assertJsonPath('data.open_now', false)
            ->assertJsonPath('data.is_open', false)
            ->assertJsonPath('data.status_reason', 'manually_closed')
            ->assertJsonPath('data.closed_message', 'Closed for emergency stock count — back at 5 PM.');

        // Public storefront reports Closed
        $this->getJson("/api/v1/public/stores/{$this->slug}")
            ->assertOk()
            ->assertJsonPath('data.open_now', false)
            ->assertJsonPath('data.availability.closed_message', 'Closed for emergency stock count — back at 5 PM.');

        // Storefront checkout is blocked while closed
        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Riya',
            'customer_phone' => '9876540001',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.closed');

        // Pair kiosk terminal via Kiosk App Sanctum pairing (W4.5)
        $pairGen = $this->postJson("/api/v1/stores/{$this->storeId}/terminals/{$this->kioskId}/pair", [])->assertOk();
        $pairClaim = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => (string) $pairGen->json('data.raw_code'),
            'device_name' => 'Hours Test Kiosk',
        ])->assertCreated();
        $kioskBearer = (string) $pairClaim->json('data.token');

        // Kiosk bootstrap exposes availability & kiosk order is blocked while closed
        $this->withHeader('Authorization', 'Bearer '.$kioskBearer)
            ->getJson('/api/v1/kiosk/bootstrap')
            ->assertOk()
            ->assertJsonPath('data.availability.open_now', false)
            ->assertJsonPath('data.availability.closed_message', 'Closed for emergency stock count — back at 5 PM.');

        $this->withHeader('Authorization', 'Bearer '.$kioskBearer)
            ->postJson('/api/v1/kiosk/orders', [
                'order_type' => 'in_store',
                'payment_method' => 'upi_qr',
                'payment_captured' => true,
                'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'conflict.closed');
        $this->flushHeaders();

        // Staff POS MUST STILL WORK even when storefront & kiosk ordering is Closed
        $this->postJson("/api/v1/stores/{$this->storeId}/shifts/open", [
            'opening_cash_paise' => 50000,
        ])->assertCreated();

        $this->postJson("/api/v1/stores/{$this->storeId}/sales", [
            'client_uuid' => '018f1a00-0000-7000-8000-000000000099',
            'cash_tender_paise' => 20000,
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();
    }

    public function test_weekly_multi_shift_schedule_enforcement_next_open_label_and_validation(): void
    {
        // Freeze time to the upcoming Monday 07:30 AM Asia/Kolkata (after price starts_at & within active trial)
        $monday = CarbonImmutable::now('Asia/Kolkata')->next(CarbonImmutable::MONDAY);
        CarbonImmutable::setTestNow($monday->setTime(7, 30, 0));

        $days = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
        $schedule = [];
        foreach ($days as $day) {
            $schedule[$day] = [
                'enabled' => true,
                'shifts' => [
                    ['open' => '09:00', 'close' => '13:00'],
                    ['open' => '17:00', 'close' => '22:00'],
                ],
            ];
        }

        // Invalid shift close <= open rejected with 422
        $badSchedule = $schedule;
        $badSchedule['mon']['shifts'][0] = ['open' => '14:00', 'close' => '10:00'];
        $this->putJson("/api/v1/stores/{$this->storeId}/hours", [
            'is_open' => true,
            'enforce_weekly_schedule' => true,
            'timezone' => 'Asia/Kolkata',
            'weekly_schedule' => $badSchedule,
        ])->assertStatus(422);

        // Save valid multi-shift schedule
        $res = $this->putJson("/api/v1/stores/{$this->storeId}/hours", [
            'is_open' => true,
            'enforce_weekly_schedule' => true,
            'timezone' => 'Asia/Kolkata',
            'weekly_schedule' => $schedule,
            'outside_hours_message' => 'Store opens at 9:00 AM and 5:00 PM IST.',
        ])->assertOk();

        $res->assertJsonPath('data.open_now', false)
            ->assertJsonPath('data.status_reason', 'outside_hours')
            ->assertJsonPath('data.closed_message', 'Store opens at 9:00 AM and 5:00 PM IST.');
        $this->assertNotEmpty($res->json('data.next_open_at'));
        $this->assertStringContainsString('9:00 AM', (string) $res->json('data.next_open_label'));

        // Move inside Lunch shift (10:30 AM) -> Open
        CarbonImmutable::setTestNow($monday->setTime(10, 30, 0));
        $this->getJson("/api/v1/public/stores/{$this->slug}")
            ->assertOk()
            ->assertJsonPath('data.open_now', true);

        // Storefront checkout now succeeds
        $this->postJson("/api/v1/public/stores/{$this->slug}/checkout", [
            'customer_name' => 'Riya',
            'customer_phone' => '9876540002',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $this->itemId, 'qty' => 1]],
        ])->assertCreated();

        // Midday break (14:00 PM) -> Closed until evening 5:00 PM shift
        CarbonImmutable::setTestNow($monday->setTime(14, 0, 0));
        $breakRes = $this->getJson("/api/v1/stores/{$this->storeId}/hours")->assertOk();
        $breakRes->assertJsonPath('data.open_now', false)
            ->assertJsonPath('data.status_reason', 'outside_hours');
        $this->assertStringContainsString('5:00 PM', (string) $breakRes->json('data.next_open_label'));

        // Legacy simple { open, close } endpoint remains compatible
        $this->putJson("/api/v1/stores/{$this->storeId}/hours", [
            'open' => '09:00',
            'close' => '21:00',
        ])
            ->assertOk()
            ->assertJsonPath('data.open_now', true)
            ->assertJsonPath('data.open', '09:00')
            ->assertJsonPath('data.close', '21:00');
    }
}
