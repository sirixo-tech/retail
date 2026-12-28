<?php

namespace App\Modules\Printing\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Printing\Actions\PrintJobCreator;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Services\PairingService;
use App\Modules\Printing\Services\PrinterRegistry;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class PrinterController
{
    public function __construct(
        private PrinterRegistry $printerRegistry,
        private PairingService $pairingService,
        private PrintJobCreator $jobCreator,
        private TenantContext $tenantContext,
        private ?ReceiptDispatch $receiptDispatch = null,
    ) {}

    /**
     * List all printers for a store (stale offline printers marked automatically).
     */
    public function index(Request $request): JsonResponse
    {
        $storeId = $request->query('store_id') ?: $this->resolveStoreId($request);
        if (! $storeId) {
            return ApiResponse::error('validation.failed', 'store_id parameter is required.', 422);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $storeId)) {
            return $denied;
        }

        $printers = $this->printerRegistry->listPrinters((string) $storeId);

        $departments = DB::table('warehouse_departments')
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->whereNotNull('printer_id')
            ->orderBy('sort_order')
            ->get(['id', 'name', 'counter_name', 'code', 'is_active', 'printer_id'])
            ->groupBy('printer_id');

        $backupDepartments = Schema::hasColumn('warehouse_departments', 'backup_printer_id')
            ? DB::table('warehouse_departments')
                ->where('store_id', $storeId)
                ->whereNull('deleted_at')
                ->whereNotNull('backup_printer_id')
                ->orderBy('sort_order')
                ->get(['id', 'name', 'counter_name', 'code', 'is_active', 'backup_printer_id'])
                ->groupBy('backup_printer_id')
            : collect();

        $terminals = DB::table('counters')
            ->where('store_id', $storeId)
            ->whereIn('kind', ['pos', 'kiosk'])
            ->whereNotNull('receipt_printer_id')
            ->orderBy('code')
            ->get(['id', 'name', 'code', 'kind', 'receipt_printer_id'])
            ->groupBy('receipt_printer_id');

        $payload = $printers->map(function (Printer $printer) use ($departments, $backupDepartments, $terminals) {
            return $this->presentPrinter(
                $printer,
                $departments->get($printer->id) ?? collect(),
                $terminals->get($printer->id) ?? collect(),
                $backupDepartments->get($printer->id) ?? collect(),
            );
        })->values();

        return ApiResponse::ok($payload);
    }

    /**
     * Register a new printer.
     */
    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['required', 'string'],
            'name' => ['required', 'string', 'max:100'],
            'transport' => ['required', 'string', 'in:agent,network,usb,bluetooth,serial,spooler,browser_raw,browser_dialog,cloud'],
            'driver' => ['required', 'string', 'in:escpos,system,tspl,zpl,epson_epos,star_webprnt,sdk'],
            'connection_params' => ['nullable', 'array'],
            'is_active' => ['nullable', 'boolean'],
            'is_default' => ['nullable', 'boolean'],
            'is_pos_receipt' => ['nullable', 'boolean'],
            'department_ids' => ['nullable', 'array'],
            'department_ids.*' => ['uuid'],
            'terminal_ids' => ['nullable', 'array'],
            'terminal_ids.*' => ['uuid'],
        ]);

        if ($denied = $this->assertStoreAccess($request, (string) $data['store_id'])) {
            return $denied;
        }

        $tenantId = $this->resolveTenantId($request);
        if (! $tenantId) {
            $tenantId = DB::table('stores')->where('id', $data['store_id'])->value('tenant_id');
        }

        $params = is_array($data['connection_params'] ?? null) ? $data['connection_params'] : [];
        $isActive = array_key_exists('is_active', $data)
            ? (bool) $data['is_active']
            : (array_key_exists('active', $params) ? (bool) $params['active'] : true);
        $isDefault = array_key_exists('is_default', $data)
            ? (bool) $data['is_default']
            : (bool) ($params['is_default'] ?? false);
        $isPosReceipt = array_key_exists('is_pos_receipt', $data)
            ? (bool) $data['is_pos_receipt']
            : (array_key_exists('pos_receipt', $params) ? (bool) $params['pos_receipt'] : true);

        $params['active'] = $isActive;
        $params['is_default'] = $isDefault;
        $params['pos_receipt'] = $isPosReceipt;

        $printer = DB::transaction(function () use ($tenantId, $data, $params, $isActive, $isDefault, $isPosReceipt) {
            if ($isDefault) {
                $this->clearSiblingDefaults((string) $data['store_id'], null);
            }

            $printer = $this->printerRegistry->registerPrinter([
                'tenant_id' => $tenantId,
                'store_id' => $data['store_id'],
                'name' => $data['name'],
                'transport' => $data['transport'],
                'driver' => $data['driver'],
                'connection_params' => $params,
                'is_active' => $isActive,
                'is_default' => $isDefault,
                'is_pos_receipt' => $isPosReceipt,
            ]);

            if (array_key_exists('department_ids', $data)) {
                $this->syncDepartmentAssignments($printer, $data['department_ids'] ?? []);
            }
            if (array_key_exists('terminal_ids', $data)) {
                $this->syncTerminalAssignments($printer, $data['terminal_ids'] ?? []);
            }

            Store::query()->withoutGlobalScopes()
                ->where('id', $data['store_id'])
                ->update(['updated_at' => now()]);

            return $printer;
        });

        ActivityLogger::record(
            tenantId: $tenantId ? (string) $tenantId : (string) $printer->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'devices',
            action: 'printer.created',
            entityType: 'printer',
            entityId: (string) $printer->id,
            entityLabel: (string) $printer->name,
            after: [
                'name' => $printer->name,
                'transport' => $printer->transport,
                'driver' => $printer->driver,
                'is_active' => $isActive,
                'is_default' => $isDefault,
                'is_pos_receipt' => $isPosReceipt,
                'connection_params' => $params,
            ],
            request: $request,
            storeId: (string) $printer->store_id,
        );

        return ApiResponse::ok($this->presentPrinterForStore($printer), 201);
    }

    /**
     * Update printer details and atomic warehouse/terminal assignments.
     * Deep-merges `connection_params` (never wipes `spooler_name`, `device_path`, `is_hub`, `agent_fingerprint`),
     * preserves `driver` & `transport` unless explicitly passed, allows updating `store_id` when authorized,
     * clears sibling `connection_params.is_default`, allows POS + Kiosk terminals, and touches `stores.updated_at`.
     */
    public function update(Request $request, string $id): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['sometimes', 'uuid'],
            'name' => ['sometimes', 'string', 'max:100'],
            'transport' => ['sometimes', 'string', 'in:agent,network,usb,bluetooth,serial,spooler,browser_raw,browser_dialog,cloud'],
            'driver' => ['sometimes', 'string', 'in:escpos,system,tspl,zpl,epson_epos,star_webprnt,sdk'],
            'connection_params' => ['nullable', 'array'],
            'status' => ['sometimes', 'string', 'in:online,offline,paper_out,error'],
            'is_active' => ['sometimes', 'boolean'],
            'is_default' => ['sometimes', 'boolean'],
            'is_pos_receipt' => ['sometimes', 'boolean'],
            'department_ids' => ['sometimes', 'array'],
            'department_ids.*' => ['uuid'],
            'terminal_ids' => ['sometimes', 'array'],
            'terminal_ids.*' => ['uuid'],
        ]);

        $printer = Printer::query()->find($id);
        if (! $printer) {
            return ApiResponse::error('resource.not_found', 'Printer not found.', 404);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $printer->store_id)) {
            return $denied;
        }

        $oldStoreId = (string) $printer->store_id;
        $targetStoreId = isset($data['store_id']) && $data['store_id'] !== '' ? (string) $data['store_id'] : $oldStoreId;
        if ($targetStoreId !== $oldStoreId) {
            if ($denied = $this->assertStoreAccess($request, $targetStoreId)) {
                return $denied;
            }
            $targetStoreExists = DB::table('stores')
                ->where('id', $targetStoreId)
                ->where('tenant_id', $printer->tenant_id)
                ->exists();
            if (! $targetStoreExists) {
                return ApiResponse::error('resource.not_found', 'Target store not found.', 404);
            }
        }

        $beforePrinter = [
            'store_id' => (string) $printer->store_id,
            'name' => $printer->name,
            'transport' => $printer->transport,
            'driver' => $printer->driver,
            'status' => $printer->status,
            'is_active' => (bool) ($printer->is_active ?? true),
            'is_default' => (bool) ($printer->is_default ?? false),
            'is_pos_receipt' => (bool) ($printer->is_pos_receipt ?? true),
            'connection_params' => is_array($printer->connection_params) ? $printer->connection_params : [],
        ];

        DB::transaction(function () use ($printer, $data, $oldStoreId, $targetStoreId) {
            $existingParams = is_array($printer->connection_params) ? $printer->connection_params : [];
            $incomingParams = is_array($data['connection_params'] ?? null) ? $data['connection_params'] : [];
            $params = array_replace_recursive($existingParams, $incomingParams);

            $isActive = array_key_exists('is_active', $data)
                ? (bool) $data['is_active']
                : (array_key_exists('active', $incomingParams) ? (bool) $incomingParams['active'] : (bool) ($printer->is_active ?? true));
            $isDefault = array_key_exists('is_default', $data)
                ? (bool) $data['is_default']
                : (array_key_exists('is_default', $incomingParams) ? (bool) $incomingParams['is_default'] : (bool) ($printer->is_default ?? false));
            $isPosReceipt = array_key_exists('is_pos_receipt', $data)
                ? (bool) $data['is_pos_receipt']
                : (array_key_exists('pos_receipt', $incomingParams) ? (bool) $incomingParams['pos_receipt'] : (bool) ($printer->is_pos_receipt ?? true));

            $params['active'] = $isActive;
            $params['is_default'] = $isDefault;
            $params['pos_receipt'] = $isPosReceipt;

            if ($targetStoreId !== $oldStoreId) {
                // Clear assignments on old branch when moving printer across branches
                DB::table('warehouse_departments')
                    ->where('store_id', $oldStoreId)
                    ->where('printer_id', $printer->id)
                    ->update(['printer_id' => null, 'updated_at' => now()]);
                DB::table('counters')
                    ->where('store_id', $oldStoreId)
                    ->where('receipt_printer_id', $printer->id)
                    ->update(['receipt_printer_id' => null, 'updated_at' => now()]);
            }

            if ($isDefault) {
                $this->clearSiblingDefaults($targetStoreId, (string) $printer->id);
            }

            $printer->fill([
                'store_id' => $targetStoreId,
                'name' => $data['name'] ?? $printer->name,
                'transport' => array_key_exists('transport', $data) ? $data['transport'] : $printer->transport,
                'driver' => array_key_exists('driver', $data) ? $data['driver'] : $printer->driver,
                'status' => $data['status'] ?? $printer->status,
                'connection_params' => $params,
                'is_active' => $isActive,
                'is_default' => $isDefault,
                'is_pos_receipt' => $isPosReceipt,
            ]);
            $printer->save();

            if (array_key_exists('department_ids', $data)) {
                $this->syncDepartmentAssignments($printer, $data['department_ids'] ?? []);
            }
            if (array_key_exists('terminal_ids', $data)) {
                $this->syncTerminalAssignments($printer, $data['terminal_ids'] ?? []);
            }

            Store::query()->withoutGlobalScopes()
                ->whereIn('id', array_values(array_unique([$oldStoreId, $targetStoreId])))
                ->update(['updated_at' => now()]);
        });

        $freshPrinter = $printer->fresh() ?? $printer;
        $afterPrinter = [
            'store_id' => (string) $freshPrinter->store_id,
            'name' => $freshPrinter->name,
            'transport' => $freshPrinter->transport,
            'driver' => $freshPrinter->driver,
            'status' => $freshPrinter->status,
            'is_active' => (bool) ($freshPrinter->is_active ?? true),
            'is_default' => (bool) ($freshPrinter->is_default ?? false),
            'is_pos_receipt' => (bool) ($freshPrinter->is_pos_receipt ?? true),
            'connection_params' => is_array($freshPrinter->connection_params) ? $freshPrinter->connection_params : [],
        ];
        $diff = SettingsDiffHelper::diff($beforePrinter, $afterPrinter);
        ActivityLogger::record(
            tenantId: (string) $freshPrinter->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'devices',
            action: 'printer.updated',
            entityType: 'printer',
            entityId: (string) $freshPrinter->id,
            entityLabel: (string) $freshPrinter->name,
            before: $diff['before'],
            after: $diff['after'],
            request: $request,
            storeId: (string) $freshPrinter->store_id,
        );

        return ApiResponse::ok($this->presentPrinterForStore($freshPrinter));
    }

    /**
     * Soft delete printer and scrub all references.
     */
    public function destroy(Request $request, string $id): JsonResponse
    {
        $printer = Printer::query()->find($id);
        if (! $printer) {
            return ApiResponse::error('resource.not_found', 'Printer not found.', 404);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $printer->store_id)) {
            return $denied;
        }

        $storeId = (string) $printer->store_id;
        $beforeDelete = [
            'name' => $printer->name,
            'transport' => $printer->transport,
            'driver' => $printer->driver,
            'status' => $printer->status,
        ];
        $tenantId = (string) $printer->tenant_id;
        $printerId = (string) $printer->id;
        $printerName = (string) $printer->name;
        $this->printerRegistry->deletePrinter($printer);

        Store::query()->withoutGlobalScopes()
            ->where('id', $storeId)
            ->update(['updated_at' => now()]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'devices',
            action: 'printer.deleted',
            entityType: 'printer',
            entityId: $printerId,
            entityLabel: $printerName,
            before: $beforeDelete,
            severity: 'warning',
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok(['message' => 'Printer deleted successfully.']);
    }

    /**
     * Generate a real test print job compiled with the store's live /printer-setup blocks,
     * logo, brand name, paper width, barcode, and local store timezone.
     */
    public function testPrint(Request $request, string $id): JsonResponse
    {
        $printer = Printer::query()->find($id);
        if (! $printer) {
            return ApiResponse::error('resource.not_found', 'Printer not found.', 404);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $printer->store_id)) {
            return $denied;
        }

        $store = Store::query()->withoutGlobalScopes()->find($printer->store_id);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $dispatch = $this->receiptDispatch ?? app(ReceiptDispatch::class);
        $job = $dispatch->forTestPrint($printer, $store);

        ActivityLogger::record(
            tenantId: (string) $printer->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'devices',
            action: 'printer.test_print',
            entityType: 'printer',
            entityId: (string) $printer->id,
            entityLabel: (string) $printer->name,
            after: ['job_id' => (string) $job->id, 'status' => (string) $job->status],
            request: $request,
            storeId: (string) $printer->store_id,
        );

        return ApiResponse::ok([
            'job_id' => $job->id,
            'status' => $job->status,
            'job' => [
                'id' => (string) $job->id,
                'kind' => (string) $job->kind,
                'purpose' => (string) ($job->purpose ?? 'test_print'),
                'printer_id' => $job->printer_id ? (string) $job->printer_id : null,
                'sequence' => (int) ($job->sequence ?? 1),
                'cut' => (string) ($job->cut ?? 'partial'),
                'drawer' => (bool) ($job->drawer ?? false),
                'status' => (string) $job->status,
                'command_plan' => $job->command_plan,
                'created_at' => $job->created_at?->toIso8601String(),
            ],
        ], 201);
    }

    /**
     * Agent starts pairing session: returns 4-digit code.
     */
    public function pairInitiate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['required', 'string'],
            'agent_fingerprint' => ['required', 'string'],
        ]);

        if ($denied = $this->assertStoreAccess($request, (string) $data['store_id'])) {
            return $denied;
        }

        $session = $this->pairingService->initiatePairing($data['store_id'], $data['agent_fingerprint']);

        return ApiResponse::ok([
            'session_id' => $session->id,
            'code' => $session->code,
            'expires_at' => $session->expires_at->toIso8601String(),
        ], 201);
    }

    /**
     * POS submits 4-digit pairing code to authorize agent and receive device_token.
     */
    public function pairSubmit(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'regex:/^[0-9]{4}$/'],
            'store_id' => ['required', 'string'],
            'agent_fingerprint' => ['nullable', 'string'],
            'printer_id' => ['nullable', 'string'],
        ]);

        if ($denied = $this->assertStoreAccess($request, (string) $data['store_id'])) {
            return $denied;
        }

        try {
            $result = $this->pairingService->submitPairingCode(
                $data['code'],
                $data['store_id'],
                $request->ip(),
                $data['printer_id'] ?? null
            );

            return ApiResponse::ok($result);
        } catch (RuntimeException $e) {
            $message = $e->getMessage();
            $status = str_contains(strtolower($message), 'too many') ? 429 : 404;

            return ApiResponse::error('pairing.failed', $message, $status);
        }
    }

    /**
     * Record printer heartbeat from Print Agent.
     */
    public function heartbeat(Request $request, string $id): JsonResponse
    {
        $data = $request->validate([
            'status' => ['required', 'string', 'in:online,offline,paper_out'],
        ]);

        $printer = $this->printerRegistry->recordHeartbeat($id, $data['status']);
        if (! $printer) {
            return ApiResponse::error('resource.not_found', 'Printer not found.', 404);
        }

        return ApiResponse::ok([
            'id' => $printer->id,
            'status' => $printer->status,
            'last_heartbeat_at' => $printer->last_heartbeat_at,
        ]);
    }

    /**
     * Discover printers query/initiate endpoint.
     */
    public function discover(Request $request): JsonResponse
    {
        $storeId = $request->query('store_id') ?: $this->resolveStoreId($request);
        if (! $storeId) {
            return ApiResponse::error('validation.failed', 'store_id parameter is required.', 422);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $storeId)) {
            return $denied;
        }

        $taskId = (string) Str::uuid();
        $presence = Cache::get("print_agent_presence:{$storeId}");
        $discovered = is_array($presence) && is_array($presence['discovered_printers'] ?? null)
            ? array_values($presence['discovered_printers'])
            : [];

        return ApiResponse::ok([
            'task_id' => $taskId,
            'store_id' => $storeId,
            'status' => 'completed',
            'agent_online' => is_array($presence) && ! empty($presence['last_seen_at']),
            'last_seen_at' => is_array($presence) ? ($presence['last_seen_at'] ?? null) : null,
            'discovered' => $discovered,
        ], 202);
    }

    private function clearSiblingDefaults(string $storeId, ?string $excludePrinterId): void
    {
        $siblings = Printer::query()
            ->where('store_id', $storeId)
            ->when($excludePrinterId !== null, fn ($q) => $q->where('id', '!=', $excludePrinterId))
            ->get();

        foreach ($siblings as $sibling) {
            $sParams = is_array($sibling->connection_params) ? $sibling->connection_params : [];
            $needsUpdate = (bool) $sibling->is_default || ! empty($sParams['is_default']);
            if ($needsUpdate) {
                $sParams['is_default'] = false;
                $sibling->is_default = false;
                $sibling->connection_params = $sParams;
                $sibling->save();
            }
        }
    }

    private function resolveTenantId(Request $request): ?string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromCtx = (string) ($this->tenantContext->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }

        return null;
    }

    private function assertStoreAccess(Request $request, string $storeId): ?JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId) {
            $owns = DB::table('stores')->where('id', $storeId)->where('tenant_id', $tenantId)->exists();
            if (! $owns) {
                return ApiResponse::error('resource.not_found', 'Store not found.', 404);
            }
            if ($request->user()) {
                $resolver = app(PermissionResolver::class);
                $allowed = method_exists($resolver, 'assignedStoreIds')
                    ? $resolver->assignedStoreIds((string) $request->user()->id, $tenantId)
                    : null;
                if ($allowed !== null && ! in_array($storeId, $allowed, true)) {
                    return ApiResponse::error('auth.forbidden', 'You are not authorized to access printers for this branch.', 403);
                }
            }
        }

        return null;
    }

    private function resolveStoreId(Request $request): ?string
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $tenantId) {
            return null;
        }

        return DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id') ?: DB::table('stores')->where('tenant_id', $tenantId)->value('id');
    }

    /**
     * @param  list<string>  $departmentIds
     */
    private function syncDepartmentAssignments(Printer $printer, array $departmentIds): void
    {
        $cleanIds = array_values(array_unique(array_filter(array_map('strval', $departmentIds))));

        $clear = DB::table('warehouse_departments')
            ->where('store_id', $printer->store_id)
            ->where('printer_id', $printer->id)
            ->whereNull('deleted_at');
        if ($cleanIds !== []) {
            $clear->whereNotIn('id', $cleanIds);
        }
        $clear->update(['printer_id' => null, 'updated_at' => now()]);

        if ($cleanIds !== []) {
            DB::table('warehouse_departments')
                ->where('store_id', $printer->store_id)
                ->whereNull('deleted_at')
                ->whereIn('id', $cleanIds)
                ->update(['printer_id' => $printer->id, 'updated_at' => now()]);
        }
    }

    /**
     * @param  list<string>  $terminalIds
     */
    private function syncTerminalAssignments(Printer $printer, array $terminalIds): void
    {
        $cleanIds = array_values(array_unique(array_filter(array_map('strval', $terminalIds))));

        $clear = DB::table('counters')
            ->where('store_id', $printer->store_id)
            ->whereIn('kind', ['pos', 'kiosk'])
            ->where('receipt_printer_id', $printer->id);
        if ($cleanIds !== []) {
            $clear->whereNotIn('id', $cleanIds);
        }
        $clear->update(['receipt_printer_id' => null, 'updated_at' => now()]);

        if ($cleanIds !== []) {
            DB::table('counters')
                ->where('store_id', $printer->store_id)
                ->whereIn('kind', ['pos', 'kiosk'])
                ->whereIn('id', $cleanIds)
                ->update(['receipt_printer_id' => $printer->id, 'updated_at' => now()]);
        }
    }

    private function presentPrinterForStore(Printer $printer): array
    {
        $departments = DB::table('warehouse_departments')
            ->where('store_id', $printer->store_id)
            ->where('printer_id', $printer->id)
            ->whereNull('deleted_at')
            ->orderBy('sort_order')
            ->get(['id', 'name', 'counter_name', 'code', 'is_active']);

        $backupDepartments = Schema::hasColumn('warehouse_departments', 'backup_printer_id')
            ? DB::table('warehouse_departments')
                ->where('store_id', $printer->store_id)
                ->where('backup_printer_id', $printer->id)
                ->whereNull('deleted_at')
                ->orderBy('sort_order')
                ->get(['id', 'name', 'counter_name', 'code', 'is_active'])
            : collect();

        $terminals = DB::table('counters')
            ->where('store_id', $printer->store_id)
            ->whereIn('kind', ['pos', 'kiosk'])
            ->where('receipt_printer_id', $printer->id)
            ->orderBy('code')
            ->get(['id', 'name', 'code', 'kind']);

        return $this->presentPrinter($printer, $departments, $terminals, $backupDepartments);
    }

    /**
     * @param  Collection<int, object>  $departments
     * @param  Collection<int, object>  $terminals
     * @param  Collection<int, object>|null  $backupDepartments
     * @return array<string, mixed>
     */
    private function presentPrinter(Printer $printer, $departments, $terminals, $backupDepartments = null): array
    {
        $params = is_array($printer->connection_params) ? $printer->connection_params : [];

        return [
            'id' => $printer->id,
            'tenant_id' => $printer->tenant_id,
            'store_id' => $printer->store_id,
            'name' => $printer->name,
            'transport' => $printer->transport,
            'driver' => $printer->driver,
            'connection_params' => $printer->connection_params,
            'status' => $printer->status,
            'is_active' => $printer->is_active !== null ? (bool) $printer->is_active : ($params['active'] ?? true),
            'is_default' => $printer->is_default !== null ? (bool) $printer->is_default : (bool) ($params['is_default'] ?? false),
            'is_pos_receipt' => $printer->is_pos_receipt !== null ? (bool) $printer->is_pos_receipt : ($params['pos_receipt'] ?? true),
            'last_heartbeat_at' => $printer->last_heartbeat_at?->toIso8601String(),
            'last_printed_at' => $printer->last_printed_at?->toIso8601String(),
            'assigned_departments' => $departments->map(fn ($d) => [
                'id' => $d->id,
                'name' => $d->name,
                'counter_name' => $d->counter_name,
                'code' => $d->code,
                'is_active' => (bool) $d->is_active,
            ])->values()->all(),
            'backup_departments' => ($backupDepartments ?? collect())->map(fn ($d) => [
                'id' => $d->id,
                'name' => $d->name,
                'counter_name' => $d->counter_name,
                'code' => $d->code,
                'is_active' => (bool) $d->is_active,
            ])->values()->all(),
            'assigned_terminals' => $terminals->map(fn ($t) => [
                'id' => $t->id,
                'name' => $t->name,
                'code' => $t->code,
                'kind' => $t->kind ?? 'pos',
            ])->values()->all(),
            'created_at' => $printer->created_at?->toIso8601String(),
            'updated_at' => $printer->updated_at?->toIso8601String(),
        ];
    }
}
