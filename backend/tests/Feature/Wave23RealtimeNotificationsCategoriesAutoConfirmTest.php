<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Identity\Models\User;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Models\Store;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\TestCase;

class Wave23RealtimeNotificationsCategoriesAutoConfirmTest extends TestCase
{
    use RefreshDatabase;

    private string $tenantId = '';

    private string $storeId = '';

    private string $storeSlug = '';

    private string $ownerId = '';

    private string $ownerToken = '';

    private string $priceListId = '';

    private function provisionWorkspace(string $slug = 'wave23-retail'): void
    {
        $this->seed();

        $email = "owner+{$slug}@selfx.test";
        $tenant = app(CreateTenant::class)->handle([
            'owner_name' => 'Wave Owner',
            'email' => $email,
            'password' => 'Pass!12345',
            'business_name' => 'Wave23 Retail',
            'legal_name' => 'Wave23 Retail Pvt Ltd',
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
            'cycle' => 'monthly',
        ], null);

        $owner = User::query()->where('email', $email)->firstOrFail();
        $owner->update(['must_change_password' => false]);
        $this->ownerId = (string) $owner->id;
        $this->tenantId = (string) $tenant->id;
        $this->ownerToken = $owner->createToken('owner', ['*', 'tenant:'.$this->tenantId], now()->addDay())->plainTextToken;

        $store = Store::withoutTenancy()->where('tenant_id', $this->tenantId)->firstOrFail();
        $this->storeId = (string) $store->id;
        $this->storeSlug = (string) ($store->public_slug ?: $slug);

        $settings = is_array($store->settings) ? $store->settings : [];
        $settings['online_store']['basics']['orderAutoConfirm'] = true;
        $settings['online_store']['basics']['storeName'] = 'Wave23 Retail';
        $settings['printer']['channels']['online']['auto_print'] = true;
        $store->update([
            'public_slug' => $this->storeSlug,
            'accepts_online_orders' => true,
            'status' => 'active',
            'gstin' => '29ABCDE1234F1Z5',
            'state_code' => '29',
            'city' => 'Bengaluru',
            'pincode' => '560038',
            'settings' => $settings,
        ]);

        TenantSettings::merge($this->tenantId, [
            'ecommerce_enabled' => true,
            'gift_voucher_enabled' => true,
            'loyalty_enabled' => true,
            'allow_split_order_checkout' => true,
        ]);

        $this->priceListId = (string) (DB::table('price_lists')->where('tenant_id', $this->tenantId)->value('id') ?: Str::uuid7());
        if (! DB::table('price_lists')->where('id', $this->priceListId)->exists()) {
            DB::table('price_lists')->insert([
                'id' => $this->priceListId,
                'tenant_id' => $this->tenantId,
                'name' => 'Default',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Ensure invoice series exists for auto-invoicing prepaid/GC/₹0 accepted orders
        $counterId = (string) (DB::table('counters')->where('store_id', $this->storeId)->value('id') ?: Str::uuid7());
        if (! DB::table('counters')->where('id', $counterId)->exists()) {
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'name' => 'Counter 1',
                'code' => 'C1',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        if (! DB::table('invoice_series')->where('store_id', $this->storeId)->exists()) {
            DB::table('invoice_series')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'store_id' => $this->storeId,
                'counter_id' => $counterId,
                'prefix' => 'INV',
                'next_number' => 1,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function createStoreItem(
        string $storeId,
        string $sku,
        string $name,
        int $pricePaise,
        ?string $categoryId = null,
        ?string $subCategoryId = null,
        ?string $brandId = null,
        ?string $barcode = null,
        float $stockQty = 20.0,
    ): string {
        $now = now();
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $this->tenantId,
            'store_id' => $storeId,
            'sku' => $sku,
            'name_override' => $name,
            'category_id' => $categoryId,
            'sub_category_id' => $subCategoryId,
            'brand_id' => $brandId,
            'gst_bps' => 0,
            'cost_paise' => (int) round($pricePaise * 0.6),
            'status' => 'active',
            'online_visible' => true,
            'is_available' => true,
            'track_stock' => true,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('store_item_prices')->insert([
            'id' => (string) Str::uuid7(),
            'price_list_id' => $this->priceListId,
            'store_item_id' => $itemId,
            'selling_price_paise' => $pricePaise,
            'mrp_paise' => $pricePaise,
            'starts_at' => $now->copy()->subDay(),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $storeId,
            'store_item_id' => $itemId,
            'on_hand' => $stockQty,
            'reserved' => 0,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        if ($barcode !== null) {
            DB::table('store_item_barcodes')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'store_id' => $storeId,
                'store_item_id' => $itemId,
                'value_normalised' => $barcode,
                'type' => 'ean13',
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        return $itemId;
    }

    public function test_wave1_turned_off_categories_subcategories_and_brands_are_excluded_across_pos_and_bump_sync_pulse(): void
    {
        $this->provisionWorkspace('wave1-cat');
        $auth = ['Authorization' => 'Bearer '.$this->ownerToken];
        $now = now();

        $parentCatId = (string) Str::uuid7();
        $childSubCatId = (string) Str::uuid7();
        $directCatId = (string) Str::uuid7();
        $activeCatId = (string) Str::uuid7();
        $brandActiveId = (string) Str::uuid7();
        $brandOffId = (string) Str::uuid7();

        DB::table('tenant_categories')->insert([
            ['id' => $parentCatId, 'tenant_id' => $this->tenantId, 'parent_id' => null, 'code' => 'BEV', 'name' => 'Beverages', 'status' => 'active', 'online_visible' => true, 'created_at' => $now, 'updated_at' => $now],
            ['id' => $childSubCatId, 'tenant_id' => $this->tenantId, 'parent_id' => $parentCatId, 'code' => 'COLD', 'name' => 'Cold Drinks', 'status' => 'active', 'online_visible' => true, 'created_at' => $now, 'updated_at' => $now],
            ['id' => $directCatId, 'tenant_id' => $this->tenantId, 'parent_id' => null, 'code' => 'SNK', 'name' => 'Snacks', 'status' => 'active', 'online_visible' => true, 'created_at' => $now, 'updated_at' => $now],
            ['id' => $activeCatId, 'tenant_id' => $this->tenantId, 'parent_id' => null, 'code' => 'STA', 'name' => 'Staples', 'status' => 'active', 'online_visible' => true, 'created_at' => $now, 'updated_at' => $now],
        ]);
        DB::table('tenant_brands')->insert([
            ['id' => $brandActiveId, 'tenant_id' => $this->tenantId, 'name' => 'FreshCo', 'code' => 'FRSH', 'status' => 'active', 'created_at' => $now, 'updated_at' => $now],
            ['id' => $brandOffId, 'tenant_id' => $this->tenantId, 'name' => 'PausedBrand', 'code' => 'PAUS', 'status' => 'active', 'created_at' => $now, 'updated_at' => $now],
        ]);

        $itemActive = $this->createStoreItem($this->storeId, 'SKU-ACT', 'Active Rice', 10000, $activeCatId, null, $brandActiveId, '8901111000001');
        $itemChildParentOff = $this->createStoreItem($this->storeId, 'SKU-SUB', 'Iced Cola', 5000, null, $childSubCatId, $brandActiveId, '8901111000002');
        $itemDirectCatOff = $this->createStoreItem($this->storeId, 'SKU-SNK', 'Salted Chips', 4000, $directCatId, null, $brandActiveId, '8901111000003');
        $itemBrandOff = $this->createStoreItem($this->storeId, 'SKU-BRD', 'Paused Biscuits', 6000, $activeCatId, null, $brandOffId, '8901111000004');

        $pulseBefore = $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos-sync-pulse")
            ->assertOk()
            ->json('data.catalog_ver');

        $seqBefore = RealtimeBroker::latestSeq($this->tenantId);

        // Turn OFF parent category (Beverages) -> child subcategory (Cold Drinks) MUST also be excluded!
        $this->withHeaders($auth)
            ->patchJson("/api/v1/catalog/own/categories/{$parentCatId}", ['is_available' => false])
            ->assertOk()
            ->assertJsonPath('data.status', 'inactive');

        $pulseAfterParentOff = $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos-sync-pulse")
            ->assertOk()
            ->json('data.catalog_ver');
        $this->assertNotSame($pulseBefore, $pulseAfterParentOff, 'Toggling a category must bump sync pulse catalog_ver');

        $catEvents = RealtimeBroker::eventsSince($this->tenantId, $seqBefore, 'staff');
        $this->assertTrue(
            collect($catEvents)->contains(fn (array $e): bool => $e['topic'] === 'catalog.updated' && ($e['payload']['category_id'] ?? null) === $parentCatId),
            'Updating category must publish catalog.updated to RealtimeBroker'
        );

        // Turn OFF direct category (Snacks) and Brand (PausedBrand)
        $this->withHeaders($auth)
            ->patchJson("/api/v1/catalog/own/categories/{$directCatId}", ['is_available' => false])
            ->assertOk();

        $seqBeforeBrand = RealtimeBroker::latestSeq($this->tenantId);
        $this->withHeaders($auth)
            ->patchJson("/api/v1/catalog/own/brands/{$brandOffId}", ['is_available' => false])
            ->assertOk()
            ->assertJsonPath('data.status', 'inactive');

        $pulseAfterBrandOff = $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos-sync-pulse")
            ->assertOk()
            ->json('data.catalog_ver');
        $this->assertNotSame($pulseAfterParentOff, $pulseAfterBrandOff, 'Toggling a brand must bump sync pulse catalog_ver');

        $brandEvents = RealtimeBroker::eventsSince($this->tenantId, $seqBeforeBrand, 'staff');
        $this->assertTrue(
            collect($brandEvents)->contains(fn (array $e): bool => $e['topic'] === 'catalog.updated' && ($e['payload']['brand_id'] ?? null) === $brandOffId),
            'Updating brand must publish catalog.updated to RealtimeBroker'
        );

        // 1. StoreItemController::index(?channel=pos) excludes ALL 3 turned-off items (incl. child subcategory of turned-off parent!)
        $posItemsRes = $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/items?channel=pos")
            ->assertOk();
        $posIds = collect($posItemsRes->json('data'))->pluck('id')->all();
        $this->assertContains($itemActive, $posIds);
        $this->assertNotContains($itemChildParentOff, $posIds);
        $this->assertNotContains($itemDirectCatOff, $posIds);
        $this->assertNotContains($itemBrandOff, $posIds);

        // 2. PosAppController::bootstrap() excludes turned-off category, child subcategory of turned-off parent, and turned-off brand
        $bootRes = $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos-bootstrap")
            ->assertOk();
        $bootCatIds = collect($bootRes->json('data.categories'))->pluck('id')->all();
        $bootBrandIds = collect($bootRes->json('data.brands'))->pluck('id')->all();
        $this->assertContains($activeCatId, $bootCatIds);
        $this->assertNotContains($parentCatId, $bootCatIds);
        $this->assertNotContains($childSubCatId, $bootCatIds);
        $this->assertNotContains($directCatId, $bootCatIds);
        $this->assertContains($brandActiveId, $bootBrandIds);
        $this->assertNotContains($brandOffId, $bootBrandIds);

        // 3. AddStoreItems::lookup() excludes turned-off items on POS scan (and default), while allowing active item
        $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos/lookup?code=8901111000001&channel=pos")
            ->assertOk()
            ->assertJsonPath('data.id', $itemActive);

        $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos/lookup?code=8901111000002&channel=pos")
            ->assertNotFound();
        $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos/lookup?code=8901111000003&channel=pos")
            ->assertNotFound();
        $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos/lookup?code=8901111000004&channel=pos")
            ->assertNotFound();

        // Admin lookup with include_inactive=1 (non-POS) still resolves inactive-category items
        $this->withHeaders($auth)
            ->getJson("/api/v1/stores/{$this->storeId}/pos/lookup?code=8901111000002&include_inactive=1")
            ->assertOk()
            ->assertJsonPath('data.id', $itemChildParentOff);
    }

    public function test_wave2_in_app_notifications_crud_read_tracking_and_strict_supplier_rbac_isolation(): void
    {
        $this->provisionWorkspace('wave2-notif');
        $staffAuth = ['Authorization' => 'Bearer '.$this->ownerToken];
        $now = now();

        // Create Supplier A and Supplier B accounts linked via suppliers.user_id
        $supAUser = User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Supplier Alpha User',
            'email' => 'sup-a@wave2.test',
            'password' => Hash::make('Pass!12345'),
            'must_change_password' => false,
            'locale' => 'en',
            'theme' => 'light',
            'status' => 'active',
        ]);
        $supBUser = User::query()->create([
            'id' => (string) Str::uuid7(),
            'kind' => 'staff',
            'name' => 'Supplier Beta User',
            'email' => 'sup-b@wave2.test',
            'password' => Hash::make('Pass!12345'),
            'must_change_password' => false,
            'locale' => 'en',
            'theme' => 'light',
            'status' => 'active',
        ]);
        DB::table('staff_profiles')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'user_id' => $supAUser->id,
                'display_name' => 'Supplier Alpha User',
                'status' => 'active',
                'created_at' => $now,
                'updated_at' => $now,
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $this->tenantId,
                'user_id' => $supBUser->id,
                'display_name' => 'Supplier Beta User',
                'status' => 'active',
                'created_at' => $now,
                'updated_at' => $now,
            ],
        ]);
        $supplierAId = (string) Str::uuid7();
        $supplierBId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            [
                'id' => $supplierAId,
                'tenant_id' => $this->tenantId,
                'name' => 'Alpha Wholesale',
                'user_id' => $supAUser->id,
                'created_at' => $now,
                'updated_at' => $now,
            ],
            [
                'id' => $supplierBId,
                'tenant_id' => $this->tenantId,
                'name' => 'Beta Distributors',
                'user_id' => $supBUser->id,
                'created_at' => $now,
                'updated_at' => $now,
            ],
        ]);
        $supAToken = $supAUser->createToken('sup-a', ['tenant:'.$this->tenantId], now()->addDay())->plainTextToken;
        $supAAuth = ['Authorization' => 'Bearer '.$supAToken];

        // Seed sensitive customer SMS log in notification_logs (MUST NEVER be visible to Suppliers!)
        $smsLogId = (string) Str::uuid7();
        DB::table('notification_logs')->insert([
            'id' => $smsLogId,
            'tenant_id' => $this->tenantId,
            'channel' => 'sms',
            'template' => 'order.placed',
            'status' => 'sent',
            'detail' => 'Customer Private SMS +919876543210 OTP 445566',
            'created_at' => $now,
        ]);

        // Dispatch unified in_app_notifications across staff, supplier A, and supplier B
        $staffN1 = InAppNotificationService::dispatch(
            tenantId: $this->tenantId,
            category: 'order',
            eventKey: 'order.created',
            title: 'New Online Order #ON-001',
            body: 'Meera placed order ₹250.00',
            actionUrl: '/orders',
            meta: ['order_number' => 'ON-001'],
            storeId: $this->storeId,
            audience: 'staff',
        );
        $staffN2 = InAppNotificationService::dispatch(
            tenantId: $this->tenantId,
            category: 'delivery',
            eventKey: 'delivery.failed',
            title: 'Delivery Failed #ON-001',
            body: 'Customer unreachable',
            actionUrl: '/delivery-desk',
            storeId: $this->storeId,
            audience: 'staff',
        );
        $supAN1 = InAppNotificationService::dispatch(
            tenantId: $this->tenantId,
            category: 'purchase',
            eventKey: 'po.issued',
            title: 'PO-0001 Issued',
            body: 'Please confirm delivery schedule',
            actionUrl: '/supplier/orders',
            audience: 'supplier',
            recipientSupplierId: $supplierAId,
        );
        $supBN1 = InAppNotificationService::dispatch(
            tenantId: $this->tenantId,
            category: 'purchase',
            eventKey: 'po.issued',
            title: 'PO-0002 Secret Beta',
            body: 'Private pricing for Beta',
            actionUrl: '/supplier/orders',
            audience: 'supplier',
            recipientSupplierId: $supplierBId,
        );

        $this->assertNotNull($staffN1);
        $this->assertNotNull($staffN2);
        $this->assertNotNull($supAN1);
        $this->assertNotNull($supBN1);

        // 1. Staff sees ONLY staff in_app_notifications + accurate unread_count & summary breakdowns
        $staffList = $this->withHeaders($staffAuth)
            ->getJson('/api/v1/notifications?with_summary=1')
            ->assertOk()
            ->assertJsonPath('data.summary.total', 2)
            ->assertJsonPath('data.summary.unread_count', 2)
            ->assertJsonPath('data.summary.by_category.order', 1)
            ->assertJsonPath('data.summary.by_category.delivery', 1)
            ->assertJsonPath('data.summary.by_channel.in_app', 2)
            ->assertJsonPath('data.summary.by_channel.sms', 1);

        $staffItemIds = collect($staffList->json('data.items'))->pluck('id')->all();
        $this->assertContains($staffN1['id'], $staffItemIds);
        $this->assertContains($staffN2['id'], $staffItemIds);
        $this->assertNotContains($supAN1['id'], $staffItemIds);
        $this->assertNotContains($supBN1['id'], $staffItemIds);

        // Staff CAN inspect outbound SMS gateway logs via ?channel=sms
        $this->withHeaders($staffAuth)
            ->getJson('/api/v1/notifications?channel=sms&with_summary=1')
            ->assertOk()
            ->assertJsonPath('data.items.0.id', $smsLogId)
            ->assertJsonPath('data.items.0.channel', 'sms');

        // Staff markRead + markAllRead
        $this->withHeaders($staffAuth)
            ->postJson("/api/v1/notifications/{$staffN1['id']}/read")
            ->assertOk()
            ->assertJsonPath('data.read', true)
            ->assertJsonPath('data.unread_count', 1);

        $this->withHeaders($staffAuth)
            ->postJson('/api/v1/notifications/read-all')
            ->assertOk()
            ->assertJsonPath('data.read_all', true)
            ->assertJsonPath('data.unread_count', 0);

        // 2. STRICT SUPPLIER ISOLATION: Supplier A sees ONLY Supplier A's notifications (ZERO staff/SMS/Supplier B leak!)
        $supList = $this->withHeaders($supAAuth)
            ->getJson('/api/v1/notifications?with_summary=1')
            ->assertOk()
            ->assertJsonPath('data.summary.total', 1)
            ->assertJsonPath('data.summary.unread_count', 1)
            ->assertJsonPath('data.summary.by_channel.sms', 0);
        $supIds = collect($supList->json('data.items'))->pluck('id')->all();
        $this->assertSame([$supAN1['id']], $supIds);

        // Even with ?channel=sms or ?scope=logs, Supplier A gets ZERO access to notification_logs!
        $supSmsAttempt = $this->withHeaders($supAAuth)
            ->getJson('/api/v1/notifications?channel=sms&scope=logs')
            ->assertOk();
        $supSmsIds = collect($supSmsAttempt->json('data'))->pluck('id')->all();
        $this->assertNotContains($smsLogId, $supSmsIds);
        $this->assertSame([$supAN1['id']], $supSmsIds);

        // Supplier A CANNOT read/delete staff notifications, Supplier B notifications, or SMS logs
        $this->withHeaders($supAAuth)->postJson("/api/v1/notifications/{$staffN1['id']}/read")->assertNotFound();
        $this->withHeaders($supAAuth)->postJson("/api/v1/notifications/{$supBN1['id']}/read")->assertNotFound();
        $this->withHeaders($supAAuth)->deleteJson("/api/v1/notifications/{$smsLogId}")->assertNotFound();
        $this->withHeaders($supAAuth)->deleteJson("/api/v1/notifications/{$supBN1['id']}")->assertNotFound();

        // Supplier A CAN markRead & clear ONLY their own notifications
        $this->withHeaders($supAAuth)
            ->postJson("/api/v1/notifications/{$supAN1['id']}/read")
            ->assertOk()
            ->assertJsonPath('data.unread_count', 0);

        $this->withHeaders($supAAuth)
            ->postJson('/api/v1/notifications/clear')
            ->assertOk()
            ->assertJsonPath('data.cleared', true)
            ->assertJsonPath('data.count', 1);

        // Verify staff notifications, Supplier B notifications, and notification_logs are untouched!
        $this->assertDatabaseHas('in_app_notifications', ['id' => $staffN1['id']]);
        $this->assertDatabaseHas('in_app_notifications', ['id' => $supBN1['id']]);
        $this->assertDatabaseHas('notification_logs', ['id' => $smsLogId]);
    }

    public function test_wave2_realtime_broker_ring_buffer_sse_headers_semaphore_fallback_and_public_order_stream(): void
    {
        $this->provisionWorkspace('wave2-sse');
        $staffAuth = ['Authorization' => 'Bearer '.$this->ownerToken];

        // 1. Ring buffer caps at 100 events with monotonic sequence numbers
        $lastSeq = 0;
        for ($i = 1; $i <= 115; $i++) {
            $lastSeq = RealtimeBroker::publish($this->tenantId, 'order.updated', ['idx' => $i], storeId: $this->storeId, audience: 'staff');
        }
        $this->assertSame(115, $lastSeq);
        $this->assertSame(115, RealtimeBroker::latestSeq($this->tenantId));
        $buffered = RealtimeBroker::eventsSince($this->tenantId, 0, 'staff');
        $this->assertCount(100, $buffered);
        $this->assertSame(16, $buffered[0]['seq']);
        $this->assertSame(115, $buffered[99]['seq']);

        // Strict supplier isolation inside RealtimeBroker
        $supEvents = RealtimeBroker::eventsSince($this->tenantId, 0, 'supplier', 'sup-1');
        $this->assertCount(0, $supEvents);
        RealtimeBroker::publish($this->tenantId, 'notification.created', ['po' => 'PO-1'], audience: 'supplier', supplierId: 'sup-1');
        $this->assertCount(1, RealtimeBroker::eventsSince($this->tenantId, 0, 'supplier', 'sup-1'));
        $this->assertCount(0, RealtimeBroker::eventsSince($this->tenantId, 0, 'supplier', 'sup-2'));

        // 2. SSE Stream headers, snapshot, replay & reconnect frame
        $streamRes = $this->withHeaders($staffAuth)
            ->get('/api/v1/realtime/stream?cursor=114');
        $streamRes->assertOk();
        $this->assertStringContainsString('text/event-stream', (string) $streamRes->headers->get('Content-Type'));
        $this->assertSame('no', (string) $streamRes->headers->get('X-Accel-Buffering'));
        $this->assertSame('none', (string) $streamRes->headers->get('Content-Encoding'));
        $streamBody = $streamRes->streamedContent();
        $this->assertStringContainsString('event: snapshot', $streamBody);
        $this->assertStringContainsString('event: order.updated', $streamBody);
        $this->assertStringContainsString('"idx":115', $streamBody);
        $this->assertStringContainsString('event: reconnect', $streamBody);

        // 3. Slot semaphore saturation triggers immediate fallback frame without holding worker
        config()->set('realtime.sse_max_workers', 1);
        Cache::put('rt:v1:sse:slot:0', 'busy-other-worker', 30);
        try {
            $fallbackRes = $this->withHeaders($staffAuth)->get('/api/v1/realtime/stream');
            $fallbackRes->assertOk();
            $fallbackBody = $fallbackRes->streamedContent();
            $this->assertStringContainsString('event: snapshot', $fallbackBody);
            $this->assertStringContainsString('event: fallback', $fallbackBody);
            $this->assertStringContainsString('"mode":"poll"', $fallbackBody);
            $this->assertStringContainsString('"reason":"workers_busy"', $fallbackBody);
        } finally {
            Cache::forget('rt:v1:sse:slot:0');
            config()->set('realtime.sse_max_workers', 8);
        }

        // 4. Public order tracking SSE stream validates token and streams status + chat updates
        $this->getJson('/api/v1/public/orders/invalid-forged-token-123/stream')->assertNotFound();

        $itemId = $this->createStoreItem($this->storeId, 'SKU-TRK', 'Tracking Coffee', 15000);
        $checkout = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Asha Stream',
            'customer_phone' => '9876500111',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '10 MG Road',
            'lines' => [['store_item_id' => $itemId, 'qty' => 1]],
        ])->assertCreated();

        $orderId = (string) $checkout->json('data.id');
        $trackingToken = (string) $checkout->json('data.tracking_token');
        $this->assertNotEmpty($trackingToken);

        // Transition status -> publishes to public order SSE stream
        $this->withHeaders($staffAuth)
            ->postJson("/api/v1/orders/{$orderId}/transitions", ['to' => 'packing'])
            ->assertOk();

        $pubStream = $this->get("/api/v1/public/orders/{$trackingToken}/stream?cursor=0");
        $pubStream->assertOk();
        $this->assertStringContainsString('text/event-stream', (string) $pubStream->headers->get('Content-Type'));
        $this->assertSame('no', (string) $pubStream->headers->get('X-Accel-Buffering'));
        $pubBody = $pubStream->streamedContent();
        $this->assertStringContainsString('event: snapshot', $pubBody);
        $this->assertStringContainsString('"status":"packing"', $pubBody);
        $this->assertStringContainsString('event: order.updated', $pubBody);
    }

