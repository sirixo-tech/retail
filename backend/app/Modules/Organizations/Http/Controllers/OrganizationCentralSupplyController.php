<?php

declare(strict_types=1);

namespace App\Modules\Organizations\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Organizations\Services\OrganizationCentralSupplyService;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\OrganizationScope;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

/**
 * Organization Central Warehouse, Departments, Inventory, Subset Opt-In Enrollments & Store Indents Controller.
 */
class OrganizationCentralSupplyController
{
    public function __construct(
        private OrganizationCentralSupplyService $supply,
        private PostStock $stock,
        private TenantContext $tenantContext,
    ) {}

    /**
     * GET /api/v1/organization/central-supply/overview
     */
    public function overview(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        return ApiResponse::ok($this->buildOverview($org));
    }

    /**
     * PUT /api/v1/organization/central-supply/toggle
     */
    public function toggleEnabled(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'enabled' => ['required', 'boolean'],
        ]);

        $settings = is_array($org->settings) ? $org->settings : [];
        $settings['central_supply_enabled'] = (bool) $data['enabled'];
        $org->settings = $settings;
        $org->save();

        AuditLog::write($org->id, $request->user()?->id, 'organization.central_supply_toggled', null, ['enabled' => (bool) $data['enabled']]);

        return ApiResponse::ok($this->buildOverview($org->fresh()));
    }

    /**
     * POST /api/v1/organization/central-supply/warehouses
     * Creates a dedicated Central Warehouse + starter departments under tenant_id = ORG.
     */
    public function storeWarehouse(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:140'],
            'code' => ['nullable', 'string', 'max:20'],
            'city' => ['nullable', 'string', 'max:80'],
            'state_code' => ['nullable', 'string', 'max:60'],
            'address_line' => ['nullable', 'string', 'max:255'],
            'pincode' => ['nullable', 'string', 'max:16'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'accepts_online_orders' => ['nullable', 'boolean'],
            'starter_departments' => ['nullable', 'array'],
            'starter_departments.*' => ['string', 'max:80'],
        ]);

        $code = strtoupper(trim((string) ($data['code'] ?? ''))) ?: ('OWH'.str_pad((string) (DB::table('stores')->where('tenant_id', $org->id)->where('location_role', 'warehouse')->count() + 1), 2, '0', STR_PAD_LEFT));
        $slug = Str::slug($org->slug.'-'.$data['name']).'-'.strtolower(Str::random(4));
        $stateCode = $this->normalizeIndianStateCode((string) ($data['state_code'] ?? 'KA'));

        $wh = Store::query()->create([
            'tenant_id' => $org->id,
            'name' => trim($data['name']),
            'code' => $code,
            'public_slug' => $slug,
            'gstin' => ! empty($data['gstin']) ? strtoupper(trim((string) $data['gstin'])) : $org->gstin,
            'address_line' => $data['address_line'] ?? null,
            'city' => $data['city'] ?? null,
            'state_code' => $stateCode,
            'pincode' => $data['pincode'] ?? null,
            'location_role' => 'warehouse',
            'warehouse_type' => 'warehouse',
            'accepts_online_orders' => (bool) ($data['accepts_online_orders'] ?? true),
            'auto_approve_transfers' => false,
            'timezone' => 'Asia/Kolkata',
            'gst_pricing_mode' => 'inclusive',
            'round_to_rupee' => true,
            'status' => 'active',
            'is_default' => false,
        ]);

        $depts = is_array($data['starter_departments'] ?? null) && count($data['starter_departments']) > 0
            ? $data['starter_departments']
            : ['Main Dispatch Bay', 'Bulk Dry Goods'];

        foreach (array_values($depts) as $idx => $dName) {
            $clean = trim((string) $dName);
            if ($clean === '') {
                continue;
            }
            DB::table('warehouse_departments')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $org->id,
                'store_id' => $wh->id,
                'name' => $clean,
                'counter_name' => 'Bay '.($idx + 1),
                'code' => strtoupper(Str::slug($clean, '')),
                'zone' => 'Zone '.chr(65 + ($idx % 6)),
                'sort_order' => $idx + 1,
                'is_active' => true,
                'is_default' => $idx === 0,
                'accepts_pos' => false,
                'accepts_online' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        // Automatically enable central_supply_enabled when first central warehouse is added
        $settings = is_array($org->settings) ? $org->settings : [];
        if (empty($settings['central_supply_enabled'])) {
            $settings['central_supply_enabled'] = true;
            $org->settings = $settings;
            $org->save();
        }

        AuditLog::write($org->id, $request->user()?->id, 'organization.central_warehouse_created', (string) $wh->id, ['name' => $wh->name]);

        $payload = $this->buildOverview($org->fresh());
        $payload['created_warehouse_id'] = (string) $wh->id;

        return ApiResponse::ok($payload, 201);
    }

    /**
     * PUT /api/v1/organization/central-supply/warehouses/{whId}
     */
    public function updateWarehouse(Request $request, string $whId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $wh = Store::query()
            ->where('id', $whId)
            ->where('tenant_id', $org->id)
            ->where('location_role', 'warehouse')
            ->first();
        if (! $wh) {
            return ApiResponse::error('resource.not_found', 'Organization warehouse not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:140'],
            'code' => ['nullable', 'string', 'max:20'],
            'city' => ['nullable', 'string', 'max:80'],
            'state_code' => ['nullable', 'string', 'max:60'],
            'address_line' => ['nullable', 'string', 'max:255'],
            'pincode' => ['nullable', 'string', 'max:16'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'accepts_online_orders' => ['nullable', 'boolean'],
            'status' => ['nullable', 'in:active,inactive'],
        ]);

        $wh->name = trim($data['name']);
        if (! empty($data['code'])) {
            $wh->code = strtoupper(trim((string) $data['code']));
        }
        $wh->city = $data['city'] ?? null;
        $wh->state_code = $this->normalizeIndianStateCode((string) ($data['state_code'] ?? $wh->state_code ?? 'KA'));
        $wh->address_line = $data['address_line'] ?? null;
        $wh->pincode = $data['pincode'] ?? null;
        $wh->gstin = ! empty($data['gstin']) ? strtoupper(trim((string) $data['gstin'])) : null;
        if (array_key_exists('accepts_online_orders', $data)) {
            $wh->accepts_online_orders = (bool) $data['accepts_online_orders'];
        }
        if (! empty($data['status'])) {
            $wh->status = $data['status'];
        }
        $wh->save();

        AuditLog::write($org->id, $request->user()?->id, 'organization.central_warehouse_updated', (string) $wh->id, ['name' => $wh->name]);

        return ApiResponse::ok($this->buildOverview($org->fresh()));
    }

    /**
     * DELETE /api/v1/organization/central-supply/warehouses/{whId}
     */
    public function destroyWarehouse(Request $request, string $whId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $wh = Store::query()
            ->where('id', $whId)
            ->where('tenant_id', $org->id)
            ->where('location_role', 'warehouse')
            ->first();
        if (! $wh) {
            return ApiResponse::error('resource.not_found', 'Organization warehouse not found.', 404);
        }

        $openIndents = $this->tenantContext->withoutTenantScope(fn () => DB::table('org_stock_indents')
            ->where('organization_id', $org->id)
            ->where('org_warehouse_id', $wh->id)
            ->whereIn('status', ['requested', 'approved', 'picking', 'packed', 'dispatched'])
            ->count());
        if ($openIndents > 0) {
            return ApiResponse::error(
                'warehouse.has_open_indents',
                "Cannot delete {$wh->name} while {$openIndents} active indent(s) are open. Complete or cancel them first.",
                422,
            );
        }

        $nonZeroStock = DB::table('stock_balances')
            ->where('store_id', $wh->id)
            ->where(fn ($q) => $q->whereRaw('ABS(on_hand) > 0.0001')->orWhereRaw('ABS(COALESCE(reserved, 0)) > 0.0001'))
            ->count();
        if ($nonZeroStock > 0) {
            return ApiResponse::error(
                'warehouse.has_stock',
                "Cannot delete {$wh->name} while {$nonZeroStock} SKU(s) still hold stock. Transfer or zero out inventory first.",
                422,
            );
        }

        $openPos = DB::table('purchase_orders')
            ->where('tenant_id', $org->id)
            ->where('store_id', $wh->id)
            ->whereNotIn('status', ['fully_received', 'received', 'cancelled', 'closed'])
            ->count();
        if ($openPos > 0) {
            return ApiResponse::error(
                'warehouse.has_open_pos',
                "Cannot delete {$wh->name} while {$openPos} purchase order(s) are open.",
                422,
            );
        }

        $openTransfers = DB::table('stock_transfers')
            ->where('tenant_id', $org->id)
            ->where(fn ($q) => $q->where('from_store_id', $wh->id)->orWhere('to_store_id', $wh->id))
            ->whereNotIn('status', ['received', 'closed', 'cancelled', 'rejected'])
            ->count();
        if ($openTransfers > 0) {
            return ApiResponse::error(
                'warehouse.has_open_transfers',
                "Cannot delete {$wh->name} while {$openTransfers} stock transfer(s) are open.",
                422,
            );
        }

        $this->tenantContext->withoutTenantScope(function () use ($org, $wh): void {
            DB::table('org_warehouse_enrollments')
                ->where('organization_id', $org->id)
                ->where('org_warehouse_id', $wh->id)
                ->delete();
        });

        $wh->delete();
        AuditLog::write($org->id, $request->user()?->id, 'organization.central_warehouse_deleted', (string) $whId, ['name' => $wh->name]);

        return ApiResponse::ok($this->buildOverview($org->fresh()));
    }

    /**
     * POST /api/v1/organization/central-supply/warehouses/{whId}/departments
     */
    public function storeDepartment(Request $request, string $whId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $wh = DB::table('stores')
            ->where('id', $whId)
            ->where('tenant_id', $org->id)
            ->where('location_role', 'warehouse')
            ->whereNull('deleted_at')
            ->first();
        if (! $wh) {
            return ApiResponse::error('resource.not_found', 'Organization warehouse not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'counter_name' => ['nullable', 'string', 'max:80'],
            'zone' => ['nullable', 'string', 'max:60'],
        ]);

        $count = DB::table('warehouse_departments')->where('tenant_id', $org->id)->where('store_id', $whId)->count();
        DB::table('warehouse_departments')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $org->id,
            'store_id' => $whId,
            'name' => trim($data['name']),
            'counter_name' => trim((string) ($data['counter_name'] ?? '')) ?: ('Bay '.($count + 1)),
            'code' => strtoupper(Str::slug($data['name'], '')),
            'zone' => trim((string) ($data['zone'] ?? '')) ?: 'General',
            'sort_order' => $count + 1,
            'is_active' => true,
            'is_default' => $count === 0,
            'accepts_pos' => false,
            'accepts_online' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->buildOverview($org), 201);
    }

    /**
     * DELETE /api/v1/organization/central-supply/warehouses/{whId}/departments/{deptId}
     */
    public function destroyDepartment(Request $request, string $whId, string $deptId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        DB::table('warehouse_departments')
            ->where('id', $deptId)
            ->where('tenant_id', $org->id)
            ->where('store_id', $whId)
            ->delete();

        return ApiResponse::ok($this->buildOverview($org));
    }

    /**
     * POST /api/v1/organization/central-supply/catalog
     * Add or restock a Central Catalog SKU in an Organization Central Warehouse.
     */
    public function storeCatalogItem(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'org_warehouse_id' => ['required', 'uuid'],
            'sku' => ['required', 'string', 'max:80'],
            'name' => ['required', 'string', 'max:180'],
            'hsn_code' => ['nullable', 'string', 'max:24'],
            'gst_bps' => ['nullable', 'integer', 'min:0', 'max:5000'],
            'cost_paise' => ['required', 'integer', 'min:0'],
            'wholesale_price_paise' => ['nullable', 'integer', 'min:0'],
            'mrp_paise' => ['nullable', 'integer', 'min:0'],
            'opening_qty' => ['nullable', 'numeric', 'min:0'],
            'org_department_id' => ['nullable', 'uuid'],
        ]);

        $wh = Store::query()
            ->where('id', $data['org_warehouse_id'])
            ->where('tenant_id', $org->id)
            ->where('location_role', 'warehouse')
            ->first();
        if (! $wh) {
            return ApiResponse::error('resource.not_found', 'Organization warehouse not found.', 404);
        }

        $sku = strtoupper(trim($data['sku']));
        $costPaise = (int) $data['cost_paise'];
        $wholesalePaise = isset($data['wholesale_price_paise']) ? (int) $data['wholesale_price_paise'] : $costPaise;
        $mrpPaise = isset($data['mrp_paise']) ? (int) $data['mrp_paise'] : max($wholesalePaise, $costPaise);

        $item = DB::transaction(function () use ($org, $wh, $data, $sku, $costPaise, $wholesalePaise, $mrpPaise) {
            $storeItem = StoreItem::query()
                ->where('store_id', $wh->id)
                ->whereRaw('LOWER(sku) = ?', [strtolower($sku)])
                ->first();

            if (! $storeItem) {
                $storeItem = StoreItem::query()->create([
                    'tenant_id' => $org->id,
                    'store_id' => $wh->id,
                    'sku' => $sku,
                    'name_override' => trim($data['name']),
                    'online_visible' => true,
                    'is_available' => true,
                    'track_stock' => true,
                    'status' => 'active',
                    'cost_paise' => $costPaise,
                    'gst_bps' => (int) ($data['gst_bps'] ?? 0),
                ]);

                DB::table('stock_balances')->insertOrIgnore([
                    'id' => (string) Str::uuid7(),
                    'store_id' => $wh->id,
                    'store_item_id' => $storeItem->id,
                    'on_hand' => 0,
                    'reserved' => 0,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            } else {
                $storeItem->update([
                    'name_override' => trim($data['name']),
                    'cost_paise' => $costPaise,
                    'gst_bps' => (int) ($data['gst_bps'] ?? $storeItem->gst_bps),
                ]);
            }

            $openingQty = (float) ($data['opening_qty'] ?? 0);
            if ($openingQty > 0) {
                $this->stock->post($storeItem, $openingQty, 'opening', $costPaise, true);
            }

            $existingCat = DB::table('org_catalog_items')
                ->where('organization_id', $org->id)
                ->where('org_warehouse_id', $wh->id)
                ->where('canonical_sku', $sku)
                ->first();

            if ($existingCat) {
                DB::table('org_catalog_items')->where('id', $existingCat->id)->update([
                    'name' => trim($data['name']),
                    'hsn_code' => $data['hsn_code'] ?? $existingCat->hsn_code,
                    'gst_bps' => (int) ($data['gst_bps'] ?? $existingCat->gst_bps),
                    'cost_paise' => $costPaise,
                    'wholesale_price_paise' => $wholesalePaise,
                    'mrp_paise' => $mrpPaise,
                    'org_department_id' => $data['org_department_id'] ?? $existingCat->org_department_id,
                    'updated_at' => now(),
                ]);

                return (string) $existingCat->id;
            }

            $catId = (string) Str::uuid7();
            DB::table('org_catalog_items')->insert([
                'id' => $catId,
                'organization_id' => $org->id,
                'org_warehouse_id' => $wh->id,
                'org_store_item_id' => $storeItem->id,
                'master_product_id' => $storeItem->master_product_id,
                'canonical_sku' => $sku,
                'name' => trim($data['name']),
                'hsn_code' => $data['hsn_code'] ?? null,
                'gst_bps' => (int) ($data['gst_bps'] ?? 0),
                'cost_paise' => $costPaise,
                'wholesale_price_paise' => $wholesalePaise,
                'mrp_paise' => $mrpPaise,
                'org_department_id' => $data['org_department_id'] ?? null,
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return $catId;
        });

        $payload = $this->buildOverview($org);
        $payload['created_catalog_item_id'] = $item;

        return ApiResponse::ok($payload, 201);
    }

    /**
     * PUT /api/v1/organization/central-supply/enrollments
     * Per-member-store opt-in setting (e.g. 5 stores opt into Org Central WH, 5 stay own_only).
     */
    public function saveEnrollment(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'org_warehouse_id' => ['required', 'uuid'],
            'member_tenant_id' => ['required', 'uuid'],
            'member_store_id' => ['required', 'uuid'],
            'enrollment_mode' => ['required', 'in:own_only,org_replenishment,org_online_fulfillment,both'],
            'pricing_mode' => ['nullable', 'in:at_cost,cost_plus_markup,wholesale_price'],
            'markup_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'auto_approve_indents' => ['nullable', 'boolean'],
            'priority' => ['nullable', 'integer', 'min:1', 'max:99'],
        ]);

        // Verify member belongs to this organization
        $validMember = OrganizationScope::run($org, function (array $memberIds) use ($data) {
            return in_array($data['member_tenant_id'], $memberIds, true);
        });
        if (! $validMember) {
            return ApiResponse::error('auth.forbidden', 'Selected store does not belong to this organization.', 403);
        }

        $whExists = DB::table('stores')
            ->where('id', $data['org_warehouse_id'])
            ->where('tenant_id', $org->id)
            ->where('location_role', 'warehouse')
            ->exists();
        if (! $whExists) {
            return ApiResponse::error('resource.not_found', 'Organization warehouse not found.', 404);
        }

        $this->tenantContext->withoutTenantScope(function () use ($org, $data): void {
            if ($data['enrollment_mode'] === 'own_only') {
                DB::table('org_warehouse_enrollments')
                    ->where('organization_id', $org->id)
                    ->where('member_tenant_id', $data['member_tenant_id'])
                    ->where('member_store_id', $data['member_store_id'])
                    ->update(['enrollment_mode' => 'own_only', 'is_active' => false, 'updated_at' => now()]);

                return;
            }

            $existing = DB::table('org_warehouse_enrollments')
                ->where('organization_id', $org->id)
                ->where('org_warehouse_id', $data['org_warehouse_id'])
                ->where('member_store_id', $data['member_store_id'])
                ->first();

            $attrs = [
                'member_tenant_id' => $data['member_tenant_id'],
                'enrollment_mode' => $data['enrollment_mode'],
                'pricing_mode' => (string) ($data['pricing_mode'] ?? 'at_cost'),
                'markup_bps' => (int) ($data['markup_bps'] ?? 0),
                'auto_approve_indents' => (bool) ($data['auto_approve_indents'] ?? false),
                'priority' => (int) ($data['priority'] ?? 1),
                'is_active' => true,
                'updated_at' => now(),
            ];

            if ($existing) {
                DB::table('org_warehouse_enrollments')->where('id', $existing->id)->update($attrs);
            } else {
                DB::table('org_warehouse_enrollments')->insert(array_merge($attrs, [
                    'id' => (string) Str::uuid7(),
                    'organization_id' => $org->id,
                    'org_warehouse_id' => $data['org_warehouse_id'],
                    'member_store_id' => $data['member_store_id'],
                    'created_at' => now(),
                ]));
            }
        });

        AuditLog::write($org->id, $request->user()?->id, 'organization.warehouse_enrollment_saved', (string) $data['member_store_id'], [
            'mode' => $data['enrollment_mode'],
            'org_warehouse_id' => $data['org_warehouse_id'],
        ]);

        return ApiResponse::ok($this->buildOverview($org));
    }

    /**
     * POST /api/v1/organization/central-supply/indents
     */
    public function createIndentAsOrg(Request $request): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'org_warehouse_id' => ['required', 'uuid'],
            'member_tenant_id' => ['required', 'uuid'],
            'member_store_id' => ['required', 'uuid'],
            'notes' => ['nullable', 'string', 'max:500'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.org_catalog_item_id' => ['required', 'uuid'],
            'lines.*.requested_qty' => ['required', 'numeric', 'gt:0'],
        ]);

        try {
            $created = $this->supply->createIndent(
                (string) $org->id,
                (string) $data['org_warehouse_id'],
                (string) $data['member_tenant_id'],
                (string) $data['member_store_id'],
                $data['lines'],
                $request->user()?->id ? (string) $request->user()->id : null,
                $data['notes'] ?? null,
            );
        } catch (\RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($created, 201);
    }

    /**
     * POST /api/v1/organization/central-supply/indents/{indentId}/transition
     */
    public function transitionIndent(Request $request, string $indentId): JsonResponse
    {
        $org = $this->resolveOrg($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'status' => ['required', 'in:approved,picking,packed,dispatched,received,cancelled'],
            'eway_bill_no' => ['nullable', 'string', 'max:40'],
        ]);

        try {
            $updated = $this->supply->transitionIndent(
                $indentId,
                (string) $data['status'],
                (string) $org->id,
                $request->user()?->id ? (string) $request->user()->id : null,
                $data['eway_bill_no'] ?? null,
            );
        } catch (\RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($updated);
    }

    // =========================================================================
    // MEMBER STORE ENDPOINTS (Visible ONLY to enrolled member stores!)
    // =========================================================================

    /**
     * GET /api/v1/store/org-supply
     */
    public function memberSupplyOverview(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $storeId = (string) ($request->query('store_id') ?: $request->session()->get('active_store_id'));
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active store session.', 401);
        }

        return ApiResponse::ok($this->tenantContext->withoutTenantScope(function () use ($tenantId, $storeId) {
            $tenant = DB::table('tenants')->where('id', $tenantId)->first();
            if (! $tenant || empty($tenant->organization_id)) {
                return ['enrolled' => false, 'enrollments' => [], 'catalog' => [], 'indents' => []];
            }

            $org = DB::table('tenants')->where('id', $tenant->organization_id)->first();
            $orgSettings = is_string($org?->settings ?? null) ? (json_decode((string) $org->settings, true) ?: []) : [];
            if (empty($orgSettings['central_supply_enabled'])) {
                return ['enrolled' => false, 'enrollments' => [], 'catalog' => [], 'indents' => []];
            }

            $enrollments = DB::table('org_warehouse_enrollments as e')
                ->join('stores as wh', 'wh.id', '=', 'e.org_warehouse_id')
                ->where('e.organization_id', $tenant->organization_id)
                ->where('e.member_tenant_id', $tenantId)
                ->when($storeId !== '', fn ($q) => $q->where('e.member_store_id', $storeId))
                ->where('e.is_active', true)
                ->where('e.enrollment_mode', '!=', 'own_only')
                ->orderBy('e.priority')
                ->get([
                    'e.*',
                    'wh.name as warehouse_name',
                    'wh.code as warehouse_code',
                    'wh.city as warehouse_city',
                    'wh.state_code as warehouse_state_code',
                ]);

            if ($enrollments->isEmpty()) {
                return ['enrolled' => false, 'enrollments' => [], 'catalog' => [], 'indents' => []];
            }

            $whIds = $enrollments->pluck('org_warehouse_id')->unique()->all();
            $catalog = DB::table('org_catalog_items as ci')
                ->leftJoin('stock_balances as sb', function ($j): void {
                    $j->on('sb.store_item_id', '=', 'ci.org_store_item_id')
                        ->on('sb.store_id', '=', 'ci.org_warehouse_id');
                })
                ->where('ci.organization_id', $tenant->organization_id)
                ->whereIn('ci.org_warehouse_id', $whIds)
                ->where('ci.is_active', true)
                ->get([
                    'ci.id',
                    'ci.org_warehouse_id',
                    'ci.canonical_sku as sku',
                    'ci.name',
                    'ci.hsn_code',
                    'ci.gst_bps',
                    'ci.cost_paise',
                    'ci.wholesale_price_paise',
                    'ci.mrp_paise',
                    DB::raw('COALESCE(sb.on_hand, 0) - COALESCE(sb.reserved, 0) as available_qty'),
                ]);

            $indents = DB::table('org_stock_indents')
                ->where('member_tenant_id', $tenantId)
                ->orderByDesc('created_at')
                ->limit(40)
                ->get();

            $indentLines = $indents->isEmpty()
                ? collect()
                : DB::table('org_stock_indent_lines')->whereIn('indent_id', $indents->pluck('id'))->get()->groupBy('indent_id');

            return [
                'enrolled' => true,
                'organization_id' => (string) $tenant->organization_id,
                'organization_name' => (string) ($org?->name ?? 'Organization'),
                'enrollments' => $enrollments,
                'catalog' => $catalog,
                'indents' => $indents->map(function ($ind) use ($indentLines) {
                    $ind->lines = ($indentLines->get($ind->id) ?? collect())->values();

                    return $ind;
                })->values(),
            ];
        }));
    }

    /**
     * POST /api/v1/store/org-supply/indents
     */
    public function memberCreateIndent(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $storeId = (string) ($request->input('member_store_id') ?: $request->session()->get('active_store_id'));
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        if (! $tenant || empty($tenant->organization_id)) {
            return ApiResponse::error('auth.forbidden', 'This store is not linked to an organization.', 403);
        }
        if ($storeId !== '') {
            $denied = app(PermissionResolver::class)->assertStoreAllowed($request, $storeId, $tenantId);
            if ($denied !== null) {
                return $denied;
            }
        }

        $data = $request->validate([
            'org_warehouse_id' => ['required', 'uuid'],
            'notes' => ['nullable', 'string', 'max:500'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.org_catalog_item_id' => ['required', 'uuid'],
            'lines.*.requested_qty' => ['required', 'numeric', 'gt:0'],
        ]);

        try {
            $created = $this->supply->createIndent(
                (string) $tenant->organization_id,
                (string) $data['org_warehouse_id'],
                $tenantId,
                $storeId,
                $data['lines'],
                $request->user()?->id ? (string) $request->user()->id : null,
                $data['notes'] ?? null,
            );
        } catch (\RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($created, 201);
    }

    /**
     * POST /api/v1/store/org-supply/indents/{indentId}/receive
     */
    public function memberReceiveIndent(Request $request, string $indentId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $indentStoreId = $this->tenantContext->withoutTenantScope(fn () => (string) DB::table('org_stock_indents')
            ->where('id', $indentId)
            ->where('member_tenant_id', $tenantId)
            ->value('member_store_id'));
        if ($indentStoreId !== '') {
            $denied = app(PermissionResolver::class)->assertStoreAllowed($request, $indentStoreId, $tenantId);
            if ($denied !== null) {
                return $denied;
            }
        }
        try {
            $updated = $this->supply->transitionIndent(
                $indentId,
                'received',
                $tenantId,
                $request->user()?->id ? (string) $request->user()->id : null,
            );
        } catch (\RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($updated);
    }

    /**
     * @return array<string, mixed>
     */
    private function buildOverview(Tenant $org): array
    {
        $settings = is_array($org->settings) ? $org->settings : [];
        $enabled = (bool) ($settings['central_supply_enabled'] ?? false);

        $warehouses = DB::table('stores')
            ->where('tenant_id', $org->id)
            ->where('location_role', 'warehouse')
            ->whereNull('deleted_at')
            ->orderBy('created_at')
            ->get(['id', 'name', 'code', 'city', 'state_code', 'gstin', 'address_line', 'pincode', 'accepts_online_orders', 'status']);

        $whIds = $warehouses->pluck('id')->all();
        $deptsByWh = $whIds === []
            ? collect()
            : DB::table('warehouse_departments')
                ->where('tenant_id', $org->id)
                ->whereIn('store_id', $whIds)
                ->whereNull('deleted_at')
                ->orderBy('sort_order')
                ->get()
                ->groupBy('store_id');

        $catalogItems = DB::table('org_catalog_items as ci')
            ->leftJoin('stock_balances as sb', function ($j): void {
                $j->on('sb.store_item_id', '=', 'ci.org_store_item_id')
                    ->on('sb.store_id', '=', 'ci.org_warehouse_id');
            })
            ->where('ci.organization_id', $org->id)
            ->orderBy('ci.name')
            ->get([
                'ci.*',
                DB::raw('COALESCE(sb.on_hand, 0) as on_hand'),
                DB::raw('COALESCE(sb.reserved, 0) as reserved'),
            ]);

        $enrollments = $this->tenantContext->withoutTenantScope(fn () => DB::table('org_warehouse_enrollments')
            ->where('organization_id', $org->id)
            ->get()
            ->keyBy('member_store_id'));

        $memberStores = OrganizationScope::run($org, function (array $memberIds) use ($org, $warehouses, $enrollments) {
            if ($memberIds === []) {
                return collect();
            }
            $tenants = Tenant::query()->whereIn('id', $memberIds)->get()->keyBy('id');
            $stores = Store::withoutGlobalScope(TenantScope::class)
                ->whereIn('tenant_id', $memberIds)
                ->whereNull('deleted_at')
                ->where(fn ($q) => $q->whereNull('location_role')->orWhere('location_role', 'store'))
                ->orderBy('name')
                ->get();

            $firstWh = $warehouses->first();

            return $stores->map(function (Store $st) use ($tenants, $org, $warehouses, $firstWh, $enrollments) {
                $mt = $tenants->get($st->tenant_id);
                $enr = $enrollments->get($st->id);
                $targetWh = $enr ? ($warehouses->firstWhere('id', $enr->org_warehouse_id) ?? $firstWh) : $firstWh;
                $regime = $this->supply->classifySupply($targetWh, $org, $st, $mt);

                return [
                    'member_tenant_id' => (string) $st->tenant_id,
                    'member_business_name' => (string) ($mt?->name ?? $st->name),
                    'member_store_id' => (string) $st->id,
                    'member_store_name' => (string) $st->name,
                    'member_store_code' => (string) $st->code,
                    'member_city' => $st->city,
                    'member_state_code' => $st->state_code,
                    'member_gstin' => $st->gstin ?: $mt?->gstin,
                    'enrollment_mode' => $enr && $enr->is_active ? (string) $enr->enrollment_mode : 'own_only',
                    'org_warehouse_id' => $enr?->org_warehouse_id ? (string) $enr->org_warehouse_id : ($firstWh ? (string) $firstWh->id : null),
                    'pricing_mode' => (string) ($enr?->pricing_mode ?? 'at_cost'),
                    'markup_bps' => (int) ($enr?->markup_bps ?? 0),
                    'auto_approve_indents' => (bool) ($enr?->auto_approve_indents ?? false),
                    'gst_regime' => $regime,
                ];
            })->values();
        });

        $indents = $this->tenantContext->withoutTenantScope(function () use ($org) {
            $rows = DB::table('org_stock_indents')
                ->where('organization_id', $org->id)
                ->orderByDesc('created_at')
                ->limit(60)
                ->get();
            $lines = $rows->isEmpty()
                ? collect()
                : DB::table('org_stock_indent_lines')->whereIn('indent_id', $rows->pluck('id'))->get()->groupBy('indent_id');
            $storeNames = DB::table('stores')
                ->whereIn('id', $rows->pluck('member_store_id')->merge($rows->pluck('org_warehouse_id'))->unique()->all())
                ->pluck('name', 'id');

            return $rows->map(function ($r) use ($lines, $storeNames) {
                $r->member_store_name = (string) ($storeNames[$r->member_store_id] ?? 'Member Store');
                $r->org_warehouse_name = (string) ($storeNames[$r->org_warehouse_id] ?? 'Org Warehouse');
                $r->lines = ($lines->get($r->id) ?? collect())->values();

                return $r;
            })->values();
        });

        $orgFulfilledOrders = $this->tenantContext->withoutTenantScope(fn () => DB::table('orders')
            ->where('fulfilling_tenant_id', $org->id)
            ->orderByDesc('created_at')
            ->limit(25)
            ->get(['id', 'number', 'store_id', 'allocated_store_id', 'customer_name', 'status', 'total_paise', 'org_supply_settlement_type', 'org_settlement_invoice_no', 'org_settlement_total_paise', 'created_at']));

        $enrolledCount = $memberStores->filter(fn ($m) => $m['enrollment_mode'] !== 'own_only')->count();

        return [
            'central_supply_enabled' => $enabled,
            'stats' => [
                'warehouses' => $warehouses->count(),
                'departments' => $deptsByWh->flatten()->count(),
                'catalog_skus' => $catalogItems->count(),
                'total_member_stores' => $memberStores->count(),
                'enrolled_member_stores' => $enrolledCount,
                'independent_member_stores' => max(0, $memberStores->count() - $enrolledCount),
                'open_indents' => $indents->whereIn('status', ['requested', 'approved', 'picking', 'packed', 'dispatched'])->count(),
                'direct_online_orders' => $orgFulfilledOrders->count(),
            ],
            'warehouses' => $warehouses->map(function ($w) use ($deptsByWh, $catalogItems, $memberStores, $indents, $orgFulfilledOrders) {
                $w->departments = ($deptsByWh->get($w->id) ?? collect())->values();
                $w->sku_count = $catalogItems->where('org_warehouse_id', $w->id)->count();
                $enrolledHere = $memberStores->filter(
                    fn ($m) => $m['enrollment_mode'] !== 'own_only' && $m['org_warehouse_id'] === (string) $w->id
                );
                $w->enrolled_stores_count = $enrolledHere->count();
                $w->enrolled_store_names = $enrolledHere->pluck('member_store_name')->values()->all();
                $w->open_indents_count = $indents
                    ->where('org_warehouse_id', $w->id)
                    ->whereIn('status', ['requested', 'approved', 'picking', 'packed', 'dispatched'])
                    ->count();
                $w->direct_orders_count = $orgFulfilledOrders->where('allocated_store_id', $w->id)->count();

                return $w;
            })->values(),
            'catalog' => $catalogItems,
            'member_stores' => $memberStores,
            'indents' => $indents,
            'direct_online_orders' => $orgFulfilledOrders,
        ];
    }

    private function normalizeIndianStateCode(string $raw): string
    {
        $clean = strtoupper(trim($raw));
        if ($clean === '') {
            return 'KA';
        }
        $map = [
            'ANDHRA PRADESH' => 'AP', 'ARUNACHAL PRADESH' => 'AR', 'ASSAM' => 'AS', 'BIHAR' => 'BR',
            'CHHATTISGARH' => 'CG', 'GOA' => 'GA', 'GUJARAT' => 'GJ', 'HARYANA' => 'HR',
            'HIMACHAL PRADESH' => 'HP', 'JHARKHAND' => 'JH', 'KARNATAKA' => 'KA', 'KERALA' => 'KL',
            'MADHYA PRADESH' => 'MP', 'MAHARASHTRA' => 'MH', 'MANIPUR' => 'MN', 'MEGHALAYA' => 'ML',
            'MIZORAM' => 'MZ', 'NAGALAND' => 'NL', 'ODISHA' => 'OD', 'ORISSA' => 'OD', 'PUNJAB' => 'PB',
            'RAJASTHAN' => 'RJ', 'SIKKIM' => 'SK', 'TAMIL NADU' => 'TN', 'TELANGANA' => 'TS',
            'TRIPURA' => 'TR', 'UTTAR PRADESH' => 'UP', 'UTTARAKHAND' => 'UK', 'WEST BENGAL' => 'WB',
            'DELHI' => 'DL', 'NEW DELHI' => 'DL', 'JAMMU AND KASHMIR' => 'JK', 'LADAKH' => 'LA',
            'CHANDIGARH' => 'CH', 'PUDUCHERRY' => 'PY', 'ANDAMAN AND NICOBAR ISLANDS' => 'AN',
            'DADRA AND NAGAR HAVELI' => 'DN', 'LAKSHADWEEP' => 'LD',
        ];
        if (isset($map[$clean])) {
            return $map[$clean];
        }
        if (strlen($clean) <= 10) {
            return $clean;
        }

        return substr(preg_replace('/[^A-Z]/', '', $clean) ?: 'KA', 0, 2);
    }

    private function resolveOrg(Request $request): Tenant|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active organization found.', 401);
        }
        $org = Tenant::query()->find($tenantId);
        if (! $org || $org->kind !== 'organization') {
            return ApiResponse::error('auth.forbidden', 'This endpoint is only available inside an organization workspace.', 403);
        }

        return $org;
    }
}
