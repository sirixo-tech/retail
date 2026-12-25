<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Multi-Tier Channel & B2B/Bulk Quantity Price Lists Controller.
 * Strictly supports `all|pos|online|wholesale|b2b` channel & bulk quantity tiers (NO VIP/loyalty tiers).
 */
class PriceListController
{
    /** @var list<string> */
    public const CHANNELS = ['all', 'pos', 'online', 'wholesale', 'b2b'];

    private const MAX_SYNC_CSV_ROWS = 2000;

    /**
     * GET /api/v1/price-lists
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $lists = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('priority')
            ->orderBy('name')
            ->get();

        $countsByList = DB::table('store_item_prices')
            ->whereIn('price_list_id', $lists->pluck('id')->all())
            ->groupBy('price_list_id')
            ->selectRaw('price_list_id, COUNT(*) as cnt')
            ->pluck('cnt', 'price_list_id')
            ->all();

        $payload = $lists->map(static fn (object $pl): array => [
            'id' => (string) $pl->id,
            'name' => (string) $pl->name,
            'is_default' => (bool) $pl->is_default,
            'channel' => (string) ($pl->channel ?? 'all'),
            'priority' => (int) ($pl->priority ?? 10),
            'is_active' => property_exists($pl, 'is_active') ? (bool) $pl->is_active : true,
            'description' => $pl->description ?? null,
            'items_count' => (int) ($countsByList[$pl->id] ?? 0),
            'created_at' => $pl->created_at,
            'updated_at' => $pl->updated_at,
        ])->values()->all();

        return ApiResponse::ok($payload);
    }

    /**
     * POST /api/v1/price-lists
     */
    public function store(Request $request): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'channel' => ['nullable', 'string', Rule::in(self::CHANNELS)],
            'priority' => ['nullable', 'integer', 'min:1', 'max:1000'],
            'is_default' => ['nullable', 'boolean'],
            'is_active' => ['nullable', 'boolean'],
            'description' => ['nullable', 'string', 'max:500'],
        ]);

        $id = (string) Str::uuid7();
        $isDefault = (bool) ($data['is_default'] ?? false);

        DB::transaction(function () use ($tenantId, $id, $data, $isDefault): void {
            if ($isDefault) {
                DB::table('price_lists')->where('tenant_id', $tenantId)->update(['is_default' => false, 'updated_at' => now()]);
            }

            $insert = [
                'id' => $id,
                'tenant_id' => $tenantId,
                'name' => trim($data['name']),
                'is_default' => $isDefault,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('price_lists', 'channel')) {
                $insert['channel'] = $data['channel'] ?? 'all';
            }
            if (Schema::hasColumn('price_lists', 'priority')) {
                $insert['priority'] = (int) ($data['priority'] ?? 10);
            }
            if (Schema::hasColumn('price_lists', 'is_active')) {
                $insert['is_active'] = (bool) ($data['is_active'] ?? true);
            }
            if (Schema::hasColumn('price_lists', 'description')) {
                $insert['description'] = isset($data['description']) ? trim((string) $data['description']) : null;
            }
            DB::table('price_lists')->insert($insert);
        });

        AuditLog::write($tenantId, $request->user()?->id, 'catalog.price_list_created', $id, ['name' => $data['name']]);

        $created = DB::table('price_lists')->where('id', $id)->first();

        return ApiResponse::ok($created, 201);
    }

    /**
     * PUT /api/v1/price-lists/{priceList}
     */
    public function update(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:120'],
            'channel' => ['sometimes', 'string', Rule::in(self::CHANNELS)],
            'priority' => ['sometimes', 'integer', 'min:1', 'max:1000'],
            'is_default' => ['sometimes', 'boolean'],
            'is_active' => ['sometimes', 'boolean'],
            'description' => ['sometimes', 'nullable', 'string', 'max:500'],
        ]);

        DB::transaction(function () use ($tenantId, $priceList, $data): void {
            if (! empty($data['is_default'])) {
                DB::table('price_lists')->where('tenant_id', $tenantId)->update(['is_default' => false, 'updated_at' => now()]);
            }

            $update = ['updated_at' => now()];
            foreach (['name', 'channel', 'priority', 'is_default', 'is_active', 'description'] as $col) {
                if (array_key_exists($col, $data) && Schema::hasColumn('price_lists', $col)) {
                    $update[$col] = is_string($data[$col]) ? trim($data[$col]) : $data[$col];
                }
            }
            DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->update($update);
        });

        $fresh = DB::table('price_lists')->where('id', $priceList)->first();

        return ApiResponse::ok($fresh);
    }

    /**
     * DELETE /api/v1/price-lists/{priceList}
     */
    public function destroy(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }
        if ($row->is_default) {
            return ApiResponse::error('conflict.default_price_list', 'The default price list cannot be deleted.', 422);
        }

        DB::transaction(function () use ($tenantId, $priceList): void {
            if (Schema::hasColumn('customers', 'price_list_id')) {
                DB::table('customers')->where('tenant_id', $tenantId)->where('price_list_id', $priceList)->update(['price_list_id' => null]);
            }
            if (Schema::hasColumn('customer_segments', 'price_list_id')) {
                DB::table('customer_segments')->where('tenant_id', $tenantId)->where('price_list_id', $priceList)->update(['price_list_id' => null]);
            }
            DB::table('store_item_prices')->where('price_list_id', $priceList)->delete();
            DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->delete();
        });

        return ApiResponse::ok(['deleted' => true, 'id' => $priceList]);
    }

    /**
     * GET /api/v1/price-lists/{priceList}/items
     */
    public function items(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $pl = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $pl) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $permissions = app(PermissionResolver::class);
        $assignedStoreIds = $permissions->assignedStoreIdsForRequest($request, $tenantId);

        $query = DB::table('store_item_prices as sip')
            ->join('store_items as si', 'si.id', '=', 'sip.store_item_id')
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at')
            ->where('sip.price_list_id', $priceList)
            ->orderBy('si.sku');

        if (Schema::hasColumn('store_item_prices', 'min_qty')) {
            $query->orderBy('sip.min_qty');
        }
        if ($storeId = trim((string) $request->query('store_id', ''))) {
            if (Str::isUuid($storeId)) {
                if ($denied = $permissions->assertStoreAllowed($request, $storeId, $tenantId)) {
                    return $denied;
                }
                $query->where('si.store_id', $storeId);
            }
        } elseif ($assignedStoreIds !== null) {
            $query->whereIn('si.store_id', $assignedStoreIds);
        }

        $cols = [
            'sip.id',
            'sip.store_item_id',
            'sip.price_list_id',
            'sip.mrp_paise',
            'sip.selling_price_paise',
            'sip.starts_at',
            'sip.ends_at',
            'si.store_id',
            'si.sku',
            'si.name_override as item_name',
        ];
        if (Schema::hasColumn('store_item_prices', 'min_qty')) {
            $cols[] = 'sip.min_qty';
        }

        $rows = $query->get($cols)->map(static fn (object $r): array => [
            'id' => (string) $r->id,
            'store_item_id' => (string) $r->store_item_id,
            'store_id' => (string) $r->store_id,
            'sku' => (string) $r->sku,
            'item_name' => (string) ($r->item_name ?: $r->sku),
            'min_qty' => property_exists($r, 'min_qty') && $r->min_qty !== null ? (float) $r->min_qty : 1.0,
            'mrp_paise' => (int) $r->mrp_paise,
            'selling_price_paise' => (int) $r->selling_price_paise,
            'starts_at' => $r->starts_at,
            'ends_at' => $r->ends_at,
        ])->values()->all();

        return ApiResponse::ok([
            'price_list' => $pl,
            'items' => $rows,
        ]);
    }

    /**
     * POST /api/v1/price-lists/{priceList}/items
     * Supports both inline JSON grid (`items[]`) and bulk CSV upload (`csv_file` or `csv_text`).
     */
    public function upsertItems(Request $request, string $priceList): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $pl = DB::table('price_lists')->where('tenant_id', $tenantId)->where('id', $priceList)->first();
        if (! $pl) {
            return ApiResponse::error('resource.not_found', 'Price list not found.', 404);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'items' => ['nullable', 'array', 'max:500'],
            'items.*.store_item_id' => ['required_with:items', 'uuid'],
            'items.*.min_qty' => ['nullable', 'numeric', 'gt:0'],
            'items.*.selling_price_paise' => ['required_with:items', 'integer', 'min:0'],
            'items.*.mrp_paise' => ['nullable', 'integer', 'min:0'],
            'items.*.starts_at' => ['nullable', 'date'],
            'items.*.ends_at' => ['nullable', 'date'],
            'csv_text' => ['nullable', 'string', 'max:200000'],
            'csv_file' => ['nullable', 'file', 'max:4096'],
        ]);

        $permissions = app(PermissionResolver::class);
        $assignedStoreIds = $permissions->assignedStoreIdsForRequest($request, $tenantId);

        if (! empty($data['store_id'])) {
            if ($denied = $permissions->assertStoreAllowed($request, (string) $data['store_id'], $tenantId)) {
                return $denied;
            }
        }

        $entries = [];
        $errors = [];

        if (! empty($data['items'])) {
            foreach ($data['items'] as $idx => $itemIn) {
                $sellingPaise = (int) $itemIn['selling_price_paise'];
                $mrpPaise = isset($itemIn['mrp_paise']) ? (int) $itemIn['mrp_paise'] : $sellingPaise;
                if ($mrpPaise < $sellingPaise) {
                    $errors[] = ['index' => $idx, 'store_item_id' => (string) $itemIn['store_item_id'], 'error' => 'MRP cannot be lower than selling price.'];

                    continue;
                }
                $entries[] = [
                    'index' => $idx,
                    'store_item_id' => (string) $itemIn['store_item_id'],
                    'min_qty' => isset($itemIn['min_qty']) ? round((float) $itemIn['min_qty'], 3) : 1.0,
                    'selling_price_paise' => $sellingPaise,
                    'mrp_paise' => $mrpPaise,
                    'starts_at' => $itemIn['starts_at'] ?? now()->subMinute(),
                    'ends_at' => $itemIn['ends_at'] ?? null,
                ];
            }
        }

        // Parse optional CSV bulk upload: sku,min_qty,selling_price_rupees,mrp_rupees
        $csvRaw = null;
        if ($request->hasFile('csv_file')) {
            $csvRaw = (string) file_get_contents((string) $request->file('csv_file')->getRealPath());
        } elseif (! empty($data['csv_text'])) {
            $csvRaw = (string) $data['csv_text'];
        }

        $hasCsvValidationErrors = false;
        if ($csvRaw !== null && trim($csvRaw) !== '') {
            $lines = preg_split('/\r\n|\r|\n/', trim($csvRaw)) ?: [];
            if (count($lines) > self::MAX_SYNC_CSV_ROWS + 1) {
                return ApiResponse::error(
                    'validation.too_many_rows',
                    'CSV upload exceeds the maximum synchronous limit of '.self::MAX_SYNC_CSV_ROWS.' rows.',
                    422
                );
            }

            $storeFilter = $data['store_id'] ?? null;
            $skuGroups = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->when($storeFilter, fn ($q) => $q->where('store_id', $storeFilter))
                ->when($storeFilter === null && $assignedStoreIds !== null, fn ($q) => $q->whereIn('store_id', $assignedStoreIds))
                ->get(['id', 'sku', 'store_id'])
                ->groupBy(static fn ($r): string => strtolower((string) $r->sku));

            foreach ($lines as $rowIdx => $lineStr) {
                if (trim($lineStr) === '') {
                    continue;
                }
                $cols = str_getcsv($lineStr);
                $first = strtolower(trim((string) ($cols[0] ?? '')));
                if ($rowIdx === 0 && in_array($first, ['sku', 'item_sku', 'code'], true)) {
                    continue; // header row
                }
                if (count($cols) < 3) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) ($cols[0] ?? '')), 'error' => 'Row must include sku, min_qty, and selling_price_rupees.'];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $matchedGroup = $skuGroups->get($first);
                if (! $matchedGroup || $matchedGroup->isEmpty()) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => 'SKU not found.'];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                if ($storeFilter === null && $matchedGroup->count() > 1) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => 'Ambiguous SKU exists in multiple stores; specify store_id.'];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $matchedItem = $matchedGroup->first();

                // CRIT-24 / CRIT-07: Strictly validate numeric price, MRP, and min_qty strings (NEVER coerce malformed/negative strings to ₹0!)
                $rawMinQty = trim((string) ($cols[1] ?? ''));
                if ($rawMinQty !== '') {
                    if (! is_numeric($rawMinQty) || (float) $rawMinQty <= 0) {
                        $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Invalid min_qty '{$rawMinQty}'; must be a positive number."];
                        $hasCsvValidationErrors = true;

                        continue;
                    }
                    $minQty = round((float) $rawMinQty, 3);
                } else {
                    $minQty = 1.0;
                }

                $rawSelling = trim((string) ($cols[2] ?? ''));
                if ($rawSelling === '' || ! is_numeric($rawSelling)) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Invalid selling price '{$rawSelling}'; must be a valid positive number."];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $sellingFloat = (float) $rawSelling;
                if ($sellingFloat <= 0) {
                    $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Selling price '{$rawSelling}' must be greater than 0."];
                    $hasCsvValidationErrors = true;

                    continue;
                }
                $sellingPaise = (int) round($sellingFloat * 100);

                $rawMrp = isset($cols[3]) ? trim((string) $cols[3]) : '';
                if ($rawMrp !== '') {
                    if (! is_numeric($rawMrp) || (float) $rawMrp <= 0) {
                        $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => "Invalid MRP '{$rawMrp}'; must be a valid positive number."];
                        $hasCsvValidationErrors = true;

                        continue;
                    }
                    $mrpPaise = (int) round(((float) $rawMrp) * 100);
                    if ($mrpPaise < $sellingPaise) {
                        $errors[] = ['row' => $rowIdx + 1, 'sku' => trim((string) $cols[0]), 'error' => 'MRP cannot be lower than selling price.'];
                        $hasCsvValidationErrors = true;

                        continue;
                    }
                } else {
                    $mrpPaise = $sellingPaise;
                }

                $entries[] = [
                    'index' => $rowIdx,
                    'store_item_id' => (string) $matchedItem->id,
                    'min_qty' => $minQty,
                    'selling_price_paise' => $sellingPaise,
                    'mrp_paise' => $mrpPaise,
                    'starts_at' => now()->subMinute(),
                    'ends_at' => null,
                ];
            }
        }

        if ($hasCsvValidationErrors) {
            return ApiResponse::error(
                'validation.invalid_price',
                'Price list CSV contains invalid, non-numeric, or negative price rows.',
                422,
                [
                    'price_list_id' => $priceList,
                    'applied' => 0,
                    'failed' => count($errors),
                    'errors' => $errors,
                ],
            );
        }

        if ($entries === [] && $errors === []) {
            return ApiResponse::error('validation.failed', 'Provide items[] or csv_text/csv_file to update price list items.', 422);
        }
        if ($entries === [] && $errors !== []) {
            return ApiResponse::error(
                'validation.failed',
                'No valid price list items could be applied.',
                422,
                [
                    'price_list_id' => $priceList,
                    'applied' => 0,
                    'failed' => count($errors),
                    'errors' => $errors,
                ],
            );
        }

        $hasMinQty = Schema::hasColumn('store_item_prices', 'min_qty');
        $applied = 0;

        DB::transaction(function () use ($tenantId, $priceList, $entries, $hasMinQty, $assignedStoreIds, &$applied, &$errors): void {
            $validItemIds = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('store_id', $assignedStoreIds))
                ->whereIn('id', array_values(array_unique(array_column($entries, 'store_item_id'))))
                ->pluck('id')
                ->map(static fn ($id): string => (string) $id)
                ->all();
            $validSet = array_flip($validItemIds);

            foreach ($entries as $entry) {
                if (! isset($validSet[$entry['store_item_id']])) {
                    $errors[] = ['store_item_id' => $entry['store_item_id'], 'error' => 'Store item not found in workspace.'];

                    continue;
                }

                $del = DB::table('store_item_prices')
                    ->where('store_item_id', $entry['store_item_id'])
                    ->where('price_list_id', $priceList);
                if ($hasMinQty) {
                    $del->where('min_qty', $entry['min_qty']);
                }
                $del->delete();

                $insert = [
                    'id' => (string) Str::uuid7(),
                    'store_item_id' => $entry['store_item_id'],
                    'price_list_id' => $priceList,
                    'mrp_paise' => max($entry['selling_price_paise'], $entry['mrp_paise']),
                    'selling_price_paise' => $entry['selling_price_paise'],
                    'starts_at' => $entry['starts_at'],
                    'ends_at' => $entry['ends_at'],
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if ($hasMinQty) {
                    $insert['min_qty'] = $entry['min_qty'];
                }
                DB::table('store_item_prices')->insert($insert);
                $applied++;
            }
        });

        return ApiResponse::ok([
            'price_list_id' => $priceList,
            'applied' => $applied,
            'failed' => count($errors),
            'errors' => $errors,
        ]);
    }

    private function tenantId(Request $request): string
    {
        if ($request->hasSession()) {
            $sid = (string) ($request->session()->get('tenant_id') ?? '');
            if ($sid !== '') {
                return $sid;
            }
        }

        return (string) ($request->attributes->get('token_tenant_id') ?? '');
    }
}
