<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Catalog\Services\RecommendationResolver;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\ComboStockService;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Orders\Services\DeliveryPromiseService;
use App\Modules\Orders\Services\FulfillmentRouter;
use App\Modules\Orders\Support\OnlineReturnPolicyService;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Payments\Http\Controllers\GatewayController;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreScope;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreSettings;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\BusinessModules;
use App\Support\LocalizationHelper;
use App\Support\PlatformConfig;
use App\Support\ProductMedia;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class StorefrontPublicCatalogController
{
    use ResolvesStoreScope;
    use ResolvesStoreSettings;

    public function publicItems(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $needleRaw = trim((string) $request->query('q', ''));
        $needle = mb_strtolower($needleRaw);
        $categoryId = trim((string) $request->query('category_id', ''));
        $brandId = trim((string) $request->query('brand_id', ''));
        $likeOp = DB::getDriverName() === 'pgsql' ? 'ilike' : 'like';
        $catalogProductsTable = $this->catalog('products');

        $base = DB::table('store_items as si')
            ->leftJoin($catalogProductsTable.' as mp', 'mp.id', '=', 'si.master_product_id')
            ->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id')
            ->leftJoin('tenant_categories as tsc', 'tsc.id', '=', 'si.sub_category_id')
            ->leftJoin('tenant_brands as tb', 'tb.id', '=', 'si.brand_id')
            ->where('si.store_id', $store->id)
            ->where('si.online_visible', true)
            ->whereNull('si.deleted_at')
            ->where(function ($q): void {
                $q->whereNull('si.category_id')
                    ->orWhere(function ($c): void {
                        $c->where(function ($s): void {
                            $s->whereNull('tc.status')->orWhere('tc.status', '!=', 'inactive');
                        })->where(function ($v): void {
                            $v->whereNull('tc.online_visible')->orWhere('tc.online_visible', true);
                        });
                    });
            })
            ->where(function ($q): void {
                $q->whereNull('si.sub_category_id')
                    ->orWhere(function ($c): void {
                        $c->where(function ($s): void {
                            $s->whereNull('tsc.status')->orWhere('tsc.status', '!=', 'inactive');
                        })->where(function ($v): void {
                            $v->whereNull('tsc.online_visible')->orWhere('tsc.online_visible', true);
                        });
                    });
            })
            ->where(function ($q): void {
                $q->whereNull('si.brand_id')
                    ->orWhereNull('tb.status')
                    ->orWhere('tb.status', '!=', 'inactive');
            });

        if ($categoryId !== '') {
            $base->where('si.category_id', $categoryId);
        }
        if ($brandId !== '') {
            $base->where('si.brand_id', $brandId);
        }
        if ($needleRaw !== '') {
            $pattern = '%'.$needleRaw.'%';
            $base->where(function ($qb) use ($likeOp, $pattern): void {
                $qb->where('si.name_override', $likeOp, $pattern)
                    ->orWhere('mp.name', $likeOp, $pattern)
                    ->orWhere('si.sku', $likeOp, $pattern)
                    ->orWhere('tc.name', $likeOp, $pattern)
                    ->orWhere('tb.name', $likeOp, $pattern);
            });
        }

        $isPaginated = $request->has('page') || $request->has('per_page');
        $perPage = $isPaginated
            ? max(1, min(100, (int) $request->query('per_page', 50)))
            : 500;
        $page = $isPaginated ? max(1, (int) $request->query('page', 1)) : 1;

        $hasSortOrder = Schema::hasColumn('store_items', 'sort_order');
        $total = $isPaginated ? (clone $base)->count() : 0;
        $orderedBase = clone $base;
        if ($hasSortOrder) {
            $orderedBase->orderBy('si.sort_order');
        }
        $items = $orderedBase
            ->orderByRaw('COALESCE(si.name_override, mp.name, si.sku) ASC')
            ->orderBy('si.sku')
            ->forPage($page, $perPage)
            ->get(['si.*']);

        // Bounded typo fallback (<=200 candidate rows) only when SQL search returned 0 rows
        if ($needle !== '' && $items->isEmpty() && mb_strlen($needle) >= 4) {
            $fuzzyCandidates = DB::table('store_items as si')
                ->leftJoin($catalogProductsTable.' as mp', 'mp.id', '=', 'si.master_product_id')
                ->leftJoin('tenant_categories as tc', 'tc.id', '=', 'si.category_id')
                ->leftJoin('tenant_categories as tsc', 'tsc.id', '=', 'si.sub_category_id')
                ->leftJoin('tenant_brands as tb', 'tb.id', '=', 'si.brand_id')
                ->where('si.store_id', $store->id)
                ->where('si.online_visible', true)
                ->whereNull('si.deleted_at')
                ->where(function ($q): void {
                    $q->whereNull('si.category_id')
                        ->orWhere(function ($c): void {
                            $c->where(function ($s): void {
                                $s->whereNull('tc.status')->orWhere('tc.status', '!=', 'inactive');
                            })->where(function ($v): void {
                                $v->whereNull('tc.online_visible')->orWhere('tc.online_visible', true);
                            });
                        });
                })
                ->where(function ($q): void {
                    $q->whereNull('si.sub_category_id')
                        ->orWhere(function ($c): void {
                            $c->where(function ($s): void {
                                $s->whereNull('tsc.status')->orWhere('tsc.status', '!=', 'inactive');
                            })->where(function ($v): void {
                                $v->whereNull('tsc.online_visible')->orWhere('tsc.online_visible', true);
                            });
                        });
                })
                ->where(function ($q): void {
                    $q->whereNull('si.brand_id')
                        ->orWhereNull('tb.status')
                        ->orWhere('tb.status', '!=', 'inactive');
                })
                ->orderBy('si.sku')
                ->limit(200)
                ->get(['si.id', 'si.name_override', 'si.sku', 'mp.name as master_name']);

            $matchedIds = [];
            foreach ($fuzzyCandidates as $cand) {
                $candName = mb_strtolower((string) ($cand->name_override ?: ($cand->master_name ?: $cand->sku)));
                if (levenshtein($needle, $candName) <= 2) {
                    $matchedIds[] = (string) $cand->id;

                    continue;
                }
                foreach (preg_split('/\s+/', $candName) ?: [] as $word) {
                    if ($word !== '' && levenshtein($needle, $word) <= 2) {
                        $matchedIds[] = (string) $cand->id;
                        break;
                    }
                }
            }

            if ($matchedIds !== []) {
                $total = count($matchedIds);
                $pageIds = $isPaginated
                    ? array_slice($matchedIds, ($page - 1) * $perPage, $perPage)
                    : array_slice($matchedIds, 0, $perPage);
                $items = $pageIds === []
                    ? collect()
                    : DB::table('store_items')
                        ->whereIn('id', $pageIds)
                        ->when($hasSortOrder, static fn ($q) => $q->orderBy('sort_order'))
                        ->orderBy('sku')
                        ->get();
            }
        }

        if (! $isPaginated) {
            $total = $items->count();
        }

        $itemIds = $items->pluck('id')->map(static fn ($id): string => (string) $id)->values()->all();
        $categoryIds = $items->pluck('category_id')->merge($items->pluck('sub_category_id'))->filter()->unique()->values()->all();
        $brandIds = $items->pluck('brand_id')->filter()->unique()->values()->all();
        $unitIds = $items->pluck('unit_id')->filter()->unique()->values()->all();
        $masterIds = $items->pluck('master_product_id')->filter()->unique()->values()->all();

        $categories = $categoryIds === [] ? collect() : DB::table('tenant_categories')->where('tenant_id', $store->tenant_id)->whereIn('id', $categoryIds)->pluck('name', 'id');
        $brands = $brandIds === [] ? collect() : DB::table('tenant_brands')->where('tenant_id', $store->tenant_id)->whereIn('id', $brandIds)->pluck('name', 'id');
        $units = $unitIds === [] ? collect() : DB::table('tenant_units')->where('tenant_id', $store->tenant_id)->whereIn('id', $unitIds)->pluck('short_name', 'id');
        $browsePincode = trim((string) $request->query('pincode', ''));
        $browseLatRaw = $request->query('lat', $request->query('latitude'));
        $browseLngRaw = $request->query('lng', $request->query('longitude'));
        $browseLat = is_numeric($browseLatRaw) ? (float) $browseLatRaw : null;
        $browseLng = is_numeric($browseLngRaw) ? (float) $browseLngRaw : null;

        $balances = collect();
        if ($itemIds !== []) {
            $candidateLocationIds = app(FulfillmentRouter::class)->eligibleBrowsingStoreIds(
                $store,
                $browsePincode !== '' ? $browsePincode : null,
                $browseLat,
                $browseLng,
            );

            if ($candidateLocationIds === [(string) $store->id]) {
                $balances = DB::table('stock_balances')
                    ->where('store_id', $store->id)
                    ->whereIn('store_item_id', $itemIds)
                    ->get(['store_item_id', 'on_hand', 'reserved'])
                    ->mapWithKeys(fn ($b) => [$b->store_item_id => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0))]);
            } elseif ($candidateLocationIds !== []) {
                $lowerSkus = $items->pluck('sku')
                    ->map(static fn ($s): string => strtolower(trim((string) $s)))
                    ->filter(static fn (string $s): bool => $s !== '')
                    ->unique()
                    ->values()
                    ->all();

                $candidateItems = DB::table('store_items')
                    ->whereIn('store_id', $candidateLocationIds)
                    ->whereNull('deleted_at')
                    ->where(function ($qb) use ($masterIds, $lowerSkus, $itemIds): void {
                        $hasClause = false;
                        if ($itemIds !== []) {
                            $qb->whereIn('id', $itemIds);
                            $hasClause = true;
                        }
                        if ($masterIds !== []) {
                            $hasClause ? $qb->orWhereIn('master_product_id', $masterIds) : $qb->whereIn('master_product_id', $masterIds);
                            $hasClause = true;
                        }
                        if ($lowerSkus !== []) {
                            $placeholders = implode(',', array_fill(0, count($lowerSkus), '?'));
                            $hasClause
                                ? $qb->orWhereRaw("LOWER(sku) IN ({$placeholders})", $lowerSkus)
                                : $qb->whereRaw("LOWER(sku) IN ({$placeholders})", $lowerSkus);
                        }
                    })
                    ->get(['id', 'store_id', 'master_product_id', 'sku']);

                $candItemIds = $candidateItems->pluck('id')->map(static fn ($id): string => (string) $id)->all();
                $candBalances = $candItemIds === []
                    ? collect()
                    : DB::table('stock_balances')
                        ->whereIn('store_id', $candidateLocationIds)
                        ->whereIn('store_item_id', $candItemIds)
                        ->get(['store_id', 'store_item_id', 'on_hand', 'reserved'])
                        ->mapWithKeys(static fn ($b): array => [
                            ((string) $b->store_id).':'.((string) $b->store_item_id) => max(0.0, (float) $b->on_hand - (float) ($b->reserved ?? 0)),
                        ]);

                $availByLocMaster = [];
                $availByLocSku = [];
                $availByDirectId = [];
                foreach ($candidateItems as $ci) {
                    $locId = (string) $ci->store_id;
                    $ciId = (string) $ci->id;
                    $avail = (float) ($candBalances->get($locId.':'.$ciId) ?? 0.0);
                    $availByDirectId[$locId.':'.$ciId] = $avail;
                    if (! empty($ci->master_product_id)) {
                        $mKey = (string) $ci->master_product_id;
                        $availByLocMaster[$locId][$mKey] = max($availByLocMaster[$locId][$mKey] ?? 0.0, $avail);
                    }
                    $skuKey = strtolower(trim((string) ($ci->sku ?? '')));
                    if ($skuKey !== '') {
                        $availByLocSku[$locId][$skuKey] = max($availByLocSku[$locId][$skuKey] ?? 0.0, $avail);
                    }
                }

                $resolvedMap = [];
                foreach ($items as $it) {
                    $best = 0.0;
                    $mId = ! empty($it->master_product_id) ? (string) $it->master_product_id : null;
                    $sKey = strtolower(trim((string) ($it->sku ?? '')));
                    foreach ($candidateLocationIds as $locId) {
                        if ($locId === (string) $store->id) {
                            $locAvail = (float) ($availByDirectId[$locId.':'.((string) $it->id)] ?? 0.0);
                        } elseif ($mId !== null && array_key_exists($mId, $availByLocMaster[$locId] ?? [])) {
                            $locAvail = (float) $availByLocMaster[$locId][$mId];
                        } elseif ($sKey !== '' && array_key_exists($sKey, $availByLocSku[$locId] ?? [])) {
                            $locAvail = (float) $availByLocSku[$locId][$sKey];
                        } else {
                            $locAvail = 0.0;
                        }
                        if ($locAvail > $best) {
                            $best = $locAvail;
                        }
                    }
                    $resolvedMap[(string) $it->id] = $best;
                }
                $balances = collect($resolvedMap);
            }
        }
        $authenticatedCustomerId = null;
        try {
            $resolvedCustomerAuth = app(StorefrontCustomerAuthService::class)->resolve($request, $store);
            if (! empty($resolvedCustomerAuth['customer']?->id)) {
                $authenticatedCustomerId = (string) $resolvedCustomerAuth['customer']->id;
            }
        } catch (\Throwable) {
            $authenticatedCustomerId = null;
        }
        $onlinePriceListId = ActiveItemPrice::resolvePriceListId(
            (string) $store->tenant_id,
            $authenticatedCustomerId,
            'online',
        );
        $latestPrices = ActiveItemPrice::forItems($itemIds, null, $onlinePriceListId);
        $masterProducts = $masterIds === []
            ? collect()
            : DB::table($catalogProductsTable)
                ->whereIn('id', $masterIds)
                ->get(['id', 'name', 'reference_mrp_paise'])
                ->keyBy('id');

        $decodedDetailsByItemId = [];
        $comboCompIds = [];
        $comboCompLowerSkus = [];
        foreach ($items as $it) {
            $rawD = ! empty($it->details)
                ? (is_string($it->details) ? (json_decode($it->details, true) ?: []) : (array) $it->details)
                : [];
            $decodedDetailsByItemId[(string) $it->id] = $rawD;
            if (ComboStockService::isComboDetails($rawD)) {
                foreach ($rawD['combo_components'] as $spec) {
                    if (! is_array($spec)) {
                        continue;
                    }
                    $specId = trim((string) ($spec['store_item_id'] ?? ''));
                    if ($specId !== '' && Str::isUuid($specId)) {
                        $comboCompIds[$specId] = true;
                    }
                    $specSku = strtolower(trim((string) ($spec['sku'] ?? '')));
                    if ($specSku !== '') {
                        $comboCompLowerSkus[$specSku] = true;
                    }
                }
            }
        }

        $comboCompById = [];
        $comboCompByLowerSku = [];
        $comboCompIdList = array_keys($comboCompIds);
        $comboCompSkuList = array_keys($comboCompLowerSkus);
        if ($comboCompIdList !== [] || $comboCompSkuList !== []) {
            $compRows = DB::table('store_items as si')
                ->leftJoin($catalogProductsTable.' as mp', 'mp.id', '=', 'si.master_product_id')
                ->where('si.tenant_id', $store->tenant_id)
                ->whereNull('si.deleted_at')
                ->where(function ($qb) use ($comboCompIdList, $comboCompSkuList, $store): void {
                    $hasClause = false;
                    if ($comboCompIdList !== []) {
                        $qb->whereIn('si.id', $comboCompIdList);
                        $hasClause = true;
                    }
                    if ($comboCompSkuList !== []) {
                        $placeholders = implode(',', array_fill(0, count($comboCompSkuList), '?'));
                        $skuClause = static function ($sub) use ($placeholders, $comboCompSkuList, $store): void {
                            $sub->where('si.store_id', $store->id)
                                ->whereRaw("LOWER(si.sku) IN ({$placeholders})", $comboCompSkuList);
                        };
                        $hasClause ? $qb->orWhere($skuClause) : $qb->where($skuClause);
                    }
                })
                ->get(['si.id', 'si.store_id', 'si.sku', 'si.name_override', 'mp.name as master_name']);

            foreach ($compRows as $ci) {
                $cid = (string) $ci->id;
                $comboCompById[$cid] = $ci;
                $skuLower = strtolower(trim((string) ($ci->sku ?? '')));
                if ($skuLower !== '' && (! isset($comboCompByLowerSku[$skuLower]) || (string) $ci->store_id === (string) $store->id)) {
                    $comboCompByLowerSku[$skuLower] = $ci;
                }
            }
        }

        $rows = $items->map(function ($item) use ($categories, $brands, $units, $balances, $latestPrices, $masterProducts, $decodedDetailsByItemId, $comboCompById, $comboCompByLowerSku) {
            $price = $latestPrices[(string) $item->id] ?? null;
            $masterProduct = $item->master_product_id ? ($masterProducts[$item->master_product_id] ?? null) : null;
            $name = $item->name_override ?: ($masterProduct?->name ?? null);
            $rawDetails = $decodedDetailsByItemId[(string) $item->id] ?? [];
            $isCombo = ComboStockService::isComboDetails($rawDetails);
            $resolvedComboComponents = [];
            if ($isCombo) {
                $groupedComponents = [];
                foreach ($rawDetails['combo_components'] as $spec) {
                    if (! is_array($spec)) {
                        continue;
                    }
                    $compQty = (float) ($spec['qty'] ?? $spec['quantity'] ?? 0);
                    if ($compQty <= 0.0001) {
                        continue;
                    }
                    $specId = trim((string) ($spec['store_item_id'] ?? ''));
                    $specSkuRaw = trim((string) ($spec['sku'] ?? ''));
                    $specSkuLower = strtolower($specSkuRaw);

                    $matched = ($specId !== '' && isset($comboCompById[$specId]))
                        ? $comboCompById[$specId]
                        : (($specSkuLower !== '' && isset($comboCompByLowerSku[$specSkuLower]))
                            ? $comboCompByLowerSku[$specSkuLower]
                            : null);

                    if ($matched && (string) $matched->id === (string) $item->id) {
                        continue;
                    }

                    $resolvedId = $matched ? (string) $matched->id : ($specId !== '' ? $specId : null);
                    $resolvedSku = $matched ? (string) $matched->sku : ($specSkuRaw !== '' ? $specSkuRaw : null);
                    $resolvedName = $matched
                        ? (string) ($matched->name_override ?: ($matched->master_name ?: $matched->sku))
                        : (trim((string) ($spec['name'] ?? $specSkuRaw)) ?: 'Bundle Item');

                    $dedupeKey = $resolvedId ?: ('sku:'.strtolower((string) ($resolvedSku ?? $resolvedName)));
                    if (! isset($groupedComponents[$dedupeKey])) {
                        $groupedComponents[$dedupeKey] = [
                            'store_item_id' => $resolvedId,
                            'name' => $resolvedName,
                            'sku' => $resolvedSku,
                            'qty' => 0.0,
                        ];
                    }
                    $groupedComponents[$dedupeKey]['qty'] += $compQty;
                }
                $resolvedComboComponents = array_values($groupedComponents);
            }

            $packSize = (property_exists($item, 'pack_size') && $item->pack_size !== null) ? (string) $item->pack_size : ($rawDetails['pack_size'] ?? null);
            $packConfigUnits = (property_exists($item, 'pack_config_units') && $item->pack_config_units !== null) ? (string) $item->pack_config_units : ($rawDetails['pack_config_units'] ?? null);
            $packagingType = (property_exists($item, 'packaging_type') && $item->packaging_type !== null) ? (string) $item->packaging_type : ($rawDetails['packaging_type'] ?? null);
            $productForm = (property_exists($item, 'product_form') && $item->product_form !== null) ? (string) $item->product_form : ($rawDetails['product_form'] ?? null);
            $sellingFormat = (property_exists($item, 'selling_format') && $item->selling_format !== null) ? (string) $item->selling_format : ($rawDetails['selling_format'] ?? null);
            $shelfLifeValue = (property_exists($item, 'shelf_life_value') && $item->shelf_life_value !== null)
                ? (int) $item->shelf_life_value
                : (isset($rawDetails['shelf_life_value']) && is_numeric($rawDetails['shelf_life_value']) ? (int) $rawDetails['shelf_life_value'] : null);
            $shelfLifeUnit = (property_exists($item, 'shelf_life_unit') && $item->shelf_life_unit !== null) ? (string) $item->shelf_life_unit : ($rawDetails['shelf_life_unit'] ?? null);
            $shelfLifeLabel = ($shelfLifeValue !== null && $shelfLifeValue > 0 && $shelfLifeUnit)
                ? ($shelfLifeValue.' '.$shelfLifeUnit)
                : ($rawDetails['shelf_life'] ?? null);
            $storageType = (property_exists($item, 'storage_type') && $item->storage_type !== null) ? (string) $item->storage_type : ($rawDetails['storage_type'] ?? null);
            $fssaiLicenseNo = (property_exists($item, 'fssai_license_no') && $item->fssai_license_no !== null) ? (string) $item->fssai_license_no : ($rawDetails['fssai_license_no'] ?? null);
            $manufacturer = (property_exists($item, 'manufacturer') && $item->manufacturer !== null) ? (string) $item->manufacturer : ($rawDetails['manufacturer'] ?? null);
            $inventoryClassification = (property_exists($item, 'inventory_classification') && $item->inventory_classification !== null)
                ? (string) $item->inventory_classification
                : ($rawDetails['inventory_classification'] ?? 'company_non_food');

            $details = [];
            $isFashion = false;
            if (! empty($item->details)) {
                $isFashion = ! empty($rawDetails['fashion_enabled']) || ! empty($rawDetails['is_fashion_item']);
                $details = [
                    'description' => isset($rawDetails['description']) && is_string($rawDetails['description']) ? Str::limit($rawDetails['description'], 500) : null,
                    'type' => $rawDetails['type'] ?? null,
                    'product_type' => $rawDetails['product_type'] ?? ($rawDetails['type'] ?? null),
                    'tax_type' => $rawDetails['tax_type'] ?? null,
                    'is_fashion_item' => $isFashion,
                    'fashion_enabled' => $isFashion,
                    'fashion_category' => $isFashion ? ($rawDetails['fashion_category'] ?? null) : null,
                    'tryon_enabled' => $isFashion && ! empty($rawDetails['tryon_enabled']),
                    'tryon_garment_id' => $isFashion ? ($rawDetails['tryon_garment_id'] ?? null) : null,
                    'tryon_category' => $isFashion ? ($rawDetails['tryon_category'] ?? null) : null,
                    'tryon_cutout_url' => $isFashion ? ($rawDetails['tryon_cutout_url'] ?? null) : null,
                    'fabric' => $isFashion ? ($rawDetails['fabric'] ?? null) : null,
                    'fit_type' => $isFashion ? ($rawDetails['fit_type'] ?? null) : null,
                    'gender' => $isFashion ? ($rawDetails['gender'] ?? null) : null,
                    'sizes' => $isFashion ? ($rawDetails['sizes'] ?? null) : null,
                    'colors' => $isFashion ? ($rawDetails['colors'] ?? null) : null,
                    'pattern' => $isFashion ? ($rawDetails['pattern'] ?? null) : null,
                    'sleeve_neckline' => $isFashion ? ($rawDetails['sleeve_neckline'] ?? null) : null,
                    'care_instructions' => $isFashion ? ($rawDetails['care_instructions'] ?? null) : null,
                    'season_occasion' => $isFashion ? ($rawDetails['season_occasion'] ?? null) : null,
                    'size_guide_note' => $isFashion ? ($rawDetails['size_guide_note'] ?? null) : null,
                    'dietary_type' => $rawDetails['dietary_type'] ?? null,
                    'modifiers' => is_array($rawDetails['modifiers'] ?? null) ? $rawDetails['modifiers'] : [],
                    'combo_components' => $resolvedComboComponents,
                ];
            }
            $specFields = array_filter([
                'pack_size' => $packSize,
                'pack_config_units' => $packConfigUnits,
                'packaging_type' => $packagingType,
                'product_form' => $productForm,
                'selling_format' => $sellingFormat,
                'shelf_life' => $shelfLifeLabel,
                'shelf_life_value' => $shelfLifeValue,
                'shelf_life_unit' => $shelfLifeUnit,
                'storage_type' => $storageType,
                'fssai_license_no' => $fssaiLicenseNo,
                'manufacturer' => $manufacturer,
                'inventory_classification' => $inventoryClassification,
            ], static fn ($v) => $v !== null);
            if ($specFields !== []) {
                $details = array_merge($details, $specFields);
            }
            $firstDetailImage = ProductMedia::firstDetailImage($rawDetails);
            $galleryImages = ProductMedia::mergeGallery(
                is_string($item->image ?? null) ? $item->image : null,
                is_string($item->image_url ?? null) ? $item->image_url : null,
                $rawDetails,
            );
            $resolvedDescription = null;
            if (isset($rawDetails['description']) && is_string($rawDetails['description']) && trim($rawDetails['description']) !== '') {
                $resolvedDescription = trim($rawDetails['description']);
            } elseif (isset($rawDetails['note']) && is_string($rawDetails['note']) && trim($rawDetails['note']) !== '') {
                $resolvedDescription = trim($rawDetails['note']);
            }
            $rawOnHand = isset($balances[$item->id]) ? (float) $balances[$item->id] : 0.0;
            if ((bool) ($item->track_stock ?? true) && ComboStockService::isComboDetails($rawDetails)) {
                $comboModel = StoreItem::withoutGlobalScopes()->find($item->id);
                if ($comboModel) {
                    $rawOnHand = app(ComboStockService::class)->maxBuildableQty($comboModel, (string) $item->store_id);
                }
            }
            $isAvailable = (bool) ($item->is_available ?? true);
            $soldBy = strtolower(trim((string) ($rawDetails['sold_by'] ?? ''))) === 'weight'
                || in_array(strtolower(trim((string) ($rawDetails['product_type'] ?? $rawDetails['type'] ?? ''))), ['weighted', 'loose', 'weight'], true)
                ? 'weight'
                : 'unit';
            $translations = [];
            if (! empty($item->translations)) {
                $translations = is_string($item->translations) ? (json_decode($item->translations, true) ?: []) : (array) $item->translations;
            } elseif (is_array($rawDetails['translations'] ?? null)) {
                $translations = $rawDetails['translations'];
            }

            $sellingPaise = $price ? (int) $price->selling_price_paise : null;
            $mrpPaise = ($price && $price->mrp_paise !== null) ? (int) $price->mrp_paise : null;
            $masterRefMrp = ($masterProduct && isset($masterProduct->reference_mrp_paise) && $masterProduct->reference_mrp_paise !== null)
                ? (int) $masterProduct->reference_mrp_paise
                : null;
            if ($sellingPaise !== null && ($mrpPaise === null || $mrpPaise <= $sellingPaise) && $masterRefMrp !== null && $masterRefMrp > $sellingPaise) {
                $mrpPaise = $masterRefMrp;
            }

            return [
                'id' => $item->id,
                'name' => $name ?: $item->sku,
                'sku' => $item->sku,
                'selling_price_paise' => $sellingPaise,
                'mrp_paise' => $mrpPaise,
                'avg_rating' => property_exists($item, 'avg_rating') && $item->avg_rating !== null ? round((float) $item->avg_rating, 2) : 0.0,
                'review_count' => property_exists($item, 'review_count') && $item->review_count !== null ? (int) $item->review_count : 0,
                'category' => $item->category_id ? ($categories[$item->category_id] ?? null) : null,
                'sub_category' => ! empty($item->sub_category_id) ? ($categories[$item->sub_category_id] ?? null) : null,
                'brand' => $item->brand_id ? ($brands[$item->brand_id] ?? null) : null,
                'unit_short' => $item->unit_id ? ($units[$item->unit_id] ?? null) : null,
                'sold_by' => $soldBy,
                'image' => $item->image ?: ($item->image_url ?: ($rawDetails['image'] ?? $firstDetailImage)),
                'gallery' => $galleryImages,
                'on_hand' => $isAvailable ? $rawOnHand : 0.0,
                'available_qty' => $isAvailable ? $rawOnHand : 0.0,
                'track_stock' => (bool) ($item->track_stock ?? true),
                'is_available' => $isAvailable,
                'in_stock' => $isAvailable && (! ($item->track_stock ?? true) || $rawOnHand > 0),
                'is_returnable' => property_exists($item, 'is_returnable') ? (bool) ($item->is_returnable ?? true) : true,
                'return_window_days' => (property_exists($item, 'return_window_days') && $item->return_window_days !== null)
                    ? (int) $item->return_window_days
                    : null,
                'is_popular' => ! empty($rawDetails['is_popular']) || ! empty($rawDetails['featured']),
                'sort_order' => property_exists($item, 'sort_order') ? (int) ($item->sort_order ?? 0) : 0,
                'description' => $resolvedDescription,
                'variant_group_id' => $rawDetails['variant_group_id'] ?? null,
                'variant_label' => $rawDetails['variant_label'] ?? null,
                'variant_parent_name' => $rawDetails['variant_parent_name'] ?? null,
                'fashion_enabled' => $isFashion,
                'combo_components' => $resolvedComboComponents,
                'pack_size' => $packSize,
                'pack_config_units' => $packConfigUnits,
                'packaging_type' => $packagingType,
                'product_form' => $productForm,
                'selling_format' => $sellingFormat,
                'shelf_life' => $shelfLifeLabel,
                'shelf_life_value' => $shelfLifeValue,
                'shelf_life_unit' => $shelfLifeUnit,
                'storage_type' => $storageType,
                'fssai_license_no' => $fssaiLicenseNo,
                'manufacturer' => $manufacturer,
                'inventory_classification' => $inventoryClassification,
                'translations' => $translations,
                'details' => $details,
            ];
        })->values();

        if ($isPaginated) {
            return ApiResponse::paginated($rows, $total, $page, $perPage);
        }

        return ApiResponse::ok($rows, 200, ['total' => $total]);
    }

    /**
     * Resolve canonical wishlist storage key(s) for an authenticated storefront shopper.
     *
     * @return array{primary: string, lookup: array<int, string>}
     */
    private function resolveFavouriteKeys(object $customer, StorefrontCustomerAuthService $auth): array
    {
        $ten = $auth->normalizePhone10((string) ($customer->phone_e164 ?? ''));
        if (strlen($ten) === 10) {
            return [
                'primary' => $ten,
                'lookup' => array_values(array_unique([$ten, '+91'.$ten, '91'.$ten, 'cust:'.$customer->id])),
            ];
        }

        $fallback = 'cust:'.$customer->id;

        return ['primary' => $fallback, 'lookup' => [$fallback]];
    }

    public function favourites(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $resolved = $customerAuth->resolve($request, $store);
        $customer = $resolved['customer'] ?? null;
        if (! $customer) {
            return ApiResponse::error('auth.unauthenticated', 'Sign in to access your saved wishlist.', 401);
        }

        $keys = $this->resolveFavouriteKeys($customer, $customerAuth);
        $ids = DB::table('customer_favourites')
            ->join('store_items', 'store_items.id', '=', 'customer_favourites.store_item_id')
            ->where('customer_favourites.tenant_id', $store->tenant_id)
            ->whereIn('customer_favourites.phone_e164', $keys['lookup'])
            ->where('store_items.store_id', $store->id)
            ->where('store_items.online_visible', true)
            ->whereNull('store_items.deleted_at')
            ->distinct()
            ->pluck('customer_favourites.store_item_id')
            ->values();

        return ApiResponse::ok($ids);
    }

    public function publicLoyalty(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $loyaltyService = app(LoyaltyProgramService::class);

        // Security: Never expose customer name/points/tier to unauthenticated ?phone= scans (prevents PII enumeration).
        $customerAuth = app(StorefrontCustomerAuthService::class);
        $resolved = $customerAuth->resolve($request, $store);
        $customer = $resolved['customer'] ?? null;

        $profile = $loyaltyService->customerLoyaltyProfile((string) $store->tenant_id, $customer, $store);

        return ApiResponse::ok(array_merge([
            'authenticated' => $customer !== null,
            'name' => $customer ? (string) $customer->name : null,
            'tier_name' => $profile['tier']['name'] ?? null,
        ], $profile));
    }

    public function saveFavourite(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $resolved = $customerAuth->resolve($request, $store);
        $customer = $resolved['customer'] ?? null;
        if (! $customer) {
            return ApiResponse::error('auth.unauthenticated', 'Sign in to save items to your wishlist.', 401);
        }

        $data = $request->validate([
            'store_item_id' => ['required', 'uuid'],
        ]);

        $owns = DB::table('store_items')
            ->where('id', $data['store_item_id'])
            ->where('store_id', $store->id)
            ->where('online_visible', true)
            ->whereNull('deleted_at')
            ->exists();
        if (! $owns) {
            return ApiResponse::error('validation.failed', 'Choose an active item from this store.', 422);
        }

        $keys = $this->resolveFavouriteKeys($customer, $customerAuth);
        DB::table('customer_favourites')->insertOrIgnore([
            'tenant_id' => $store->tenant_id,
            'phone_e164' => $keys['primary'],
            'store_item_id' => $data['store_item_id'],
            'created_at' => now(),
        ]);

        return ApiResponse::ok(['saved' => true, 'store_item_id' => $data['store_item_id']]);
    }

    public function removeFavourite(Request $request, string $slug, string $storeItemId): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $resolved = $customerAuth->resolve($request, $store);
        $customer = $resolved['customer'] ?? null;
        if (! $customer) {
            return ApiResponse::error('auth.unauthenticated', 'Sign in to manage your wishlist.', 401);
        }

        if (! Str::isUuid($storeItemId)) {
            return ApiResponse::error('validation.failed', 'Invalid item identifier.', 422);
        }

        $keys = $this->resolveFavouriteKeys($customer, $customerAuth);
        DB::table('customer_favourites')
            ->where('tenant_id', $store->tenant_id)
            ->whereIn('phone_e164', $keys['lookup'])
            ->where('store_item_id', $storeItemId)
            ->delete();

        return ApiResponse::ok(['removed' => true, 'store_item_id' => $storeItemId]);
    }

    public function syncFavourites(Request $request, string $slug): JsonResponse
    {
        ['store' => $store] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $resolved = $customerAuth->resolve($request, $store);
        $customer = $resolved['customer'] ?? null;
        if (! $customer) {
            return ApiResponse::error('auth.unauthenticated', 'Sign in to sync your wishlist.', 401);
        }

        $data = $request->validate([
            'store_item_ids' => ['present', 'array', 'max:200'],
            'store_item_ids.*' => ['uuid'],
        ]);

        $keys = $this->resolveFavouriteKeys($customer, $customerAuth);
        $candidateIds = array_values(array_unique($data['store_item_ids']));

        if ($candidateIds !== []) {
            $validIds = DB::table('store_items')
                ->where('store_id', $store->id)
                ->where('online_visible', true)
                ->whereNull('deleted_at')
                ->whereIn('id', $candidateIds)
                ->pluck('id')
                ->all();

            $now = now();
            foreach ($validIds as $validId) {
                DB::table('customer_favourites')->insertOrIgnore([
                    'tenant_id' => $store->tenant_id,
                    'phone_e164' => $keys['primary'],
                    'store_item_id' => (string) $validId,
                    'created_at' => $now,
                ]);
            }
        }

        $merged = DB::table('customer_favourites')
            ->join('store_items', 'store_items.id', '=', 'customer_favourites.store_item_id')
            ->where('customer_favourites.tenant_id', $store->tenant_id)
            ->whereIn('customer_favourites.phone_e164', $keys['lookup'])
            ->where('store_items.store_id', $store->id)
            ->where('store_items.online_visible', true)
            ->whereNull('store_items.deleted_at')
            ->distinct()
            ->pluck('customer_favourites.store_item_id')
            ->values();

        return ApiResponse::ok($merged);
    }

    public function publicStore(Request $request, string $slug): JsonResponse
    {
        [
            'store' => $store,
            'matched_via_alias' => $matchedViaAlias,
            'canonical_slug' => $canonicalSlug,
        ] = $this->resolveStoreWithAlias($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $reqPincode = trim((string) $request->query('pincode', ''));
        $reqLatRaw = $request->query('lat', $request->query('latitude'));
        $reqLngRaw = $request->query('lng', $request->query('longitude'));
        $reqLat = is_numeric($reqLatRaw) ? (float) $reqLatRaw : null;
        $reqLng = is_numeric($reqLngRaw) ? (float) $reqLngRaw : null;
        $hours = app(FulfillmentRouter::class)->evaluatePoolAvailability(
            $store,
            null,
            $reqPincode !== '' ? $reqPincode : null,
            $reqLat,
            $reqLng,
        );
        $categoryRows = DB::table('tenant_categories')
            ->where('tenant_id', $store->tenant_id)
            ->whereNull('parent_id')
            ->where('online_visible', true)
            ->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', '!=', 'inactive');
            })
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'name', 'image', 'description']);
        $subCategoryRows = DB::table('tenant_categories')
            ->where('tenant_id', $store->tenant_id)
            ->whereNotNull('parent_id')
            ->where('online_visible', true)
            ->where(function ($q): void {
                $q->whereNull('status')->orWhere('status', '!=', 'inactive');
            })
            ->orderBy('sort_order')
            ->orderBy('name')
            ->get(['id', 'parent_id', 'name', 'image', 'description']);
        $parentNameById = $categoryRows->pluck('name', 'id');
        $categories = $categoryRows->pluck('name');
        $categoryCatalog = $categoryRows->map(function ($row) {
            $image = is_string($row->image) ? trim($row->image) : '';

            return [
                'id' => $row->id,
                'name' => $row->name,
                'image' => $image !== '' ? $image : null,
                'description' => $row->description,
            ];
        })->values();
        $subcategoryCatalog = $subCategoryRows->map(function ($row) use ($parentNameById) {
            $image = is_string($row->image) ? trim($row->image) : '';

            return [
                'id' => $row->id,
                'parent_id' => $row->parent_id,
                'parent_name' => $parentNameById[$row->parent_id] ?? null,
                'category_id' => $row->parent_id,
                'category_name' => $parentNameById[$row->parent_id] ?? null,
                'name' => $row->name,
                'image' => $image !== '' ? $image : null,
                'description' => $row->description,
            ];
        })->values();
        $zones = DB::table('delivery_zones')
            ->where('store_id', $store->id)
            ->orderBy('pincode')
            ->get(['pincode', 'charge_paise']);
        $sections = DB::table('storefront_sections')
            ->where('store_id', $store->id)
            ->orderBy('position')
            ->get(['position', 'kind', 'title']);
        $displayName = $store->settings['online_store']['basics']['storeName']
            ?? ($store->settings['tenant']['tradeName'] ?? $store->name);

        // Strictly expose ONLY the 5 real gateways (cod, razorpay, phonepe, paytm, stripe) that are active AND configured
        $allowedProviders = array_merge(GatewayController::OFFLINE, GatewayController::PREPAID);
        $rawGateways = DB::table('payment_gateways')
            ->where('store_id', $store->id)
            ->whereIn('provider', $allowedProviders)
            ->get(['provider', 'status', 'mode', 'credentials_ciphertext']);

        $activeGateways = $rawGateways
            ->filter(function ($g): bool {
                if ((string) $g->status !== 'active') {
                    return false;
                }

                return in_array((string) $g->provider, GatewayController::OFFLINE, true)
                    || ! empty($g->credentials_ciphertext);
            })
            ->pluck('provider')
            ->unique()
            ->values()
            ->toArray();

        $gatewayStatuses = [];
        foreach ($rawGateways as $gatewayRow) {
            $isActiveAndReady = (string) $gatewayRow->status === 'active'
                && (in_array((string) $gatewayRow->provider, GatewayController::OFFLINE, true) || ! empty($gatewayRow->credentials_ciphertext));
            $current = $gatewayStatuses[$gatewayRow->provider] ?? null;
            if ($current !== 'active') {
                $gatewayStatuses[$gatewayRow->provider] = $isActiveAndReady ? 'active' : 'disabled';
            }
        }

        $smsOtpEnabled = app(SmsGateway::class)->active() !== null;

        $rawConfigs = is_array($store->settings['gateway_configs'] ?? null) ? $store->settings['gateway_configs'] : [];
        $sanitizedConfigs = [];
        foreach ($rawConfigs as $provider => $cfg) {
            if (! is_array($cfg) || ! in_array((string) $provider, $allowedProviders, true)) {
                continue;
            }
            // Strip any sensitive credentials; only expose safe public client configuration
            $safeProviderCfg = array_intersect_key($cfg, array_flip([
                'payee_name', 'merchant_name', 'key_id', 'key_id_hint', 'mode',
            ]));
            if ((string) $provider === 'cod') {
                $minCodRupees = max(0.0, (float) ($cfg['min_order_rupees'] ?? 0));
                $maxCodRupees = max(0.0, (float) ($cfg['max_order_rupees'] ?? 0));
                $codFeeRupees = max(0.0, (float) ($cfg['cod_fee_rupees'] ?? 0));
                $codInstructions = trim((string) ($cfg['cod_instructions'] ?? ($cfg['instructions'] ?? '')));
                $safeProviderCfg = array_merge($safeProviderCfg, [
                    'min_order_rupees' => $minCodRupees,
                    'max_order_rupees' => $maxCodRupees,
                    'cod_fee_rupees' => $codFeeRupees,
                    'cod_instructions' => $codInstructions,
                ]);
            }
            $sanitizedConfigs[$provider] = $safeProviderCfg;
        }

        // Resolve delivery OTP requirement: canonical online_store.delivery.requireOtp -> delivery.require_otp -> legacy gateway_configs.cod.require_otp -> true
        $storeSettingsAll = is_array($store->settings) ? $store->settings : [];
        $onlineDeliveryCfg = is_array($storeSettingsAll['online_store']['delivery'] ?? null) ? $storeSettingsAll['online_store']['delivery'] : [];
        $legacyDeliveryCfg = is_array($storeSettingsAll['delivery'] ?? null) ? $storeSettingsAll['delivery'] : [];
        $legacyCodCfg = is_array($rawConfigs['cod'] ?? null) ? $rawConfigs['cod'] : [];
        if (array_key_exists('requireOtp', $onlineDeliveryCfg) && $onlineDeliveryCfg['requireOtp'] !== null) {
            $requireDeliveryOtp = (bool) $onlineDeliveryCfg['requireOtp'];
        } elseif (array_key_exists('require_otp', $legacyDeliveryCfg) && $legacyDeliveryCfg['require_otp'] !== null) {
            $requireDeliveryOtp = (bool) $legacyDeliveryCfg['require_otp'];
        } elseif (array_key_exists('require_otp', $legacyCodCfg) && $legacyCodCfg['require_otp'] !== null) {
            $requireDeliveryOtp = (bool) $legacyCodCfg['require_otp'];
        } else {
            $requireDeliveryOtp = true;
        }

        $integrations = is_array($store->settings['integrations'] ?? null) ? $store->settings['integrations'] : [];
        $tryonCfg = is_array($integrations['tryon'] ?? null) ? $integrations['tryon'] : [];
        $tryonFields = is_array($tryonCfg['fields'] ?? null) ? $tryonCfg['fields'] : [];
        $tryonMode = (string) ($tryonFields['tryon_integration_mode'] ?? 'catalog_bridge');
        $tryonUrl = trim((string) (
            $tryonMode === 'direct_api'
                ? ($tryonFields['direct_tryon_api_url'] ?? ($tryonFields['api_url'] ?? ''))
                : ($tryonFields['api_url'] ?? ($tryonFields['direct_tryon_api_url'] ?? ''))
        ));
        $tryonConnected = (($tryonCfg['status'] ?? '') === 'connected') && $tryonUrl !== '';

        // Security: strip ALL PII/secrets (subscribers, messages, staff emails, inviteCodes, legacy payments) from publicStore!
        $rawOnline = is_array($store->settings['online_store'] ?? null) ? $store->settings['online_store'] : [];
        unset(
            $rawOnline['subscribers'],
            $rawOnline['messages'],
            $rawOnline['notifications'],
            $rawOnline['inviteCodes'],
            $rawOnline['payments'],
            $rawOnline['serviceableLocations'],
            $rawOnline['shippingMethods'],
            $rawOnline['taxSettings'],
            $rawOnline['taxRates']
        );
        $rawFaqsSource = array_key_exists('helpFaqs', $rawOnline)
            ? $rawOnline['helpFaqs']
            : ($rawOnline['contact']['generalInquiries'] ?? []);
        $publicHelpFaqs = array_values(array_filter(
            $this->normalizeHelpFaqs($rawFaqsSource),
            static fn (array $faq): bool => $faq['enabled']
        ));
        if ($publicHelpFaqs !== [] || array_key_exists('helpFaqs', $rawOnline)) {
            $rawOnline['helpFaqs'] = $publicHelpFaqs;
            $contactObj = is_array($rawOnline['contact'] ?? null) ? $rawOnline['contact'] : [];
            $contactObj['generalInquiries'] = $publicHelpFaqs;
            $rawOnline['contact'] = $contactObj;
        }
        $rawOnline['returns'] = app(OnlineReturnPolicyService::class)->forStore($store);
        $rawOnline['loyalty'] = app(LoyaltyProgramService::class)->effectiveOnlineProgram($store);
        $analytics = $this->sanitizeAnalyticsIds($rawOnline);
        if (is_array($rawOnline['seo'] ?? null)) {
            $rawOnline['seo']['googleAnalyticsId'] = $analytics['ga4_id'] ?? '';
            $rawOnline['seo']['metaPixelId'] = $analytics['meta_pixel_id'] ?? '';
            $rawOnline['seo']['googleTagManagerId'] = $analytics['gtm_id'] ?? '';
        }
        $themeConfig = is_array($rawOnline['themeConfig'] ?? null) ? $rawOnline['themeConfig'] : [];
        $safeOnlineSettings = PlatformConfig::injectMaps($rawOnline);

        $rawTenantCfg = is_array($store->settings['tenant'] ?? null) ? $store->settings['tenant'] : [];
        $safeTenantSettings = array_intersect_key($rawTenantCfg, array_flip([
            'tradeName', 'legalName', 'supportEmail', 'supportPhone', 'registeredAddress', 'gstin', 'currency',
        ]));

        $today = now()->toDateString();
        $hasActiveCoupons = DB::table('coupons')
            ->where('tenant_id', $store->tenant_id)
            ->where('status', 'active')
            ->where(function ($q) use ($today): void {
                $q->whereNull('expires_at')->orWhere('expires_at', '>=', $today);
            })
            ->where(function ($q): void {
                $q->whereNull('max_redemptions')->orWhereColumn('redeemed_count', '<', 'max_redemptions');
            })
            ->exists();

        $hasDeliverySlots = Schema::hasTable('delivery_time_slots')
            && DB::table('delivery_time_slots')
                ->where('store_id', $store->id)
                ->where('is_active', true)
                ->exists();

        $deliveryPromiseSvc = app(DeliveryPromiseService::class);
        $deliveryPromiseCfg = $deliveryPromiseSvc->configForStore($store);
        $computedPromise = $deliveryPromiseSvc->computeForOrder($store);
        $cartViewMode = (($rawOnline['basics']['cartViewMode'] ?? 'drawer') === 'full_page') ? 'full_page' : 'drawer';
        $resolvedLoc = LocalizationHelper::resolveStoreLocalization($store);
        $safeTenantSettings['currency'] = $resolvedLoc['currency_code'];
        $showLiveMap = (bool) (TenantSettings::forTenant((string) $store->tenant_id)['show_tracking_live_map'] ?? true);

        $resolvedCanonicalSlug = $canonicalSlug ?: (string) $store->public_slug;
        $taxCalculator = app(OrderTaxCalculator::class);
        $taxCfg = $taxCalculator->storeTaxConfig($store);
        $taxInclusive = $taxCalculator->isTaxInclusive($store);
        $publicGlobalTaxRates = OrderTaxCalculator::formatGlobalTaxRatesForApi($taxCfg['global_tax_rates']);

        return ApiResponse::ok([
            'name' => is_string($displayName) && trim($displayName) !== '' ? $displayName : $store->name,
            'slug' => $resolvedCanonicalSlug,
            'canonical_slug' => $resolvedCanonicalSlug,
            'resolved_via_alias' => $matchedViaAlias,
            'currency' => $resolvedLoc['currency'],
            'localization' => [
                'currency' => $resolvedLoc['currency'],
                'currency_code' => $resolvedLoc['currency_code'],
                'default_language' => $resolvedLoc['default_language'],
                'default_language_meta' => $resolvedLoc['default_language_meta'],
                'enabled_languages' => $resolvedLoc['enabled_languages'],
                'enabled_language_codes' => $resolvedLoc['enabled_language_codes'],
                'show_language_switcher' => $resolvedLoc['show_language_switcher'],
            ],
            'address_line' => $store->address_line ?: ($store->settings['tenant']['registeredAddress'] ?? null),
            'city' => $store->city,
            'pincode' => $store->pincode,
            'lat' => $store->lat ? (float) $store->lat : null,
            'lng' => $store->lng ? (float) $store->lng : null,
            'open' => $hours['open'],
            'close' => $hours['close'],
            'open_now' => (bool) ($hours['open_now'] ?? true),
            'is_open' => (bool) ($hours['open_now'] ?? true),
            'next_open_label' => $hours['next_open_label'] ?? null,
            'hours_label' => $hours['hours_label'] ?? null,
            'closed_message' => $hours['closed_message'] ?? null,
            'allow_scheduled_orders_when_closed' => (bool) ($hours['allow_scheduled_orders_when_closed'] ?? false),
            'availability' => $hours,
            'categories' => $categories,
            'category_catalog' => $categoryCatalog,
            'subcategory_catalog' => $subcategoryCatalog,
            'delivery_zones' => $zones,
            'sections' => $sections,
            'sms_otp_enabled' => $smsOtpEnabled,
            'active_payment_gateways' => $activeGateways,
            'payment_gateways_status' => $gatewayStatuses,
            'gateway_configs' => $sanitizedConfigs,
            'require_delivery_otp' => $requireDeliveryOtp,
            'analytics' => $analytics,
            'ga4_id' => $analytics['ga4_id'],
            'meta_pixel_id' => $analytics['meta_pixel_id'],
            'gtm_id' => $analytics['gtm_id'],
            'online_store_module_enabled' => BusinessModules::isEnabledForTenant($store->tenant_id, 'online_store'),
            'gift_voucher_enabled' => TenantSettings::flag((string) $store->tenant_id, 'gift_voucher_enabled'),
            'gst_pricing_mode' => $taxInclusive ? 'inclusive' : 'exclusive',
            'tax_inclusive' => $taxInclusive,
            'tax_enabled' => $taxCfg['tax_enabled'],
            'tax_scope' => $taxCfg['tax_scope'],
            'global_tax_rates' => $publicGlobalTaxRates,
            'show_tracking_live_map' => $showLiveMap,
            'has_active_coupons' => $hasActiveCoupons,
            'has_delivery_slots' => $hasDeliverySlots,
            // F-27: Consumer storefront is doorstep delivery-only (Store Pickup disabled)
            'enable_store_pickup' => false,
            'cart_view_mode' => $cartViewMode,
            'delivery_promise' => array_merge($deliveryPromiseCfg, $computedPromise),
            'tryon_config' => [
                'enabled' => $tryonConnected,
                'status' => $tryonConnected ? 'connected' : ($tryonCfg['status'] ?? 'disconnected'),
                'integration_mode' => $tryonMode,
                'allow_camera_capture' => ($tryonFields['allow_personal_photos'] ?? 'true') !== 'false',
                'allow_photo_upload' => ($tryonFields['allow_personal_photos'] ?? 'true') !== 'false',
                'allow_avatar_presets' => ($tryonFields['auto_drape_fitting'] ?? 'true') !== 'false',
            ],
            'online_store_settings' => $safeOnlineSettings,
            'popular_items_settings' => $this->popularItemsSettingsFor($store),
            'recommendation_rules' => Schema::hasTable('recommendation_rules')
                ? array_map(
                    static fn (array $rule): array => array_merge($rule, [
                        'min_cart_paise' => $rule['min_cart_paise'] ?? null,
                        'headline' => $rule['headline'] ?? null,
                        'hide_out_of_stock' => (bool) ($rule['hide_out_of_stock'] ?? true),
                    ]),
                    app(RecommendationResolver::class)->activeRulesForChannel(
                        (string) $store->tenant_id,
                        (string) $store->id,
                        'online',
                    ),
                )
                : [],
            'tenant_settings' => $safeTenantSettings !== [] ? $safeTenantSettings : null,
        ]);
    }

    /**
     * Resolve an active public store by canonical slug first, falling back to `stores.settings.slug_aliases`
     * so shared links to previous slugs never break with 404.
     *
     * @return array{store: ?Store, matched_via_alias: bool, canonical_slug: ?string}
     */
    private function resolveStoreWithAlias(string $slug): array
    {
        $clean = trim($slug);
        if ($clean === '') {
            return ['store' => null, 'matched_via_alias' => false, 'canonical_slug' => null];
        }

        $direct = Store::resolvePublic($clean);
        if ($direct) {
            return [
                'store' => $direct,
                'matched_via_alias' => false,
                'canonical_slug' => $this->canonicalSlugForStore($direct),
            ];
        }

        $lower = mb_strtolower($clean);
        $escaped = str_replace(['\\', '%', '_'], ['\\\\', '\\%', '\\_'], $lower);
        $likePattern = '%'.$escaped.'%';
        $driver = DB::getDriverName();

        $aliasMatch = app(TenantContext::class)->withoutTenantScope(function () use ($driver, $likePattern, $lower): ?Store {
            $query = Store::query()
                ->where('status', 'active')
                ->whereNotNull('settings');

            if ($driver === 'pgsql') {
                $query->whereRaw('LOWER(CAST(settings AS text)) LIKE ?', [$likePattern]);
            } else {
                $query->whereRaw('LOWER(settings) LIKE ?', [$likePattern]);
            }

            foreach ($query->limit(50)->get() as $candidate) {
                $aliases = is_array($candidate->settings['slug_aliases'] ?? null)
                    ? $candidate->settings['slug_aliases']
                    : [];
                foreach ($aliases as $alias) {
                    if (is_string($alias) && mb_strtolower(trim($alias)) === $lower) {
                        return $candidate;
                    }
                }
            }

            return null;
        });

        if (! $aliasMatch) {
            return ['store' => null, 'matched_via_alias' => false, 'canonical_slug' => null];
        }

        app(TenantContext::class)->setTenantId((string) $aliasMatch->tenant_id);

        return [
            'store' => $aliasMatch,
            'matched_via_alias' => true,
            'canonical_slug' => $this->canonicalSlugForStore($aliasMatch),
        ];
    }

    private function canonicalSlugForStore(Store $store): string
    {
        $custom = trim((string) ($store->settings['online_store']['basics']['storeUrlPath'] ?? ''));
        if ($custom !== '') {
            return $custom;
        }
        $basicsSlug = trim((string) ($store->settings['online_store']['basics']['slug'] ?? ''));
        if ($basicsSlug !== '') {
            return $basicsSlug;
        }

        return (string) $store->public_slug;
    }

    /**
     * Extract and strictly validate GA4, Meta Pixel, and GTM IDs against regex allowlists
     * so arbitrary strings or XSS payloads are never exposed to the public storefront.
     *
     * @param  array<string, mixed>  $rawOnline
     * @return array{ga4_id: ?string, meta_pixel_id: ?string, gtm_id: ?string}
     */
    private function sanitizeAnalyticsIds(array $rawOnline): array
    {
        $seo = is_array($rawOnline['seo'] ?? null) ? $rawOnline['seo'] : [];
        $marketing = is_array($rawOnline['marketing'] ?? null) ? $rawOnline['marketing'] : [];

        $rawGa4 = strtoupper(trim((string) (
            $seo['googleAnalyticsId']
            ?? $seo['ga4_id']
            ?? $marketing['googleAnalyticsId']
            ?? $marketing['ga4_id']
            ?? ''
        )));
        $rawMeta = trim((string) (
            $seo['metaPixelId']
            ?? $seo['meta_pixel_id']
            ?? $marketing['metaPixelId']
            ?? $marketing['meta_pixel_id']
            ?? ''
        ));
        $rawGtm = strtoupper(trim((string) (
            $seo['googleTagManagerId']
            ?? $seo['gtm_id']
            ?? $marketing['googleTagManagerId']
            ?? $marketing['gtm_id']
            ?? ''
        )));

        return [
            'ga4_id' => preg_match('/^G-[A-Z0-9]{4,20}$/', $rawGa4) === 1 ? $rawGa4 : null,
            'meta_pixel_id' => preg_match('/^[0-9]{10,20}$/', $rawMeta) === 1 ? $rawMeta : null,
            'gtm_id' => preg_match('/^GTM-[A-Z0-9]{4,16}$/', $rawGtm) === 1 ? $rawGtm : null,
        ];
    }
}