    public function test_wave3_auto_confirm_cod_prepaid_split_legs_partial_gc_webhook_100pct_gc_and_zero_rupee_prepaid(): void
    {
        $this->provisionWorkspace('wave3-auto');
        $staffAuth = ['Authorization' => 'Bearer '.$this->ownerToken];
        $now = now();

        // Configure test Razorpay gateway for prepaid flows
        $webhookSecret = 'rzp_wave3_webhook_secret';
        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'provider' => 'razorpay',
            'mode' => 'test',
            'status' => 'active',
            'credentials_ciphertext' => Crypt::encryptString(json_encode([
                'key_id' => 'rzp_test_wave3',
                'key_secret' => $webhookSecret,
                'config' => [],
            ])),
            'is_default' => true,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        // Add default printer on Store 1 so auto-print enqueue on 100% GC prepaid order can be verified
        DB::table('printers')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'name' => 'Online Thermal',
            'transport' => 'network',
            'driver' => 'escpos',
            'status' => 'online',
            'is_active' => true,
            'is_default' => true,
            'is_pos_receipt' => true,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        // Add a second store for split-order checkout verification
        $store2Id = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $store2Id,
            'tenant_id' => $this->tenantId,
            'name' => 'Wave3 Branch 2',
            'code' => 'BR2',
            'public_slug' => 'wave3-auto-br2',
            'location_role' => 'store',
            'status' => 'active',
            'accepts_online_orders' => true,
            'city' => 'Bengaluru',
            'state_code' => '29',
            'pincode' => '560038',
            'settings' => json_encode(['online_store' => ['basics' => ['orderAutoConfirm' => true]]]),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $itemMain = $this->createStoreItem($this->storeId, 'SKU-MAIN', 'Artisan Honey', 50000, stockQty: 10.0);
        // Split-order items: Store 1 has stock of SKU-A only (SKU-B is 0 on Store 1), Store 2 has stock of SKU-B only
        $itemSplitA = $this->createStoreItem($this->storeId, 'SKU-SPLITA', 'Split Item A', 20000, stockQty: 5.0);
        $itemSplitBOrigin = $this->createStoreItem($this->storeId, 'SKU-SPLITB', 'Split Item B', 30000, stockQty: 0.0);
        $this->createStoreItem($store2Id, 'SKU-SPLITB', 'Split Item B', 30000, stockQty: 5.0);

        // 1. COD online order opens directly as 'accepted' (Q1 Option B) + dispatches in_app_notifications & SSE for regular retail store!
        $seqBeforeCod = RealtimeBroker::latestSeq($this->tenantId);
        $codRes = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Kiran COD',
            'customer_phone' => '9876511111',
            'fulfillment' => 'delivery',
            'payment_method' => 'cod',
            'address' => '12 Indiranagar',
            'lines' => [['store_item_id' => $itemMain, 'qty' => 1]],
        ])->assertCreated();

        $codOrderId = (string) $codRes->json('data.id');
        $this->assertSame('accepted', $codRes->json('data.status'));
        $this->assertDatabaseHas('in_app_notifications', [
            'tenant_id' => $this->tenantId,
            'store_id' => $this->storeId,
            'audience' => 'staff',
            'category' => 'order',
            'event_key' => 'order.created',
        ]);
        $codEvents = RealtimeBroker::eventsSince($this->tenantId, $seqBeforeCod, 'staff');
        $this->assertTrue(
            collect($codEvents)->contains(fn (array $e): bool => $e['topic'] === 'order.created' && ($e['payload']['order_id'] ?? null) === $codOrderId),
            'New online order on regular retail store must publish order.created SSE event'
        );

        // 2. Prepaid Split Order: legs open awaiting_payment -> capture transitions BOTH order & split order_fulfillments to 'accepted'!
        $splitCheckout = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Split Buyer',
            'customer_phone' => '9876511112',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'address' => '24 Koramangala',
            'lines' => [
                ['store_item_id' => $itemSplitA, 'qty' => 1],
                ['store_item_id' => $itemSplitBOrigin, 'qty' => 1],
            ],
        ])->assertCreated();

        $splitOrderId = (string) $splitCheckout->json('data.id');
        $this->assertTrue((bool) $splitCheckout->json('data.is_split_order'));
        $this->assertSame('awaiting_payment', $splitCheckout->json('data.status'));
        $this->assertSame(
            ['awaiting_payment', 'awaiting_payment'],
            DB::table('order_fulfillments')->where('order_id', $splitOrderId)->orderBy('leg_index')->pluck('status')->all()
        );

        $splitPaymentId = (string) $splitCheckout->json('data.payment.id');
        $splitCaptureToken = (string) $splitCheckout->json('data.payment.capture_token');
        $this->postJson("/api/v1/public/payments/{$splitPaymentId}/capture", [
            'token' => $splitCaptureToken,
        ])->assertOk();

        $this->assertSame('accepted', DB::table('orders')->where('id', $splitOrderId)->value('status'));
        $this->assertSame(
            ['accepted', 'accepted'],
            DB::table('order_fulfillments')->where('order_id', $splitOrderId)->orderBy('leg_index')->pluck('status')->all(),
            'CapturePrepaidPayment::markCaptured must update split order_fulfillments legs to accepted'
        );

        // 3. Partial Gift Card + Generic Webhook verifies payable amount (total - gift_card_discount) NOT raw total!
        $gcPartialCode = 'GC-PARTIAL-200';
        DB::table('gift_cards')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'issued_store_id' => $this->storeId,
            'code' => $gcPartialCode,
            'initial_amount_paise' => 20000,
            'balance_paise' => 20000,
            'status' => 'active',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $partialGcCheckout = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Partial GC Buyer',
            'customer_phone' => '9876511113',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'gift_card_code' => $gcPartialCode,
            'address' => '33 Whitefield',
            'lines' => [['store_item_id' => $itemMain, 'qty' => 1]],
        ])->assertCreated();

        $partialOrderId = (string) $partialGcCheckout->json('data.id');
        $this->assertSame(50000, (int) $partialGcCheckout->json('data.total_paise'));
        $this->assertSame(20000, (int) $partialGcCheckout->json('data.gift_card_discount_paise'));
        $this->assertSame(30000, (int) $partialGcCheckout->json('data.payable_total_paise'));
        $this->assertSame('awaiting_payment', $partialGcCheckout->json('data.status'));

        // Webhook with raw total (50000) MUST be rejected with 400
        $badWebhookBody = json_encode([
            'event_id' => 'evt_bad_amount_1',
            'order_id' => $partialOrderId,
            'type' => 'payment.captured',
            'amount_paise' => 50000,
        ]);
        $badSig = hash_hmac('sha256', (string) $badWebhookBody, $webhookSecret);
        $this->call('POST', '/api/v1/public/webhooks/razorpay', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_GATEWAY_SIGNATURE' => $badSig,
        ], (string) $badWebhookBody)->assertStatus(400);

        // Webhook with payable amount (30000) MUST succeed & auto-confirm order to 'accepted'!
        $goodWebhookBody = json_encode([
            'event_id' => 'evt_good_payable_1',
            'order_id' => $partialOrderId,
            'type' => 'payment.captured',
            'amount_paise' => 30000,
        ]);
        $goodSig = hash_hmac('sha256', (string) $goodWebhookBody, $webhookSecret);
        $this->call('POST', '/api/v1/public/webhooks/razorpay', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_X_GATEWAY_SIGNATURE' => $goodSig,
        ], (string) $goodWebhookBody)->assertOk();

        $this->assertSame('captured', DB::table('orders')->where('id', $partialOrderId)->value('payment_status'));
        $this->assertSame('accepted', DB::table('orders')->where('id', $partialOrderId)->value('status'));

        // 4. 100% Gift Card Prepaid Split Order -> instant capture, legs='accepted', status_event logged, NO gateway session, AND auto-print enqueued!
        $gcFullCode = 'GC-FULL-1000';
        DB::table('gift_cards')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $this->tenantId,
            'issued_store_id' => $this->storeId,
            'code' => $gcFullCode,
            'initial_amount_paise' => 100000,
            'balance_paise' => 100000,
            'status' => 'active',
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $fullGcSplit = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Full GC Split Buyer',
            'customer_phone' => '9876511114',
            'fulfillment' => 'delivery',
            'payment_method' => 'razorpay',
            'gift_card_code' => $gcFullCode,
            'address' => '45 Jayanagar',
            'lines' => [
                ['store_item_id' => $itemSplitA, 'qty' => 1],
                ['store_item_id' => $itemSplitBOrigin, 'qty' => 1],
            ],
        ])->assertCreated();

        $fullGcOrderId = (string) $fullGcSplit->json('data.id');
        $this->assertSame('captured', $fullGcSplit->json('data.payment_status'));
        $this->assertSame('accepted', $fullGcSplit->json('data.status'));
        $this->assertNull($fullGcSplit->json('data.payment'), '100% GC order must not initiate a gateway session');
        $this->assertSame(
            ['accepted', 'accepted'],
            DB::table('order_fulfillments')->where('order_id', $fullGcOrderId)->orderBy('leg_index')->pluck('status')->all()
        );
        $this->assertDatabaseHas('order_status_events', [
            'order_id' => $fullGcOrderId,
            'from_status' => 'awaiting_payment',
            'to_status' => 'accepted',
        ]);
        $this->assertGreaterThan(
            0,
            DB::table('print_jobs')->where('tenant_id', $this->tenantId)->where('order_id', $fullGcOrderId)->count(),
            '100% GC prepaid order must still enqueue auto-print jobs'
        );

        // 5. ₹0 Prepaid Order (100% Coupon) -> auto-captured, auto-confirmed to 'accepted', NO ₹0 payment gateway session!
        $freeCouponId = (string) Str::uuid7();
        DB::table('coupons')->insert([
            'id' => $freeCouponId,
            'tenant_id' => $this->tenantId,
            'code' => 'FREE100',
            'kind' => 'percent',
            'value' => 100,
            'status' => 'active',
            'max_redemptions' => 10,
            'redeemed_count' => 0,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $zeroPrepaid = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Free Coupon Buyer',
            'customer_phone' => '9876511115',
            'fulfillment' => 'delivery',
            'address' => '55 Residency Road',
            'payment_method' => 'razorpay',
            'coupon_code' => 'FREE100',
            'lines' => [['store_item_id' => $itemMain, 'qty' => 1]],
        ])->assertCreated();

        $zeroOrderId = (string) $zeroPrepaid->json('data.id');
        $this->assertSame(0, (int) $zeroPrepaid->json('data.total_paise'));
        $this->assertSame('captured', $zeroPrepaid->json('data.payment_status'));
        $this->assertSame('accepted', $zeroPrepaid->json('data.status'));
        $this->assertNull($zeroPrepaid->json('data.payment'), '₹0 prepaid order must NOT launch a payment gateway session');
        $this->assertDatabaseHas('coupon_redemptions', [
            'order_id' => $zeroOrderId,
            'status' => 'applied',
        ]);

        // Verify orderAutoConfirm = false keeps both COD and ₹0 prepaid orders at 'placed'
        $store = Store::withoutTenancy()->findOrFail($this->storeId);
        $s = is_array($store->settings) ? $store->settings : [];
        $s['online_store']['basics']['orderAutoConfirm'] = false;
        $store->update(['settings' => $s]);

        $codManual = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Manual COD',
            'customer_phone' => '9876511116',
            'fulfillment' => 'delivery',
            'address' => '56 Residency Road',
            'payment_method' => 'cod',
            'lines' => [['store_item_id' => $itemMain, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame('placed', $codManual->json('data.status'));

        $zeroManual = $this->postJson("/api/v1/public/stores/{$this->storeSlug}/checkout", [
            'customer_name' => 'Manual Free',
            'customer_phone' => '9876511117',
            'fulfillment' => 'delivery',
            'address' => '57 Residency Road',
            'payment_method' => 'razorpay',
            'coupon_code' => 'FREE100',
            'lines' => [['store_item_id' => $itemMain, 'qty' => 1]],
        ])->assertCreated();
        $this->assertSame('captured', $zeroManual->json('data.payment_status'));
        $this->assertSame('placed', $zeroManual->json('data.status'));
        $this->assertNull($zeroManual->json('data.payment'));

        // Verify public order tracking token also resolves via StorefrontCustomerAuthService
        $tok = app(StorefrontCustomerAuthService::class)->makeOrderTrackingToken($zeroOrderId, $this->tenantId);
        $this->assertSame($tok, (string) $zeroPrepaid->json('data.tracking_token'));
    }
}
