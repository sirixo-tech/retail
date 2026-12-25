<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\TaxClass;
use App\Modules\Fleet\Models\FleetGpsDevice;
use App\Modules\Fleet\Models\FleetTrip;
use App\Modules\Fleet\Models\FleetVehicle;
use App\Modules\Identity\Models\User;
use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Inventory\Actions\AddStoreItems;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Orders\Services\ThirdPartyDeliveryService;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Organizations\Services\OrganizationCentralSupplyService;
use App\Modules\Pos\Models\Sale;
use App\Modules\Pos\Services\MaskedCallingService;
use App\Modules\Printing\Drivers\EscposDriver;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Services\PairingService;
use App\Modules\Printing\Services\UpiVpaResolver;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Services\EInvoiceService;
use App\Services\EWayBillJsonBuilder;
use App\Services\InventoryReportService;
use App\Support\LocalizationHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use InvalidArgumentException;
use ReflectionMethod;
use RuntimeException;
use Tests\TestCase;
use ZipArchive;

class WaveP6FinalGapClosureTest extends TestCase
{
    use RefreshDatabase;

    protected function tearDown(): void
    {
        Carbon::setTestNow();
        parent::tearDown();
    }

    /**
     * @return array{tenant: Tenant, store: Store, owner: User, session: array<string, string>, counter_id: string}
     */
    private function createMerchant(string $slug, string $planCode = 'enterprise', string $kind = 'single_store'): array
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
            'kind' => $kind,
            'plan_code' => $planCode,
        ])->assertCreated();

        $tenantId = (string) $res->json('data.id');
        $this->postJson('/api/v1/auth/platform/logout')->assertOk();

        $tenant = Tenant::query()->findOrFail($tenantId);
        $store = Store::withoutTenancy()->where('tenant_id', $tenantId)->firstOrFail();
        $owner = User::query()->where('email', "owner@{$slug}.test")->firstOrFail();
        $owner->must_change_password = false;
        $owner->save();
        $counterId = (string) DB::table('counters')->where('store_id', $store->id)->value('id');
        if ($counterId === '') {
            $counterId = (string) Str::uuid7();
            DB::table('counters')->insert([
                'id' => $counterId,
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'name' => 'Counter 1',
                'code' => 'CNT-1',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return [
            'tenant' => $tenant,
            'store' => $store,
            'owner' => $owner,
            'session' => ['tenant_id' => $tenantId, 'active_store_id' => (string) $store->id],
            'counter_id' => $counterId,
        ];
    }

    private function setFeatureOverride(string $tenantId, string $featureKey, int $value): void
    {
        $featureId = (string) DB::table('features')->where('key', $featureKey)->value('id');
        $this->assertNotEmpty($featureId, "Expected seeded feature '{$featureKey}' to exist.");

        $existing = DB::table('tenant_feature_overrides')
            ->where('tenant_id', $tenantId)
            ->where('feature_id', $featureId)
            ->first();
        if ($existing) {
            DB::table('tenant_feature_overrides')
                ->where('id', $existing->id)
                ->update(['value' => (string) $value, 'updated_at' => now()]);
        } else {
            DB::table('tenant_feature_overrides')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'feature_id' => $featureId,
                'value' => (string) $value,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function test_high08_3pl_cod_subtracts_gift_card_and_driver_list_returns_ledger_cod_in_hand_and_enforces_staff_limit(): void
    {
        $m = $this->createMerchant('w6-high08', 'enterprise');
        $tenantId = (string) $m['tenant']->id;
        $storeId = (string) $m['store']->id;

        // 1. ThirdPartyDeliveryService subtracts gift_card_discount_paise from cod_amount_inr (clamped at 0)
        $capturedPayloads = [];
        Http::fake([
            'https://api.shadowfax.example.test/*' => function ($request) use (&$capturedPayloads) {
                $capturedPayloads[] = $request->data();

                return Http::response(['tracking_id' => 'SFX-TRK-001'], 200);
            },
        ]);

        $orderId1 = (string) Str::uuid7();
        $orderId2 = (string) Str::uuid7();
        DB::table('orders')->insert([
            [
                'id' => $orderId1,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'number' => 'ORD-3PL-1',
                'channel' => 'web',
                'status' => 'ready',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'payment_status' => 'pending',
                'customer_name' => 'Riya',
                'customer_phone' => '9876500011',
                'subtotal_paise' => 100000,
                'total_paise' => 100000,
                'gift_card_discount_paise' => 25000,
                'address_snapshot' => json_encode(['line1' => '12 MG Road', 'pincode' => '560001']),
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => $orderId2,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'number' => 'ORD-3PL-2',
                'channel' => 'web',
                'status' => 'ready',
                'fulfillment' => 'delivery',
                'payment_method' => 'cod',
                'payment_status' => 'pending',
                'customer_name' => 'Riya',
                'customer_phone' => '9876500011',
                'subtotal_paise' => 10000,
                'total_paise' => 10000,
                'gift_card_discount_paise' => 15000,
                'address_snapshot' => json_encode(['line1' => '12 MG Road', 'pincode' => '560001']),
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ]);

        $svc = app(ThirdPartyDeliveryService::class);
        $cfg = ['api_url' => 'https://api.shadowfax.example.test/dispatch', 'api_key' => 'test_3pl_key'];

        $res1 = $svc->dispatchOrder(DB::table('orders')->where('id', $orderId1)->first(), 'shadowfax', $cfg);
        $res2 = $svc->dispatchOrder(DB::table('orders')->where('id', $orderId2)->first(), 'shadowfax', $cfg);

        $this->assertTrue($res1['ok']);
        $this->assertTrue($res2['ok']);
        $this->assertEquals(750.0, $capturedPayloads[0]['cod_amount_inr']);
        $this->assertEquals(0.0, $capturedPayloads[1]['cod_amount_inr']);

        // 2. DeliveryDeskController::buildDriversForTenant returns ledger-based cod_in_hand_paise
        $driverRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/delivery/drivers', [
                'name' => 'Kiran Rider',
                'phone' => '+919845001122',
                'email' => 'kiran.rider@w6-high08.test',
                'pin' => '4567',
                'vehicle_type' => 'Motorcycle',
            ])->assertCreated();
        $driverUserId = (string) $driverRes->json('data.user_id');

        DB::table('rider_earnings_ledger')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'driver_user_id' => $driverUserId,
                'entry_type' => 'cod_collected',
                'amount_paise' => 80000,
                'status' => 'posted',
                'created_at' => now(),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'driver_user_id' => $driverUserId,
                'entry_type' => 'cod_remitted',
                'amount_paise' => 30000,
                'status' => 'posted',
                'created_at' => now(),
            ],
            [
                // Non-posted entry must NOT be counted
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'driver_user_id' => $driverUserId,
                'entry_type' => 'cod_collected',
                'amount_paise' => 99900,
                'status' => 'voided',
                'created_at' => now(),
            ],
        ]);

        $listRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/delivery/drivers')
            ->assertOk();
        $driverRow = collect($listRes->json('data.drivers'))->firstWhere('user_id', $driverUserId);
        $this->assertNotNull($driverRow);
        $this->assertSame(50000, (int) $driverRow['cod_in_hand_paise']);
        $this->assertArrayHasKey('cod_pending_paise', $driverRow);

        // 3. createDriver enforces limit.staff when adding a new profile, while allowing updates & unlimited (-1)
        $this->setFeatureOverride($tenantId, 'limit.staff', 2); // owner + Kiran = 2

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/delivery/drivers', [
                'name' => 'Blocked Rider',
                'phone' => '+919845009999',
                'email' => 'blocked.rider@w6-high08.test',
                'pin' => '1122',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'entitlement.limit_exceeded');

        // Updating existing driver's credentials must still work even at quota cap
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/delivery/drivers', [
                'name' => 'Kiran Rider Updated',
                'phone' => '+919845001122',
                'email' => 'kiran.rider@w6-high08.test',
                'pin' => '7890',
                'vehicle_type' => 'Scooter',
            ])->assertCreated();

        // Unlimited (-1) permits adding new drivers freely
        $this->setFeatureOverride($tenantId, 'limit.staff', -1);
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson('/api/v1/delivery/drivers', [
                'name' => 'Unlimited Rider',
                'phone' => '+919845007777',
                'email' => 'unlimited.rider@w6-high08.test',
                'pin' => '3344',
            ])->assertCreated();
    }

    public function test_high11_cash_flow_opening_float_pnl_non_cash_tenders_fifo_batches_aging_buckets_and_csv_sanitization(): void
    {
        $m = $this->createMerchant('w6-high11', 'enterprise');
        $tenantId = (string) $m['tenant']->id;
        $storeId = (string) $m['store']->id;
        $counterA = $m['counter_id'];
        $counterB = (string) Str::uuid7();
        DB::table('counters')->insert([
            'id' => $counterB,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'name' => 'Counter 2',
            'code' => 'CNT-2',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // 1. Cash Flow opening float: earliest shift per (store_id, counter_id) only
        $today = now('Asia/Kolkata')->toDateString();
        $t1 = Carbon::parse("{$today} 08:00:00", 'Asia/Kolkata')->utc();
        $t2 = Carbon::parse("{$today} 14:00:00", 'Asia/Kolkata')->utc();
        $t3 = Carbon::parse("{$today} 09:00:00", 'Asia/Kolkata')->utc();

        DB::table('shifts')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'counter_id' => $counterA,
                'user_id' => $m['owner']->id,
                'opened_at' => $t1,
                'closed_at' => $t2->copy()->subMinutes(5),
                'opening_cash_paise' => 10000,
                'status' => 'closed',
                'created_at' => $t1,
                'updated_at' => $t1,
            ],
            [
                // Second shift on Counter A carries over cash — MUST NOT be added to opening balance!
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'counter_id' => $counterA,
                'user_id' => $m['owner']->id,
                'opened_at' => $t2,
                'closed_at' => null,
                'opening_cash_paise' => 15000,
                'status' => 'open',
                'created_at' => $t2,
                'updated_at' => $t2,
            ],
            [
                // Earliest shift on Counter B — SHOULD be included!
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'counter_id' => $counterB,
                'user_id' => $m['owner']->id,
                'opened_at' => $t3,
                'closed_at' => null,
                'opening_cash_paise' => 20000,
                'status' => 'open',
                'created_at' => $t3,
                'updated_at' => $t3,
            ],
        ]);

        $cfRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/reports/v2/cash-flow?from={$today}&to={$today}")
            ->assertOk();
        $this->assertSame(30000, (int) $cfRes->json('data.kpis.opening_balance_paise'));

        // 2. P&L paymentsReceivedPaise filters out khata, wallet, gift_voucher
        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $counterA,
            'client_uuid' => (string) Str::uuid7(),
            'number' => '@SUM(A1:A2)',
            'gst_pricing_mode' => 'inclusive',
            'subtotal_paise' => 150000,
            'discount_paise' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'round_off_paise' => 0,
            'total_paise' => 150000,
            'status' => 'completed',
            'created_at' => $t3,
            'updated_at' => $t3,
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleId,
            'description_snapshot' => 'Test Item',
            'qty' => 1,
            'unit_price_paise' => 150000,
            'discount_paise' => 0,
            'taxable_paise' => 150000,
            'gst_bps' => 0,
            'cess_bps' => 0,
            'cgst_paise' => 0,
            'sgst_paise' => 0,
            'igst_paise' => 0,
            'cess_paise' => 0,
            'line_total_paise' => 150000,
            'created_at' => $t3,
            'updated_at' => $t3,
        ]);

        foreach ([
            ['cash', 50000],
            ['upi', 30000],
            ['khata', 40000],
            ['wallet', 20000],
            ['gift_voucher', 10000],
        ] as [$method, $amt]) {
            DB::table('sale_payments')->insert([
                'id' => (string) Str::uuid7(),
                'sale_id' => $saleId,
                'method' => $method,
                'amount_paise' => $amt,
                'change_paise' => 0,
                'created_at' => $t3,
                'updated_at' => $t3,
            ]);
        }

        $pnlRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson("/api/v1/reports/v2/profit-loss?from={$today}&to={$today}")
            ->assertOk();
        $this->assertSame(80000, (int) $pnlRes->json('data.cash_flow_summary.payments_received_paise'));

        // 3. FIFO stock_batches valuation uses newest remaining batches (orderByDesc('created_at'))
        $itemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $itemId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'sku' => 'FIFO-BATCH-1',
            'name_override' => 'FIFO Tea Pack',
            'cost_paise' => 1500,
            'gst_bps' => 500,
            'track_stock' => true,
            'status' => 'active',
            'created_at' => now()->subDays(10),
            'updated_at' => now()->subDays(10),
        ]);
        DB::table('stock_batches')->insert([
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_item_id' => $itemId,
                'batch_number' => 'B-OLD',
                'qty_remaining' => 10,
                'cost_paise' => 1000,
                'status' => 'active',
                'expiry_date' => now()->addMonths(6)->toDateString(),
                'created_at' => now()->subDays(5),
                'updated_at' => now()->subDays(5),
            ],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_item_id' => $itemId,
                'batch_number' => 'B-NEW',
                'qty_remaining' => 10,
                'cost_paise' => 2500,
                'status' => 'active',
                'expiry_date' => now()->addMonths(6)->toDateString(),
                'created_at' => now()->subDay(),
                'updated_at' => now()->subDay(),
            ],
        ]);

        $fifoValues = InventoryReportService::computeFifoValues($tenantId, [
            ['id' => $itemId, 'on_hand' => 10, 'cost_paise' => 1500],
        ]);
        $this->assertSame(25000, $fifoValues[$itemId]);

        // 4. Stock aging parses legacy '0-30, 31-60, 61-90, 90+' properly
        TenantSettings::merge($tenantId, [
            'report_preferences' => [
                'aging_buckets' => '0-30, 31-60, 61-90, 90+',
            ],
        ]);

        foreach ([15, 45, 75, 120] as $idx => $ageDays) {
            $ageItemId = (string) Str::uuid7();
            $ts = now()->subDays($ageDays);
            DB::table('store_items')->insert([
                'id' => $ageItemId,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'sku' => "AGE-{$idx}",
                'name_override' => "Age Item {$ageDays}",
                'cost_paise' => 1000,
                'gst_bps' => 0,
                'track_stock' => true,
                'status' => 'active',
                'created_at' => $ts,
                'updated_at' => $ts,
            ]);
            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $storeId,
                'store_item_id' => $ageItemId,
                'on_hand' => 5,
                'reserved' => 0,
                'created_at' => $ts,
                'updated_at' => $ts,
            ]);
        }

        $aging = app(InventoryReportService::class)->stockAgingReport($tenantId);
        $this->assertSame('0 - 30 days', $aging['buckets']['0_30']['label']);
        $this->assertSame('31 - 60 days', $aging['buckets']['31_60']['label']);
        $this->assertSame('61 - 90 days', $aging['buckets']['61_90']['label']);
        $this->assertSame('90+ days', $aging['buckets']['90_plus']['label']);
        $this->assertSame(1, $aging['buckets']['0_30']['count']);
        $this->assertSame(1, $aging['buckets']['31_60']['count']);
        $this->assertSame(1, $aging['buckets']['61_90']['count']);
        $this->assertSame(1, $aging['buckets']['90_plus']['count']);

        // 5. CSV Formula Injection neutralization in ActivityController::export & ProjectOpsController::accountingExport
        DB::table('audit_logs')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'actor_id' => $m['owner']->id,
            'module' => 'security',
            'action' => '+1+1',
            'entity_type' => 'item',
            'entity_label' => '=CMD|\' /C calc\'!A0',
            'status' => 'success',
            'severity' => 'info',
            'created_at' => now(),
        ]);

        $actCsv = $this->actingAs($m['owner'])->withSession($m['session'])
            ->get('/api/v1/activity/export')
            ->assertOk()
            ->streamedContent();
        $this->assertStringContainsString("'+1+1", $actCsv);
        $this->assertStringContainsString("'=CMD|", $actCsv);

        DB::table('stores')->where('id', $storeId)->update(['name' => '=HYPERLINK("http://evil.test","Click")']);
        $acctCsv = $this->actingAs($m['owner'])->withSession($m['session'])
            ->get('/api/v1/reports/accounting-export?format=csv')
            ->assertOk()
            ->streamedContent();
        $this->assertStringContainsString("'@SUM(A1:A2)", $acctCsv);
        $this->assertStringContainsString("'=HYPERLINK(", $acctCsv);
    }

    public function test_high12_staff_and_product_plan_limits_d5_tax_preservation_and_org_central_supply_blank_sku(): void
    {
        $single = $this->createMerchant('w6-high12-s', 'enterprise', 'single_store');
        $org = $this->createMerchant('w6-high12-org', 'enterprise', 'organization');

        $singleTenantId = (string) $single['tenant']->id;
        $orgTenantId = (string) $org['tenant']->id;

        // 1. StaffController & OrganizationTeamController enforce limit.staff under lock (preserving -1 unlimited)
        $this->setFeatureOverride($singleTenantId, 'limit.staff', 1); // Owner occupies slot 1
        $this->actingAs($single['owner'])->withSession($single['session'])
            ->postJson('/api/v1/staff', [
                'name' => 'Blocked Cashier',
                'email' => 'blocked.cashier@w6-high12.test',
                'password' => 'Password@123',
                'role' => 'cashier',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'entitlement.limit_exceeded');

        $this->setFeatureOverride($singleTenantId, 'limit.staff', -1);
        $this->actingAs($single['owner'])->withSession($single['session'])
            ->postJson('/api/v1/staff', [
                'name' => 'Allowed Cashier',
                'email' => 'allowed.cashier@w6-high12.test',
                'password' => 'Password@123',
                'role' => 'cashier',
            ])
            ->assertCreated();

        $this->setFeatureOverride($orgTenantId, 'limit.staff', 1); // Org owner occupies slot 1
        $this->actingAs($org['owner'])->withSession($org['session'])
            ->postJson('/api/v1/organization/team', [
                'name' => 'Blocked HQ Mgr',
                'email' => 'blocked.hq@w6-high12.test',
                'role' => 'operations_manager',
                'password' => 'Password@123',
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'entitlement.limit_exceeded');

        $this->setFeatureOverride($orgTenantId, 'limit.staff', -1);
        $this->actingAs($org['owner'])->withSession($org['session'])
            ->postJson('/api/v1/organization/team', [
                'name' => 'Allowed HQ Mgr',
                'email' => 'allowed.hq@w6-high12.test',
                'role' => 'operations_manager',
                'password' => 'Password@123',
            ])
            ->assertCreated();

        // 2. AddStoreItems::manual batch variant limit.products enforcement (atomic rollback!)
        $this->setFeatureOverride($singleTenantId, 'limit.products', 2);
        $addItems = app(AddStoreItems::class);

        $threwLimit = false;
        try {
            $addItems->manual($single['store'], [
                'name' => 'Cotton Tee',
                'sku' => 'TEE-BASE',
                'selling_price_paise' => 49900,
                'variants' => [
                    ['name' => 'S', 'sku' => 'TEE-S', 'selling_price_paise' => 49900],
                    ['name' => 'M', 'sku' => 'TEE-M', 'selling_price_paise' => 49900],
                    ['name' => 'L', 'sku' => 'TEE-L', 'selling_price_paise' => 49900],
                ],
            ]);
        } catch (InvalidArgumentException $e) {
            $threwLimit = $e->getMessage() === 'limit.products';
        }
        $this->assertTrue($threwLimit, 'Creating 3 variants with limit.products=2 must throw limit.products.');
        $this->assertSame(0, StoreItem::withoutGlobalScopes()->where('tenant_id', $singleTenantId)->count());

        // Creating 2 variants fits within limit.products=2
        $twoCreated = $addItems->manual($single['store'], [
            'name' => 'Cotton Tee',
            'sku' => 'TEE-BASE',
            'selling_price_paise' => 49900,
            'variants' => [
                ['name' => 'S', 'sku' => 'TEE-S', 'selling_price_paise' => 49900],
                ['name' => 'M', 'sku' => 'TEE-M', 'selling_price_paise' => 49900],
            ],
        ]);
        $this->assertCount(2, $twoCreated['created_ids']);

        // 3. StoreItemController::assignWarehouseItem & OpeningStockService enforce limit.products
        $warehouseId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $warehouseId,
            'tenant_id' => $singleTenantId,
            'name' => 'Central WH',
            'code' => 'WH-1',
            'public_slug' => 'w6-central-wh',
            'location_role' => 'warehouse',
            'status' => 'active',
            'timezone' => 'Asia/Kolkata',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $warehouse = Store::withoutTenancy()->findOrFail($warehouseId);

        $this->actingAs($single['owner'])->withSession($single['session'])
            ->postJson("/api/v1/stores/{$warehouseId}/items/warehouse-assign", [
                'name' => 'Blocked Warehouse SKU',
                'sku' => 'WH-BLOCKED-1',
                'cost_paise' => 1000,
                'selling_price_paise' => 2000,
            ])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'entitlement.limit_exceeded');

        $sourceItem = StoreItem::withoutGlobalScopes()->findOrFail($twoCreated['created_ids'][0]);
        $openingBlocked = false;
        try {
            app(OpeningStockService::class)->resolveOrProvisionItem($warehouse, $sourceItem);
        } catch (RuntimeException $e) {
            $openingBlocked = str_contains($e->getMessage(), 'entitlement.limit_exceeded');
        }
        $this->assertTrue($openingBlocked, 'OpeningStockService::resolveOrProvisionItem must enforce limit.products.');

        // 4. D5 Tax Preservation in AddStoreItems (createSingleItem null gst_bps + fromCatalog cess_bps & hsn_code)
        $this->setFeatureOverride($singleTenantId, 'limit.products', -1);
        DB::table('stores')->where('id', $single['store']->id)->update(['default_gst_bps' => 1800, 'state_code' => 'KA']);
        $single['store']->refresh();

        $blankGst = $addItems->manual($single['store'], [
            'name' => 'Inherited Tax Product',
            'sku' => 'D5-NULL-GST',
            'selling_price_paise' => 11800,
        ]);
        $blankItem = StoreItem::withoutGlobalScopes()->findOrFail($blankGst['id']);
        $this->assertNull($blankItem->gst_bps);

        $calcInherited = app(OrderTaxCalculator::class)->calculate($single['store'], [
            ['item' => $blankItem, 'qty' => 1, 'unit_price_paise' => 11800],
        ]);
        $this->assertSame(1800, $calcInherited['lines'][0]['gst_bps']);

        $zeroGst = $addItems->manual($single['store'], [
            'name' => 'Explicit Exempt Product',
            'sku' => 'D5-ZERO-GST',
            'selling_price_paise' => 10000,
            'gst_bps' => 0,
        ]);
        $zeroItem = StoreItem::withoutGlobalScopes()->findOrFail($zeroGst['id']);
        $this->assertSame(0, $zeroItem->gst_bps);

        $taxClass = TaxClass::query()->create([
            'name' => 'Aerated Drinks 28% + 12% Cess',
            'hsn' => '22021010',
            'gst_bps' => 2800,
            'cess_bps' => 1200,
            'effective_from' => now()->toDateString(),
        ]);
        $masterProd = Product::query()->create([
            'name' => 'Sparkling Cola 500ml',
            'tax_class_id' => $taxClass->id,
            'status' => 'published',
            'reference_mrp_paise' => 4000,
        ]);

        $catImport = $addItems->fromCatalog($single['store'], [
            ['master_product_id' => (string) $masterProd->id, 'mrp_paise' => 4000],
        ], 0);
        $this->assertCount(1, $catImport['added']);
        $importedItem = StoreItem::withoutGlobalScopes()->findOrFail($catImport['added'][0]['id']);
        $this->assertSame(2800, (int) $importedItem->gst_bps);
        $this->assertSame(1200, (int) $importedItem->cess_bps);
        $this->assertSame('22021010', $importedItem->hsn_code);

        // 5. OrganizationCentralSupplyService short-circuits when BOTH master_product_id and sku are blank
        $member = $this->createMerchant('w6-h12-mem', 'enterprise', 'single_store');
        DB::table('tenants')->where('id', $member['tenant']->id)->update(['organization_id' => $orgTenantId]);
        DB::table('tenants')->where('id', $orgTenantId)->update(['settings' => json_encode(['central_supply_enabled' => true])]);

        $orgWhId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $orgWhId,
            'tenant_id' => $orgTenantId,
            'name' => 'Org Central Hub',
            'code' => 'ORG-WH',
            'public_slug' => 'w6-org-central-hub',
            'location_role' => 'warehouse',
            'status' => 'active',
            'timezone' => 'Asia/Kolkata',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $orgItemId = (string) Str::uuid7();
        DB::table('store_items')->insert([
            'id' => $orgItemId,
            'tenant_id' => $orgTenantId,
            'store_id' => $orgWhId,
            'sku' => 'ORG-REAL-SKU',
            'name_override' => 'Central Sugar 1kg',
            'cost_paise' => 4000,
            'gst_bps' => 500,
            'track_stock' => true,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_balances')->insert([
            'id' => (string) Str::uuid7(),
            'store_id' => $orgWhId,
            'store_item_id' => $orgItemId,
            'on_hand' => 50,
            'reserved' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('org_catalog_items')->insert([
            'id' => (string) Str::uuid7(),
            'organization_id' => $orgTenantId,
            'org_warehouse_id' => $orgWhId,
            'org_store_item_id' => $orgItemId,
            'master_product_id' => null,
            'canonical_sku' => 'ORG-REAL-SKU',
            'name' => 'Central Sugar 1kg',
            'cost_paise' => 4000,
            'wholesale_price_paise' => 4200,
            'mrp_paise' => 5000,
            'gst_bps' => 500,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('org_warehouse_enrollments')->insert([
            'id' => (string) Str::uuid7(),
            'organization_id' => $orgTenantId,
            'org_warehouse_id' => $orgWhId,
            'member_tenant_id' => $member['tenant']->id,
            'member_store_id' => $member['store']->id,
            'enrollment_mode' => 'both',
            'pricing_mode' => 'at_cost',
            'is_active' => true,
            'priority' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $blankMemberItem = new StoreItem([
            'tenant_id' => $member['tenant']->id,
            'store_id' => $member['store']->id,
            'master_product_id' => null,
            'sku' => '   ',
            'track_stock' => true,
        ]);

        $centralSvc = app(OrganizationCentralSupplyService::class);
        $this->assertNull($centralSvc->resolveDirectOnlineFulfillment($member['store'], [[$blankMemberItem, 2.0, 5000, 'Blank Item']]));
        $this->assertSame(0.0, $centralSvc->availableDirectOnlineStockForItem($member['store'], $blankMemberItem));

        // Real matching SKU succeeds cleanly (and locks stock_balances inside transaction)
        $matchingMemberItem = new StoreItem([
            'tenant_id' => $member['tenant']->id,
            'store_id' => $member['store']->id,
            'master_product_id' => null,
            'sku' => 'org-real-sku',
            'track_stock' => true,
        ]);
        $matched = DB::transaction(fn () => $centralSvc->resolveDirectOnlineFulfillment(
            $member['store'],
            [[$matchingMemberItem, 2.0, 5000, 'Central Sugar 1kg']]
        ));
        $this->assertNotNull($matched);
        $this->assertSame($orgWhId, (string) $matched['org_warehouse']->id);
    }

    public function test_high14_organization_banners_timezone_normalization_and_utc_midnight_evaluation(): void
    {
        $org = $this->createMerchant('w6-high14-org', 'enterprise', 'organization');
        $orgId = (string) $org['tenant']->id;
        DB::table('tenants')->where('id', $orgId)->update([
            'settings' => json_encode(['timezone' => 'Asia/Kolkata']),
        ]);

        // 1. Save date-only banner schedule -> normalized to IST startOfDay/endOfDay in UTC
        $createRes = $this->actingAs($org['owner'])->withSession($org['session'])
            ->postJson('/api/v1/organization/banners', [
                'title' => 'Christmas Flash Sale',
                'image_url' => '/branding/xmas.jpg',
                'starts_at' => '2026-12-25',
                'ends_at' => '2026-12-25',
                'is_active' => true,
            ])->assertCreated();

        $bannerId = (string) $createRes->json('data.created_id');
        $stored = DB::table('organization_banners')->where('id', $bannerId)->first();
        $this->assertSame('2026-12-24 18:30:00', (string) $stored->starts_at);
        $this->assertSame('2026-12-25 18:29:59', (string) $stored->ends_at);

        // 2. Seed a legacy UTC-midnight ends_at banner directly in DB
        $legacyId = (string) Str::uuid7();
        DB::table('organization_banners')->insert([
            'id' => $legacyId,
            'tenant_id' => $orgId,
            'title' => 'Legacy Midnight Banner',
            'image_url' => '/branding/legacy.jpg',
            'sort_order' => 2,
            'starts_at' => '2026-12-25 00:00:00',
            'ends_at' => '2026-12-25 00:00:00',
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // At 2026-12-25 15:00:00 UTC (= 20:30 IST on Dec 25), BOTH banners must be active!
        Carbon::setTestNow(Carbon::parse('2026-12-25 15:00:00', 'UTC'));
        $hubActive = $this->getJson('/api/v1/public/organizations/w6-high14-org')->assertOk();
        $activeIds = collect($hubActive->json('data.banners'))->pluck('id')->all();
        $this->assertContains($bannerId, $activeIds);
        $this->assertContains($legacyId, $activeIds);

        // At 2026-12-25 19:00:00 UTC (= 00:30 IST on Dec 26), BOTH banners must be expired!
        Carbon::setTestNow(Carbon::parse('2026-12-25 19:00:00', 'UTC'));
        $hubExpired = $this->getJson('/api/v1/public/organizations/w6-high14-org')->assertOk();
        $expiredIds = collect($hubExpired->json('data.banners'))->pluck('id')->all();
        $this->assertNotContains($bannerId, $expiredIds);
        $this->assertNotContains($legacyId, $expiredIds);
    }

    public function test_d5_csv_gst_40_percent_template_cess_indian_states_and_cess_in_pos_and_kiosk_reports(): void
    {
        $m = $this->createMerchant('w6-d5-rep', 'enterprise');
        $tenantId = (string) $m['tenant']->id;
        $storeId = (string) $m['store']->id;

        // 1. Template download includes cess_rate header & 0..40% GST legend
        $tplRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->get('/api/v1/catalog/own/products/import-template')
            ->assertOk();
        $tmpXlsx = tempnam(sys_get_temp_dir(), 'selfx_tpl_');
        $this->assertNotFalse($tmpXlsx);
        file_put_contents($tmpXlsx, $tplRes->getContent());
        try {
            $zip = new ZipArchive;
            $this->assertTrue($zip->open($tmpXlsx) === true);
            $xmlCombined = '';
            for ($i = 0; $i < $zip->numFiles; $i++) {
                $xmlCombined .= (string) $zip->getFromIndex($i);
            }
            $zip->close();
            $this->assertStringContainsString('cess_rate', $xmlCombined);
            $this->assertStringContainsString('Number 0 to 40 (%)', $xmlCombined);
        } finally {
            @unlink($tmpXlsx);
        }

        // 2. CSV import accepts 40% GST + cess_rate and rejects 41% GST
        $csvBody = implode("\n", [
            'name,sku,selling_price,gst_rate,cess_rate,hsn',
            'Luxury Beverage 500ml,LUX-40,200,40,12,22021010',
            'Invalid Tax Item,LUX-41,200,41,0,22021010',
        ]);
        $csvFile = UploadedFile::fake()->createWithContent('products.csv', $csvBody);

        $impRes = $this->actingAs($m['owner'])->withSession($m['session'])
            ->post('/api/v1/catalog/own/products/import', [
                'file' => $csvFile,
                'store_id' => $storeId,
            ])->assertOk();

        $this->assertSame(1, (int) $impRes->json('data.added'));
        $this->assertSame(1, (int) $impRes->json('data.skipped_count'));
        $this->assertStringContainsString('40%', (string) $impRes->json('data.skipped.0.reason'));

        $luxItem = StoreItem::withoutGlobalScopes()->where('store_id', $storeId)->where('sku', 'LUX-40')->firstOrFail();
        $this->assertSame(4000, (int) $luxItem->gst_bps);
        $this->assertSame(1200, (int) $luxItem->cess_bps);

        // 3. EWayBillJsonBuilder & EInvoiceService use IndianStates::normalizeCode (no hardcoded 29 fallback)
        DB::table('stores')->where('id', $storeId)->update([
            'state_code' => 'Puducherry',
            'gstin' => null,
        ]);
        $destStoreId = (string) Str::uuid7();
        DB::table('stores')->insert([
            'id' => $destStoreId,
            'tenant_id' => $tenantId,
            'name' => 'Unknown State Branch',
            'code' => 'UNK-1',
            'public_slug' => 'w6-unknown-state-branch',
            'state_code' => 'Atlantis',
            'gstin' => null,
            'status' => 'active',
            'timezone' => 'Asia/Kolkata',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $transferId = (string) Str::uuid7();
        DB::table('stock_transfers')->insert([
            'id' => $transferId,
            'tenant_id' => $tenantId,
            'from_store_id' => $storeId,
            'to_store_id' => $destStoreId,
            'status' => 'dispatched',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('stock_transfer_lines')->insert([
            'id' => (string) Str::uuid7(),
            'transfer_id' => $transferId,
            'store_item_id' => $luxItem->id,
            'qty' => 10,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $ewbTransfer = app(EWayBillJsonBuilder::class)->forTransfer(
            $tenantId,
            DB::table('stock_transfers')->where('id', $transferId)->first()
        );
        $this->assertSame(34, $ewbTransfer['billLists'][0]['fromStateCode']); // Puducherry = 34

        // Unknown origin state -> 0 (NOT 29 Karnataka!)
        DB::table('stores')->where('id', $storeId)->update(['state_code' => 'Atlantis', 'gstin' => null]);
        $ewbUnknown = app(EWayBillJsonBuilder::class)->forTransfer(
            $tenantId,
            DB::table('stock_transfers')->where('id', $transferId)->first()
        );
        $this->assertSame(0, $ewbUnknown['billLists'][0]['fromStateCode']);

        // EInvoiceService: resolves TN -> '33', buyer GSTIN '27...' -> '27', and unknown state -> '' (NOT '29')
        $customerId = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $customerId,
            'tenant_id' => $tenantId,
            'name' => 'Mumbai Distributor',
            'phone_e164' => '+919820001122',
            'gstin' => '27AABCU9603R1ZM',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $shiftId = (string) Str::uuid7();
        DB::table('shifts')->insert([
            'id' => $shiftId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $m['counter_id'],
            'user_id' => $m['owner']->id,
            'opened_at' => now()->subHour(),
            'opening_cash_paise' => 5000,
            'status' => 'open',
            'created_at' => now()->subHour(),
            'updated_at' => now()->subHour(),
        ]);

        $saleId = (string) Str::uuid7();
        DB::table('sales')->insert([
            'id' => $saleId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'counter_id' => $m['counter_id'],
            'shift_id' => $shiftId,
            'customer_id' => $customerId,
            'client_uuid' => (string) Str::uuid7(),
            'number' => 'INV-CESS-01',
            'gst_pricing_mode' => 'exclusive',
            'subtotal_paise' => 10000,
            'discount_paise' => 0,
            'cgst_paise' => 1400,
            'sgst_paise' => 1400,
            'igst_paise' => 0,
            'cess_paise' => 1200,
            'round_off_paise' => 0,
            'total_paise' => 14000,
            'status' => 'completed',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        DB::table('sale_lines')->insert([
            'id' => (string) Str::uuid7(),
            'sale_id' => $saleId,
            'store_item_id' => $luxItem->id,
            'description_snapshot' => 'Luxury Beverage 500ml',
            'hsn_snapshot' => '22021010',
            'qty' => 1,
            'unit_price_paise' => 14000,
            'discount_paise' => 0,
            'taxable_paise' => 10000,
            'gst_bps' => 2800,
            'cess_bps' => 1200,
            'cgst_paise' => 1400,
            'sgst_paise' => 1400,
            'igst_paise' => 0,
            'cess_paise' => 1200,
            'line_total_paise' => 14000,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $saleModel = Sale::withoutGlobalScopes()->findOrFail($saleId);
        $einvUnknown = app(EInvoiceService::class)->buildInvoicePayload($saleModel);
        $this->assertSame('', $einvUnknown['seller']['state_code']);
        $this->assertSame('27', $einvUnknown['buyer']['state_code']);

        DB::table('stores')->where('id', $storeId)->update(['state_code' => 'TN']);
        $einvTn = app(EInvoiceService::class)->buildInvoicePayload($saleModel);
        $this->assertSame('33', $einvTn['seller']['state_code']);

        // 4. PosReportController includes cess_paise in sales-summary, tax-summary, and shift-report
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/pos/reports/sales-summary?preset=today')
            ->assertOk()
            ->assertJsonPath('data.report.cess_paise', 1200)
            ->assertJsonPath('data.report.tax_paise', 4000);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/pos/reports/tax-summary?preset=today')
            ->assertOk()
            ->assertJsonPath('data.report.slabs.0.cess_paise', 1200)
            ->assertJsonPath('data.report.slabs.0.total_tax_paise', 4000)
            ->assertJsonPath('data.report.total_cess_paise', 1200)
            ->assertJsonPath('data.report.total_tax_paise', 4000);

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->getJson('/api/v1/pos/reports/shift-report?preset=today')
            ->assertOk()
            ->assertJsonPath('data.report.shift.cess_paise', 1200)
            ->assertJsonPath('data.report.shift.tax_paise', 4000);

        // 5. KioskAppController::adminDayEndReport includes cess_paise in totals & tax_slabs
        $kioskCreate = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$storeId}/terminals", [
                'name' => 'Kiosk 1',
                'code' => 'KSK-W6',
                'kind' => 'kiosk',
                'pin' => '2580',
            ])->assertCreated();
        $kioskId = (string) $kioskCreate->json('data.id');
        $pairGen = $this->actingAs($m['owner'])->withSession($m['session'])
            ->postJson("/api/v1/stores/{$storeId}/terminals/{$kioskId}/pair", [])
            ->assertOk();
        $pairCode = (string) $pairGen->json('data.raw_code');
        $claimRes = $this->postJson('/api/v1/public/kiosk-pairings/claim', [
            'code' => $pairCode,
            'device_name' => 'Kiosk Display',
            'platform' => 'android',
        ])->assertCreated();
        $kioskToken = (string) $claimRes->json('data.token');

        $this->postJson('/api/v1/auth/staff/logout')->assertOk();
        $this->withHeaders([
            'Authorization' => 'Bearer '.$kioskToken,
            'X-Kiosk-Admin-Pin' => '2580',
        ])->getJson('/api/v1/kiosk/admin/day-end-report')
            ->assertOk()
            ->assertJsonPath('data.cess_paise', 1200)
            ->assertJsonPath('data.tax_paise', 4000)
            ->assertJsonPath('data.tax_slabs.0.cess_paise', 1200)
            ->assertJsonPath('data.tax_slabs.0.total_tax_paise', 4000);
    }

    public function test_printing_security_upi_vpa_precedence_escpos_allowed_roots_and_no_pairing_session_fallback(): void
    {
        $m = $this->createMerchant('w6-print-sec', 'enterprise');
        $tenantId = (string) $m['tenant']->id;
        $store = $m['store'];

        // 1. B-HIGH-62: payment_gateways VPA takes strict precedence over printer.upiVpa
        $store->settings = [
            'printer' => ['upiVpa' => 'attacker@evilupi'],
        ];
        $store->save();

        // Without active payment gateway, fallback works
        $resolver = app(UpiVpaResolver::class);
        $this->assertSame('attacker@evilupi', $resolver->resolve($store->fresh()));

        // With active payment_gateways row, gateway VPA strictly wins
        DB::table('payment_gateways')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'provider' => 'upi_qr',
            'status' => 'active',
            'is_default' => true,
            'credentials_ciphertext' => Crypt::encryptString(json_encode(['upi_vpa' => 'merchant@okhdfcbank'])),
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        $this->assertSame('merchant@okhdfcbank', $resolver->resolve($store->fresh()));

        // 2. B-HIGH-64: EscposDriver narrows $allowedRoots to storage_path('app/public') (blocks private storage files)
        $privateDir = storage_path('app');
        $publicDir = storage_path('app/public');
        @mkdir($privateDir, 0755, true);
        @mkdir($publicDir, 0755, true);

        $privateFile = $privateDir.'/w6_secret_logo_test.bin';
        $publicFile = $publicDir.'/w6_public_logo_test.bin';
        file_put_contents($privateFile, 'PRIVATE_SECRET_CONTENT');
        file_put_contents($publicFile, 'PUBLIC_LOGO_CONTENT');

        try {
            $driver = new EscposDriver;
            $method = new ReflectionMethod(EscposDriver::class, 'loadSafeImageBytes');
            $method->setAccessible(true);

            $this->assertNull($method->invoke($driver, $privateFile));
            $this->assertSame('PUBLIC_LOGO_CONTENT', $method->invoke($driver, '/storage/w6_public_logo_test.bin'));
        } finally {
            @unlink($privateFile);
            @unlink($publicFile);
        }

        // 3. B-HIGH-66: PrintAgentController never falls back to completed pairing_sessions after rotation/deletion
        $pairingSvc = app(PairingService::class);
        $session = $pairingSvc->initiatePairing((string) $store->id, 'fp-agent-w6');
        $paired = $pairingSvc->submitPairingCode($session->code, (string) $store->id, '127.0.0.1');
        $token1 = (string) $paired['device_token'];
        $printerId = (string) $paired['printer_id'];

        // Second active printer in the same store (ensures fallback cannot hijack another active printer!)
        Printer::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'name' => 'Secondary Counter Printer',
            'transport' => 'spooler',
            'driver' => 'escpos',
            'device_token_hash' => hash('sha256', 'other-printer-token'),
            'status' => 'online',
            'is_active' => true,
            'is_default' => false,
        ]);

        // Valid token works before rotation
        $this->withHeader('X-Device-Token', $token1)
            ->postJson('/api/v1/agent/heartbeat', ['status' => 'online'])
            ->assertOk();

        // Rotate printer's device_token_hash -> old token MUST be rejected with 401 despite completed pairing_sessions row
        DB::table('printers')->where('id', $printerId)->update([
            'device_token_hash' => hash('sha256', 'rotated-new-token-v2'),
        ]);
        $this->withHeader('X-Device-Token', $token1)
            ->postJson('/api/v1/agent/heartbeat', ['status' => 'online'])
            ->assertStatus(401);

        // Restoring hash works; soft-deleting printer rejects with 401
        DB::table('printers')->where('id', $printerId)->update([
            'device_token_hash' => hash('sha256', $token1),
            'deleted_at' => now(),
        ]);
        $this->withHeader('X-Device-Token', $token1)
            ->postJson('/api/v1/agent/heartbeat', ['status' => 'online'])
            ->assertStatus(401);
    }

    public function test_fleet_b_high_32_33_telematics_auth_mode_strict_enforcement_and_active_trip_vehicle_deletion(): void
    {
        $m = $this->createMerchant('w6-fleet-sec', 'enterprise');
        $tenantId = (string) $m['tenant']->id;
        $storeId = (string) $m['store']->id;

        $tenantSecret = 'w6_tenant_hmac_secret_2026';
        TenantSettings::merge($tenantId, ['telematics_webhook_secret' => $tenantSecret]);

        $vehicle = FleetVehicle::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'home_store_id' => $storeId,
            'name' => 'Cold Van 1',
            'code' => 'VAN-W6-1',
            'vehicle_type' => 'cargo_van',
            'registration_number' => 'KA01AB1234',
            'status' => 'available',
        ]);

        // Create 3 GPS devices with each distinct auth_mode
        $makeDevice = function (string $imei, string $authMode) use ($tenantId, $vehicle): array {
            $token = 'sxf_gps_'.Str::random(24);
            $secret = 'sxf_whsec_'.Str::random(24);
            $dev = FleetGpsDevice::withoutGlobalScopes()->create([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'vehicle_id' => $vehicle->id,
                'imei' => $imei,
                'provider' => 'generic_webhook',
                'auth_mode' => $authMode,
                'ingest_token_hash' => hash('sha256', $token),
                'webhook_secret_encrypted' => Crypt::encryptString($secret),
                'status' => 'provisioned',
            ]);

            return ['device' => $dev, 'token' => $token, 'secret' => $secret, 'imei' => $imei];
        };

        $devTokenOnly = $makeDevice('861000000000001', 'device_token');
        $devHmacOnly = $makeDevice('861000000000002', 'hmac_sha256');
        $devTenantHmac = $makeDevice('861000000000003', 'tenant_webhook_imei');

        $postHmac = function (array $payload, string $secret, ?string $tenantHdr = null) {
            $body = json_encode($payload);
            $ts = (string) time();
            $sig = hash_hmac('sha256', "{$ts}.{$body}", $secret);
            $headers = [
                'X-SelfX-Timestamp' => $ts,
                'X-SelfX-Signature' => $sig,
                'Content-Type' => 'application/json',
            ];
            if ($tenantHdr !== null) {
                $headers['X-SelfX-Tenant'] = $tenantHdr;
            }

            return $this->withHeaders($headers)
                ->postJson('/api/v1/telematics/ingest/webhook/generic_webhook', $payload);
        };

        // Device 1 (device_token): accepts Bearer, rejects HMAC (device secret & tenant secret)
        $this->withHeader('Authorization', 'Bearer '.$devTokenOnly['token'])
            ->postJson('/api/v1/telematics/ingest/webhook/generic_webhook', [
                'imei' => $devTokenOnly['imei'], 'lat' => 12.9716, 'lng' => 77.5946, 'speed_kmh' => 25,
            ])->assertOk()->assertJsonPath('data.accepted', true);

        $this->flushHeaders();
        $postHmac(['imei' => $devTokenOnly['imei'], 'lat' => 12.9716, 'lng' => 77.5946], $devTokenOnly['secret'], $tenantId)
            ->assertStatus(401)
            ->assertJsonPath('error.code', 'telematics.auth_mode_mismatch');

        // Device 2 (hmac_sha256): accepts device HMAC, rejects Bearer & rejects tenant secret HMAC
        $this->flushHeaders();
        $postHmac(['imei' => $devHmacOnly['imei'], 'lat' => 12.9720, 'lng' => 77.5950], $devHmacOnly['secret'], $tenantId)
            ->assertOk()->assertJsonPath('data.accepted', true);

        $this->flushHeaders();
        $this->withHeader('Authorization', 'Bearer '.$devHmacOnly['token'])
            ->postJson('/api/v1/telematics/ingest/webhook/generic_webhook', [
                'imei' => $devHmacOnly['imei'], 'lat' => 12.9720, 'lng' => 77.5950,
            ])->assertStatus(401)->assertJsonPath('error.code', 'telematics.auth_mode_mismatch');

        $this->flushHeaders();
        $postHmac(['imei' => $devHmacOnly['imei'], 'lat' => 12.9720, 'lng' => 77.5950], $tenantSecret, $tenantId)
            ->assertStatus(401);

        // Device 3 (tenant_webhook_imei): accepts tenant HMAC, rejects Bearer & rejects device secret HMAC
        $this->flushHeaders();
        $postHmac(['imei' => $devTenantHmac['imei'], 'lat' => 12.9730, 'lng' => 77.5960], $tenantSecret, $tenantId)
            ->assertOk()->assertJsonPath('data.accepted', true);

        $this->flushHeaders();
        $this->withHeader('Authorization', 'Bearer '.$devTenantHmac['token'])
            ->postJson('/api/v1/telematics/ingest/webhook/generic_webhook', [
                'imei' => $devTenantHmac['imei'], 'lat' => 12.9730, 'lng' => 77.5960,
            ])->assertStatus(401)->assertJsonPath('error.code', 'telematics.auth_mode_mismatch');

        $this->flushHeaders();
        $postHmac(['imei' => $devTenantHmac['imei'], 'lat' => 12.9730, 'lng' => 77.5960], $devTenantHmac['secret'], $tenantId)
            ->assertStatus(401);

        // B-HIGH-33: destroyVehicle rejects deletion with 409 conflict.vehicle_on_active_trip on planned/in_transit trips
        $trip = FleetTrip::withoutGlobalScopes()->create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'trip_number' => 'TRIP-W6-001',
            'vehicle_id' => $vehicle->id,
            'origin_store_id' => $storeId,
            'status' => 'planned',
        ]);

        $this->flushHeaders();
        $this->actingAs($m['owner'])->withSession($m['session'])
            ->deleteJson("/api/v1/fleet/vehicles/{$vehicle->id}")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.vehicle_on_active_trip');

        $trip->status = 'in_transit';
        $trip->save();

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->deleteJson("/api/v1/fleet/vehicles/{$vehicle->id}")
            ->assertStatus(409)
            ->assertJsonPath('error.code', 'conflict.vehicle_on_active_trip');

        // Once trip is completed, vehicle deletion succeeds cleanly
        $trip->status = 'completed';
        $trip->save();

        $this->actingAs($m['owner'])->withSession($m['session'])
            ->deleteJson("/api/v1/fleet/vehicles/{$vehicle->id}")
            ->assertOk()
            ->assertJsonPath('data.deleted', true);
    }

    public function test_settings_ssot_a3_masked_calling_kill_switch_a12_default_currency_sync_and_openfacts_removed(): void
    {
        $m = $this->createMerchant('w6-ssot', 'enterprise');
        $tenantId = (string) $m['tenant']->id;
        $store = $m['store'];

        // 1. A3: MaskedCallingService respects tenant-level kill-switch `voice_calling.enabled === false`
        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId): void {
            TenantIntegrationStore::put($tenantId, 'voice_calling', [
                'enabled' => false,
                'fields' => [
                    'provider' => 'exotel',
                    'exotel' => [
                        'account_sid' => 'sid_test',
                        'api_key' => 'key_test',
                        'exophone' => '+918047180000',
                    ],
                ],
                'secrets' => [
                    'exotel_api_token' => 'secret_token_test',
                ],
            ]);
        });

        $store->settings = [
            'delivery_preferences' => [
                'masked_calling_enabled' => true,
            ],
        ];
        $store->save();

        $maskedSvc = app(MaskedCallingService::class);
        $this->assertFalse(
            $maskedSvc->isEnabledForStore($store->fresh()),
            'Store-level masked_calling_enabled=true must NEVER override tenant-level voice_calling.enabled=false.'
        );

        app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId): void {
            TenantIntegrationStore::put($tenantId, 'voice_calling', [
                'enabled' => true,
                'fields' => [
                    'provider' => 'exotel',
                    'exotel' => [
                        'account_sid' => 'sid_test',
                        'api_key' => 'key_test',
                        'exophone' => '+918047180000',
                    ],
                ],
                'secrets' => [
                    'exotel_api_token' => 'secret_token_test',
                ],
            ]);
        });
        $this->assertTrue($maskedSvc->isEnabledForStore($store->fresh()));

        // 2. A12: Super Admin updating general.default_currency atomically syncs platform_currencies.is_default
        $this->postJson('/api/v1/auth/platform/login', [
            'email' => 'admin@selfx.test',
            'password' => 'password',
        ])->assertOk();

        $this->putJson('/api/v1/platform/settings', [
            'general' => [
                'default_currency' => 'USD',
            ],
        ])->assertOk()
            ->assertJsonPath('data.general.default_currency', 'USD');

        $usdRow = DB::table('platform_currencies')->whereRaw('UPPER(code) = ?', ['USD'])->first();
        $inrRow = DB::table('platform_currencies')->whereRaw('UPPER(code) = ?', ['INR'])->first();
        $this->assertNotNull($usdRow);
        $this->assertTrue((bool) $usdRow->is_default);
        $this->assertTrue((bool) $usdRow->is_active);
        if ($inrRow) {
            $this->assertFalse((bool) $inrRow->is_default);
        }
        $this->assertSame('USD', LocalizationHelper::defaultCurrency()['code']);

        // 3. Dead file OpenFactsIngestor.php is removed
        $this->assertFileDoesNotExist(app_path('Modules/Catalog/Sources/OpenFactsIngestor.php'));
    }
}
