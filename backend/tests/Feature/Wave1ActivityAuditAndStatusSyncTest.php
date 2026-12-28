<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Reporting\Http\Controllers\ActivityController;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\AuditLog;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Console\Scheduling\Schedule;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class Wave1ActivityAuditAndStatusSyncTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    /**
     * @return array{tenant: Tenant, store: Store, owner: User}
     */
    private function bootMerchant(string $slug): array
    {
        $this->seed();

        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $res = $this->postJson('/api/v1/platform/tenants', [
            'owner_name' => 'Owner '.Str::upper($slug),
            'email' => "owner@{$slug}.test",
            'password' => 'Password@123',
            'business_name' => 'Business '.Str::upper($slug),
            'slug' => $slug,
            'kind' => 'single_store',
            'plan_code' => 'enterprise',
        ])->assertCreated();

        $tenantId = (string) $res->json('data.id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $tenant = Tenant::query()->findOrFail($tenantId);
        $store = Store::withoutTenancy()->where('tenant_id', $tenantId)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->must_change_password = false;
        $owner->save();

        $this->actingAs($owner)->withSession([
            'tenant_id' => $tenantId,
            'active_store_id' => (string) $store->id,
        ]);

        return ['tenant' => $tenant, 'store' => $store, 'owner' => $owner];
    }

    public function test_settings_diff_helper_flattens_and_redacts_secrets_without_corrupting_domain_fields(): void
    {
        $before = [
            'name' => 'Alpha Store',
            'pincode' => '560001',
            'barcode' => '8901234567890',
            'hsn_code' => '1006',
            'online_store' => [
                'delivery' => [
                    'requireOtp' => false,
                    'fee_paise' => 2500,
                ],
            ],
            'webhook_secret' => 'whsec_old_12345',
            'supervisor_pin' => '1234',
        ];

        $after = [
            'name' => 'Alpha Supermart',
            'pincode' => '560002',
            'barcode' => '8901234567890',
            'hsn_code' => '1006',
            'online_store' => [
                'delivery' => [
                    'requireOtp' => true,
                    'fee_paise' => 3500,
                ],
            ],
            'webhook_secret' => 'whsec_new_99999',
            'supervisor_pin' => '9876',
        ];

        $diff = SettingsDiffHelper::diff($before, $after);

        $this->assertSame('Alpha Store', $diff['before']['name']);
        $this->assertSame('Alpha Supermart', $diff['after']['name']);
        $this->assertSame('560001', $diff['before']['pincode']);
        $this->assertSame('560002', $diff['after']['pincode']);
        $this->assertArrayNotHasKey('barcode', $diff['before']);
        $this->assertArrayNotHasKey('hsn_code', $diff['before']);
        $this->assertFalse($diff['before']['online_store.delivery.requireOtp']);
        $this->assertTrue($diff['after']['online_store.delivery.requireOtp']);
        $this->assertSame('[REDACTED]', $diff['before']['webhook_secret']);
        $this->assertSame('[REDACTED]', $diff['after']['webhook_secret']);
        $this->assertSame('[REDACTED]', $diff['before']['supervisor_pin']);
        $this->assertSame('[REDACTED]', $diff['after']['supervisor_pin']);

        $rows = SettingsDiffHelper::buildDiffRows($diff['before'], $diff['after']);
        $byField = collect($rows)->keyBy('field');
        $this->assertTrue($byField->has('webhook_secret'));
        $this->assertSame('changed', $byField->get('webhook_secret')['change_type']);
        $this->assertSame('changed', $byField->get('online_store.delivery.requireOtp')['change_type']);
    }

    public function test_audit_log_write_and_activity_controller_index_show_and_store_settings_diff(): void
    {
        $ctx = $this->bootMerchant('audit-wave1');
        $tenantId = (string) $ctx['tenant']->id;
        $storeId = (string) $ctx['store']->id;
        $ownerId = (string) $ctx['owner']->id;

        // 1. AuditLog::write() handles non-UUID subjectId safely and delegates to ActivityLogger
        AuditLog::write($tenantId, $ownerId, 'settings.webhook_rotated', 'non-uuid-key-123', [
            'webhook_secret' => 'super-secret-value',
            'store_id' => $storeId,
            'before' => ['endpoint' => 'https://old.example/hook'],
            'after' => ['endpoint' => 'https://new.example/hook'],
        ]);

        $written = DB::table('audit_logs')
            ->where('tenant_id', $tenantId)
            ->where('action', 'settings.webhook_rotated')
            ->first();

        $this->assertNotNull($written);
        $this->assertNull($written->subject_id);
        $this->assertSame('settings', $written->module);
        $this->assertSame($storeId, $written->store_id);
        $meta = json_decode((string) $written->metadata, true);
        $this->assertSame('non-uuid-key-123', $meta['raw_subject_id'] ?? null);
        $this->assertSame('[REDACTED]', $meta['webhook_secret'] ?? null);

        // 2. Store settings update logs field-level diff via StoreController
        $this->putJson("/api/v1/stores/{$storeId}", [
            'name' => 'Audit Flagship Store',
            'gst_pricing_mode' => 'exclusive',
        ])->assertOk();

        $storeAudit = DB::table('audit_logs')
            ->where('tenant_id', $tenantId)
            ->where('action', 'store.settings_updated')
            ->orderByDesc('created_at')
            ->first();

        $this->assertNotNull($storeAudit);
        $this->assertSame('settings', $storeAudit->module);
        $this->assertSame($storeId, $storeAudit->subject_id);
        $afterVals = json_decode((string) $storeAudit->after_values, true);
        $this->assertSame('Audit Flagship Store', $afterVals['name'] ?? null);
        $this->assertSame('exclusive', $afterVals['gst_pricing_mode'] ?? null);

        // 3. ActivityController::index() returns ISO timestamps, summary KPIs, and store_id filter
        $indexRes = $this->getJson("/api/v1/activity?store_id={$storeId}")->assertOk();
        $indexData = $indexRes->json('data');
        $this->assertNotEmpty($indexData['items']);
        $this->assertArrayHasKey('summary', $indexData);
        $this->assertGreaterThanOrEqual(2, (int) $indexData['summary']['settings_changes']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/', (string) $indexData['items'][0]['created_at']);

        // 4. ActivityController::show() returns diff_rows, actor, store, related_events, and ISO created_at
        $showReq = Request::create("/api/v1/activity/{$storeAudit->id}", 'GET');
        $showReq->setLaravelSession(app('session.store'));
        $showReq->session()->put('tenant_id', $tenantId);
        $showReq->setUserResolver(fn () => $ctx['owner']);

        $showRes = app(ActivityController::class)->show($showReq, (string) $storeAudit->id);
        $this->assertSame(200, $showRes->getStatusCode());
        $showPayload = $showRes->getData(true)['data'];
        $this->assertSame((string) $storeAudit->id, $showPayload['id']);
        $this->assertSame('store.settings_updated', $showPayload['action']);
        $this->assertNotEmpty($showPayload['diff_rows']);
        $this->assertSame($storeId, $showPayload['store']['id']);
        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/', (string) $showPayload['created_at']);
    }

    public function test_effective_status_sync_for_gift_cards_coupons_promotions_support_and_po_receive(): void
    {
        $ctx = $this->bootMerchant('sync-wave1');
        $tenantId = (string) $ctx['tenant']->id;
        $storeId = (string) $ctx['store']->id;
        $ownerId = (string) $ctx['owner']->id;

        Carbon::setTestNow(Carbon::create(2026, 12, 27, 15, 0, 0, 'Asia/Kolkata'));

        // --- Gift Card #15 status sync (active vs expired without prior lookup) ---
        $activeGc = $this->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 10000,
            'expires_at' => '2026-12-31',
        ])->assertCreated()->json('data');

        $expiredGc = $this->postJson('/api/v1/gift-cards', [
            'initial_amount_paise' => 20000,
            'expires_at' => '2026-12-20',
        ])->assertCreated()->json('data');

        $this->assertSame('active', $activeGc['effective_status']);
        $this->assertSame('expired', $expiredGc['effective_status']);

        $gcActiveList = $this->getJson('/api/v1/gift-cards?status=active')->assertOk()->json('data');
        $this->assertCount(1, $gcActiveList['cards']);
        $this->assertSame($activeGc['id'], $gcActiveList['cards'][0]['id']);
        $this->assertSame(1, (int) $gcActiveList['summary']['active_cards']);

        $gcExpiredList = $this->getJson('/api/v1/gift-cards?status=expired')->assertOk()->json('data');
        $this->assertCount(1, $gcExpiredList['cards']);
        $this->assertSame($expiredGc['id'], $gcExpiredList['cards'][0]['id']);
        $this->assertSame('expired', $gcExpiredList['cards'][0]['effective_status']);

        // --- Coupon #15 status sync (active vs expired vs cap_reached) ---
        $this->postJson('/api/v1/coupons', [
            'code' => 'LIVE10',
            'kind' => 'percent',
            'value' => 10,
            'expires_at' => '2027-01-10',
        ])->assertCreated();

        $this->postJson('/api/v1/coupons', [
            'code' => 'OLD10',
            'kind' => 'percent',
            'value' => 10,
            'expires_at' => '2026-12-20',
        ])->assertCreated();

        $cappedId = (string) $this->postJson('/api/v1/coupons', [
            'code' => 'CAP5',
            'kind' => 'fixed',
            'value' => 50,
            'max_redemptions' => 2,
        ])->assertCreated()->json('data.id');
        DB::table('coupons')->where('id', $cappedId)->update(['redeemed_count' => 2]);

        $couponsSummary = $this->getJson('/api/v1/coupons?with_summary=1&status=active')->assertOk()->json('data');
        $this->assertCount(1, $couponsSummary['items']);
        $this->assertSame('LIVE10', $couponsSummary['items'][0]['code']);
        $this->assertSame(1, (int) $couponsSummary['summary']['active_coupons']);

        $expiredCoupons = $this->getJson('/api/v1/coupons?status=expired')->assertOk()->json('data');
        $this->assertCount(1, $expiredCoupons);
        $this->assertSame('OLD10', $expiredCoupons[0]['code']);
        $this->assertSame('expired', $expiredCoupons[0]['effective_status']);

        $cappedCoupons = $this->getJson('/api/v1/coupons?status=cap_reached')->assertOk()->json('data');
        $this->assertCount(1, $cappedCoupons);
        $this->assertSame('CAP5', $cappedCoupons[0]['code']);
        $this->assertSame('cap_reached', $cappedCoupons[0]['effective_status']);

        // --- Promotion #15 status sync (scheduled / expired / active) ---
        $this->postJson('/api/v1/promotions', [
            'name' => 'Live Promo',
            'promo_type' => 'discount',
            'discount_type' => 'percent',
            'get_discount_bps' => 1000,
            'starts_at' => '2026-12-26',
            'ends_at' => '2026-12-30',
        ])->assertCreated();

        $this->postJson('/api/v1/promotions', [
            'name' => 'Future Promo',
            'promo_type' => 'discount',
            'discount_type' => 'percent',
            'get_discount_bps' => 1500,
            'starts_at' => '2027-01-05',
            'ends_at' => '2027-01-10',
        ])->assertCreated();

        $this->postJson('/api/v1/promotions', [
            'name' => 'Past Promo',
            'promo_type' => 'discount',
            'discount_type' => 'percent',
            'get_discount_bps' => 2000,
            'starts_at' => '2026-12-01',
            'ends_at' => '2026-12-20',
        ])->assertCreated();

        $scheduledPromos = $this->getJson('/api/v1/promotions?status=scheduled')->assertOk()->json('data');
        $this->assertCount(1, $scheduledPromos);
        $this->assertSame('Future Promo', $scheduledPromos[0]['name']);
        $this->assertSame('scheduled', $scheduledPromos[0]['effective_status']);

        $expiredPromos = $this->getJson('/api/v1/promotions?status=expired')->assertOk()->json('data');
        $this->assertCount(1, $expiredPromos);
        $this->assertSame('Past Promo', $expiredPromos[0]['name']);
        $this->assertSame('expired', $expiredPromos[0]['effective_status']);

        // --- Support Ticket #15: escalated ticket allows status='escalated' in tenantUpdate & tenantReply + ISO timestamps ---
        $ticket = $this->postJson('/api/v1/support/tickets', [
            'category' => 'platform_bug',
            'subject' => 'Escalated ticket status sync test',
            'description' => 'Verifying escalated status update and ISO timestamps.',
            'priority' => 'high',
        ])->assertCreated()->json('data');

        $this->assertMatchesRegularExpression('/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/', (string) $ticket['created_at']);

        $this->postJson("/api/v1/support/tickets/{$ticket['id']}/escalate", [
            'reason' => 'Needs platform team review immediately.',
        ])->assertOk();

        $this->patchJson("/api/v1/support/tickets/{$ticket['id']}", [
            'status' => 'escalated',
            'priority' => 'urgent',
        ])->assertOk()
            ->assertJsonPath('data.status', 'escalated')
            ->assertJsonPath('data.priority', 'urgent');

        $this->postJson("/api/v1/support/tickets/{$ticket['id']}/reply", [
            'body' => 'Adding follow-up details while escalated.',
            'next_status' => 'escalated',
        ])->assertOk()
            ->assertJsonPath('data.status', 'escalated');

        // --- PO Receive #15: ReceivePurchase::receiveExisting sets lifecycle_stage='payment_clearance' ---
        app(TenantContext::class)->setTenantId($tenantId);
        $product = Product::query()->first();
        $storeItem = StoreItem::query()->create([
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'master_product_id' => $product?->id,
            'name' => 'PO Sync Rice',
            'sku' => 'PO-RICE-01',
            'mrp_paise' => 10000,
            'selling_price_paise' => 9500,
            'cost_price_paise' => 7000,
            'gst_bps' => 500,
            'is_active' => true,
        ]);
        $storeItemId = (string) $storeItem->id;

        $supplierId = (string) Str::uuid7();
        DB::table('suppliers')->insert([
            'id' => $supplierId,
            'tenant_id' => $tenantId,
            'name' => 'Wave1 Supplier',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $received = app(ReceivePurchase::class)->receiveExisting($ctx['store'], $supplierId, [
            [
                'store_item_id' => $storeItemId,
                'qty' => 10,
                'cost_paise' => 7000,
            ],
        ]);

        $receivedPo = DB::table('purchase_orders')->where('id', $received['purchase_order_id'])->first();
        $this->assertNotNull($receivedPo);
        $this->assertSame('received', $receivedPo->status);
        $this->assertSame('payment_clearance', $receivedPo->lifecycle_stage);
    }

    public function test_all_scheduled_console_jobs_use_asia_kolkata_timezone(): void
    {
        $events = app(Schedule::class)->events();
        $this->assertNotEmpty($events);

        foreach ($events as $event) {
            $this->assertSame(
                'Asia/Kolkata',
                $event->timezone,
                'Scheduled task ['.($event->command ?? $event->description ?? 'closure').'] must use Asia/Kolkata timezone.'
            );
        }
    }
}
