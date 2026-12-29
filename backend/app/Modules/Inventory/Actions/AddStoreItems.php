<?php

namespace App\Modules\Inventory\Actions;

use App\Modules\Catalog\Models\Identifier;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Sources\CatalogIngestor;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Services\BatchManagementService;
use App\Support\ActiveItemPrice;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use InvalidArgumentException;

class AddStoreItems
{
    public function __construct(private PostStock $stock) {}

    /**
     * @param  list<array{master_product_id: string, mrp_paise?: int|null, opening_qty?: float|int|string}>  $lines
     * @return array{added: list<array<string, mixed>>, skipped: list<array<string, string>>}
     */
    public function fromCatalog(Store $store, array $lines, int $marginBps): array
    {
        $added = [];
        $skipped = [];
        $priceListId = $this->defaultPriceList($store->tenant_id);

        foreach ($lines as $line) {
            $master = Product::query()->with(['category', 'brand', 'taxClass'])->where('status', 'published')->find($line['master_product_id'] ?? null);
            if (! $master) {
                $skipped[] = ['id' => (string) ($line['master_product_id'] ?? ''), 'reason' => 'Not a published master product.'];

                continue;
            }

            $existing = StoreItem::query()
                ->where('store_id', $store->id)
                ->where('master_product_id', $master->id)
                ->first();
            if ($existing) {
                $added[] = $this->present($existing, $master->name);

                continue;
            }

            $mrp = $line['mrp_paise'] ?? $line['selling_price_paise'] ?? $master->reference_mrp_paise;
            if (! $mrp || (int) $mrp <= 0) {
                $skipped[] = [
                    'id' => $master->id,
                    'name' => $master->name,
                    'reason' => 'No reference MRP on this master product — enter a custom MRP before importing.',
                ];

                continue;
            }

            if (! $this->withinProductLimit($store->tenant_id)) {
                $skipped[] = ['id' => $master->id, 'reason' => 'Product limit reached for this plan.'];

                continue;
            }

            $barcode = Identifier::query()->where('product_id', $master->id)->where('is_primary', true)->value('value_normalised');
            if ($barcode) {
                $barcodeConflict = DB::table('store_item_barcodes as sib')
                    ->join('store_items as si', 'si.id', '=', 'sib.store_item_id')
                    ->where('si.store_id', $store->id)
                    ->whereNull('si.deleted_at')
                    ->where('sib.value_normalised', $barcode)
                    ->exists();
                if ($barcodeConflict) {
                    $skipped[] = ['id' => $master->id, 'reason' => 'That barcode is already used in this branch.'];

                    continue;
                }
            }

            $item = DB::transaction(function () use ($store, $master, $mrp, $marginBps, $priceListId, $barcode, $line) {
                DB::table('tenants')->where('id', $store->tenant_id)->lockForUpdate()->first();
                if (! $this->withinProductLimit((string) $store->tenant_id, 1)) {
                    return null;
                }

                $tenantCategoryId = null;
                if ($master->category) {
                    $tenantCategoryId = DB::table('tenant_categories')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('name', $master->category->name)
                        ->value('id');
                    if (! $tenantCategoryId) {
                        $tenantCategoryId = (string) Str::uuid7();
                        DB::table('tenant_categories')->insert([
                            'id' => $tenantCategoryId,
                            'tenant_id' => $store->tenant_id,
                            'code' => Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $master->category->name) ?: 'CAT', 0, 10)).'-'.Str::upper(Str::random(3)),
                            'name' => $master->category->name,
                            'online_visible' => true,
                            'status' => 'active',
                            'sort_order' => 0,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }

                $tenantBrandId = null;
                if ($master->brand) {
                    $tenantBrandId = DB::table('tenant_brands')
                        ->where('tenant_id', $store->tenant_id)
                        ->where('name', $master->brand->name)
                        ->value('id');
                    if (! $tenantBrandId) {
                        $tenantBrandId = (string) Str::uuid7();
                        DB::table('tenant_brands')->insert([
                            'id' => $tenantBrandId,
                            'tenant_id' => $store->tenant_id,
                            'code' => Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $master->brand->name) ?: 'BRD', 0, 8)),
                            'name' => $master->brand->name,
                            'status' => 'active',
                            'is_featured' => false,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }

                $gstBps = $master->taxClass?->gst_bps !== null ? (int) $master->taxClass->gst_bps : null;
                $cessBps = max(0, (int) ($master->taxClass?->cess_bps ?? 0));
                $hsnCode = $master->taxClass?->hsn !== null && trim((string) $master->taxClass->hsn) !== ''
                    ? trim((string) $master->taxClass->hsn)
                    : null;
                $details = [
                    'description' => $master->description,
                    'hsn' => $hsnCode,
                    'source' => 'global_catalog',
                ];

                $createAttrs = [
                    'tenant_id' => $store->tenant_id,
                    'store_id' => $store->id,
                    'master_product_id' => $master->id,
                    'name_override' => $master->name,
                    'sku' => $barcode ?: ('SKU-'.Str::upper(Str::substr(str_replace('-', '', (string) Str::uuid7()), 0, 8))),
                    'category_id' => $tenantCategoryId,
                    'brand_id' => $tenantBrandId,
                    'gst_bps' => $gstBps,
                    'image' => $master->image_url,
                    'image_url' => $master->image_url,
                    'details' => $details,
                    'online_visible' => true,
                    'track_stock' => true,
                    'status' => 'active',
                ];
                if (Schema::hasColumn('store_items', 'cess_bps')) {
                    $createAttrs['cess_bps'] = $cessBps;
                }
                if (Schema::hasColumn('store_items', 'hsn_code')) {
                    $createAttrs['hsn_code'] = $hsnCode;
                }

                $item = StoreItem::query()->create($createAttrs);

                DB::table('store_item_prices')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $item->id,
                    'price_list_id' => $priceListId,
                    'mrp_paise' => $mrp,
                    'selling_price_paise' => $this->selling((int) $mrp, $marginBps),
                    'starts_at' => now(),
                    'ends_at' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                if ($barcode) {
                    $barcodeInsert = [
                        'id' => (string) Str::uuid7(),
                        'store_item_id' => $item->id,
                        'tenant_id' => $store->tenant_id,
                        'value_normalised' => $barcode,
                        'type' => 'gtin',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if (Schema::hasColumn('store_item_barcodes', 'store_id')) {
                        $barcodeInsert['store_id'] = $store->id;
                    }
                    DB::table('store_item_barcodes')->insertOrIgnore($barcodeInsert);
                }

                $qty = (float) ($line['opening_qty'] ?? 0);
                if ($qty > 0) {
                    $this->stock->post($item, $qty, 'opening', null);
                } else {
                    DB::table('stock_balances')->insertOrIgnore([
                        'id' => (string) Str::uuid7(),
                        'store_item_id' => $item->id,
                        'store_id' => $item->store_id,
                        'on_hand' => 0,
                        'reserved' => 0,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }

                $existingSub = DB::table('catalog_subscriptions')
                    ->where('store_item_id', $item->id)
                    ->where('master_product_id', $master->id)
                    ->first();
                if (! $existingSub) {
                    DB::table('catalog_subscriptions')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $store->tenant_id,
                        'store_item_id' => $item->id,
                        'master_product_id' => $master->id,
                        'auto_update_name' => true,
                        'auto_update_price' => false,
                        'auto_update_tax' => true,
                        'auto_update_description' => true,
                        'subscribed_at' => now(),
                        'last_synced_at' => now(),
                        'updated_at' => now(),
                        'created_at' => now(),
                    ]);
                }

                return $item;
            });

            if (! $item) {
                $skipped[] = ['id' => $master->id, 'reason' => 'Product limit reached for this plan.'];

                continue;
            }

            $added[] = $this->present($item, $master->name);
        }

        return ['added' => $added, 'skipped' => $skipped];
    }

    /**
     * @param  array{name: string, sku: string, selling_price_paise: int, mrp_paise?: int, cost_paise?: int, gst_bps?: int, opening_qty?: float|int|string, category_id?: string|null, brand_id?: string|null, unit_id?: string|null, online_visible?: bool, reorder_point?: float|int|string}  $input
     */
    public function manual(Store $store, array $input): array
    {
        return DB::transaction(function () use ($store, $input): array {
            DB::table('tenants')->where('id', $store->tenant_id)->lockForUpdate()->first();

            $variants = ! empty($input['variants']) && is_array($input['variants']) ? $input['variants'] : null;
            if ($variants && count($variants) > 0) {
                // Count all new variants that will be created in this batch before creating any row (HIGH-12)
                $pendingVariants = [];
                $seenVariantSkus = [];
                foreach ($variants as $vIndex => $v) {
                    $vSku = trim((string) ($v['sku'] ?? ''));
                    if ($vSku === '') {
                        $vSku = trim($input['sku']).'-'.($vIndex + 1);
                    }
                    if (isset($seenVariantSkus[$vSku]) || StoreItem::query()->where('store_id', $store->id)->where('sku', $vSku)->exists()) {
                        continue;
                    }
                    $seenVariantSkus[$vSku] = true;
                    $pendingVariants[] = [$vIndex, $v, $vSku];
                }

                if ($pendingVariants !== []) {
                    if (! $this->withinProductLimit((string) $store->tenant_id, count($pendingVariants))) {
                        throw new InvalidArgumentException('limit.products');
                    }

                    $groupId = (string) Str::uuid7();
                    $firstCreated = null;
                    /** @var list<StoreItem> $createdModels */
                    $createdModels = [];
                    /** @var list<array<string, mixed>> $createdPresented */
                    $createdPresented = [];

                    foreach ($pendingVariants as [$vIndex, $v, $vSku]) {
                        $vSelling = (int) ($v['selling_price_paise'] ?? $input['selling_price_paise']);
                        $vMrp = (int) ($v['mrp_paise'] ?? $vSelling);
                        $vCost = (int) ($v['cost_paise'] ?? ($input['cost_paise'] ?? 0));
                        $vQty = (float) ($v['opening_qty'] ?? ($v['opening_stock'] ?? 0));
                        $vLabel = trim((string) ($v['name'] ?? ''));
                        $vName = $vLabel !== '' ? "{$input['name']} ({$vLabel})" : $input['name'];

                        $vDetails = isset($input['details']) && is_array($input['details']) ? $input['details'] : [];
                        $vDetails['variant_group_id'] = $groupId;
                        $vDetails['variant_label'] = $vLabel;
                        $vDetails['variant_parent_name'] = $input['name'];

                        $vBarcode = array_key_exists('barcode', $v)
                            ? trim((string) ($v['barcode'] ?? ''))
                            : ($vIndex === 0 ? trim((string) ($input['barcode'] ?? '')) : '');
                        if ($vBarcode !== '') {
                            $vDetails['predefined_barcode'] = $vBarcode;
                        } else {
                            unset($vDetails['predefined_barcode']);
                        }

                        $vInput = array_merge($input, [
                            'name' => $vName,
                            'sku' => $vSku,
                            'barcode' => $vBarcode !== '' ? $vBarcode : null,
                            'selling_price_paise' => $vSelling,
                            'mrp_paise' => $vMrp,
                            'cost_paise' => $vCost,
                            'opening_qty' => $vQty,
                            'opening_stock' => $vQty,
                            'details' => $vDetails,
                        ]);
                        unset($vInput['variants']);

                        $created = $this->createSingleItem($store, $vInput, $vSku, $vSelling, $vMrp);
                        $createdModels[] = $created;
                        $presented = $this->present($created, $vName);
                        $presented['variant_index'] = $vIndex;
                        $presented['barcode'] = $vBarcode !== '' ? $vBarcode : null;
                        $createdPresented[] = $presented;
                        if (! $firstCreated) {
                            $firstCreated = $created;
                        }
                    }

                    if ($firstCreated) {
                        $primary = $this->present($firstCreated, $input['name']);
                        $primary['created_ids'] = array_map(static fn (StoreItem $m): string => (string) $m->id, $createdModels);
                        $primary['created_items'] = $createdPresented;
                        $primary['variants'] = $createdPresented;

                        return $primary;
                    }
                }
            }

            if (! $this->withinProductLimit((string) $store->tenant_id, 1)) {
                throw new InvalidArgumentException('limit.products');
            }

            $sku = trim($input['sku']);
            if (StoreItem::query()->where('store_id', $store->id)->where('sku', $sku)->exists()) {
                throw new InvalidArgumentException('sku.taken');
            }
            $selling = (int) $input['selling_price_paise'];
            $mrp = (int) ($input['mrp_paise'] ?? $selling);
            $item = $this->createSingleItem($store, $input, $sku, $selling, $mrp);
            $primary = $this->present($item, $input['name']);
            $primary['created_ids'] = [(string) $item->id];
            $primary['created_items'] = [$primary];

            return $primary;
        });
    }

    private function createSingleItem(Store $store, array $input, string $sku, int $selling, int $mrp): StoreItem
    {
        return DB::transaction(function () use ($store, $input, $sku, $selling, $mrp) {
            $details = isset($input['details']) && is_array($input['details']) ? $input['details'] : [];
            if (array_key_exists('is_popular', $input)) {
                $details['is_popular'] = (bool) $input['is_popular'];
                $details['featured'] = (bool) $input['is_popular'];
            } elseif (array_key_exists('featured', $details)) {
                $details['is_popular'] = ! empty($details['featured']);
            }
            $details = $details === [] ? null : $details;
            $trackStock = isset($input['track_stock'])
                ? (bool) $input['track_stock']
                : (empty($details['always_in_stock']) && ! in_array(strtolower((string) ($details['type'] ?? '')), ['service', 'service product'], true));

            $isPharmacy = ! empty($details['pharmacy_batch_mode']);
            $pharmacy = is_array($details['pharmacy'] ?? null) ? $details['pharmacy'] : [];
            $inventoryClassification = strtolower(trim((string) ($input['inventory_classification'] ?? ($details['inventory_classification'] ?? 'company_non_food'))));
            if (! in_array($inventoryClassification, ['company_perishable', 'company_non_food'], true)) {
                $inventoryClassification = 'company_non_food';
            }
            $isPerishable = $inventoryClassification === 'company_perishable';
            $enableBatchTracking = $isPerishable
                || $isPharmacy
                || ! empty($input['enable_batch_tracking'])
                || ! empty($input['track_expiry'])
                || ! empty($details['track_expiry']);

            $shelfLifeValue = isset($input['shelf_life_value']) && is_numeric($input['shelf_life_value'])
                ? (int) $input['shelf_life_value']
                : (isset($details['shelf_life_value']) && is_numeric($details['shelf_life_value']) ? (int) $details['shelf_life_value'] : null);
            $shelfLifeUnit = isset($input['shelf_life_unit']) && trim((string) $input['shelf_life_unit']) !== ''
                ? strtolower(trim((string) $input['shelf_life_unit']))
                : (isset($details['shelf_life_unit']) && trim((string) $details['shelf_life_unit']) !== '' ? strtolower(trim((string) $details['shelf_life_unit'])) : null);

            $rawGstBps = $input['gst_bps'] ?? null;
            $gstBps = ($rawGstBps !== null && $rawGstBps !== '' && is_numeric($rawGstBps))
                ? (int) $rawGstBps
                : null;
            $rawHsn = $input['hsn_code'] ?? ($input['hsn'] ?? ($details['hsn'] ?? null));
            $hsnCode = $rawHsn !== null && trim((string) $rawHsn) !== '' ? trim((string) $rawHsn) : null;

            $createPayload = [
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'master_product_id' => null,
                'sku' => $sku,
                'name_override' => $input['name'],
                'online_visible' => (bool) ($input['online_visible'] ?? true),
                'is_available' => (bool) ($input['is_available'] ?? true),
                'is_returnable' => array_key_exists('is_returnable', $input) && $input['is_returnable'] !== null ? (bool) $input['is_returnable'] : true,
                'return_window_days' => isset($input['return_window_days']) && $input['return_window_days'] !== null ? (int) $input['return_window_days'] : null,
                'track_stock' => $trackStock,
                'enable_batch_tracking' => $enableBatchTracking,
                'status' => (string) ($input['status'] ?? 'active'),
                'category_id' => $input['category_id'] ?? null,
                'sub_category_id' => $input['sub_category_id'] ?? null,
                'brand_id' => $input['brand_id'] ?? null,
                'unit_id' => $input['unit_id'] ?? null,
                'cost_paise' => (int) ($input['cost_paise'] ?? 0),
                'gst_bps' => $gstBps,
                'reorder_point' => $input['reorder_point'] ?? 0,
                'image' => $input['image'] ?? ($details['image'] ?? null),
                'details' => $details,
                'translations' => isset($input['translations']) && is_array($input['translations']) ? $input['translations'] : null,
            ];
            if (array_key_exists('cess_bps', $input) && Schema::hasColumn('store_items', 'cess_bps')) {
                $createPayload['cess_bps'] = ($input['cess_bps'] !== null && $input['cess_bps'] !== '' && is_numeric($input['cess_bps']))
                    ? max(0, (int) $input['cess_bps'])
                    : 0;
            }
            if ($hsnCode !== null && Schema::hasColumn('store_items', 'hsn_code')) {
                $createPayload['hsn_code'] = $hsnCode;
            }

            if (Schema::hasColumn('store_items', 'inventory_classification')) {
                $createPayload['inventory_classification'] = $inventoryClassification;
                $createPayload['inventory_type'] = $input['inventory_type'] ?? ($details['inventory_type'] ?? null);
                $createPayload['manufacturer'] = $input['manufacturer'] ?? ($details['manufacturer'] ?? null);
                $createPayload['fssai_license_no'] = $input['fssai_license_no'] ?? ($details['fssai_license_no'] ?? null);
                $createPayload['pack_size'] = $input['pack_size'] ?? ($details['pack_size'] ?? null);
                $createPayload['pack_config_units'] = $input['pack_config_units'] ?? ($details['pack_config_units'] ?? null);
                $createPayload['packaging_type'] = $input['packaging_type'] ?? ($details['packaging_type'] ?? null);
                $createPayload['product_form'] = $input['product_form'] ?? ($details['product_form'] ?? null);
                $createPayload['selling_format'] = $input['selling_format'] ?? ($details['selling_format'] ?? null);
                $createPayload['shelf_life_value'] = $shelfLifeValue;
                $createPayload['shelf_life_unit'] = $shelfLifeUnit;
                $createPayload['storage_type'] = $input['storage_type'] ?? ($details['storage_type'] ?? null);
                $createPayload['preferred_supplier_id'] = ! empty($input['preferred_supplier_id']) ? (string) $input['preferred_supplier_id'] : null;
            }
            if (array_key_exists('max_stock', $input) && Schema::hasColumn('store_items', 'max_stock')) {
                $createPayload['max_stock'] = $input['max_stock'];
            }
            if (array_key_exists('reorder_qty', $input) && Schema::hasColumn('store_items', 'reorder_qty')) {
                $createPayload['reorder_qty'] = $input['reorder_qty'];
            }

            $item = StoreItem::query()->create($createPayload);
            DB::table('store_item_prices')->insert([
                'id' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'price_list_id' => $this->defaultPriceList($store->tenant_id),
                'mrp_paise' => $mrp,
                'selling_price_paise' => $selling,
                'starts_at' => ! empty($input['starts_at']) ? $input['starts_at'] : now(),
                'ends_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $hasBarcodeStoreId = Schema::hasColumn('store_item_barcodes', 'store_id');
            $skuBarcodeRow = [
                'id' => (string) Str::uuid7(),
                'store_item_id' => $item->id,
                'tenant_id' => $store->tenant_id,
                'value_normalised' => $sku,
                'type' => 'store',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if ($hasBarcodeStoreId) {
                $skuBarcodeRow['store_id'] = $store->id;
            }
            DB::table('store_item_barcodes')->insertOrIgnore($skuBarcodeRow);
            $predefinedBarcode = trim((string) ($input['barcode'] ?? ($details['predefined_barcode'] ?? '')));
            if ($predefinedBarcode !== '' && $predefinedBarcode !== $sku) {
                try {
                    $normBarcode = Gtin::normalise($predefinedBarcode);
                } catch (InvalidArgumentException) {
                    $normBarcode = preg_replace('/\D+/', '', $predefinedBarcode) ?: $predefinedBarcode;
                }
                $normRow = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $item->id,
                    'tenant_id' => $store->tenant_id,
                    'value_normalised' => $normBarcode,
                    'type' => 'gtin',
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasBarcodeStoreId) {
                    $normRow['store_id'] = $store->id;
                }
                DB::table('store_item_barcodes')->insertOrIgnore($normRow);
                if ($normBarcode !== $predefinedBarcode) {
                    $rawRow = [
                        'id' => (string) Str::uuid7(),
                        'store_item_id' => $item->id,
                        'tenant_id' => $store->tenant_id,
                        'value_normalised' => $predefinedBarcode,
                        'type' => 'gtin',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ];
                    if ($hasBarcodeStoreId) {
                        $rawRow['store_id'] = $store->id;
                    }
                    DB::table('store_item_barcodes')->insertOrIgnore($rawRow);
                }
            }
            $qty = (float) ($input['opening_qty'] ?? ($input['opening_stock'] ?? 0));
            if ($qty > 0) {
                $this->stock->post($item, $qty, 'opening', (int) ($input['cost_paise'] ?? 0) ?: null);
            } else {
                DB::table('stock_balances')->insertOrIgnore([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $item->id,
                    'store_id' => $item->store_id,
                    'on_hand' => 0,
                    'reserved' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            $batchNum = trim((string) ($input['batch_number'] ?? ($pharmacy['batch_number'] ?? '')));
            $mfgDate = ! empty($input['manufacturing_date'])
                ? (string) $input['manufacturing_date']
                : (! empty($pharmacy['mfg_date']) ? (string) $pharmacy['mfg_date'] : null);
            $expiryDate = ! empty($input['expiry_date'])
                ? (string) $input['expiry_date']
                : (! empty($pharmacy['expiry_date']) ? (string) $pharmacy['expiry_date'] : null);
            if ($expiryDate === null && $mfgDate !== null) {
                $expiryDate = BatchManagementService::computeExpiryDate($mfgDate, $shelfLifeValue, $shelfLifeUnit);
            }

            if (
                Schema::hasTable('stock_batches')
                && (
                    ($qty > 0.0001 && ($enableBatchTracking || $batchNum !== '' || $expiryDate !== null || $mfgDate !== null))
                    || ($enableBatchTracking && $batchNum !== '')
                )
            ) {
                $resolvedBatch = $batchNum !== '' ? $batchNum : BatchManagementService::generateBatchNumber($mfgDate);
                BatchManagementService::upsertBatch(
                    tenantId: (string) $store->tenant_id,
                    storeItemId: (string) $item->id,
                    batchNumber: $resolvedBatch,
                    qty: $qty,
                    manufacturingDate: $mfgDate,
                    expiryDate: $expiryDate,
                    costPaise: (int) ($input['cost_paise'] ?? 0),
                );
            }

            return $item;
        });
    }

    public function lookup(Store $store, string $code, bool $excludeInactiveCatalog = true): ?array
    {
        $rawCode = trim($code);
        try {
            $normalised = Gtin::normalise($rawCode);
        } catch (InvalidArgumentException) {
            $normalised = preg_replace('/\D+/', '', $rawCode) ?: $rawCode;
        }

        $barcodeCandidates = array_values(array_unique(array_filter([
            $rawCode,
            $normalised,
            ltrim($normalised, '0') ?: null,
        ])));

        $barcodeQuery = DB::table('store_item_barcodes as sib')
            ->join('store_items as si', 'si.id', '=', 'sib.store_item_id')
            ->where('sib.tenant_id', $store->tenant_id)
            ->where('si.store_id', $store->id)
            ->whereNull('si.deleted_at')
            ->whereIn('sib.value_normalised', $barcodeCandidates);
        if (Schema::hasColumn('store_item_barcodes', 'store_id')) {
            $barcodeQuery->where(function ($q) use ($store): void {
                $q->where('sib.store_id', $store->id)->orWhereNull('sib.store_id');
            });
        }
        $itemId = $barcodeQuery->value('si.id');

        $item = $itemId
            ? StoreItem::query()->where('store_id', $store->id)->find($itemId)
            : null;

        if (! $item) {
            $masterId = Identifier::query()->where('value_normalised', $normalised)->value('product_id');
            if ($masterId) {
                $item = StoreItem::query()->where('store_id', $store->id)->where('master_product_id', $masterId)->first();
            }
        }

        $trimmed = ltrim($code, '0');
        if (! $item) {
            $item = StoreItem::query()->where('store_id', $store->id)
                ->where(function ($q) use ($code, $normalised, $trimmed) {
                    $q->where('sku', $code)
                        ->orWhere('sku', $normalised);
                    if ($trimmed !== '') {
                        $q->orWhere('sku', $trimmed);
                    }
                })
                ->first();
        }

        if (! $item) {
            $trimmedPlu = ltrim(preg_replace('/\D+/', '', $code) ?: trim($code), '0');
            $pluCandidates = array_values(array_unique(array_filter([
                trim($code),
                $normalised,
                $trimmedPlu !== '' ? $trimmedPlu : null,
                $trimmedPlu !== '' ? str_pad($trimmedPlu, 4, '0', STR_PAD_LEFT) : null,
                $trimmedPlu !== '' ? str_pad($trimmedPlu, 5, '0', STR_PAD_LEFT) : null,
                $trimmedPlu !== '' ? str_pad($trimmedPlu, 6, '0', STR_PAD_LEFT) : null,
            ])));
            if ($pluCandidates !== []) {
                $item = StoreItem::query()->where('store_id', $store->id)
                    ->whereIn('details->plu', $pluCandidates)
                    ->first();
            }
        }

        if (! $item && $trimmed !== '') {
            $fuzzyQuery = StoreItem::query()->where('store_id', $store->id)
                ->where(function ($q) use ($code, $trimmed) {
                    $q->where('sku', 'like', "%{$code}%")
                        ->orWhere('sku', 'like', "%{$trimmed}%");
                });
            if ($excludeInactiveCatalog) {
                $this->applyActiveCatalogFilter($fuzzyQuery);
            }
            $item = $fuzzyQuery->first();
        }

        if (! $item) {
            return app(CatalogIngestor::class)->resolveForStore($store, $code, $this);
        }

        if ($excludeInactiveCatalog && $this->hasInactiveCatalogTaxonomy((string) $store->tenant_id, $item)) {
            return null;
        }

        $masterName = $item->master_product_id
            ? Product::query()->where('id', $item->master_product_id)->value('name')
            : null;

        return $this->present($item, $masterName ?: $item->name_override ?: $item->sku);
    }

    /**
     * Check whether an item's category, subcategory, ancestor category, or brand is marked inactive.
     */
    private function hasInactiveCatalogTaxonomy(string $tenantId, StoreItem $item): bool
    {
        $details = is_array($item->details) ? $item->details : [];
        $categoryIds = array_values(array_unique(array_filter([
            $item->category_id ? (string) $item->category_id : null,
            $item->sub_category_id ? (string) $item->sub_category_id : null,
            ! empty($details['sub_category_id']) ? (string) $details['sub_category_id'] : null,
        ])));

        if ($categoryIds !== [] && Schema::hasTable('tenant_categories')) {
            $inactiveCat = DB::table('tenant_categories as tc')
                ->leftJoin('tenant_categories as tc_parent', 'tc_parent.id', '=', 'tc.parent_id')
                ->leftJoin('tenant_categories as tc_gp', 'tc_gp.id', '=', 'tc_parent.parent_id')
                ->where('tc.tenant_id', $tenantId)
                ->whereIn('tc.id', $categoryIds)
                ->where(function ($q): void {
                    $q->where('tc.status', 'inactive')
                        ->orWhere('tc_parent.status', 'inactive')
                        ->orWhere('tc_gp.status', 'inactive');
                })
                ->exists();
            if ($inactiveCat) {
                return true;
            }
        }

        if ($item->brand_id && Schema::hasTable('tenant_brands')) {
            $inactiveBrand = DB::table('tenant_brands')
                ->where('tenant_id', $tenantId)
                ->where('id', $item->brand_id)
                ->where('status', 'inactive')
                ->exists();
            if ($inactiveBrand) {
                return true;
            }
        }

        return false;
    }

    /**
     * @param  Builder<StoreItem>  $query
     */
    private function applyActiveCatalogFilter($query): void
    {
        $query->where(function ($sub): void {
            $sub->whereNull('store_items.category_id')
                ->orWhereNotExists(function ($catSub): void {
                    $catSub->select(DB::raw(1))
                        ->from('tenant_categories as tc_chk')
                        ->leftJoin('tenant_categories as tc_parent', 'tc_parent.id', '=', 'tc_chk.parent_id')
                        ->leftJoin('tenant_categories as tc_gp', 'tc_gp.id', '=', 'tc_parent.parent_id')
                        ->whereColumn('tc_chk.id', 'store_items.category_id')
                        ->where(function ($q): void {
                            $q->where('tc_chk.status', 'inactive')
                                ->orWhere('tc_parent.status', 'inactive')
                                ->orWhere('tc_gp.status', 'inactive');
                        });
                });
        })->where(function ($sub): void {
            $sub->whereNull('store_items.sub_category_id')
                ->orWhereNotExists(function ($subCatSub): void {
                    $subCatSub->select(DB::raw(1))
                        ->from('tenant_categories as tsc_chk')
                        ->leftJoin('tenant_categories as tsc_parent', 'tsc_parent.id', '=', 'tsc_chk.parent_id')
                        ->leftJoin('tenant_categories as tsc_gp', 'tsc_gp.id', '=', 'tsc_parent.parent_id')
                        ->whereColumn('tsc_chk.id', 'store_items.sub_category_id')
                        ->where(function ($q): void {
                            $q->where('tsc_chk.status', 'inactive')
                                ->orWhere('tsc_parent.status', 'inactive')
                                ->orWhere('tsc_gp.status', 'inactive');
                        });
                });
        })->where(function ($sub): void {
            $sub->whereNull('store_items.brand_id')
                ->orWhereNotExists(function ($brandSub): void {
                    $brandSub->select(DB::raw(1))
                        ->from('tenant_brands as tb_chk')
                        ->whereColumn('tb_chk.id', 'store_items.brand_id')
                        ->where('tb_chk.status', 'inactive');
                });
        });
    }

    private function selling(int $mrp, int $marginBps): int
    {
        return (int) round($mrp - ($mrp * $marginBps / 10000));
    }

    private function withinProductLimit(string $tenantId, int $incoming = 1): bool
    {
        $limit = $this->limit($tenantId, 'limit.products');
        if ($limit < 0) {
            return true;
        }

        $count = StoreItem::query()->where('tenant_id', $tenantId)->count();

        return ($count + max(1, $incoming)) <= $limit;
    }

    private function limit(string $tenantId, string $key): int
    {
        return app(Entitlement::class)->value($tenantId, $key);
    }

    private function defaultPriceList(string $tenantId): string
    {
        $existing = DB::table('price_lists')->where('tenant_id', $tenantId)->where('is_default', true)->value('id');
        if ($existing) {
            return $existing;
        }

        $id = (string) Str::uuid7();
        DB::table('price_lists')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => 'Default',
            'is_default' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    /**
     * @return array<string, mixed>
     */
    private function present(StoreItem $item, string $name): array
    {
        $price = ActiveItemPrice::forItem((string) $item->id);
        $onHand = DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand');

        $details = is_array($item->details) ? $item->details : [];
        $soldBy = strtolower(trim((string) ($details['sold_by'] ?? ''))) === 'weight'
            || in_array(strtolower(trim((string) ($details['product_type'] ?? $details['type'] ?? ''))), ['weighted', 'loose', 'weight'], true)
            ? 'weight'
            : 'unit';
        $trackExpiry = (bool) ($item->enable_batch_tracking || ! empty($details['track_expiry']) || ! empty($details['pharmacy_batch_mode']));

        return [
            'id' => $item->id,
            'sku' => $item->sku,
            'name' => $item->name_override ?: $name,
            'master_product_id' => $item->master_product_id,
            'mrp_paise' => $price?->mrp_paise,
            'selling_price_paise' => $price?->selling_price_paise,
            'gst_bps' => (int) ($item->gst_bps ?? 0),
            'tax_rate_bps' => (int) ($item->gst_bps ?? 0),
            'hsn_code' => $item->hsn_code ?? ($details['hsn'] ?? null),
            'size_guide_id' => $item->size_guide_id ?? ($details['size_guide_id'] ?? null),
            'on_hand' => $onHand === null ? '0.000' : (string) $onHand,
            'is_available' => (bool) ($item->is_available ?? true),
            'is_returnable' => (bool) ($item->is_returnable ?? true),
            'returnable' => (bool) ($item->is_returnable ?? true),
            'return_window_days' => $item->return_window_days !== null ? (int) $item->return_window_days : null,
            'track_expiry' => $trackExpiry,
            'enable_batch_tracking' => (bool) ($item->enable_batch_tracking ?? false),
            'inventory_classification' => $item->inventory_classification ?? 'company_non_food',
            'inventory_type' => $item->inventory_type ?? null,
            'manufacturer' => $item->manufacturer ?? null,
            'fssai_license_no' => $item->fssai_license_no ?? null,
            'pack_size' => $item->pack_size ?? null,
            'pack_config_units' => $item->pack_config_units ?? null,
            'packaging_type' => $item->packaging_type ?? null,
            'product_form' => $item->product_form ?? null,
            'selling_format' => $item->selling_format ?? null,
            'shelf_life_value' => $item->shelf_life_value !== null ? (int) $item->shelf_life_value : null,
            'shelf_life_unit' => $item->shelf_life_unit ?? null,
            'storage_type' => $item->storage_type ?? null,
            'preferred_supplier_id' => $item->preferred_supplier_id ?? null,
            'max_stock' => $item->max_stock !== null ? (float) $item->max_stock : null,
            'reorder_qty' => $item->reorder_qty !== null ? (float) $item->reorder_qty : null,
            'sold_by' => $soldBy,
            'is_popular' => ! empty($details['is_popular']) || ! empty($details['featured']),
            'translations' => is_array($item->translations) ? $item->translations : [],
            'details' => $details,
        ];
    }
}
