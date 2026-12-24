<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Jobs\CommitOpeningStockImportJob;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Tenancy\Models\Store;
use App\Services\BatchManagementService;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SimpleXlsx;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

/**
 * W4.1 (D3): Stocky-style Opening Stock Excel Import with dry-run preview,
 * row-level error reports, policy control (all_or_nothing | skip_invalid per Q3),
 * duplicate/already-opened detection, import history, and compensating-ledger reversal.
 */
class OpeningStockImportController extends Controller
{
    public const MAX_SYNC_ROWS = 500;

    public const CHUNK_SIZE = 200;

    public function __construct(
        private readonly OpeningStockService $openingService,
        private readonly PostStock $stock,
        private readonly BatchManagementService $batches,
        private readonly PermissionResolver $permissions,
    ) {}

    /**
     * List opening stock import history & available warehouses/stores for the tenant.
     */
    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $assignedStoreIds = $this->permissions->assignedStoreIdsForRequest($request, $tenantId);

        $locationsQuery = Store::query()
            ->where('tenant_id', $tenantId)
            ->where('status', 'active');
        if ($assignedStoreIds !== null) {
            $locationsQuery->whereIn('id', $assignedStoreIds);
        }

        $locations = $locationsQuery
            ->orderByRaw("CASE WHEN location_role = 'warehouse' THEN 0 ELSE 1 END")
            ->orderByDesc('is_default')
            ->orderBy('name')
            ->get(['id', 'name', 'code', 'location_role', 'warehouse_type', 'is_default']);

        $importsQuery = DB::table('opening_stock_imports as osi')
            ->leftJoin('stores as st', 'st.id', '=', 'osi.store_id')
            ->leftJoin('users as u', 'u.id', '=', 'osi.created_by')
            ->where('osi.tenant_id', $tenantId);
        if ($assignedStoreIds !== null) {
            $importsQuery->whereIn('osi.store_id', $assignedStoreIds);
        }

        $imports = $importsQuery
            ->orderByDesc('osi.created_at')
            ->limit(50)
            ->get([
                'osi.*',
                'st.name as store_name',
                'st.code as store_code',
                'st.location_role',
                'u.name as actor_name',
            ]);

        $batchEnabledQuery = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('enable_batch_tracking', true);
        if ($assignedStoreIds !== null) {
            $batchEnabledQuery->whereIn('store_id', $assignedStoreIds);
        }
        $batchEnabled = $batchEnabledQuery->exists();

