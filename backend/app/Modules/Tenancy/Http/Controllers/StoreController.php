<?php

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Modules\Tenancy\Support\FranchiseAccess;
use App\Support\ActiveItemPrice;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class StoreController
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $tenant = Tenant::query()->with('subscription.plan')->find($tenantId);
        $storesQuery = Store::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('name');

        $pinnedFranchise = FranchiseAccess::pinnedFranchise(
            $tenantId,
            $request->user()?->id ? (string) $request->user()->id : null,
        );
        $franchiseStoreIds = DB::table('franchises')
            ->where('tenant_id', $tenantId)
            ->whereNotNull('store_id')
            ->pluck('store_id')
            ->all();

        if ($pinnedFranchise) {
            $storesQuery->where('id', $pinnedFranchise->store_id);
        } elseif (! $request->boolean('include_franchises') && ! empty($franchiseStoreIds)) {
            $storesQuery->whereNotIn('id', $franchiseStoreIds);
        }

        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
        if ($assignedStoreIds !== null) {
            $storesQuery->whereIn('id', $assignedStoreIds);
        }

        $roleFilter = strtolower(trim((string) $request->query('location_role', '')));
        if ($roleFilter === 'store') {
            $storesQuery->where(function ($q): void {
                $q->where('location_role', 'store')->orWhereNull('location_role');
            });
        } elseif ($roleFilter === 'warehouse') {
            $storesQuery->whereIn('location_role', ['warehouse', 'dark_store']);
        }

        $stores = $storesQuery->get();

        $franchisesByStore = DB::table('franchises')
            ->where('tenant_id', $tenantId)
            ->get()
            ->keyBy('store_id');
        $franchisePlans = DB::table('franchise_plans')
            ->where('tenant_id', $tenantId)
            ->pluck('name', 'id');
        $pendingPaymentsByFranchise = DB::table('franchise_payments')
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['pending', 'overdue'])
            ->selectRaw('franchise_id, coalesce(sum(total_paise), 0) as due_paise')
            ->groupBy('franchise_id')
            ->pluck('due_paise', 'franchise_id');
        $openMaintenanceByFranchise = DB::table('franchise_maintenance_logs')
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['open', 'in_progress', 'scheduled'])
            ->selectRaw('franchise_id, count(*) as open_count')
            ->groupBy('franchise_id')
            ->pluck('open_count', 'franchise_id');
        $legalEntityNames = Schema::hasTable('legal_entities')
            ? DB::table('legal_entities')->where('tenant_id', $tenantId)->pluck('name', 'id')
            : collect();
        $allStoreNames = Store::query()->where('tenant_id', $tenantId)->pluck('name', 'id');

        $storeIds = $stores->pluck('id')->all();
        $deptsByStore = ($storeIds !== [] && Schema::hasTable('warehouse_departments'))
            ? DB::table('warehouse_departments')
                ->whereIn('store_id', $storeIds)
                ->whereNull('deleted_at')
                ->selectRaw('store_id, count(*) as cnt')
                ->groupBy('store_id')
                ->pluck('cnt', 'store_id')
            : collect();
        $routedCatsByStore = ($storeIds !== [] && Schema::hasTable('warehouse_department_routes'))
            ? DB::table('warehouse_department_routes')
                ->whereIn('store_id', $storeIds)
                ->where('target_type', 'category')
                ->selectRaw('store_id, count(distinct target_id) as cnt')
                ->groupBy('store_id')
                ->pluck('cnt', 'store_id')
            : collect();
        $binsByStore = ($storeIds !== [] && Schema::hasTable('warehouse_bins'))
            ? DB::table('warehouse_bins')
                ->whereIn('store_id', $storeIds)
                ->selectRaw('store_id, count(*) as cnt')
                ->groupBy('store_id')
                ->pluck('cnt', 'store_id')
            : collect();
        $openOrdersByStore = $storeIds !== []
            ? DB::table('orders')
                ->whereIn('allocated_store_id', $storeIds)
                ->whereNotIn('status', ['completed', 'cancelled', 'voided'])
                ->selectRaw('allocated_store_id, count(*) as cnt')
                ->groupBy('allocated_store_id')
                ->pluck('cnt', 'allocated_store_id')
            : collect();

        $linkedStoresByWarehouse = [];
        $linkedWarehousesByStore = [];
        if ($storeIds !== [] && Schema::hasTable('warehouse_store_links')) {
            $linkRows = DB::table('warehouse_store_links')
                ->where('tenant_id', $tenantId)
                ->orderBy('priority')
                ->get();
            foreach ($linkRows as $lnk) {
                $linkedStoresByWarehouse[$lnk->warehouse_id][] = [
                    'id' => $lnk->store_id,
                    'name' => $allStoreNames[$lnk->store_id] ?? 'Store',
                    'priority' => (int) $lnk->priority,
                ];
                $linkedWarehousesByStore[$lnk->store_id][] = [
                    'id' => $lnk->warehouse_id,
                    'name' => $allStoreNames[$lnk->warehouse_id] ?? 'Warehouse',
                    'priority' => (int) $lnk->priority,
                ];
            }
        }

        $rows = $stores->map(function (Store $store) use (
            $tenantId,
            $franchisesByStore,
            $franchisePlans,
            $pendingPaymentsByFranchise,
            $openMaintenanceByFranchise,
            $legalEntityNames,
            $deptsByStore,
            $routedCatsByStore,
            $binsByStore,
            $openOrdersByStore,
            $linkedStoresByWarehouse,
            $linkedWarehousesByStore
        ) {
            $ordersCount = DB::table('sales')->where('store_id', $store->id)->count()
                + DB::table('orders')->where('store_id', $store->id)->whereNull('sale_id')->count();
            $countersCount = DB::table('counters')->where('store_id', $store->id)->count();
            $staffCount = DB::table('staff_profiles')->where('tenant_id', $tenantId)->count();
            $franchise = $franchisesByStore->get($store->id);
            $proofs = $franchise && $franchise->proofs
                ? (is_string($franchise->proofs) ? json_decode($franchise->proofs, true) : (array) $franchise->proofs)
                : [];

            $resolvedRadiusKm = $store->service_radius_km !== null
                ? (float) $store->service_radius_km
                : (isset($store->settings['warehouse']['delivery_radius_km'])
                    ? (float) $store->settings['warehouse']['delivery_radius_km']
                    : (isset($store->settings['delivery_radius_km']) ? (float) $store->settings['delivery_radius_km'] : null));
            $resolvedPincodes = $this->normalizePincodes(
                $store->serviceable_pincodes
                ?? ($store->settings['warehouse']['serviceable_pincodes'] ?? ($store->settings['serviceable_pincodes'] ?? null))
            );

            return [
                'id' => $store->id,
                'tenant_id' => $store->tenant_id,
                'name' => $store->name,
                'code' => $store->code,
                'public_slug' => $store->public_slug,
                'gstin' => $store->gstin,
                'address_line' => $store->address_line,
                'city' => $store->city,
                'state_code' => $store->state_code,
                'pincode' => $store->pincode,
                'lat' => $store->lat !== null ? (float) $store->lat : null,
                'lng' => $store->lng !== null ? (float) $store->lng : null,
                'map_url' => ($store->lat !== null && $store->lng !== null)
                    ? "https://www.google.com/maps?q={$store->lat},{$store->lng}"
                    : ($store->settings['map_url'] ?? null),
                'opening_time' => $store->settings['opening_time'] ?? ($store->settings['warehouse']['open_time'] ?? '08:00'),
                'closing_time' => $store->settings['closing_time'] ?? ($store->settings['warehouse']['close_time'] ?? '22:00'),
                'open_time' => $store->settings['warehouse']['open_time'] ?? ($store->settings['opening_time'] ?? '08:00'),
                'close_time' => $store->settings['warehouse']['close_time'] ?? ($store->settings['closing_time'] ?? '22:00'),
                'service_radius_km' => $resolvedRadiusKm,
                'delivery_radius_km' => $resolvedRadiusKm,
                'serviceable_pincodes' => $resolvedPincodes,
                'max_concurrent_orders' => $store->max_concurrent_orders !== null ? (int) $store->max_concurrent_orders : null,
                'online_routing_priority' => $store->online_routing_priority !== null ? (int) $store->online_routing_priority : 100,
                'timezone' => $store->timezone ?? 'Asia/Kolkata',
                'gst_pricing_mode' => $store->gst_pricing_mode ?? 'inclusive',
                'round_to_rupee' => (bool) $store->round_to_rupee,
                'status' => $store->status ?? 'active',
                'is_default' => (bool) $store->is_default,
                'location_role' => ($effectiveRole = ($store->location_role === 'dark_store' ? 'warehouse' : ($store->location_role ?: 'store'))),
                'warehouse_type' => $effectiveRole === 'warehouse'
                    ? ($store->warehouse_type ?: (! empty($linkedStoresByWarehouse[$store->id]) ? 'in_store_hub' : 'warehouse'))
                    : null,
                'service_area_notes' => $store->service_area_notes,
                'legal_entity_id' => $store->legal_entity_id ?? null,
                'legal_entity_name' => ($store->legal_entity_id ?? null) ? ($legalEntityNames[$store->legal_entity_id] ?? null) : null,
                'capacity' => $store->settings['capacity'] ?? null,
                'format' => $store->settings['format'] ?? null,
                'manager' => $store->settings['manager'] ?? null,
                'accepts_online_orders' => (bool) ($store->accepts_online_orders ?? false),
                'auto_approve_transfers' => (bool) ($store->auto_approve_transfers ?? false),
                'linked_stores' => $linkedStoresByWarehouse[$store->id] ?? [],
                'linked_store_ids' => array_column($linkedStoresByWarehouse[$store->id] ?? [], 'id'),
                'linked_warehouses' => $linkedWarehousesByStore[$store->id] ?? [],
                'departments_count' => (int) ($deptsByStore[$store->id] ?? 0),
                'routed_categories_count' => (int) ($routedCatsByStore[$store->id] ?? 0),
                'bins_count' => (int) ($binsByStore[$store->id] ?? 0),
                'open_orders_count' => (int) ($openOrdersByStore[$store->id] ?? 0),
                'is_franchise' => $franchise !== null,
                'franchise' => $franchise ? [
                    'id' => $franchise->id,
                    'franchise_code' => $franchise->franchise_code,
                    'status' => $franchise->status,
                    'owner_name' => $franchise->owner_name,
                    'owner_email' => $franchise->owner_email,
                    'owner_phone' => $franchise->owner_phone,
                    'legal_entity_name' => $franchise->legal_entity_name,
                    'gstin' => $franchise->gstin,
                    'pan_number' => $franchise->pan_number,
                    'aadhaar_or_gov_id' => $franchise->aadhaar_or_gov_id,
                    'trade_license_number' => $franchise->trade_license_number,
                    'plan_id' => $franchise->franchise_plan_id,
                    'plan_name' => $franchise->franchise_plan_id ? ($franchisePlans[$franchise->franchise_plan_id] ?? 'Custom Plan') : 'Custom Plan',
                    'billing_cycle' => $franchise->billing_cycle,
                    'plan_fee_paise' => (int) $franchise->plan_fee_paise,
                    'setup_fee_paise' => (int) $franchise->setup_fee_paise,
                    'security_deposit_paise' => (int) $franchise->security_deposit_paise,
                    'royalty_bps' => (int) $franchise->royalty_bps,
                    'latitude' => $franchise->latitude !== null ? (float) $franchise->latitude : null,
                    'longitude' => $franchise->longitude !== null ? (float) $franchise->longitude : null,
                    'map_url' => $franchise->map_url,
                    'territory_name' => $franchise->territory_name,
                    'territory_radius_km' => (float) ($franchise->territory_radius_km ?? 5),
                    'agreement_start_date' => $franchise->agreement_start_date,
                    'agreement_end_date' => $franchise->agreement_end_date,
                    'next_billing_date' => $franchise->next_billing_date,
                    'proofs' => is_array($proofs) ? $proofs : [],
                    'notes' => $franchise->notes,
                    'pending_payments_paise' => (int) ($pendingPaymentsByFranchise[$franchise->id] ?? 0),
                    'open_maintenance_count' => (int) ($openMaintenanceByFranchise[$franchise->id] ?? 0),
                ] : null,
                'orders_count' => $ordersCount,
                'terminals_count' => $countersCount,
                'staff_count' => $staffCount,
                'contact_phone' => $store->settings['contact_phone'] ?? null,
                'contact_email' => $store->settings['contact_email'] ?? null,
                'storefront_url' => UrlResolver::storePublicUrl(
                    (string) ($store->public_slug ?: $store->code),
                    (string) $store->tenant_id,
                ),
                'created_at' => $store->created_at?->toIso8601String(),
            ];
        });

        $activeStoreId = session('active_store_id') ?: session('store_id');
        if ($assignedStoreIds !== null && $activeStoreId && ! in_array((string) $activeStoreId, $assignedStoreIds, true)) {
            $activeStoreId = null;
        }
        $defaultStore = $stores->firstWhere('is_default', true) ?? $stores->first();

        $storeLimit = app(Entitlement::class)->value($tenantId, 'limit.stores');
        $effectiveLimit = $storeLimit !== 0 ? $storeLimit : ($tenant?->kind === 'organization' ? 20 : 1);
        $franchisesCount = $rows->filter(fn ($s) => $s['is_franchise'])->count();

        return ApiResponse::ok([
            'stores' => $rows,
            'active_store_id' => $activeStoreId ?: ($defaultStore?->id),
            'stats' => [
                'total_locations' => $stores->count(),
                'franchises_count' => $franchisesCount,
                'company_owned_count' => $stores->count() - $franchisesCount,
                'plan_limit' => $effectiveLimit,
                'with_orders' => $rows->filter(fn ($s) => $s['orders_count'] > 0)->count(),
                'default_location' => $defaultStore?->name ?? 'Default Branch',
                'active_location_id' => $activeStoreId ?: ($defaultStore?->id),
            ],
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $tenant = Tenant::query()->find($tenantId);
        $count = Store::query()->where('tenant_id', $tenantId)->count();

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['nullable', 'string', 'max:20'],
            'public_slug' => ['nullable', 'string', 'max:60'],
            'gstin' => ['nullable', 'string', 'max:15'],
            'address_line' => ['nullable', 'string', 'max:255'],
            'city' => ['nullable', 'string', 'max:80'],
            'state_code' => ['nullable', 'string', 'max:20'],
            'pincode' => ['nullable', 'string', 'max:12'],
            'lat' => ['nullable', 'numeric', 'between:-90,90'],
            'lng' => ['nullable', 'numeric', 'between:-180,180'],
            'map_url' => ['nullable', 'string', 'max:500'],
            'opening_time' => ['nullable', 'string', 'max:10'],
            'closing_time' => ['nullable', 'string', 'max:10'],
            'open_time' => ['nullable', 'string', 'max:10'],
            'close_time' => ['nullable', 'string', 'max:10'],
            'settings' => ['nullable', 'array'],
            'service_radius_km' => ['nullable', 'numeric', 'min:0', 'max:500'],
            'delivery_radius_km' => ['nullable', 'numeric', 'min:0', 'max:500'],
            'serviceable_pincodes' => [
                'nullable',
                function (string $attribute, mixed $value, \Closure $fail): void {
                    if ($value === null || $value === '' || $value === []) {
                        return;
                    }
                    if (! is_string($value) && ! is_array($value)) {
                        $fail("The {$attribute} must be an array of pincodes or a comma-separated string.");
                    }
                },
            ],
            'max_concurrent_orders' => ['nullable', 'integer', 'min:0', 'max:100000'],
            'online_routing_priority' => ['nullable', 'integer', 'min:1', 'max:65535'],
            'clone_catalog' => ['nullable', 'boolean'],
            'timezone' => ['nullable', 'string', 'max:60'],
            'contact_phone' => ['nullable', 'string', 'max:20'],
            'contact_email' => ['nullable', 'email', 'max:160'],
            'gst_pricing_mode' => ['nullable', Rule::in(['inclusive', 'exclusive'])],
            'is_default' => ['nullable', 'boolean'],
            'location_role' => ['nullable', Rule::in(['store', 'dark_store', 'warehouse'])],
            'warehouse_type' => ['nullable', Rule::in(['warehouse', 'in_store_hub'])],
            'warehouse_kind' => ['nullable', Rule::in(['in_house', 'outsourced'])],
            'service_area_notes' => ['nullable', 'string', 'max:2000'],
            'capacity' => ['nullable', 'string', 'max:80'],
            'format' => ['nullable', 'string', 'max:80'],
            'manager' => ['nullable', 'string', 'max:120'],
            'legal_entity_id' => ['nullable', 'uuid'],
            'linked_store_ids' => ['nullable', 'array'],
            'linked_store_ids.*' => ['uuid'],
            'accepts_online_orders' => ['nullable', 'boolean'],
            'auto_approve_transfers' => ['nullable', 'boolean'],
            'departments' => ['nullable', 'array', 'max:20'],
            'departments.*' => [
                'nullable',
                function (string $attribute, mixed $value, \Closure $fail): void {
                    if (is_string($value)) {
                        if (mb_strlen(trim($value)) > 100) {
                            $fail("The {$attribute} must not exceed 100 characters.");
                        }

                        return;
                    }
                    if (! is_array($value)) {
                        $fail("The {$attribute} must be a department name or object.");

                        return;
                    }
                    $name = trim((string) ($value['name'] ?? ''));
                    if ($name === '' || mb_strlen($name) > 100) {
                        $fail("The {$attribute}.name must be a non-empty string up to 100 characters.");
                    }
                },
            ],
        ]);
        $rawRole = $data['location_role'] ?? 'store';
        $role = $rawRole === 'dark_store' ? 'warehouse' : $rawRole;

        $code = strtoupper(trim($data['code'] ?? ''));
        if ($code === '') {
            $baseCode = strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $data['name']), 0, 6)) ?: 'LOC';
            $code = $baseCode;
            $suffix = 1;
            while (Store::withTrashed()->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
                $code = substr($baseCode, 0, 4).$suffix;
                $suffix++;
            }
        }

        $slug = strtolower(trim($data['public_slug'] ?? ''));
        if ($slug === '') {
            $baseSlug = Str::slug($data['name']) ?: 'location';
            $slug = $baseSlug;
            $suffix = 1;
            while (Store::withTrashed()->where('public_slug', $slug)->exists()) {
                $slug = $baseSlug.'-'.$suffix;
                $suffix++;
            }
        }

        $isDefault = (bool) ($data['is_default'] ?? false);
        $result = DB::transaction(function () use ($tenantId, $tenant, $count, $data, $code, $slug, $role, $rawRole, $isDefault) {
            // Serialize concurrent location creation against the tenant row to prevent TOCTOU plan quota bypasses.
            DB::table('tenants')->where('id', $tenantId)->lockForUpdate()->first();

            if ($limitError = $this->assertLocationQuotaAllowed($tenantId, $role)) {
                return $limitError;
            }

            if ($isDefault || $count === 0) {
                Store::query()->where('tenant_id', $tenantId)->update(['is_default' => false]);
                $isDefault = true;
            }

            $acceptsOnline = array_key_exists('accepts_online_orders', $data)
                ? (bool) $data['accepts_online_orders']
                : in_array($rawRole, ['store', 'dark_store'], true);
            $autoApproveTransfers = (bool) ($data['auto_approve_transfers'] ?? false);

            // Option A: Decouple physical warehouse_type ('warehouse' | 'in_store_hub') from warehouse_store_links!
            // Never auto-overwrite a standalone central warehouse into an in_store_hub just because it links to stores.
            $linkedIds = is_array($data['linked_store_ids'] ?? null) ? array_values(array_unique(array_filter($data['linked_store_ids']))) : [];
            $warehouseType = null;
            if ($role === 'warehouse') {
                $requestedType = trim((string) ($data['warehouse_type'] ?? ''));
                if ($requestedType === 'in_store_hub' || ($data['warehouse_kind'] ?? null) === 'in_house') {
                    $warehouseType = 'in_store_hub';
                    // In-house backrooms belong physically to at most ONE parent retail store
                    if (count($linkedIds) > 1) {
                        $linkedIds = [reset($linkedIds)];
                    }
                } else {
                    $warehouseType = 'warehouse';
                }
            }

            $radiusKm = array_key_exists('service_radius_km', $data) && $data['service_radius_km'] !== null
                ? round((float) $data['service_radius_km'], 2)
                : (isset($data['delivery_radius_km']) ? round((float) $data['delivery_radius_km'], 2) : null);
            $normalizedPins = $this->normalizePincodes($data['serviceable_pincodes'] ?? null);
            $maxConcurrent = array_key_exists('max_concurrent_orders', $data) && $data['max_concurrent_orders'] !== null && (int) $data['max_concurrent_orders'] > 0
                ? (int) $data['max_concurrent_orders']
                : null;
            $routingPriority = isset($data['online_routing_priority']) ? (int) $data['online_routing_priority'] : 100;

            $explicitOpen = $data['opening_time']
                ?? ($data['open_time']
                ?? (is_array($data['settings'] ?? null)
                    ? ($data['settings']['warehouse']['open_time'] ?? ($data['settings']['opening_time'] ?? null))
                    : null));
            $explicitClose = $data['closing_time']
                ?? ($data['close_time']
                ?? (is_array($data['settings'] ?? null)
                    ? ($data['settings']['warehouse']['close_time'] ?? ($data['settings']['closing_time'] ?? null))
                    : null));

            $warehouseSettings = [
                'delivery_radius_km' => $radiusKm,
                'serviceable_pincodes' => $normalizedPins,
            ];
            if (is_string($explicitOpen) && trim($explicitOpen) !== '') {
                $warehouseSettings['open_time'] = trim($explicitOpen);
            }
            if (is_string($explicitClose) && trim($explicitClose) !== '') {
                $warehouseSettings['close_time'] = trim($explicitClose);
            }

            $gstin = isset($data['gstin']) && trim((string) $data['gstin']) !== ''
                ? strtoupper(trim((string) $data['gstin']))
                : ($tenant->gstin ? strtoupper(trim((string) $tenant->gstin)) : null);
            $normalizedStateCode = app(OrderTaxCalculator::class)->normalizeStateCode(
                (string) ($data['state_code'] ?? ''),
                (string) ($gstin ?? '')
            );
            $stateCode = $normalizedStateCode !== '' ? $normalizedStateCode : '29';
            $gstPricingMode = strtolower((string) ($data['gst_pricing_mode'] ?? 'inclusive')) === 'exclusive'
                ? 'exclusive'
                : 'inclusive';

            $baseSettings = [
                'contact_phone' => $data['contact_phone'] ?? null,
                'contact_email' => $data['contact_email'] ?? null,
                'capacity' => trim((string) ($data['capacity'] ?? '')) === '' ? null : $data['capacity'],
                'format' => trim((string) ($data['format'] ?? '')) === '' ? null : $data['format'],
                'manager' => trim((string) ($data['manager'] ?? '')) === '' ? null : $data['manager'],
                'accepts_online_orders' => $acceptsOnline,
                'auto_approve_transfers' => $role === 'warehouse' ? $autoApproveTransfers : false,
                'opening_time' => (is_string($explicitOpen) && trim($explicitOpen) !== '') ? trim($explicitOpen) : '08:00',
                'closing_time' => (is_string($explicitClose) && trim($explicitClose) !== '') ? trim($explicitClose) : '22:00',
                'delivery_radius_km' => $radiusKm,
                'serviceable_pincodes' => $normalizedPins !== null ? implode(', ', $normalizedPins) : null,
                'warehouse' => $warehouseSettings,
                'map_url' => trim((string) ($data['map_url'] ?? '')) === '' ? null : $data['map_url'],
            ];
            if (is_array($data['settings'] ?? null)) {
                $baseSettings = $this->mergeSettingsSafely($baseSettings, $data['settings']);
            }
            $tenantCfg = is_array($baseSettings['tenant'] ?? null) ? $baseSettings['tenant'] : [];
            if ($gstin !== null && $gstin !== '') {
                $tenantCfg['gstin'] = $gstin;
            }
            $tenantCfg['stateCode'] = $stateCode;
            $tenantCfg['taxCalculationMethod'] = $gstPricingMode;
            $baseSettings['tenant'] = $tenantCfg;

            $store = Store::query()->create([
                'tenant_id' => $tenantId,
                'name' => $data['name'],
                'code' => $code,
                'public_slug' => $slug,
                'gstin' => $gstin,
                'address_line' => $data['address_line'] ?? null,
                'city' => $data['city'] ?? ($role === 'store' ? config('brand.default_city') : null),
                'location_role' => $role,
                'warehouse_type' => $warehouseType,
                'accepts_online_orders' => $acceptsOnline,
                'auto_approve_transfers' => $role === 'warehouse' ? $autoApproveTransfers : false,
                'service_area_notes' => $data['service_area_notes'] ?? null,
                'legal_entity_id' => $data['legal_entity_id'] ?? null,
                'state_code' => $stateCode,
                'pincode' => $data['pincode'] ?? null,
                'lat' => isset($data['lat']) ? (float) $data['lat'] : null,
                'lng' => isset($data['lng']) ? (float) $data['lng'] : null,
                'service_radius_km' => $radiusKm,
                'serviceable_pincodes' => $normalizedPins,
                'max_concurrent_orders' => $maxConcurrent,
                'online_routing_priority' => $routingPriority,
                'timezone' => $data['timezone'] ?? 'Asia/Kolkata',
                'gst_pricing_mode' => $gstPricingMode,
                'round_to_rupee' => true,
                'status' => 'active',
                'is_default' => $isDefault,
                'settings' => $baseSettings,
            ]);

            if ($role === 'warehouse' && ! empty($linkedIds)) {
                $this->syncWarehouseLinks($tenantId, (string) $store->id, $linkedIds);
            }

            // Optionally clone default store catalog into newly created warehouse hub
            if ($role === 'warehouse' && ! empty($data['clone_catalog'])) {
                $sourceStore = Store::query()
                    ->where('tenant_id', $tenantId)
                    ->where('id', '!=', $store->id)
                    ->where(function ($q): void {
                        $q->where('location_role', 'store')->orWhereNull('location_role');
                    })
                    ->orderByDesc('is_default')
                    ->first();
                if ($sourceStore) {
                    $this->cloneStoreCatalogToWarehouse($sourceStore, $store);
                }
            }

            // Provision POS counter, invoice series, and default COD gateway ONLY for customer-facing retail stores
            // (Warehouses do not operate walk-in POS counters!)
            if ($role !== 'warehouse') {
                $counterId = (string) Str::uuid7();
                DB::table('counters')->insert([
                    'id' => $counterId,
                    'store_id' => $store->id,
                    'tenant_id' => $tenantId,
                    'name' => 'Main Register',
                    'code' => 'T1',
                    'status' => 'active',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $fyStart = now()->month >= 4 ? now()->year : now()->year - 1;
                $fy = $fyStart.'-'.substr((string) ($fyStart + 1), -2);
                DB::table('invoice_series')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'counter_id' => $counterId,
                    'fiscal_year' => $fy,
                    'prefix' => $code.'-',
                    'next_number' => 1,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                // Seed default active COD gateway for newly created branch so online checkout works out of the box
                if (Schema::hasTable('payment_gateways')) {
                    DB::table('payment_gateways')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'store_id' => $store->id,
                        'provider' => 'cod',
                        'mode' => 'live',
                        'status' => 'active',
                        'is_default' => true,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }

            // Provision supplied starter departments (strings or objects) or default Main Warehouse department
            $normalizedDepts = array_map(function ($d): array {
                if (is_string($d)) {
                    return ['name' => trim($d)];
                }
                if (is_array($d)) {
                    return [
                        'name' => trim((string) ($d['name'] ?? '')),
                        'counter_name' => trim((string) ($d['counter_name'] ?? '')),
                        'zone' => trim((string) ($d['zone'] ?? '')),
                        'code' => trim((string) ($d['code'] ?? '')),
                    ];
                }

                return ['name' => ''];
            }, $data['departments'] ?? []);
            $starterDepts = array_values(array_filter($normalizedDepts, fn ($d) => $d['name'] !== ''));
            if ($starterDepts !== []) {
                $usedCodes = [];
                foreach ($starterDepts as $idx => $deptRow) {
                    $deptName = trim((string) $deptRow['name']);
                    $counterName = trim((string) ($deptRow['counter_name'] ?? '')) ?: ($deptName.' Dispatch');
                    $deptCode = strtoupper(trim((string) ($deptRow['code'] ?? '')));
                    if ($deptCode === '') {
                        $deptCode = 'WH'.($idx + 1);
                    }
                    while (in_array($deptCode, $usedCodes, true)) {
                        $deptCode .= 'A';
                    }
                    $usedCodes[] = $deptCode;

                    DB::table('warehouse_departments')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'store_id' => $store->id,
                        'name' => $deptName,
                        'counter_name' => $counterName,
                        'code' => $deptCode,
                        'zone' => isset($deptRow['zone']) && trim((string) $deptRow['zone']) !== '' ? trim((string) $deptRow['zone']) : null,
                        'sort_order' => $idx,
                        'is_active' => true,
                        'is_default' => $idx === 0,
                        'accepts_pos' => true,
                        'accepts_online' => true,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            } else {
                DB::table('warehouse_departments')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'name' => 'Main Warehouse',
                    'counter_name' => 'Main Dispatch',
                    'code' => 'WH1',
                    'sort_order' => 0,
                    'is_active' => true,
                    'is_default' => true,
                    'accepts_pos' => true,
                    'accepts_online' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            return $store;
        });

        if ($result instanceof JsonResponse) {
            return $result;
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'store.created',
            entityType: 'store',
            entityId: (string) $result->id,
            entityLabel: (string) $result->name,
            after: $this->auditSnapshot($result, $tenantId),
            metadata: ['location_role' => $result->location_role, 'code' => $result->code],
            request: $request,
            storeId: (string) $result->id,
        );

        return ApiResponse::ok($result, 201);
    }

    public function show(Request $request, Store $store): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($store->tenant_id !== $tenantId) {
            return ApiResponse::error('auth.forbidden', 'Store does not belong to this tenant.', 403);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $denied;
        }

        $counters = DB::table('counters')->where('store_id', $store->id)->get();

        return ApiResponse::ok([
            'store' => $store,
            'counters' => $counters,
        ]);
    }

    public function update(Request $request, Store $store): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($store->tenant_id !== $tenantId) {
            return ApiResponse::error('auth.forbidden', 'Store does not belong to this tenant.', 403);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'code' => ['sometimes', 'nullable', 'string', 'max:20'],
            'public_slug' => ['sometimes', 'nullable', 'string', 'max:60'],
            'gstin' => ['sometimes', 'nullable', 'string', 'max:15'],
            'address_line' => ['sometimes', 'nullable', 'string', 'max:255'],
            'city' => ['sometimes', 'nullable', 'string', 'max:80'],
            'state_code' => ['sometimes', 'nullable', 'string', 'max:20'],
            'pincode' => ['sometimes', 'nullable', 'string', 'max:12'],
            'lat' => ['sometimes', 'nullable', 'numeric', 'between:-90,90'],
            'lng' => ['sometimes', 'nullable', 'numeric', 'between:-180,180'],
            'map_url' => ['sometimes', 'nullable', 'string', 'max:500'],
            'opening_time' => ['sometimes', 'nullable', 'string', 'max:10'],
            'closing_time' => ['sometimes', 'nullable', 'string', 'max:10'],
            'open_time' => ['sometimes', 'nullable', 'string', 'max:10'],
            'close_time' => ['sometimes', 'nullable', 'string', 'max:10'],
            'settings' => ['sometimes', 'nullable', 'array'],
            'service_radius_km' => ['sometimes', 'nullable', 'numeric', 'min:0', 'max:500'],
            'delivery_radius_km' => ['sometimes', 'nullable', 'numeric', 'min:0', 'max:500'],
            'serviceable_pincodes' => [
                'sometimes',
                'nullable',
                function (string $attribute, mixed $value, \Closure $fail): void {
                    if ($value === null || $value === '' || $value === []) {
                        return;
                    }
                    if (! is_string($value) && ! is_array($value)) {
                        $fail("The {$attribute} must be an array of pincodes or a comma-separated string.");
                    }
                },
            ],
            'max_concurrent_orders' => ['sometimes', 'nullable', 'integer', 'min:0', 'max:100000'],
            'online_routing_priority' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:65535'],
            'timezone' => ['sometimes', 'nullable', 'string', 'max:60'],
            'contact_phone' => ['sometimes', 'nullable', 'string', 'max:20'],
            'contact_email' => ['sometimes', 'nullable', 'email', 'max:160'],
            'gst_pricing_mode' => ['sometimes', 'nullable', Rule::in(['inclusive', 'exclusive'])],
            'is_default' => ['sometimes', 'nullable', 'boolean'],
            'location_role' => ['sometimes', 'nullable', Rule::in(['store', 'dark_store', 'warehouse'])],
            'warehouse_type' => ['sometimes', 'nullable', Rule::in(['warehouse', 'in_store_hub'])],
            'warehouse_kind' => ['sometimes', 'nullable', Rule::in(['in_house', 'outsourced'])],
            'status' => ['sometimes', 'nullable', Rule::in(['active', 'inactive'])],
            'service_area_notes' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'legal_entity_id' => ['sometimes', 'nullable', 'uuid'],
            'capacity' => ['sometimes', 'nullable', 'string', 'max:80'],
            'format' => ['sometimes', 'nullable', 'string', 'max:80'],
            'manager' => ['sometimes', 'nullable', 'string', 'max:120'],
            'linked_store_ids' => ['sometimes', 'nullable', 'array'],
            'linked_store_ids.*' => ['uuid'],
            'accepts_online_orders' => ['sometimes', 'boolean'],
            'auto_approve_transfers' => ['sometimes', 'boolean'],
        ]);

        // A3 invariant: block disabling accepts_online_orders or deactivating the last eligible online warehouse
        $isWarehouse = in_array($store->location_role, ['warehouse', 'dark_store'], true);
        $disablingOnline = array_key_exists('accepts_online_orders', $data) && ! (bool) $data['accepts_online_orders'];
        $deactivating = isset($data['status']) && $data['status'] !== 'active';
        if ($isWarehouse && ($disablingOnline || $deactivating) && $this->isLastOnlineFulfillmentWarehouse($tenantId, (string) $store->id)) {
            return ApiResponse::error(
                'warehouse.last_online_fulfillment',
                'Cannot disable or deactivate the last online-enabled warehouse while Online Order Fulfillment Mode is set to Warehouse. Switch mode to Retail Store or enable another warehouse first.',
                409
            );
        }

        // W4.4 (D11): Hard block deactivating any warehouse/in-store hub while stock, open transfers, open POs, or open orders exist
        if ($isWarehouse && $deactivating) {
            $blockers = $this->deletionBlockers($tenantId, (string) $store->id);
            if (! empty($blockers)) {
                return ApiResponse::error(
                    'location.deactivate_blocked',
                    'Cannot deactivate this warehouse while active stock, open transfers, open purchase orders, or pending orders exist.',
                    409,
                    ['blockers' => $blockers],
                );
            }
        }

        $currentRole = in_array($store->location_role, ['warehouse', 'dark_store'], true) ? 'warehouse' : 'store';
        $targetRole = isset($data['location_role'])
            ? ($data['location_role'] === 'dark_store' ? 'warehouse' : (string) $data['location_role'])
            : $currentRole;
        $roleChanging = $targetRole !== $currentRole;

        $beforeSnapshot = $this->auditSnapshot($store, $tenantId);

        if (! empty($data['is_default'])) {
            Store::query()->where('tenant_id', $tenantId)->where('id', '!=', $store->id)->update(['is_default' => false]);
            $store->is_default = true;
        }

        if (isset($data['name'])) {
            $store->name = $data['name'];
        }
        if (isset($data['code'])) {
            $store->code = strtoupper($data['code']);
        }
        if (isset($data['public_slug'])) {
            $store->public_slug = strtolower($data['public_slug']);
        }
        if (array_key_exists('gstin', $data)) {
            $store->gstin = trim((string) ($data['gstin'] ?? '')) !== '' ? strtoupper(trim((string) $data['gstin'])) : null;
        }
        if (isset($data['address_line'])) {
            $store->address_line = $data['address_line'];
        }
        if (isset($data['city'])) {
            $store->city = $data['city'];
        }
        if (isset($data['state_code'])) {
            $normState = app(OrderTaxCalculator::class)->normalizeStateCode(
                (string) $data['state_code'],
                (string) ($store->gstin ?? '')
            );
            $store->state_code = $normState !== '' ? $normState : trim((string) $data['state_code']);
        }
        if (isset($data['pincode'])) {
            $store->pincode = $data['pincode'];
        }
        if (array_key_exists('lat', $data)) {
            $store->lat = $data['lat'] !== null ? (float) $data['lat'] : null;
        }
        if (array_key_exists('lng', $data)) {
            $store->lng = $data['lng'] !== null ? (float) $data['lng'] : null;
        }
        if (isset($data['location_role'])) {
            $store->location_role = $data['location_role'] === 'dark_store' ? 'warehouse' : $data['location_role'];
        }
        if ($store->location_role === 'warehouse') {
            if (array_key_exists('warehouse_type', $data) && $data['warehouse_type']) {
                $store->warehouse_type = (string) $data['warehouse_type'];
            } elseif (array_key_exists('warehouse_kind', $data) && $data['warehouse_kind']) {
                $store->warehouse_type = $data['warehouse_kind'] === 'in_house' ? 'in_store_hub' : 'warehouse';
            }
        } else {
            $store->warehouse_type = null;
        }
        if (isset($data['timezone'])) {
            $store->timezone = $data['timezone'];
        }
        if (isset($data['gst_pricing_mode'])) {
            $store->gst_pricing_mode = strtolower((string) $data['gst_pricing_mode']) === 'exclusive' ? 'exclusive' : 'inclusive';
        }
        if (isset($data['status'])) {
            $store->status = $data['status'];
        }
        if (array_key_exists('service_area_notes', $data)) {
            $store->service_area_notes = $data['service_area_notes'];
        }
        if (array_key_exists('legal_entity_id', $data)) {
            $store->legal_entity_id = $data['legal_entity_id'];
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        if (array_key_exists('settings', $data) && is_array($data['settings'])) {
            $settings = $this->mergeSettingsSafely($settings, $data['settings']);
        }
        if (array_key_exists('gstin', $data) || array_key_exists('state_code', $data) || array_key_exists('gst_pricing_mode', $data)) {
            $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
            if (array_key_exists('gstin', $data)) {
                $tenantCfg['gstin'] = (string) ($store->gstin ?? '');
            }
            if (array_key_exists('state_code', $data) || array_key_exists('gstin', $data)) {
                $normCode = app(OrderTaxCalculator::class)->normalizeStateCode(
                    (string) ($store->state_code ?? ''),
                    (string) ($store->gstin ?? '')
                );
                if ($normCode !== '') {
                    $store->state_code = $normCode;
                    $tenantCfg['stateCode'] = $normCode;
                }
            }
            if (array_key_exists('gst_pricing_mode', $data)) {
                $tenantCfg['taxCalculationMethod'] = $store->gst_pricing_mode === 'exclusive' ? 'exclusive' : 'inclusive';
            }
            $settings['tenant'] = $tenantCfg;
        } elseif (is_array($settings['tenant'] ?? null) && isset($settings['tenant']['stateCode'])) {
            $normFromSettings = app(OrderTaxCalculator::class)->normalizeStateCode(
                (string) $settings['tenant']['stateCode'],
                (string) ($settings['tenant']['gstin'] ?? $store->gstin ?? '')
            );
            if ($normFromSettings !== '') {
                $settings['tenant']['stateCode'] = $normFromSettings;
            }
        }
        if (isset($data['contact_phone'])) {
            $settings['contact_phone'] = $data['contact_phone'];
        }
        if (isset($data['contact_email'])) {
            $settings['contact_email'] = $data['contact_email'];
        }
        if (array_key_exists('capacity', $data)) {
            $settings['capacity'] = trim((string) ($data['capacity'] ?? '')) === '' ? null : $data['capacity'];
        }
        if (array_key_exists('format', $data)) {
            $settings['format'] = trim((string) ($data['format'] ?? '')) === '' ? null : $data['format'];
        }
        if (array_key_exists('manager', $data)) {
            $settings['manager'] = trim((string) ($data['manager'] ?? '')) === '' ? null : $data['manager'];
        }
        if (array_key_exists('accepts_online_orders', $data)) {
            $settings['accepts_online_orders'] = (bool) $data['accepts_online_orders'];
            $store->accepts_online_orders = (bool) $data['accepts_online_orders'];
        }
        if (array_key_exists('auto_approve_transfers', $data)) {
            $settings['auto_approve_transfers'] = (bool) $data['auto_approve_transfers'];
            $store->auto_approve_transfers = (bool) $data['auto_approve_transfers'];
        }
        $incomingSettings = is_array($data['settings'] ?? null) ? $data['settings'] : [];
        $hasOpenInput = array_key_exists('opening_time', $data)
            || array_key_exists('open_time', $data)
            || array_key_exists('opening_time', $incomingSettings)
            || (is_array($incomingSettings['warehouse'] ?? null) && array_key_exists('open_time', $incomingSettings['warehouse']));
        if ($hasOpenInput) {
            $rawOpen = array_key_exists('opening_time', $data)
                ? $data['opening_time']
                : (array_key_exists('open_time', $data)
                    ? $data['open_time']
                    : (is_array($incomingSettings['warehouse'] ?? null) && array_key_exists('open_time', $incomingSettings['warehouse'])
                        ? $incomingSettings['warehouse']['open_time']
                        : ($incomingSettings['opening_time'] ?? null)));
            $cleanOpen = is_string($rawOpen) && trim($rawOpen) !== '' ? trim($rawOpen) : '08:00';
            $settings['opening_time'] = $cleanOpen;
            $whSettings = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];
            $whSettings['open_time'] = $cleanOpen;
            $settings['warehouse'] = $whSettings;
        }
        $hasCloseInput = array_key_exists('closing_time', $data)
            || array_key_exists('close_time', $data)
            || array_key_exists('closing_time', $incomingSettings)
            || (is_array($incomingSettings['warehouse'] ?? null) && array_key_exists('close_time', $incomingSettings['warehouse']));
        if ($hasCloseInput) {
            $rawClose = array_key_exists('closing_time', $data)
                ? $data['closing_time']
                : (array_key_exists('close_time', $data)
                    ? $data['close_time']
                    : (is_array($incomingSettings['warehouse'] ?? null) && array_key_exists('close_time', $incomingSettings['warehouse'])
                        ? $incomingSettings['warehouse']['close_time']
                        : ($incomingSettings['closing_time'] ?? null)));
            $cleanClose = is_string($rawClose) && trim($rawClose) !== '' ? trim($rawClose) : '22:00';
            $settings['closing_time'] = $cleanClose;
            $whSettings = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];
            $whSettings['close_time'] = $cleanClose;
            $settings['warehouse'] = $whSettings;
        }
        if (array_key_exists('service_radius_km', $data) || array_key_exists('delivery_radius_km', $data)) {
            $rawRadius = array_key_exists('service_radius_km', $data) ? $data['service_radius_km'] : $data['delivery_radius_km'];
            $cleanRadius = $rawRadius !== null ? round((float) $rawRadius, 2) : null;
            $store->service_radius_km = $cleanRadius;
            $settings['delivery_radius_km'] = $cleanRadius;
            $whSettings = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];
            $whSettings['delivery_radius_km'] = $cleanRadius;
            $settings['warehouse'] = $whSettings;
        }
        if (array_key_exists('serviceable_pincodes', $data)) {
            $cleanPins = $this->normalizePincodes($data['serviceable_pincodes']);
            $store->serviceable_pincodes = $cleanPins;
            $settings['serviceable_pincodes'] = $cleanPins !== null ? implode(', ', $cleanPins) : null;
            $whSettings = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];
            $whSettings['serviceable_pincodes'] = $cleanPins;
            $settings['warehouse'] = $whSettings;
        }
        if (array_key_exists('max_concurrent_orders', $data)) {
            $store->max_concurrent_orders = ($data['max_concurrent_orders'] !== null && (int) $data['max_concurrent_orders'] > 0)
                ? (int) $data['max_concurrent_orders']
                : null;
        }
        if (array_key_exists('online_routing_priority', $data)) {
            $store->online_routing_priority = $data['online_routing_priority'] !== null
                ? (int) $data['online_routing_priority']
                : 100;
        }
        if (array_key_exists('map_url', $data)) {
            $settings['map_url'] = trim((string) ($data['map_url'] ?? '')) === '' ? null : $data['map_url'];
        }
        $store->settings = $settings;

        if ($store->location_role === 'warehouse' && array_key_exists('warehouse_type', $data) && in_array($data['warehouse_type'], ['warehouse', 'in_store_hub'], true)) {
            $store->warehouse_type = (string) $data['warehouse_type'];
        }

        if ($roleChanging) {
            // Atomically lock tenant row, enforce Entitlement quota, and save role conversion (prevents CRIT-20 TOCTOU bypass)
            $quotaError = DB::transaction(function () use ($tenantId, $targetRole, $store): ?JsonResponse {
                DB::table('tenants')->where('id', $tenantId)->lockForUpdate()->first();

                if ($limitError = $this->assertLocationQuotaAllowed($tenantId, $targetRole, (string) $store->id)) {
                    return $limitError;
                }

                $store->save();

                return null;
            });
            if ($quotaError instanceof JsonResponse) {
                return $quotaError;
            }
        } else {
            $store->save();
        }

        if ($store->location_role === 'warehouse' && array_key_exists('linked_store_ids', $data)) {
            $nextLinks = is_array($data['linked_store_ids']) ? array_values(array_unique(array_filter($data['linked_store_ids']))) : [];
            if ($store->warehouse_type === 'in_store_hub' && count($nextLinks) > 1) {
                $nextLinks = [reset($nextLinks)];
            }
            $this->syncWarehouseLinks($tenantId, (string) $store->id, $nextLinks);
        }

        $freshStore = $store->fresh() ?? $store;
        $afterSnapshot = $this->auditSnapshot($freshStore, $tenantId);
        $diff = SettingsDiffHelper::diff($beforeSnapshot, $afterSnapshot);
        if ($diff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'settings',
                action: 'store.settings_updated',
                entityType: 'store',
                entityId: (string) $freshStore->id,
                entityLabel: (string) $freshStore->name,
                before: $diff['before'],
                after: $diff['after'],
                metadata: [
                    'changed_fields' => array_column($diff['changes'], 'field'),
                    'changed_count' => count($diff['changes']),
                ],
                request: $request,
                storeId: (string) $freshStore->id,
            );
        }

        return ApiResponse::ok($freshStore);
    }

    /**
     * Build a comprehensive, diffable snapshot of all store attributes and nested settings.
     *
     * @return array<string, mixed>
     */
    private function auditSnapshot(Store $store, string $tenantId): array
    {
        $snapshot = [
            'name' => $store->name,
            'code' => $store->code,
            'public_slug' => $store->public_slug,
            'gstin' => $store->gstin,
            'address_line' => $store->address_line,
            'city' => $store->city,
            'state_code' => $store->state_code,
            'pincode' => $store->pincode,
            'lat' => $store->lat !== null ? (float) $store->lat : null,
            'lng' => $store->lng !== null ? (float) $store->lng : null,
            'location_role' => $store->location_role,
            'warehouse_type' => $store->warehouse_type,
            'accepts_online_orders' => (bool) ($store->accepts_online_orders ?? false),
            'auto_approve_transfers' => (bool) ($store->auto_approve_transfers ?? false),
            'service_radius_km' => $store->service_radius_km !== null ? (float) $store->service_radius_km : null,
            'serviceable_pincodes' => $store->serviceable_pincodes,
            'max_concurrent_orders' => $store->max_concurrent_orders !== null ? (int) $store->max_concurrent_orders : null,
            'online_routing_priority' => $store->online_routing_priority !== null ? (int) $store->online_routing_priority : 100,
            'service_area_notes' => $store->service_area_notes,
            'legal_entity_id' => $store->legal_entity_id,
            'timezone' => $store->timezone,
            'gst_pricing_mode' => $store->gst_pricing_mode,
            'round_to_rupee' => (bool) $store->round_to_rupee,
            'status' => $store->status,
            'is_default' => (bool) $store->is_default,
        ];

        $settings = is_array($store->settings) ? $store->settings : [];
        if ($settings !== []) {
            $snapshot['settings'] = $settings;
        }

        if ($store->location_role === 'warehouse' && Schema::hasTable('warehouse_store_links')) {
            $snapshot['linked_store_ids'] = DB::table('warehouse_store_links')
                ->where('tenant_id', $tenantId)
                ->where('warehouse_id', $store->id)
                ->orderBy('priority')
                ->pluck('store_id')
                ->map(fn ($id) => (string) $id)
                ->values()
                ->all();
        }

        return $snapshot;
    }

    /**
     * Recursively merge associative settings arrays without wiping sibling keys,
     * while cleanly replacing indexed lists and scalar values.
     *
     * @param  array<string, mixed>  $base
     * @param  array<string, mixed>  $incoming
     * @return array<string, mixed>
     */
    private function mergeSettingsSafely(array $base, array $incoming): array
    {
        foreach ($incoming as $key => $value) {
            if (
                is_array($value)
                && isset($base[$key])
                && is_array($base[$key])
                && ! array_is_list($value)
                && ! array_is_list($base[$key])
            ) {
                $base[$key] = $this->mergeSettingsSafely($base[$key], $value);
            } else {
                $base[$key] = $value;
            }
        }

        return $base;
    }

    /**
     * Normalize serviceable_pincodes from either an array or comma/whitespace-separated string.
     *
     * @return list<string>|null
     */
    private function normalizePincodes(mixed $raw): ?array
    {
        if ($raw === null || $raw === '' || $raw === []) {
            return null;
        }
        $items = is_array($raw)
            ? $raw
            : (preg_split('/[\s,;]+/', trim((string) $raw), -1, PREG_SPLIT_NO_EMPTY) ?: []);

        $clean = [];
        foreach ($items as $p) {
            $v = trim((string) $p);
            if ($v !== '') {
                $clean[] = $v;
            }
        }
        $unique = array_values(array_unique($clean));

        return $unique !== [] ? $unique : null;
    }

    private function syncWarehouseLinks(string $tenantId, string $warehouseId, array $storeIds): void
    {
        if (! Schema::hasTable('warehouse_store_links')) {
            return;
        }
        $validStoreIds = Store::query()
            ->where('tenant_id', $tenantId)
            ->whereIn('id', array_values(array_unique($storeIds)))
            ->where(fn ($q) => $q->whereNull('location_role')->orWhere('location_role', 'store'))
            ->pluck('id')
            ->all();

        DB::table('warehouse_store_links')
            ->where('tenant_id', $tenantId)
            ->where('warehouse_id', $warehouseId)
            ->delete();

        foreach (array_values($validStoreIds) as $idx => $sid) {
            DB::table('warehouse_store_links')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'warehouse_id' => $warehouseId,
                'store_id' => (string) $sid,
                'priority' => $idx + 1,
                'is_default' => $idx === 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function isLastOnlineFulfillmentWarehouse(string $tenantId, string $warehouseId): bool
    {
        $profile = TenantSettings::forTenant($tenantId);
        if (($profile['online_fulfillment_source'] ?? 'stores') !== 'warehouses') {
            return false;
        }
        $otherCount = Store::query()
            ->where('tenant_id', $tenantId)
            ->where('id', '!=', $warehouseId)
            ->where('status', 'active')
            ->where('location_role', 'warehouse')
            ->where('accepts_online_orders', true)
            ->count();

        return $otherCount === 0;
    }

    private function cloneStoreCatalogToWarehouse(Store $source, Store $target): void
    {
        $defaultPriceListId = DB::table('price_lists')
            ->where('tenant_id', $target->tenant_id)
            ->orderByDesc('is_default')
            ->value('id');
        if (! $defaultPriceListId) {
            $defaultPriceListId = (string) Str::uuid7();
            DB::table('price_lists')->insert([
                'id' => $defaultPriceListId,
                'tenant_id' => $target->tenant_id,
                'name' => 'Standard Retail',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $items = DB::table('store_items')
            ->where('store_id', $source->id)
            ->whereNull('deleted_at')
            ->get();

        $existingTargetSkus = DB::table('store_items')
            ->where('store_id', $target->id)
            ->whereNull('deleted_at')
            ->pluck('sku')
            ->flip()
            ->all();
        $activePricesByItem = ActiveItemPrice::forItems($items->pluck('id')->all());

        foreach ($items as $src) {
            if (isset($existingTargetSkus[$src->sku])) {
                continue;
            }
            $existingTargetSkus[$src->sku] = true;
            $newItemId = (string) Str::uuid7();
            DB::table('store_items')->insert([
                'id' => $newItemId,
                'tenant_id' => $target->tenant_id,
                'store_id' => $target->id,
                'master_product_id' => $src->master_product_id,
                'sku' => $src->sku,
                'name_override' => $src->name_override,
                'online_visible' => $src->online_visible,
                'is_available' => $src->is_available ?? true,
                'track_stock' => $src->track_stock,
                'enable_batch_tracking' => $src->enable_batch_tracking ?? false,
                'status' => $src->status,
                'category_id' => $src->category_id,
                'sub_category_id' => $src->sub_category_id,
                'brand_id' => $src->brand_id,
                'unit_id' => $src->unit_id,
                'cost_paise' => $src->cost_paise,
                'gst_bps' => $src->gst_bps,
                'reorder_point' => $src->reorder_point ?? 0,
                'image' => $src->image,
                'details' => $src->details,
                'translations' => $src->translations,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $price = $activePricesByItem[(string) $src->id]
                ?? DB::table('store_item_prices')
                    ->where('store_item_id', $src->id)
                    ->orderByDesc('starts_at')
                    ->first();
            if ($price) {
                DB::table('store_item_prices')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $newItemId,
                    'price_list_id' => $price->price_list_id ?: $defaultPriceListId,
                    'mrp_paise' => (int) $price->mrp_paise,
                    'selling_price_paise' => (int) $price->selling_price_paise,
                    'starts_at' => $price->starts_at ?? now(),
                    'ends_at' => $price->ends_at ?? null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            // Respect BRD RS-082: stock increases only via GRN or confirmed incoming transfer receipt
            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $target->id,
                'store_item_id' => $newItemId,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    public function destroy(Request $request, Store $store): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($store->tenant_id !== $tenantId) {
            return ApiResponse::error('auth.forbidden', 'Store does not belong to this tenant.', 403);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $denied;
        }

        $total = Store::query()->where('tenant_id', $tenantId)->count();
        if ($total <= 1) {
            return ApiResponse::error('validation.failed', 'Cannot delete the only branch of a store.', 422);
        }

        // A3 invariant: block deleting the last eligible online fulfillment warehouse
        if ($store->location_role === 'warehouse' && $this->isLastOnlineFulfillmentWarehouse($tenantId, (string) $store->id)) {
            return ApiResponse::error(
                'warehouse.last_online_fulfillment',
                'Cannot delete the last online-enabled warehouse while Online Order Fulfillment Mode is set to Warehouse. Switch mode to Retail Store or enable another warehouse first.',
                409
            );
        }

        // Pre-delete safety blockers: active stock, open transfers, open POs, open online orders
        $blockers = $this->deletionBlockers($tenantId, (string) $store->id);
        if (! empty($blockers)) {
            return ApiResponse::error(
                'location.delete_blocked',
                'Cannot delete this location until active stock, open transfers, or pending orders are resolved.',
                422,
                ['blockers' => $blockers],
            );
        }

        // Check tenant setting "require_owner_approval_for_deletion"
        $requireOwnerApproval = $this->requiresOwnerDeletionApproval($tenantId);
        $isOwner = $this->isTenantOwner($request, $tenantId);

        if ($requireOwnerApproval && ! $isOwner) {
            $approvalId = (string) Str::uuid7();
            if (Schema::hasTable('approval_requests')) {
                DB::table('approval_requests')->insert([
                    'id' => $approvalId,
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'family' => 'location_delete',
                    'subject_type' => 'store',
                    'subject_id' => $store->id,
                    'requested_by' => $request->user()?->id,
                    'status' => 'pending',
                    'reason' => trim((string) $request->input('reason', 'Requested deletion of '.$store->name)),
                    'payload' => json_encode([
                        'store_id' => $store->id,
                        'store_name' => $store->name,
                        'location_role' => $store->location_role,
                    ]),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'warehouses',
                action: 'location.delete_requested',
                entityType: 'store',
                entityId: (string) $store->id,
                entityLabel: $store->name,
                status: 'pending_approval',
                severity: 'warning',
                after: ['approval_request_id' => $approvalId],
                request: $request,
            );

            return ApiResponse::ok([
                'deleted' => false,
                'pending_approval' => true,
                'approval_request_id' => $approvalId,
                'message' => 'Deletion request submitted for owner approval.',
            ], 202);
        }

        $this->executeSoftDelete($tenantId, $store, $request->user()?->id ? (string) $request->user()->id : null, $request);

        return ApiResponse::ok(['deleted' => true, 'pending_approval' => false]);
    }

    public function restore(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::withTrashed()->where('tenant_id', $tenantId)->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Location not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $denied;
        }

        $targetRole = in_array($store->location_role, ['warehouse', 'dark_store'], true) ? 'warehouse' : 'store';
        $restoreError = DB::transaction(function () use ($tenantId, $targetRole, $store): ?JsonResponse {
            DB::table('tenants')->where('id', $tenantId)->lockForUpdate()->first();

            if ($limitError = $this->assertLocationQuotaAllowed($tenantId, $targetRole, (string) $store->id)) {
                return $limitError;
            }

            $store->restore();

            return null;
        });
        if ($restoreError instanceof JsonResponse) {
            return $restoreError;
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'warehouses',
            action: 'location.restored',
            entityType: 'store',
            entityId: (string) $store->id,
            entityLabel: $store->name,
            after: ['deleted_at' => null],
            request: $request,
        );

        return ApiResponse::ok(['restored' => true, 'id' => $store->id]);
    }

    public function deletionApprovals(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if (! Schema::hasTable('approval_requests')) {
            return ApiResponse::ok(['items' => []]);
        }
        $items = DB::table('approval_requests as ar')
            ->leftJoin('users as u', 'u.id', '=', 'ar.requested_by')
            ->where('ar.tenant_id', $tenantId)
            ->where('ar.family', 'location_delete')
            ->orderByDesc('ar.created_at')
            ->limit(100)
            ->get([
                'ar.*',
                'u.name as requested_by_name',
                'u.email as requested_by_email',
            ])
            ->map(function ($r) {
                $r->payload = is_string($r->payload) ? json_decode($r->payload, true) : $r->payload;

                return $r;
            });

        return ApiResponse::ok(['items' => $items]);
    }

    public function decideDeletionApproval(Request $request, string $approvalId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $this->isTenantOwner($request, $tenantId)) {
            return ApiResponse::error('auth.forbidden', 'Only the tenant owner can approve or reject deletion requests.', 403);
        }
        $data = $request->validate([
            'decision' => ['required', Rule::in(['approved', 'rejected'])],
            'note' => ['nullable', 'string', 'max:300'],
        ]);

        $approval = DB::table('approval_requests')
            ->where('tenant_id', $tenantId)
            ->where('id', $approvalId)
            ->where('family', 'location_delete')
            ->first();
        if (! $approval) {
            return ApiResponse::error('resource.not_found', 'Approval request not found.', 404);
        }
        if ($approval->status !== 'pending') {
            return ApiResponse::error('conflict.already_decided', 'Approval request was already decided.', 409);
        }

        if ($data['decision'] === 'approved') {
            $store = Store::query()->where('tenant_id', $tenantId)->find($approval->subject_id);
            if ($store) {
                $blockers = $this->deletionBlockers($tenantId, (string) $store->id);
                if (! empty($blockers)) {
                    return ApiResponse::error(
                        'location.delete_blocked',
                        'Cannot approve deletion while blockers exist.',
                        422,
                        ['blockers' => $blockers],
                    );
                }
                $this->executeSoftDelete($tenantId, $store, (string) $request->user()->id, $request);
            }
        }

        DB::table('approval_requests')->where('id', $approval->id)->update([
            'status' => $data['decision'],
            'decided_by' => $request->user()->id,
            'decided_at' => now(),
            'decision_note' => $data['note'] ?? null,
            'updated_at' => now(),
        ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: (string) $request->user()->id,
            module: 'warehouses',
            action: 'location.delete_'.$data['decision'],
            entityType: 'store',
            entityId: (string) $approval->subject_id,
            entityLabel: (string) ((json_decode((string) $approval->payload, true)['store_name'] ?? null) ?: $approval->subject_id),
            before: ['status' => 'pending'],
            after: ['status' => $data['decision'], 'note' => $data['note'] ?? null],
            status: $data['decision'],
            severity: $data['decision'] === 'approved' ? 'warning' : 'info',
            request: $request,
        );

        return ApiResponse::ok(['id' => $approval->id, 'status' => $data['decision']]);
    }

    /**
     * @return list<array{type: string, count: int|float, message: string}>
     */
    private function deletionBlockers(string $tenantId, string $storeId): array
    {
        $blockers = [];
        $stockQty = (float) DB::table('stock_balances')
            ->where('store_id', $storeId)
            ->where(fn ($q) => $q->where('on_hand', '>', 0)->orWhere('reserved', '>', 0))
            ->sum(DB::raw('on_hand + reserved'));
        if ($stockQty > 0) {
            $blockers[] = [
                'type' => 'stock',
                'count' => $stockQty,
                'message' => "Location still holds {$stockQty} units of stock (on-hand or reserved). Transfer or zero out stock first.",
            ];
        }

        $openTransfers = DB::table('stock_transfers')
            ->where('tenant_id', $tenantId)
            ->where(fn ($q) => $q->where('from_store_id', $storeId)->orWhere('to_store_id', $storeId))
            ->whereNotIn('status', ['received', 'closed', 'cancelled', 'rejected'])
            ->count();
        if ($openTransfers > 0) {
            $blockers[] = [
                'type' => 'transfers',
                'count' => $openTransfers,
                'message' => "{$openTransfers} open stock transfer(s) involve this location.",
            ];
        }

        $openPos = DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->whereNotIn('status', ['fully_received', 'closed', 'cancelled'])
            ->count();
        if ($openPos > 0) {
            $blockers[] = [
                'type' => 'purchase_orders',
                'count' => $openPos,
                'message' => "{$openPos} open purchase order(s) target this location.",
            ];
        }

        if (Schema::hasTable('orders')) {
            $openOrders = DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->where(fn ($q) => $q->where('store_id', $storeId)->orWhere('allocated_store_id', $storeId))
                ->whereNotIn('status', ['delivered', 'picked_up', 'cancelled', 'rejected', 'completed'])
                ->count();
            if ($openOrders > 0) {
                $blockers[] = [
                    'type' => 'orders',
                    'count' => $openOrders,
                    'message' => "{$openOrders} open customer order(s) are assigned to this location.",
                ];
            }
        }

        if (Schema::hasTable('shifts')) {
            $openShifts = DB::table('shifts')
                ->where('store_id', $storeId)
                ->where('status', 'open')
                ->count();
            if ($openShifts > 0) {
                $blockers[] = [
                    'type' => 'shifts',
                    'count' => $openShifts,
                    'message' => "{$openShifts} open POS shift(s) must be closed before deleting this location.",
                ];
            }
        }

        if (Schema::hasTable('print_jobs')) {
            $activePrintJobs = DB::table('print_jobs')
                ->where('store_id', $storeId)
                ->whereIn('status', ['queued', 'claimed'])
                ->count();
            if ($activePrintJobs > 0) {
                $blockers[] = [
                    'type' => 'print_jobs',
                    'count' => $activePrintJobs,
                    'message' => "{$activePrintJobs} queued/active print job(s) are pending on this location.",
                ];
            }
        }

        return $blockers;
    }

    private function requiresOwnerDeletionApproval(string $tenantId): bool
    {
        $tenantRow = DB::table('tenants')->where('id', $tenantId)->value('settings');
        $tSettings = is_string($tenantRow) ? json_decode($tenantRow, true) : (array) $tenantRow;
        if (isset($tSettings['governance']['require_owner_approval_for_deletion'])) {
            return (bool) $tSettings['governance']['require_owner_approval_for_deletion'];
        }
        $defaultStoreSettings = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->value('settings');
        $sSettings = is_string($defaultStoreSettings) ? json_decode($defaultStoreSettings, true) : (array) $defaultStoreSettings;

        return (bool) ($sSettings['tenant']['requireOwnerApprovalForDeletion'] ?? false);
    }

    private function isTenantOwner(Request $request, string $tenantId): bool
    {
        $user = $request->user();
        if (! $user || $tenantId === '') {
            return false;
        }

        $role = app(PermissionResolver::class)->roleForUser(
            (string) $user->getAuthIdentifier(),
            $tenantId,
        );

        return is_string($role) && strtolower(trim($role)) === 'owner';
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: ''
        );
    }

    /**
     * Enforce Entitlement plan quotas for retail store (`limit.stores`) and warehouse
     * (`module.warehouse` + `limit.warehouses`) creation, role conversion, and restoration.
     * Callers must execute this inside a DB transaction after locking the tenant row.
     */
    private function assertLocationQuotaAllowed(string $tenantId, string $targetRole, ?string $excludeStoreId = null): ?JsonResponse
    {
        $entitlement = app(Entitlement::class);
        $isLicensed = config('deployment.mode', 'saas') === 'licensed';
        $billingCtx = $entitlement->billingContext($tenantId);

        $effectivePlanIds = array_values(array_unique(array_filter([
            $entitlement->activePlanId($tenantId),
            ! empty($billingCtx['organization_id']) ? $entitlement->activePlanId((string) $billingCtx['organization_id']) : null,
        ])));
        $hasSubscription = $isLicensed || $effectivePlanIds !== [];

        if ($targetRole === 'warehouse') {
            if ($hasSubscription && $this->hasExplicitFeatureConfiguration($tenantId, $effectivePlanIds, 'module.warehouse', $isLicensed)) {
                if (! $entitlement->allows($tenantId, 'module.warehouse')) {
                    return ApiResponse::error(
                        'plan.limit_reached',
                        'Your current subscription plan does not include Warehouse Management. Please upgrade your plan to add warehouses.',
                        403,
                        [
                            'feature' => 'module.warehouse',
                            'limit' => 0,
                        ]
                    );
                }
            }

            $warehouseLimit = $entitlement->value($tenantId, 'limit.warehouses');
            if ($warehouseLimit < 0) {
                return null;
            }

            $warehouseCount = Store::query()
                ->where('tenant_id', $tenantId)
                ->when($excludeStoreId !== null, fn ($q) => $q->where('id', '!=', $excludeStoreId))
                ->whereIn('location_role', ['warehouse', 'dark_store'])
                ->count();

            if ($warehouseLimit === 0) {
                if ($hasSubscription && $this->hasExplicitFeatureConfiguration($tenantId, $effectivePlanIds, 'limit.warehouses', $isLicensed)) {
                    return ApiResponse::error(
                        'plan.limit_reached',
                        'Your current subscription plan does not allow adding warehouses. Please upgrade your plan.',
                        403,
                        [
                            'feature' => 'limit.warehouses',
                            'limit' => 0,
                            'current' => $warehouseCount,
                        ]
                    );
                }

                return null;
            }

            if ($warehouseCount >= $warehouseLimit) {
                return ApiResponse::error(
                    'plan.limit_reached',
                    "Your plan limit of {$warehouseLimit} warehouse(s) has been reached. Please upgrade your subscription plan to add more warehouses.",
                    403,
                    [
                        'feature' => 'limit.warehouses',
                        'limit' => $warehouseLimit,
                        'current' => $warehouseCount,
                    ]
                );
            }

            return null;
        }

        $storeLimit = $entitlement->value($tenantId, 'limit.stores');
        if ($storeLimit < 0) {
            return null;
        }

        $franchiseStoreIds = DB::table('franchises')
            ->where('tenant_id', $tenantId)
            ->whereNotNull('store_id')
            ->pluck('store_id')
            ->all();

        $retailCount = Store::query()
            ->where('tenant_id', $tenantId)
            ->when($excludeStoreId !== null, fn ($q) => $q->where('id', '!=', $excludeStoreId))
            ->when(! empty($franchiseStoreIds), fn ($q) => $q->whereNotIn('id', $franchiseStoreIds))
            ->where(function ($query): void {
                $query->where('location_role', 'store')->orWhereNull('location_role');
            })
            ->count();

        if ($storeLimit === 0 && $hasSubscription) {
            return ApiResponse::error(
                'plan.limit_reached',
                'Your current subscription plan does not allow adding additional branches. Please upgrade your plan.',
                403,
                [
                    'feature' => 'limit.stores',
                    'limit' => 0,
                    'current' => $retailCount,
                ]
            );
        }

        if ($storeLimit > 0 && $retailCount >= $storeLimit) {
            return ApiResponse::error(
                'plan.limit_reached',
                "Your plan limit of {$storeLimit} location(s) has been reached. Please upgrade your subscription plan to add more branches.",
                403,
                [
                    'feature' => 'limit.stores',
                    'limit' => $storeLimit,
                    'current' => $retailCount,
                ]
            );
        }

        return null;
    }

    /**
     * Determine whether a feature/quota key is explicitly configured via tenant override,
     * active plan mapping, or licensed deployment mode (prevents blocking legacy seeded plans
     * that have not yet defined optional quota rows).
     *
     * @param  list<string>  $planIds
     */
    private function hasExplicitFeatureConfiguration(string $tenantId, array $planIds, string $featureKey, bool $isLicensed): bool
    {
        if ($isLicensed) {
            return true;
        }
        if (! Schema::hasTable('features')) {
            return false;
        }
        $featureId = DB::table('features')->where('key', $featureKey)->value('id');
        if (! $featureId) {
            return false;
        }

        if (Schema::hasTable('tenant_feature_overrides') && DB::table('tenant_feature_overrides')
            ->where('tenant_id', $tenantId)
            ->where('feature_id', $featureId)
            ->exists()) {
            return true;
        }

        if ($planIds !== [] && Schema::hasTable('plan_features') && DB::table('plan_features')
            ->whereIn('plan_id', $planIds)
            ->where('feature_id', $featureId)
            ->exists()) {
            return true;
        }

        return false;
    }

    private function executeSoftDelete(string $tenantId, Store $store, ?string $actorId, ?Request $request = null): void
    {
        $before = [
            'name' => $store->name,
            'code' => $store->code,
            'location_role' => $store->location_role,
            'deleted_at' => null,
        ];

        DB::transaction(function () use ($tenantId, $store): void {
            if ($store->is_default) {
                $franchiseStoreIds = DB::table('franchises')
                    ->where('tenant_id', $tenantId)
                    ->whereNotNull('store_id')
                    ->pluck('store_id')
                    ->all();
                $next = Store::query()
                    ->where('tenant_id', $tenantId)
                    ->where('id', '!=', $store->id)
                    ->when(! empty($franchiseStoreIds), fn ($q) => $q->whereNotIn('id', $franchiseStoreIds))
                    ->first();
                if ($next) {
                    $next->update(['is_default' => true]);
                }
            }

            if (Schema::hasTable('warehouse_store_links')) {
                DB::table('warehouse_store_links')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($q) use ($store): void {
                        $q->where('warehouse_id', $store->id)->orWhere('store_id', $store->id);
                    })
                    ->delete();
            }
            $store->delete();
        });

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $actorId,
            module: 'warehouses',
            action: 'location.deleted',
            entityType: 'store',
            entityId: (string) $store->id,
            entityLabel: $store->name,
            before: $before,
            after: ['deleted_at' => now()->toISOString()],
            severity: 'warning',
            request: $request,
        );
    }

    public function switch(Request $request, Store $store): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($store->tenant_id !== $tenantId) {
            return ApiResponse::error('auth.forbidden', 'Store does not belong to this tenant.', 403);
        }

        $pinnedFranchise = FranchiseAccess::pinnedFranchise(
            $tenantId,
            $request->user()?->id ? (string) $request->user()->id : null,
        );
        if ($pinnedFranchise && $store->id !== $pinnedFranchise->store_id) {
            return ApiResponse::error('auth.forbidden', 'Franchise partners can only access their assigned franchise branch.', 403);
        }
        if (! $pinnedFranchise && DB::table('franchises')->where('store_id', $store->id)->exists()) {
            return ApiResponse::error('validation.failed', 'Franchise outlets are separate partner locations and cannot be selected as the active tenant branch.', 422);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, $tenantId)) {
            return $denied;
        }

        $impersonatingFranchiseId = (string) ($request->session()->get('impersonating_franchise_id') ?? '');
        if ($impersonatingFranchiseId !== '') {
            $impStoreId = DB::table('franchises')->where('id', $impersonatingFranchiseId)->where('tenant_id', $tenantId)->value('store_id');
            if ((string) $impStoreId !== (string) $store->id) {
                $request->session()->forget('impersonating_franchise_id');
            }
        }

        session([
            'active_store_id' => $store->id,
            'store_id' => $store->id,
        ]);

        return ApiResponse::ok([
            'switched' => true,
            'active_store' => [
                'id' => $store->id,
                'name' => $store->name,
                'code' => $store->code,
                'public_slug' => $store->public_slug,
            ],
        ]);
    }

    /**
     * GET /api/v1/transfer-destinations
     * Lightweight list of all active tenant locations (stores + warehouses) so location-scoped
     * Warehouse Managers can still pick destination retail stores for inter-branch transfers.
     */
    public function transferDestinations(Request $request): JsonResponse
    {
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: ''
        );
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $franchiseStoreIds = DB::table('franchises')
            ->where('tenant_id', $tenantId)
            ->whereNotNull('store_id')
            ->pluck('store_id')
            ->all();

        $rows = Store::query()
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->whereNull('deleted_at')
            ->when(! empty($franchiseStoreIds), fn ($q) => $q->whereNotIn('id', $franchiseStoreIds))
            ->orderByDesc('is_default')
            ->orderBy('name')
            ->get(['id', 'name', 'code', 'location_role', 'warehouse_type', 'city'])
            ->map(static function (Store $s): array {
                $rawRole = (string) ($s->location_role ?? 'store');
                $effectiveRole = $rawRole === 'dark_store' ? 'warehouse' : ($rawRole !== '' ? $rawRole : 'store');

                return [
                    'id' => (string) $s->id,
                    'name' => (string) $s->name,
                    'code' => (string) ($s->code ?? ''),
                    'location_role' => $effectiveRole,
                    'warehouse_type' => $effectiveRole === 'warehouse' ? ($s->warehouse_type ?: 'warehouse') : null,
                    'city' => $s->city,
                ];
            })
            ->values();

        return ApiResponse::ok($rows);
    }
}
