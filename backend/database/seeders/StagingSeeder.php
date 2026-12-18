<?php

namespace Database\Seeders;

use App\Modules\Catalog\Support\Gtin;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\Subscription;
use App\Modules\Tenancy\Actions\ProvisionTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Deterministic, idempotent Staging Environment Seeder (W6.2).
 *
 * Safe to run repeatedly on staging or local Postgres/SQLite databases:
 *   php artisan db:seed --class=StagingSeeder
 *
 * NEVER uses real production customer data, credentials, or live gateway keys.
 */
class StagingSeeder extends Seeder
{
    public function run(): void
    {
        if (app()->isProduction()) {
            throw new \RuntimeException('Refusing to run non-production seeder in production.');
        }

        $this->call(DatabaseSeeder::class);

        $businessPlan = Plan::query()->where('code', 'business')->first()
            ?? Plan::query()->first();
        $orgEnterprisePlan = Plan::query()->where('code', 'enterprise')->first()
            ?? $businessPlan;

        // 1. Platform View-Only Staff (in addition to Super Admin from DatabaseSeeder)
        if (! User::query()->where('email', 'auditor@selfx.test')->exists()) {
            User::query()->create([
                'kind' => 'platform',
                'name' => 'Staging Auditor',
                'email' => 'auditor@selfx.test',
                'password' => 'StagingPass#2026',
                'must_change_password' => false,
                'status' => 'active',
            ]);
        }

        // 2. Primary Standalone Staging Retailer (2 branches + 1 Warehouse + 1 In-Store Hub)
        $retailer = $this->ensureTenant(
            slug: 'staging-mart',
            name: 'Staging Fresh Mart',
            email: 'owner@staging-mart.test',
            kind: 'single_store',
            planId: $businessPlan?->id,
            organizationId: null,
        );

        app(TenantContext::class)->actingAsTenant((string) $retailer->id, function () use ($retailer): void {
            $owner = User::query()->where('email', 'owner@staging-mart.test')->first();
            $defaultStore = Store::query()
                ->where('tenant_id', $retailer->id)
                ->where('is_default', true)
                ->first();

            if (! $defaultStore) {
                return;
            }

            // Secondary retail branch
            Store::query()->firstOrCreate(
                ['tenant_id' => $retailer->id, 'code' => 'STG-BR2'],
                [
                    'name' => 'Staging Mart — Indiranagar Branch',
                    'public_slug' => 'staging-mart-indiranagar',
                    'city' => 'Bengaluru',
                    'state_code' => 'KA',
                    'pincode' => '560038',
                    'timezone' => 'Asia/Kolkata',
                    'status' => 'active',
                    'is_default' => false,
                    'location_role' => 'store',
                    'accepts_online_orders' => true,
                ],
            );

            // Dedicated Warehouse (W4.4 canonical warehouse_type = 'warehouse')
            $warehouse = Store::query()->firstOrCreate(
                ['tenant_id' => $retailer->id, 'code' => 'STG-WH1'],
                [
                    'name' => 'Central Staging Warehouse',
                    'public_slug' => 'staging-mart-central-wh',
                    'city' => 'Bengaluru',
                    'state_code' => 'KA',
                    'pincode' => '560045',
                    'timezone' => 'Asia/Kolkata',
                    'status' => 'active',
                    'is_default' => false,
                    'location_role' => 'warehouse',
                    'warehouse_type' => 'warehouse',
                    'accepts_online_orders' => true,
                ],
            );

            // In-Store Hub (W4.4 canonical warehouse_type = 'in_store_hub')
            Store::query()->firstOrCreate(
                ['tenant_id' => $retailer->id, 'code' => 'STG-HUB1'],
                [
                    'name' => 'Main Store In-Store Hub',
                    'public_slug' => 'staging-mart-hub',
                    'city' => 'Bengaluru',
                    'state_code' => 'KA',
                    'pincode' => '560001',
                    'timezone' => 'Asia/Kolkata',
                    'status' => 'active',
                    'is_default' => false,
                    'location_role' => 'warehouse',
                    'warehouse_type' => 'in_store_hub',
                    'accepts_online_orders' => true,
                ],
            );

            // Warehouse Locations (Zone -> Aisle -> Rack -> Shelf -> Bin)
            if (Schema::hasTable('warehouse_locations')) {
                foreach ([
                    ['code' => 'A-01-R1-S1-B1', 'zone' => 'A', 'aisle' => '01', 'rack' => 'R1', 'shelf' => 'S1', 'bin' => 'B1', 'name' => 'Ambient Fast-Pick Bin 1', 'type' => 'pick', 'default' => true],
                    ['code' => 'A-01-R1-S2-B1', 'zone' => 'A', 'aisle' => '01', 'rack' => 'R1', 'shelf' => 'S2', 'bin' => 'B1', 'name' => 'Bulk Reserve Rack 1', 'type' => 'storage', 'default' => false],
                    ['code' => 'C-01-R1-S1-B1', 'zone' => 'C', 'aisle' => '01', 'rack' => 'R1', 'shelf' => 'S1', 'bin' => 'B1', 'name' => 'Cold Storage Chiller 1', 'type' => 'cold', 'default' => false],
                ] as $idx => $loc) {
                    $existingLocationId = DB::table('warehouse_locations')
                        ->where('store_id', $warehouse->id)
                        ->where('code', $loc['code'])
                        ->value('id');

                    $locationValues = [
                        'tenant_id' => $retailer->id,
                        'zone' => $loc['zone'],
                        'aisle' => $loc['aisle'],
                        'rack' => $loc['rack'],
                        'shelf' => $loc['shelf'],
                        'bin' => $loc['bin'],
                        'name' => $loc['name'],
                        'location_type' => $loc['type'],
                        'max_capacity_units' => 500,
                        'is_default_pick' => $loc['default'],
                        'is_active' => true,
                        'sort_order' => $idx + 1,
                        'updated_at' => now(),
                    ];

                    if ($existingLocationId !== null) {
                        DB::table('warehouse_locations')
                            ->where('id', $existingLocationId)
                            ->update($locationValues);
                    } else {
                        DB::table('warehouse_locations')->insert(array_merge($locationValues, [
                            'id' => (string) Str::uuid7(),
                            'store_id' => $warehouse->id,
                            'code' => $loc['code'],
                            'created_at' => now(),
                        ]));
                    }
                }
            }

            // Delivery Time Slots (W4.3)
            if (Schema::hasTable('delivery_time_slots')) {
                foreach ([
                    ['fulfillment_type' => 'delivery', 'label' => 'Morning Express (09:00-12:00)', 'start' => '09:00', 'end' => '12:00', 'cap' => 40, 'cutoff' => 30],
                    ['fulfillment_type' => 'delivery', 'label' => 'Afternoon Slot (14:00-17:00)', 'start' => '14:00', 'end' => '17:00', 'cap' => 40, 'cutoff' => 45],
                    ['fulfillment_type' => 'pickup', 'label' => 'Store Counter Pickup (10:00-20:00)', 'start' => '10:00', 'end' => '20:00', 'cap' => 100, 'cutoff' => 15],
                ] as $slotIdx => $slot) {
                    $exists = DB::table('delivery_time_slots')
                        ->where('store_id', $defaultStore->id)
                        ->where('label', $slot['label'])
                        ->exists();
                    if (! $exists) {
                        DB::table('delivery_time_slots')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $retailer->id,
                            'store_id' => $defaultStore->id,
                            'fulfillment_type' => $slot['fulfillment_type'],
                            'label' => $slot['label'],
                            'day_of_week' => null,
                            'start_time' => $slot['start'],
                            'end_time' => $slot['end'],
                            'max_orders' => $slot['cap'],
                            'cutoff_minutes' => $slot['cutoff'],
                            'min_lead_minutes' => 30,
                            'is_active' => true,
                            'sort_order' => $slotIdx + 1,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }
            }

            // Realistic Retail Products (Simple, Weighed/PLU, Batch-Tracked, Digital License Key)
            $sampleItems = [
                [
                    'sku' => 'STG-RICE-5KG',
                    'name' => 'Royal Basmati Rice 5 kg',
                    'price' => 64900,
                    'mrp' => 72000,
                    'cost' => 51000,
                    'gst_bps' => 500,
                    'hsn' => '10063020',
                    'plu' => null,
                    'batch' => true,
                    'digital' => false,
                    'opening_qty' => 80,
                ],
                [
                    'sku' => 'STG-APPLE-KG',
                    'name' => 'Shimla Apples (Loose / kg)',
                    'price' => 18000,
                    'mrp' => 20000,
                    'cost' => 13500,
                    'gst_bps' => 0,
                    'hsn' => '08081000',
                    'plu' => '00101',
                    'batch' => false,
                    'digital' => false,
                    'opening_qty' => 45,
                ],
                [
                    'sku' => 'STG-MILK-1L',
                    'name' => 'Farm Fresh Toned Milk 1L',
                    'price' => 6200,
                    'mrp' => 6500,
                    'cost' => 5200,
                    'gst_bps' => 0,
                    'hsn' => '04012000',
                    'plu' => null,
                    'batch' => true,
                    'digital' => false,
                    'opening_qty' => 120,
                ],
                [
                    'sku' => 'STG-COLA-2L',
                    'name' => 'Sparkling Cola 2L Bottle',
                    'price' => 9500,
                    'mrp' => 10000,
                    'cost' => 7400,
                    'gst_bps' => 2800,
                    'hsn' => '22021010',
                    'plu' => null,
                    'batch' => false,
                    'digital' => false,
                    'opening_qty' => 60,
                ],
                [
                    'sku' => 'STG-LIC-PRO1Y',
                    'name' => 'Antivirus Pro 1-Year Digital License',
                    'price' => 149900,
                    'mrp' => 199900,
                    'cost' => 85000,
                    'gst_bps' => 1800,
                    'hsn' => '998314',
                    'plu' => null,
                    'batch' => false,
                    'digital' => true,
                    'opening_qty' => 10,
                ],
            ];

            $priceListId = DB::table('price_lists')
                ->where('tenant_id', $retailer->id)
                ->value('id');
            if (! $priceListId) {
                $priceListId = (string) Str::uuid7();
                DB::table('price_lists')->insert([
                    'id' => $priceListId,
                    'tenant_id' => $retailer->id,
                    'name' => 'Default Retail',
                    'is_default' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            $postStock = app(PostStock::class);
            foreach ($sampleItems as $idx => $spec) {
                $existing = DB::table('store_items')
                    ->where('store_id', $defaultStore->id)
                    ->where('sku', $spec['sku'])
                    ->first();

                if (! $existing) {
                    $itemId = (string) Str::uuid7();
                    $barcode = Gtin::generateInternalEan13((string) $retailer->id, (string) ($idx + 1001));
                    $insert = [
                        'id' => $itemId,
                        'tenant_id' => $retailer->id,
                        'store_id' => $defaultStore->id,
                        'sku' => $spec['sku'],
                        'name_override' => $spec['name'],
                        'online_visible' => true,
                        'is_available' => true,
                        'track_stock' => true,
                        'enable_batch_tracking' => $spec['batch'],
                        'status' => 'active',
                        'cost_paise' => $spec['cost'],
                        'gst_bps' => $spec['gst_bps'],
                        'reorder_point' => 10,
                        'details' => json_encode([
                            'barcode' => $barcode,
                            'barcode_symbology' => 'EAN13',
                            'mrp_paise' => $spec['mrp'],
                            'selling_price_paise' => $spec['price'],
                            'is_weighed_item' => $spec['plu'] !== null,
                            'plu_code' => $spec['plu'],
                        ]),
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('store_items', 'plu_code')) {
                        $insert['plu_code'] = $spec['plu'];
                    }
                    if (Schema::hasColumn('store_items', 'hsn_code')) {
                        $insert['hsn_code'] = $spec['hsn'];
                    }

                    DB::table('store_items')->insert($insert);

                    $priceRow = [
                        'id' => (string) Str::uuid7(),
                        'store_item_id' => $itemId,
                        'price_list_id' => $priceListId,
                        'mrp_paise' => $spec['mrp'],
                        'selling_price_paise' => $spec['price'],
                        'starts_at' => now(),
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('store_item_prices', 'tenant_id')) {
                        $priceRow['tenant_id'] = $retailer->id;
                    }
                    DB::table('store_item_prices')->insert($priceRow);

                    // Opening stock ledger entry
                    $storeItemModel = StoreItem::query()->findOrFail($itemId);
                    $postStock->post(
                        item: $storeItemModel,
                        qtyDelta: (float) $spec['opening_qty'],
                        reason: 'opening',
                        unitCostPaise: $spec['cost'],
                        allowNegative: false,
                        referenceType: 'staging_seeder',
                        referenceId: $itemId,
                        actorId: $owner?->id,
                    );
                }
            }

            // Sample Supplier
            if (Schema::hasTable('suppliers')) {
                $supExists = DB::table('suppliers')
                    ->where('tenant_id', $retailer->id)
                    ->where('name', 'Apex FMCG Distributors (Staging)')
                    ->exists();
                if (! $supExists) {
                    DB::table('suppliers')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $retailer->id,
                        'name' => 'Apex FMCG Distributors (Staging)',
                        'phone' => '+919800000001',
                        'gstin' => '29AABCA1234F1Z5',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }
        });

        // 3. Staging Organization + 2 Member Tenants
        $org = $this->ensureTenant(
            slug: 'staging-retail-group',
            name: 'Staging Retail Group',
            email: 'org@staging-group.test',
            kind: 'organization',
            planId: $orgEnterprisePlan?->id,
            organizationId: null,
        );

        $this->ensureTenant(
            slug: 'staging-group-north',
            name: 'Staging Group — North Outlet',
            email: 'north@staging-group.test',
            kind: 'single_store',
            planId: $businessPlan?->id,
            organizationId: (string) $org->id,
        );

        $this->ensureTenant(
            slug: 'staging-group-south',
            name: 'Staging Group — South Outlet',
            email: 'south@staging-group.test',
            kind: 'single_store',
            planId: $businessPlan?->id,
            organizationId: (string) $org->id,
        );
    }

    private function ensureTenant(
        string $slug,
        string $name,
        string $email,
        string $kind,
        ?string $planId,
        ?string $organizationId,
    ): Tenant {
        $tenant = Tenant::query()->where('slug', $slug)->first();
        if (! $tenant) {
            $tenant = Tenant::query()->create([
                'kind' => $kind,
                'name' => $name,
                'legal_name' => $name.' Pvt Ltd',
                'slug' => $slug,
                'email' => $email,
                'status' => 'active',
                'timezone' => 'Asia/Kolkata',
                'currency' => 'INR',
                'provision_status' => 'pending',
                'organization_id' => $organizationId,
                'billing_mode' => $kind === 'organization' ? 'organization_pays' : 'vendor_pays',
            ]);

            app(ProvisionTenant::class)->run($tenant, $name.' Owner', $email, 'StagingPass#2026');
            User::query()->where('email', $email)->update(['must_change_password' => false]);
            $tenant->refresh();
        }

        if ($planId && ! Subscription::query()->where('tenant_id', $tenant->id)->exists()) {
            $priceId = DB::table('plan_prices')
                ->where('plan_id', $planId)
                ->where('cycle', 'annual')
                ->value('id')
                ?? DB::table('plan_prices')->where('plan_id', $planId)->value('id');

            Subscription::query()->create([
                'tenant_id' => $tenant->id,
                'plan_id' => $planId,
                'plan_price_id' => $priceId,
                'status' => 'active',
                'current_period_start' => now(),
                'current_period_end' => now()->addYear(),
            ]);
        }

        return $tenant;
    }
}