        return ApiResponse::ok([
            'locations' => $locations,
            'imports' => $imports,
            'batch_tracking_enabled' => $batchEnabled,
        ]);
    }

    /**
     * Dynamically generate an .xlsx (or .csv) example sheet from the tenant's real products & settings.
     */
    public function example(Request $request): Response
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $type = $request->query('type', 'single') === 'variant' ? 'variant' : 'single';
        $format = strtolower((string) $request->query('format', 'xlsx')) === 'csv' ? 'csv' : 'xlsx';

        $batchEnabled = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('enable_batch_tracking', true)
            ->exists();

        $codeCol = $type === 'variant' ? 'variant_code' : 'product_code';
        $headers = [$codeCol, 'qty', 'unit_cost', 'batch_number', 'manufacturing_date', 'expiry_date', 'bin_code'];

        // Pull up to 3 real tenant SKUs as realistic examples
        $assignedStoreIds = $this->permissions->assignedStoreIdsForRequest($request, $tenantId);
        $sampleItems = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('store_id', $assignedStoreIds))
            ->whereNull('deleted_at')
            ->orderBy('sku')
            ->limit(3)
            ->get(['sku', 'cost_paise']);

        $rows = [];
        if ($sampleItems->isNotEmpty()) {
            foreach ($sampleItems as $idx => $it) {
                $rows[] = [
                    (string) $it->sku,
                    10 * ($idx + 1),
                    round(((int) ($it->cost_paise ?? 0)) / 100, 2),
                    'BATCH-'.now()->format('Ymd').'-'.($idx + 1),
                    now()->toDateString(),
                    now()->addMonths(6)->toDateString(),
                    'A-01-R1',
                ];
            }
        } else {
            $sampleCodes = $type === 'variant' ? ['SHIRT-RED-M', 'SHIRT-BLU-L'] : ['SKU-1001', 'SKU-1002'];
            foreach ($sampleCodes as $idx => $code) {
                $rows[] = [
                    $code,
                    25 * ($idx + 1),
                    150.00,
                    'BATCH-'.now()->format('Ymd').'-'.($idx + 1),
                    now()->toDateString(),
                    now()->addMonths(6)->toDateString(),
                    'A-01-R1',
                ];
            }
        }

        $filename = "opening-stock-{$type}-example.{$format}";
        if ($format === 'csv') {
            $sanitizeCsv = static function ($v): string {
                $s = (string) $v;
                if ($s !== '' && in_array($s[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
                    $s = "'".$s;
                }
                if (str_contains($s, ',') || str_contains($s, '"') || str_contains($s, "\n")) {
                    return '"'.str_replace('"', '""', $s).'"';
                }

                return $s;
            };
            $lines = [implode(',', $headers)];
            foreach ($rows as $r) {
                $lines[] = implode(',', array_map($sanitizeCsv, $r));
            }

            return response(implode("\n", $lines)."\n", 200, [
                'Content-Type' => 'text/csv; charset=UTF-8',
                'Content-Disposition' => "attachment; filename=\"{$filename}\"",
            ]);
        }

        $xlsxBytes = SimpleXlsx::buildXlsx(
            $type === 'variant' ? 'Variant Opening Stock' : 'Single Opening Stock',
            $headers,
            $rows
        );

        return response($xlsxBytes, 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
        ]);
    }

    /**
     * Dry-run preview & validation of an uploaded XLSX/XLS/CSV opening stock workbook.
     */
    public function preview(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');

        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
            'import_type' => ['required', 'in:single,variant'],
            'policy' => ['sometimes', 'in:all_or_nothing,skip_invalid'],
            'allow_override_existing' => ['sometimes', 'boolean'],
            'file' => ['required', 'file', 'max:20480'],
        ]);

        $targetStore = Store::query()
            ->where('tenant_id', $tenantId)
            ->where('status', 'active')
            ->find($data['store_id']);

        if (! $targetStore) {
            return ApiResponse::error('resource.not_found', 'Target warehouse or store location not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) $targetStore->id, $tenantId)) {
            return $denied;
        }

        $policy = (string) ($data['policy'] ?? 'all_or_nothing');
        $allowOverride = false;
        if (! empty($data['allow_override_existing'])) {
            $role = $this->permissions->roleForUser((string) $request->user()->id, $tenantId);
            if (! in_array($role, ['owner', 'platform'], true)) {
                return ApiResponse::error('permission.denied', 'Only the Store Owner can override existing opening stock.', 403);
            }
            $allowOverride = true;
        }

        $file = $request->file('file');
        $ext = strtolower((string) $file->getClientOriginalExtension());
        if (! in_array($ext, ['xlsx', 'xls', 'csv', 'txt'], true)) {
            return ApiResponse::error('validation.failed', 'Upload an Excel (.xlsx / .xls) or CSV file up to 20 MB.', 422);
        }

        try {
            $parsed = SimpleXlsx::parseFile($file->getRealPath(), $ext);
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $rawRows = $parsed['rows'];
        if ($rawRows === []) {
            return ApiResponse::error('validation.failed', 'The uploaded file contains no data rows.', 422);
        }
        if (count($rawRows) > 10000) {
            return ApiResponse::error('validation.failed', 'Maximum 10,000 rows per import file.', 422);
        }

        $importType = (string) $data['import_type'];
        $codeColumn = $importType === 'variant' ? 'variant_code' : 'product_code';

        // Preload tenant SKUs (prefer items already in targetStore, fallback to any tenant item so we can provision)
        $itemCols = ['id', 'store_id', 'sku', 'name_override', 'cost_paise', 'details', 'enable_batch_tracking'];
        if (Schema::hasColumn('store_items', 'shelf_life_value')) {
            $itemCols[] = 'shelf_life_value';
            $itemCols[] = 'shelf_life_unit';
        }
        $allItems = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get($itemCols);
        $hasRowMfgCol = Schema::hasColumn('opening_stock_import_rows', 'manufacturing_date');

        $itemsBySku = [];
        foreach ($allItems as $it) {
            $skuKey = strtolower(trim((string) $it->sku));
            if (! isset($itemsBySku[$skuKey]) || (string) $it->store_id === (string) $targetStore->id) {
                $itemsBySku[$skuKey] = $it;
            }
        }

        // Preload net opening stock already posted at targetStore (sum of opening + opening_reversal)
        $existingOpeningBySku = DB::table('stock_ledger_entries as sle')
            ->join('store_items as si', 'si.id', '=', 'sle.store_item_id')
            ->where('sle.tenant_id', $tenantId)
            ->where('sle.store_id', $targetStore->id)
            ->whereIn('sle.reason', ['opening', 'opening_stock', 'opening_reversal'])
            ->groupBy('si.sku')
            ->selectRaw('LOWER(si.sku) as sku_lower, COALESCE(SUM(sle.qty_delta), 0) as net_opening')
            ->pluck('net_opening', 'sku_lower')
            ->all();

        // Preload SKUs that already have live non-opening ledger transactions (sales, GRNs, transfers, etc.)
        $liveTxnSkus = DB::table('stock_ledger_entries as sle')
            ->join('store_items as si', 'si.id', '=', 'sle.store_item_id')
            ->where('sle.tenant_id', $tenantId)
            ->where('sle.store_id', $targetStore->id)
            ->whereNotIn('sle.reason', ['opening', 'opening_stock', 'opening_reversal'])
            ->distinct()
            ->pluck(DB::raw('LOWER(si.sku)'))
            ->flip()
            ->all();

        $importId = (string) Str::uuid7();
        $fileHash = hash_file('sha256', $file->getRealPath()) ?: null;

        $seenCodes = [];
        $validCount = 0;
        $failedCount = 0;
        $totalQty = 0.0;
        $totalValuePaise = 0;
        $rowRecords = [];

        foreach ($rawRows as $index => $row) {
            $rowNumber = $index + 2; // Excel row 1 is headers
            $code = trim((string) (
                $row[$codeColumn]
                ?? ($importType === 'variant' ? ($row['sku'] ?? $row['product_code'] ?? '') : ($row['sku'] ?? $row['code'] ?? ''))
            ));
            $codeLower = strtolower($code);
            $qtyRaw = trim((string) ($row['qty'] ?? $row['quantity'] ?? ''));
            $unitCostRaw = trim((string) ($row['unit_cost'] ?? $row['cost'] ?? $row['cost_price'] ?? ''));
            $batchNumber = trim((string) ($row['batch_number'] ?? $row['batch_no'] ?? '')) ?: null;
            $mfgDate = trim((string) ($row['manufacturing_date'] ?? $row['mfg_date'] ?? $row['mfg'] ?? '')) ?: null;
            $expiryDate = trim((string) ($row['expiry_date'] ?? $row['expires_on'] ?? '')) ?: null;
            $binCode = trim((string) ($row['bin_code'] ?? $row['bin'] ?? $row['location'] ?? '')) ?: null;

            $errorCode = null;
            $errorMsg = null;
            $matchedItem = $codeLower !== '' ? ($itemsBySku[$codeLower] ?? null) : null;
            $qty = is_numeric($qtyRaw) ? (float) $qtyRaw : 0.0;
            $unitCostPaise = null;

            if ($code === '') {
                $errorCode = 'missing_code';
                $errorMsg = "Column '{$codeColumn}' is required.";
            } elseif (isset($seenCodes[$codeLower])) {
                $errorCode = 'duplicate_in_file';
                $errorMsg = "Duplicate code '{$code}' (already appeared on row {$seenCodes[$codeLower]}).";
            } elseif ($qtyRaw === '' || ! is_numeric($qtyRaw) || $qty <= 0) {
                $errorCode = 'invalid_qty';
                $errorMsg = "Quantity '{$qtyRaw}' must be a positive number greater than 0.";
            } elseif (! $matchedItem) {
                $errorCode = 'unknown_product_code';
                $errorMsg = "No existing product matches code '{$code}'. Codes must match products already in the system.";
            } elseif (! $allowOverride && (float) ($existingOpeningBySku[$codeLower] ?? 0) > 0.0001) {
                $errorCode = 'already_has_opening_stock';
                $errorMsg = "Product '{$code}' already has opening stock at {$targetStore->name}. Use Stock Adjustment or Owner override.";
            } elseif (! $allowOverride && isset($liveTxnSkus[$codeLower])) {
                $errorCode = 'has_live_transactions';
                $errorMsg = "Product '{$code}' already has live sales/GRN transactions at {$targetStore->name}. Use Stock Adjustment or Owner override.";
            } elseif ($unitCostRaw !== '' && (! is_numeric($unitCostRaw) || (float) $unitCostRaw < 0)) {
                $errorCode = 'invalid_unit_cost';
                $errorMsg = "Unit cost '{$unitCostRaw}' must be a non-negative number.";
            } elseif ($mfgDate !== null && ! preg_match('/^\d{4}-\d{2}-\d{2}$/', $mfgDate)) {
                $errorCode = 'invalid_manufacturing_date';
                $errorMsg = "Manufacturing date '{$mfgDate}' must use YYYY-MM-DD format.";
            } elseif ($expiryDate !== null && ! preg_match('/^\d{4}-\d{2}-\d{2}$/', $expiryDate)) {
                $errorCode = 'invalid_expiry_date';
                $errorMsg = "Expiry date '{$expiryDate}' must use YYYY-MM-DD format.";
            }

            if ($codeLower !== '' && ! isset($seenCodes[$codeLower])) {
                $seenCodes[$codeLower] = $rowNumber;
            }

            if ($errorCode === null) {
                if ($expiryDate === null && $mfgDate !== null && $matchedItem) {
                    $expiryDate = BatchManagementService::computeExpiryDate(
                        $mfgDate,
                        $matchedItem->shelf_life_value ?? null,
                        $matchedItem->shelf_life_unit ?? null,
                    );
                }
                if ($batchNumber === null && ($expiryDate !== null || $mfgDate !== null)) {
                    $batchNumber = BatchManagementService::generateBatchNumber($mfgDate);
                }
                $unitCostPaise = $unitCostRaw !== ''
                    ? (int) round((float) $unitCostRaw * 100)
                    : ((int) ($matchedItem->cost_paise ?? 0) ?: null);
                $validCount++;
                $totalQty += $qty;
                $totalValuePaise += (int) round($qty * ($unitCostPaise ?? 0));
            } else {
                $failedCount++;
            }

            $record = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'import_id' => $importId,
                'row_number' => $rowNumber,
                'product_code' => $importType === 'single' ? ($code ?: null) : null,
                'variant_code' => $importType === 'variant' ? ($code ?: null) : null,
                'store_item_id' => $matchedItem?->id,
                'qty' => max(0, $qty),
                'unit_cost_paise' => $unitCostPaise,
                'batch_number' => $batchNumber,
                'expiry_date' => ($errorCode === 'invalid_expiry_date') ? null : $expiryDate,
                'bin_code' => $binCode,
                'status' => $errorCode === null ? 'valid' : 'invalid',
                'error_code' => $errorCode,
                'error_message' => $errorMsg,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if ($hasRowMfgCol) {
                $record['manufacturing_date'] = ($errorCode === 'invalid_manufacturing_date') ? null : $mfgDate;
            }
            $rowRecords[] = $record;
        }

        DB::transaction(function () use (
            $importId, $tenantId, $targetStore, $request, $importType, $policy, $file, $fileHash,
            $rawRows, $validCount, $failedCount, $totalQty, $totalValuePaise, $allowOverride, $rowRecords
        ): void {
            DB::table('opening_stock_imports')->insert([
                'id' => $importId,
                'tenant_id' => $tenantId,
                'store_id' => $targetStore->id,
                'created_by' => (string) $request->user()->id,
                'import_type' => $importType,
                'policy' => $policy,
                'filename' => (string) $file->getClientOriginalName(),
                'file_hash' => $fileHash,
                'status' => 'preview',
                'total_rows' => count($rawRows),
                'valid_rows' => $validCount,
                'imported_rows' => 0,
                'failed_rows' => $failedCount,
                'total_qty' => $totalQty,
                'total_value_paise' => $totalValuePaise,
                'summary_json' => json_encode([
                    'store_name' => $targetStore->name,
                    'allow_override_existing' => $allowOverride,
                ]),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            foreach (array_chunk($rowRecords, self::CHUNK_SIZE) as $chunk) {
                DB::table('opening_stock_import_rows')->insert($chunk);
            }
        });

        $canCommit = $validCount > 0 && ($policy === 'skip_invalid' || $failedCount === 0);

        return ApiResponse::ok([
            'import_id' => $importId,
            'status' => 'preview',
            'store_id' => (string) $targetStore->id,
            'store_name' => (string) $targetStore->name,
            'import_type' => $importType,
            'policy' => $policy,
            'filename' => (string) $file->getClientOriginalName(),
            'total_rows' => count($rawRows),
            'valid_rows' => $validCount,
            'failed_rows' => $failedCount,
            'total_qty' => round($totalQty, 3),
            'total_value_paise' => $totalValuePaise,
            'can_commit' => $canCommit,
            'rows' => array_slice($rowRecords, 0, 200),
        ], 201);
    }

    /**
     * Commit a previewed opening stock import atomically to the stock ledger.
     */
    public function commit(Request $request, string $importId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $actorId = (string) $request->user()->id;

        $import = DB::table('opening_stock_imports')
            ->where('id', $importId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $import) {
            return ApiResponse::error('resource.not_found', 'Opening stock import session not found.', 404);
        }
        if ($import->status === 'completed') {
            return ApiResponse::ok([
                'import_id' => $importId,
                'status' => 'completed',
                'imported_rows' => (int) $import->imported_rows,
                'already_committed' => true,
            ]);
        }
        if (in_array($import->status, ['queued', 'processing'], true)) {
            $totalRows = (int) $import->total_rows;
            $validRows = (int) $import->valid_rows;

            return ApiResponse::ok([
                'import_id' => $importId,
                'batch_id' => $importId,
                'status' => (string) $import->status,
                'queued' => true,
                'total_rows' => $totalRows,
                'valid_rows' => $validRows,
                'message' => "Opening stock import is queued for background processing ({$validRows} of {$totalRows} row(s)).",
            ], 202);
        }
        if ($import->status !== 'preview') {
            return ApiResponse::error('conflict.invalid_state', "Import in status '{$import->status}' cannot be committed.", 409);
        }

        $policy = (string) ($request->input('policy') ?: $import->policy);
        if ($policy === 'all_or_nothing' && (int) $import->failed_rows > 0) {
            return ApiResponse::error(
                'validation.failed',
                "Cannot commit under All-or-Nothing policy: {$import->failed_rows} invalid row(s) found. Fix the sheet or switch to Skip Invalid.",
                422
            );
        }

        $targetStore = Store::query()->where('tenant_id', $tenantId)->find($import->store_id);
        if (! $targetStore) {
            return ApiResponse::error('resource.not_found', 'Target warehouse/store no longer exists.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) $targetStore->id, $tenantId)) {
            return $denied;
        }

        $summaryMeta = is_string($import->summary_json) ? (json_decode($import->summary_json, true) ?: []) : [];
        $allowOverride = ! empty($summaryMeta['allow_override_existing']);

        // PERF-05: Queue large imports (>500 rows) asynchronously so PHP-FPM workers never time out,
        // while preserving synchronous responses for normal/test payloads (<=500 rows).
        if ((int) $import->valid_rows > self::MAX_SYNC_ROWS && ! $request->boolean('force_sync')) {
            DB::table('opening_stock_imports')
                ->where('id', $importId)
                ->where('tenant_id', $tenantId)
                ->where('status', 'preview')
                ->update([
                    'policy' => $policy,
                    'status' => 'queued',
                    'updated_at' => now(),
                ]);

            CommitOpeningStockImportJob::dispatch($importId, $tenantId, $actorId, $policy, $allowOverride);

            $totalRows = (int) $import->total_rows;
            $validRows = (int) $import->valid_rows;

            return ApiResponse::ok([
                'import_id' => $importId,
                'batch_id' => $importId,
                'status' => 'queued',
                'queued' => true,
                'total_rows' => $totalRows,
                'valid_rows' => $validRows,
                'message' => "Opening stock import queued for background processing ({$validRows} of {$totalRows} row(s)).",
            ], 202);
        }

        try {
            $result = $this->executeCommit($importId, $tenantId, $actorId, $policy, $allowOverride);
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            throw $e;
        }

        return ApiResponse::ok($result);
    }

    /**
     * Execute opening stock import commit in 200-row chunks with batched item lookups.
     * Shared by synchronous HTTP commits (<=500 rows) and async CommitOpeningStockImportJob (>500 rows).
     *
     * @return array{import_id: string, status: string, imported_rows: int, total_qty: float}
     */
    public function executeCommit(
        string $importId,
        string $tenantId,
        string $actorId,
        string $policy,
        bool $allowOverride = false,
    ): array {
        $import = DB::table('opening_stock_imports')
            ->where('id', $importId)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $import) {
            throw new RuntimeException('Opening stock import session not found.');
        }

        $targetStore = Store::query()->where('tenant_id', $tenantId)->find($import->store_id);
        if (! $targetStore) {
            throw new RuntimeException('Target warehouse/store no longer exists.');
        }

        $importedCount = 0;
        $importedQty = 0.0;

        DB::transaction(function () use ($import, $targetStore, $tenantId, $actorId, $policy, $allowOverride, &$importedCount, &$importedQty): void {
            $locked = DB::table('opening_stock_imports')->where('id', $import->id)->lockForUpdate()->first();
            if (! $locked || ! in_array($locked->status, ['preview', 'queued'], true)) {
                return;
            }

            DB::table('opening_stock_imports')->where('id', $import->id)->update([
                'status' => 'processing',
                'updated_at' => now(),
            ]);

            DB::table('opening_stock_import_rows')
                ->where('import_id', $import->id)
                ->orderBy('row_number')
                ->chunk(self::CHUNK_SIZE, function ($chunk) use ($import, $targetStore, $tenantId, $actorId, $policy, $allowOverride, &$importedCount, &$importedQty): void {
                    $itemIds = $chunk->pluck('store_item_id')->filter()->unique()->values()->all();
                    $sourceItems = $itemIds === []
                        ? collect()
                        : StoreItem::query()
                            ->where('tenant_id', $tenantId)
                            ->whereIn('id', $itemIds)
                            ->get()
                            ->keyBy('id');

                    foreach ($chunk as $row) {
                        if ($row->status !== 'valid' || ! $row->store_item_id) {
                            DB::table('opening_stock_import_rows')
                                ->where('id', $row->id)
                                ->update(['status' => 'skipped', 'updated_at' => now()]);

                            continue;
                        }

                        $sourceItem = $sourceItems->get($row->store_item_id);
                        if (! $sourceItem) {
                            continue;
                        }

                        $targetItem = $this->openingService->resolveOrProvisionItem($targetStore, $sourceItem);

                        // Re-check duplicate opening stock and live non-opening ledger rows inside the commit transaction (INV-08)
                        if (! $allowOverride) {
                            $existingOpening = (float) DB::table('stock_ledger_entries')
                                ->where('tenant_id', $tenantId)
                                ->where('store_id', $targetStore->id)
                                ->where('store_item_id', $targetItem->id)
                                ->whereIn('reason', ['opening', 'opening_stock', 'opening_reversal'])
                                ->sum('qty_delta');
                            if ($existingOpening > 0.0001) {
                                if ($policy === 'skip_invalid') {
                                    DB::table('opening_stock_import_rows')->where('id', $row->id)->update([
                                        'status' => 'skipped',
                                        'error_code' => 'already_has_opening_stock',
                                        'error_message' => "Product '{$targetItem->sku}' already has opening stock at {$targetStore->name}.",
                                        'updated_at' => now(),
                                    ]);

                                    continue;
                                }
                                throw new RuntimeException("conflict.duplicate_opening:Product '{$targetItem->sku}' already has opening stock at {$targetStore->name}.");
                            }

                            $hasLiveTxn = DB::table('stock_ledger_entries')
                                ->where('tenant_id', $tenantId)
                                ->where('store_id', $targetStore->id)
                                ->where('store_item_id', $targetItem->id)
                                ->whereNotIn('reason', ['opening', 'opening_stock', 'opening_reversal'])
                                ->exists();
                            if ($hasLiveTxn) {
                                if ($policy === 'skip_invalid') {
                                    DB::table('opening_stock_import_rows')->where('id', $row->id)->update([
                                        'status' => 'skipped',
                                        'error_code' => 'has_live_transactions',
                                        'error_message' => "Product '{$targetItem->sku}' already has live sales/GRN transactions.",
                                        'updated_at' => now(),
                                    ]);

                                    continue;
                                }
                                throw new RuntimeException("conflict.live_transactions:Product '{$targetItem->sku}' already has live sales/GRN transactions.");
                            }
                        }

                        $qty = (float) $row->qty;
                        $costPaise = $row->unit_cost_paise !== null
                            ? (int) $row->unit_cost_paise
                            : ((int) ($targetItem->cost_paise ?? 0) ?: null);
                        $binCode = trim((string) ($row->bin_code ?? '')) ?: null;

                        $this->stock->post(
                            $targetItem,
                            $qty,
                            'opening',
                            $costPaise,
                            false,
                            'opening_stock_import',
                            $import->id,
                            $actorId,
                            $targetStore->location_role === 'warehouse' ? (string) $targetStore->id : null,
                            null,
                            $binCode !== null ? "Bin: {$binCode}" : null,
                        );

                        $ledgerId = DB::table('stock_ledger_entries')
                            ->where('tenant_id', $tenantId)
                            ->where('store_item_id', $targetItem->id)
                            ->where('reference_type', 'opening_stock_import')
                            ->where('reference_id', $import->id)
                            ->orderByDesc('created_at')
                            ->value('id');

                        $createdBatchId = null;
                        $rowMfgDate = property_exists($row, 'manufacturing_date') && ! empty($row->manufacturing_date)
                            ? (string) $row->manufacturing_date
                            : null;
                        $rowExpiryDate = ! empty($row->expiry_date) ? (string) $row->expiry_date : null;
                        if ($rowExpiryDate === null && $rowMfgDate !== null) {
                            $rowExpiryDate = BatchManagementService::computeExpiryDate(
                                $rowMfgDate,
                                $targetItem->shelf_life_value ?? null,
                                $targetItem->shelf_life_unit ?? null,
                            );
                        }
                        if (
                            Schema::hasTable('stock_batches')
                            && (! empty($row->batch_number) || $rowExpiryDate !== null || $rowMfgDate !== null || $targetItem->enable_batch_tracking)
                        ) {
                            $resolvedBatchNum = ! empty($row->batch_number)
                                ? trim((string) $row->batch_number)
                                : BatchManagementService::generateBatchNumber($rowMfgDate);
                            $createdBatchId = BatchManagementService::upsertBatch(
                                tenantId: $tenantId,
                                storeItemId: (string) $targetItem->id,
                                batchNumber: $resolvedBatchNum,
                                qty: $qty,
                                manufacturingDate: $rowMfgDate,
                                expiryDate: $rowExpiryDate,
                                costPaise: $costPaise ?? 0,
                            );
                        }

                        if ($binCode !== null) {
                            $this->openingService->attachBinBalance(
                                $tenantId,
                                (string) $targetStore->id,
                                (string) $targetItem->id,
                                $binCode,
                                $qty,
                                $createdBatchId,
                            );
                        }

                        DB::table('opening_stock_import_rows')->where('id', $row->id)->update([
                            'store_item_id' => $targetItem->id,
                            'status' => 'imported',
                            'ledger_entry_id' => $ledgerId ? (string) $ledgerId : null,
                            'updated_at' => now(),
                        ]);

                        $importedCount++;
                        $importedQty += $qty;
                    }
                });

            DB::table('opening_stock_imports')->where('id', $import->id)->update([
                'policy' => $policy,
                'status' => 'completed',
                'imported_rows' => $importedCount,
                'total_qty' => $importedQty,
                'committed_at' => now(),
                'updated_at' => now(),
            ]);
        });

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $actorId,
            module: 'inventory',
            action: 'opening_stock_import.committed',
            entityType: 'opening_stock_import',
            entityId: $importId,
            entityLabel: (string) $import->filename,
            after: [
                'store_id' => (string) $targetStore->id,
                'store_name' => (string) $targetStore->name,
                'imported_rows' => $importedCount,
                'total_qty' => round($importedQty, 3),
            ],
        );

        return [
            'import_id' => $importId,
            'status' => 'completed',
            'imported_rows' => $importedCount,
            'total_qty' => round($importedQty, 3),
        ];
    }

    public function show(Request $request, string $importId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $import = DB::table('opening_stock_imports')
            ->where('id', $importId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $import) {
            return ApiResponse::error('resource.not_found', 'Opening stock import not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) $import->store_id, $tenantId)) {
            return $denied;
        }

        $rows = DB::table('opening_stock_import_rows')
            ->where('import_id', $importId)
            ->orderBy('row_number')
            ->limit(500)
            ->get();

        return ApiResponse::ok([
            'import' => $import,
            'rows' => $rows,
        ]);
    }

    /**
     * Download an Excel (.xlsx) error report for all invalid rows of an import session.
     */
    public function errorReport(Request $request, string $importId): Response|JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $import = DB::table('opening_stock_imports')
            ->where('id', $importId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $import) {
            return ApiResponse::error('resource.not_found', 'Opening stock import not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) $import->store_id, $tenantId)) {
            return $denied;
        }

        $badRows = DB::table('opening_stock_import_rows')
            ->where('import_id', $importId)
            ->whereIn('status', ['invalid', 'skipped'])
            ->whereNotNull('error_code')
            ->orderBy('row_number')
            ->get();

        $headers = ['row_number', 'code', 'qty', 'error_code', 'error_message'];
        $rows = [];
        foreach ($badRows as $r) {
            $rows[] = [
                (int) $r->row_number,
                (string) ($r->product_code ?: $r->variant_code ?: ''),
                (float) $r->qty,
                (string) ($r->error_code ?? ''),
                (string) ($r->error_message ?? ''),
            ];
        }

        $bytes = SimpleXlsx::buildXlsx('Import Errors', $headers, $rows);

        return response($bytes, 200, [
            'Content-Type' => 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'Content-Disposition' => "attachment; filename=\"opening-stock-errors-{$importId}.xlsx\"",
        ]);
    }

    /**
     * Reverse a committed opening stock import by posting immutable compensating `-qty`
     * `opening_reversal` ledger entries (NEVER mutates or deletes stock_ledger_entries).
     */
    public function reverse(Request $request, string $importId): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $actorId = (string) $request->user()->id;

        $data = $request->validate([
            'reason' => ['required', 'string', 'min:3', 'max:300'],
        ]);

        $import = DB::table('opening_stock_imports')
            ->where('id', $importId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $import) {
            return ApiResponse::error('resource.not_found', 'Opening stock import not found.', 404);
        }
        if ($denied = $this->permissions->assertStoreAllowed($request, (string) $import->store_id, $tenantId)) {
            return $denied;
        }
        if ($import->status === 'reversed') {
            return ApiResponse::error('conflict.already_reversed', 'This opening stock import has already been reversed.', 409);
        }
        if ($import->status !== 'completed') {
            return ApiResponse::error('conflict.invalid_state', 'Only completed imports can be reversed.', 409);
        }

        $targetStore = Store::query()->where('tenant_id', $tenantId)->find($import->store_id);
        $reversedCount = 0;

        try {
            DB::transaction(function () use ($import, $targetStore, $tenantId, $actorId, $data, &$reversedCount): void {
                $locked = DB::table('opening_stock_imports')->where('id', $import->id)->lockForUpdate()->first();
                if (! $locked || $locked->status !== 'completed') {
                    return;
                }

                $rows = DB::table('opening_stock_import_rows')
                    ->where('import_id', $import->id)
                    ->where('status', 'imported')
                    ->orderBy('row_number')
                    ->get();

                foreach ($rows as $row) {
                    $item = $row->store_item_id
                        ? StoreItem::query()->where('tenant_id', $tenantId)->find($row->store_item_id)
                        : null;
                    if (! $item) {
                        continue;
                    }

                    $qty = (float) $row->qty;
                    if ($qty <= 0) {
                        continue;
                    }

                    // Ensure on_hand - qty >= reserved (never drive below 0 or reserved orders) (INV-08)
                    $bal = DB::table('stock_balances')
                        ->where('store_item_id', $item->id)
                        ->where('store_id', $item->store_id)
                        ->lockForUpdate()
                        ->first();
                    $onHand = $bal ? (float) $bal->on_hand : 0.0;
                    $reserved = $bal ? (float) $bal->reserved : 0.0;
                    if (($onHand - $qty) < ($reserved - 0.0001) || ($onHand - $qty) < -0.0001) {
                        throw new RuntimeException("conflict.insufficient_stock_for_reversal:Cannot reverse opening stock for SKU '{$item->sku}': remaining available stock is below {$qty} (on_hand={$onHand}, reserved={$reserved}).");
                    }

                    $binCode = trim((string) ($row->bin_code ?? '')) ?: null;

                    $this->stock->post(
                        $item,
                        -1 * $qty,
                        'opening_reversal',
                        $row->unit_cost_paise !== null ? (int) $row->unit_cost_paise : null,
                        false,
                        'opening_stock_import_reversal',
                        $import->id,
                        $actorId,
                        ($targetStore && $targetStore->location_role === 'warehouse') ? (string) $targetStore->id : null,
                        null,
                        $binCode !== null ? "Bin: {$binCode}" : null,
                    );

                    if ($binCode !== null) {
                        $this->openingService->detachBinBalance(
                            $tenantId,
                            (string) $item->store_id,
                            (string) $item->id,
                            $binCode,
                            $qty,
                        );
                    }

                    // Reverse stock_batches created by this import row (INV-08)
                    if (! empty($row->batch_number)) {
                        $batch = DB::table('stock_batches')
                            ->where('tenant_id', $tenantId)
                            ->where('store_item_id', $item->id)
                            ->where('batch_number', (string) $row->batch_number)
                            ->orderByDesc('created_at')
                            ->lockForUpdate()
                            ->first();
                        if ($batch) {
                            $newRem = max(0.0, (float) $batch->qty_remaining - $qty);
                            DB::table('stock_batches')->where('id', $batch->id)->update([
                                'qty_remaining' => $newRem,
                                'status' => $newRem <= 0.0001 ? 'depleted' : $batch->status,
                                'updated_at' => now(),
                            ]);
                        }
                    }

                    $revLedgerId = DB::table('stock_ledger_entries')
                        ->where('tenant_id', $tenantId)
                        ->where('store_item_id', $item->id)
                        ->where('reference_type', 'opening_stock_import_reversal')
                        ->where('reference_id', $import->id)
                        ->orderByDesc('created_at')
                        ->value('id');

                    DB::table('opening_stock_import_rows')->where('id', $row->id)->update([
                        'status' => 'reversed',
                        'reversal_ledger_entry_id' => $revLedgerId ? (string) $revLedgerId : null,
                        'updated_at' => now(),
                    ]);

                    $reversedCount++;
                }

                DB::table('opening_stock_imports')->where('id', $import->id)->update([
                    'status' => 'reversed',
                    'reversed_at' => now(),
                    'reversed_by' => $actorId,
                    'reversal_reason' => trim($data['reason']),
                    'updated_at' => now(),
                ]);
            });
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            throw $e;
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $actorId,
            module: 'inventory',
            action: 'opening_stock_import.reversed',
            entityType: 'opening_stock_import',
            entityId: $importId,
            entityLabel: (string) $import->filename,
            after: ['reversed_rows' => $reversedCount, 'reason' => trim($data['reason'])],
        );

        return ApiResponse::ok([
            'import_id' => $importId,
            'status' => 'reversed',
            'reversed_rows' => $reversedCount,
        ]);
    }
}
