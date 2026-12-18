<?php

namespace Tests\Feature;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class WarehouseSupportModulesFashionTest extends TestCase
{
    use RefreshDatabase;

    private string $storeId;

    private string $tenantId;

    private string $publicSlug;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Midstar Owner',
            'email' => 'owner@midstar-ops.test',
            'password' => 'first-pass-1',
            'business_name' => 'Midstar Omnichannel',
            'slug' => 'midstar-ops',
            'kind' => 'organization',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $store = Store::query()->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->tenantId = (string) $store->tenant_id;
        $this->publicSlug = $store->public_slug ?: 'midstar-main';

        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['hours']['isAlwaysOpen'] = true;
        $store->update([
            'public_enabled' => true,
            'public_slug' => $this->publicSlug,
            'settings' => $settings,
        ]);

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@midstar-ops.test',
            'password' => 'first-pass-1',
            'slug' => 'midstar-ops',
        ])->assertOk();

        $this->changeRequiredPassword();
        $this->enableStorefront();
    }

    public function test_inhouse_and_outsourced_warehouse_creation_and_batched_metrics(): void
    {
        $inhouse = $this->postJson('/api/v1/stores', [
            'name' => 'Store Backroom Fulfillment',
            'code' => 'WHIN1',
            'location_role' => 'warehouse',
            'linked_store_ids' => [$this->storeId],
            'city' => 'Hyderabad',
            'departments' => ['Cold Chain', 'Pack Bench'],
        ])->assertCreated();

        $inhouseId = (string) $inhouse->json('data.id');
        $this->assertNotEmpty($inhouseId);

        $outsourced = $this->postJson('/api/v1/stores', [
            'name' => 'BlueDart Regional 3PL',
            'code' => 'WH3PL',
            'location_role' => 'warehouse',
            'city' => 'Bengaluru',
        ])->assertCreated();

        $outsourcedId = (string) $outsourced->json('data.id');
        $this->assertNotEmpty($outsourcedId);

        $list = $this->getJson('/api/v1/stores')->assertOk();
        $rows = collect($list->json('data.stores'));

        $whIn = $rows->firstWhere('id', $inhouseId);
        $this->assertNotNull($whIn);
        $this->assertSame('warehouse', $whIn['location_role']);
        $this->assertContains($this->storeId, $whIn['linked_store_ids'] ?? []);
        $this->assertSame(2, $whIn['departments_count']);
        $this->assertArrayHasKey('routed_categories_count', $whIn);
        $this->assertArrayHasKey('bins_count', $whIn);
        $this->assertArrayHasKey('open_orders_count', $whIn);

        $whOut = $rows->firstWhere('id', $outsourcedId);
        $this->assertNotNull($whOut);
        $this->assertSame('warehouse', $whOut['location_role']);
        $this->assertEmpty($whOut['linked_store_ids'] ?? []);

        $retailStore = $rows->firstWhere('id', $this->storeId);
        $this->assertNotNull($retailStore);
        $this->assertNotSame('warehouse', $retailStore['location_role']);
    }

    public function test_fashion_isolation_gated_tryon_config_and_size_snapshot_checkout(): void
    {
        $rice = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Sona Masoori Rice 5kg',
            'sku' => 'RICE-5KG',
            'selling_price_paise' => 32000,
            'opening_qty' => 20,
            'online_visible' => true,
            'is_available' => true,
            'fashion_enabled' => false,
            'image' => 'https://cdn.example.test/rice.png',
            'details' => [
                'description' => 'Everyday rice',
                'tryon_enabled' => true,
                'tryon_cutout_url' => 'https://leaked.test/rice.png',
            ],
        ])->assertCreated();
        $riceId = (string) $rice->json('data.id');

        $shirt = $this->postJson('/api/v1/catalog/own/products', [
            'name' => 'Linen Mandarin Overshirt',
            'sku' => 'SHIRT-LIN-01',
            'selling_price_paise' => 149900,
            'opening_qty' => 12,
            'online_visible' => true,
            'is_available' => true,
            'fashion_enabled' => true,
            'image' => 'https://cdn.example.test/overshirt.png',
            'details' => [
                'sizes' => ['S', 'M', 'L'],
                'colors' => ['Olive', 'Ivory'],
                'tryon_enabled' => true,
                'tryon_cutout_url' => 'https://cdn.example.test/overshirt-cutout.png',
                'tryon_category' => 'upper_body',
            ],
        ])->assertCreated();
        $shirtId = (string) $shirt->json('data.id');

        // Without Try-On integration connected, tryon_config.enabled MUST be false
        $pubStoreBefore = $this->getJson("/api/v1/public/stores/{$this->publicSlug}")->assertOk();
        $this->assertFalse((bool) $pubStoreBefore->json('data.tryon_config.enabled'));

        // Verify non-fashion items never expose tryon cutouts or fashion_enabled=true
        $pubItems = $this->getJson("/api/v1/public/stores/{$this->publicSlug}/items")->assertOk();
        $itemsCol = collect($pubItems->json('data'));

        $pubRice = $itemsCol->firstWhere('id', $riceId);
        $this->assertNotNull($pubRice);
        $this->assertFalse((bool) $pubRice['fashion_enabled']);
        $this->assertFalse((bool) ($pubRice['details']['tryon_enabled'] ?? false));
        $this->assertNull($pubRice['details']['tryon_cutout_url'] ?? null);

        $pubShirt = $itemsCol->firstWhere('id', $shirtId);
        $this->assertNotNull($pubShirt);
        $this->assertTrue((bool) $pubShirt['fashion_enabled']);
        $this->assertSame(['S', 'M', 'L'], $pubShirt['details']['sizes']);
        $this->assertSame('https://cdn.example.test/overshirt-cutout.png', $pubShirt['details']['tryon_cutout_url']);

        // Connect Try-On integration with valid API URL -> tryon_config.enabled becomes true
        $store = Store::query()->findOrFail($this->storeId);
        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['integrations']['tryon'] = [
            'status' => 'connected',
            'fields' => [
                'tryon_integration_mode' => 'catalog_bridge',
                'api_url' => 'https://tryon.midstar.test/v1/fit',
            ],
        ];
        $store->update(['settings' => $settings]);

        $pubStoreAfter = $this->getJson("/api/v1/public/stores/{$this->publicSlug}")->assertOk();
        $this->assertTrue((bool) $pubStoreAfter->json('data.tryon_config.enabled'));
        $this->assertSame('connected', $pubStoreAfter->json('data.tryon_config.status'));

        // Checkout fashion line with selected size & color -> verify persisted on order_lines.name_snapshot
        $checkout = $this->postJson("/api/v1/public/stores/{$this->publicSlug}/checkout", [
            'customer_name' => 'Aarav Sharma',
            'customer_phone' => '9876501234',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'lines' => [
                [
                    'store_item_id' => $shirtId,
                    'qty' => 1,
                    'size' => 'L',
                    'color' => 'Olive',
                ],
            ],
        ])->assertCreated();

        $orderId = (string) $checkout->json('data.id');
        $lineSnapshot = (string) DB::table('order_lines')->where('order_id', $orderId)->value('name_snapshot');
        $this->assertStringContainsString('Linen Mandarin Overshirt', $lineSnapshot);
        $this->assertStringContainsString('Size: L', $lineSnapshot);
        $this->assertStringContainsString('Olive', $lineSnapshot);
    }

    public function test_three_tier_support_ticket_flow_customer_tenant_and_super_admin(): void
    {
        // 1. Customer raises support ticket from storefront
        $created = $this->postJson("/api/v1/public/stores/{$this->publicSlug}/support/tickets", [
            'requester_name' => 'Priya Nair',
            'requester_phone' => '+919876543210',
            'requester_email' => 'priya@example.test',
            'category' => 'order_issue',
            'sub_category' => 'Order delayed beyond expected time',
            'order_number' => 'ORD-8899',
            'priority' => 'high',
            'subject' => 'Order stuck in packed state',
            'description' => 'Rider has not picked up my package for 40 minutes.',
        ])->assertCreated();

        $ticketId = (string) $created->json('data.id');
        $ticketNumber = (string) $created->json('data.ticket_number');
        $trackingToken = (string) $created->json('data.public_tracking_token');
        $this->assertNotEmpty($ticketId);
        $this->assertNotEmpty($trackingToken);
        $this->assertStringStartsWith('TKT-', $ticketNumber);

        // Unauthenticated phone-only lookup without tracking token is rejected (SEC-19)
        $this->getJson(
            "/api/v1/public/stores/{$this->publicSlug}/support/tickets/lookup?ticket_number={$ticketNumber}&phone=9876543210"
        )->assertStatus(401);

        // 2. Customer looks up ticket with ticket_number + public_tracking_token
        $lookup = $this->getJson(
            "/api/v1/public/stores/{$this->publicSlug}/support/tickets/lookup?ticket_number={$ticketNumber}&tracking_token={$trackingToken}"
        )->assertOk();
        $this->assertCount(1, $lookup->json('data.tickets'));
        $this->assertSame($ticketNumber, $lookup->json('data.tickets.0.ticket_number'));

        // 3. Tenant sees ticket in console inbox, adds internal note + public reply
        $tenantInbox = $this->getJson('/api/v1/support/tickets?scope=customer')->assertOk();
        $this->assertNotNull(collect($tenantInbox->json('data.tickets'))->firstWhere('id', $ticketId));

        $this->postJson("/api/v1/support/tickets/{$ticketId}/reply", [
            'body' => 'Internal dispatch check: rider vehicle broke down.',
            'is_internal_note' => true,
        ])->assertOk();

        $this->postJson("/api/v1/support/tickets/{$ticketId}/reply", [
            'body' => 'We have reassigned a new rider to your delivery.',
            'is_internal_note' => false,
        ])->assertOk();

        // 4. Customer lookup sees public reply and NEVER sees internal note
        $lookupAfter = $this->getJson(
            "/api/v1/public/stores/{$this->publicSlug}/support/tickets/lookup?ticket_number={$ticketNumber}&tracking_token={$trackingToken}"
        )->assertOk();
        $bodies = collect($lookupAfter->json('data.tickets.0.messages'))->pluck('body')->all();
        $this->assertContains('We have reassigned a new rider to your delivery.', $bodies);
        $this->assertNotContains('Internal dispatch check: rider vehicle broke down.', $bodies);

        // 5. Customer sends a follow-up message
        $this->postJson("/api/v1/public/stores/{$this->publicSlug}/support/tickets/{$ticketNumber}/messages", [
            'tracking_token' => $trackingToken,
            'body' => 'Okay thank you, I will wait 10 minutes.',
        ])->assertOk();

        // 6. Tenant escalates customer ticket to Super Admin AND raises a direct platform ticket
        $escalated = $this->postJson("/api/v1/support/tickets/{$ticketId}/escalate", [
            'reason' => 'Need Super Admin gateway refund audit for double charge claim.',
            'priority' => 'urgent',
        ])->assertOk();
        $this->assertSame('platform', $escalated->json('data.handler_level'));
        $this->assertSame('escalated', $escalated->json('data.status'));

        $direct = $this->postJson('/api/v1/support/tickets', [
            'category' => 'platform_bug',
            'sub_category' => 'Storefront or checkout failure',
            'affected_module' => 'online_store',
            'priority' => 'high',
            'subject' => 'Custom domain SSL pending',
            'description' => 'CNAME verified but certificate not issued yet.',
        ])->assertCreated();
        $directId = (string) $direct->json('data.id');
        $this->assertSame('platform', $direct->json('data.handler_level'));

        // 7. Super Admin sees both escalated & direct tickets, replies, and resolves
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $queue = $this->getJson('/api/v1/platform/support/tickets?scope=all')->assertOk();
        $queueIds = collect($queue->json('data.tickets'))->pluck('id')->all();
        $this->assertContains($ticketId, $queueIds);
        $this->assertContains($directId, $queueIds);

        $this->postJson("/api/v1/platform/support/tickets/{$ticketId}/reply", [
            'body' => 'Platform ops verified only 1 capture occurred. Refund proof attached.',
            'is_internal_note' => false,
            'next_status' => 'in_progress',
        ])->assertOk()->assertJsonPath('data.status', 'in_progress');

        $this->patchJson("/api/v1/platform/support/tickets/{$ticketId}", [
            'status' => 'resolved',
            'resolution_summary' => 'Verified single payment capture & customer acknowledged.',
        ])->assertOk()->assertJsonPath('data.status', 'resolved');
    }

    public function test_super_admin_business_modules_global_and_per_tenant_overrides(): void
    {
        // Log in as Super Admin to configure global module toggles
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->putJson('/api/v1/platform/modules/global', [
            'modules' => [
                'hrm' => false,
                'online_store' => false,
            ],
        ])->assertOk()
            ->assertJsonPath('data.global_states.hrm', false)
            ->assertJsonPath('data.global_states.online_store', false);

        // Public storefront reflects disabled online_store module
        $pubDisabled = $this->getJson("/api/v1/public/stores/{$this->publicSlug}")->assertOk();
        $this->assertFalse((bool) $pubDisabled->json('data.online_store_module_enabled'));

        // Tenant session sees both hrm=false & online_store=false in /auth/staff/me and /billing/features
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@midstar-ops.test',
            'password' => 'second-pass-1',
            'slug' => 'midstar-ops',
        ])->assertOk();

        $me = $this->getJson('/api/v1/auth/staff/me')->assertOk();
        $this->assertFalse((bool) $me->json('data.business_modules.hrm'));
        $this->assertFalse((bool) $me->json('data.business_modules.online_store'));

        $features = $this->getJson('/api/v1/billing/features')->assertOk();
        $this->assertFalse((bool) $features->json('data.business_modules.hrm'));
        $this->assertFalse((bool) $features->json('data.business_modules.online_store'));

        // Super Admin overrides online_store => enabled specifically for this tenant
        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $override = $this->putJson("/api/v1/platform/tenants/{$this->tenantId}/modules", [
            'overrides' => [
                'online_store' => 'enabled',
            ],
        ])->assertOk();
        $this->assertTrue((bool) $override->json('data.effective_map.online_store'));
        $this->assertFalse((bool) $override->json('data.effective_map.hrm'));

        // Public storefront & tenant profile now reflect per-tenant override precedence
        $pubEnabled = $this->getJson("/api/v1/public/stores/{$this->publicSlug}")->assertOk();
        $this->assertTrue((bool) $pubEnabled->json('data.online_store_module_enabled'));

        $this->postJson('/api/v1/auth/platform/logout')->assertOk();
        $this->postJson('/api/v1/auth/staff/login', [
            'email' => 'owner@midstar-ops.test',
            'password' => 'second-pass-1',
            'slug' => 'midstar-ops',
        ])->assertOk();

        $meAfter = $this->getJson('/api/v1/auth/staff/me')->assertOk();
        $this->assertTrue((bool) $meAfter->json('data.business_modules.online_store'));
        $this->assertFalse((bool) $meAfter->json('data.business_modules.hrm'));
    }
}
