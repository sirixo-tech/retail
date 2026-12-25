<?php

namespace App\Modules\Printing\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Printing\Actions\PrintJobCreator;
use App\Modules\Printing\Drivers\TsplDriver;
use App\Modules\Printing\Drivers\ZplDriver;
use App\Modules\Printing\Enums\DocumentKind;
use App\Modules\Printing\Enums\PrintJobStatus;
use App\Modules\Printing\Models\Printer;
use App\Modules\Printing\Models\PrintJob;
use App\Modules\Printing\Services\PrintJobFailureHandler;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Printing\Services\TemplateCompiler;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Throwable;

class PrintJobController
{
    /** @var list<string> */
    private const UNTRUSTED_METADATA_ROUTING_KEYS = [
        'printer_id',
        'printer_ip',
        'ip',
        'host',
        'printer_port',
        'port',
        'device_path',
        'usb_path',
        'serial_port',
        'spooler_name',
        'queue_name',
        'os_printer',
        'printer_transport',
        'transport',
    ];

    public function __construct(
        private PrintJobCreator $jobCreator,
        private PrintJobFailureHandler $failureHandler,
        private TemplateCompiler $compiler,
        private TenantContext $tenantContext,
    ) {}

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
        if ($request->user()) {
            $id = DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id');
            if ($id) {
                return (string) $id;
            }
        }

        return null;
    }

    private function assertStoreAccess(Request $request, string $storeId, ?string $tenantId): ?JsonResponse
    {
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
                    return ApiResponse::error('auth.forbidden', 'You are not authorized to access print jobs for this branch.', 403);
                }
            }
        }

        return null;
    }

    /**
     * Poll print jobs for a store (status: queued/pending by default).
     * Supports `?claim=1&agent_id=...` atomic claim (prevents duplicate browser-tab printing)
     * and `?exclude_agent_handled=1` (skips jobs targeted to an online autonomous Go Print Agent).
     */
    public function index(Request $request): JsonResponse
    {
        $storeId = $request->query('store_id') ?: $this->storeId($request);
        if (! $storeId) {
            return ApiResponse::error('validation.failed', 'store_id parameter is required.', 422);
        }

        $tenantId = $this->resolveTenantId($request);
        if ($denied = $this->assertStoreAccess($request, (string) $storeId, $tenantId)) {
            return $denied;
        }

        $status = $request->query('status');
        $kind = $request->query('kind');
        $limit = min(max(1, (int) $request->query('limit', 50)), 100);
        $shouldClaim = $request->boolean('claim', false);
        $excludeAgentHandled = $request->boolean('exclude_agent_handled', false);
        $agentId = trim((string) ($request->query('agent_id') ?: $request->header('X-Agent-Id') ?: 'browser-poller'));
        $now = now();

        $agentHandledPrinterIds = [];
        if ($excludeAgentHandled && Schema::hasTable('printers')) {
            $cutoff = $now->copy()->subSeconds(60);
            $hasTokenCol = Schema::hasColumn('printers', 'device_token_hash');
            $printerCols = ['id', 'transport', 'status', 'last_heartbeat_at', 'connection_params'];
            if ($hasTokenCol) {
                $printerCols[] = 'device_token_hash';
            }

            $storePrinters = DB::table('printers')
                ->where('store_id', $storeId)
                ->whereNull('deleted_at')
                ->where('is_active', true)
                ->get($printerCols);

            $hardwareTransports = ['agent', 'spooler', 'network', 'usb', 'serial', 'bluetooth'];
            $hasActiveStoreHub = false;

            foreach ($storePrinters as $p) {
                $hbFresh = false;
                if (! empty($p->last_heartbeat_at)) {
                    try {
                        $hbFresh = Carbon::parse((string) $p->last_heartbeat_at)->gte($cutoff);
                    } catch (Throwable) {
                        $hbFresh = false;
                    }
                }
                if (! $hbFresh) {
                    continue;
                }

                $params = is_string($p->connection_params)
                    ? (json_decode($p->connection_params, true) ?: [])
                    : (is_array($p->connection_params) ? $p->connection_params : []);

                $transport = strtolower((string) ($p->transport ?? ''));
                $hasDeviceToken = $hasTokenCol && ! empty($p->device_token_hash);

                if (! empty($params['is_hub'])) {
                    $hasActiveStoreHub = true;
                }

                if ($hasDeviceToken || in_array($transport, $hardwareTransports, true)) {
                    $agentHandledPrinterIds[] = (string) $p->id;
                }
            }

            if ($hasActiveStoreHub) {
                foreach ($storePrinters as $p) {
                    $transport = strtolower((string) ($p->transport ?? ''));
                    $printerStatus = strtolower((string) ($p->status ?? ''));
                    if (
                        in_array($transport, $hardwareTransports, true)
                        && ! in_array($printerStatus, ['offline', 'error'], true)
                    ) {
                        $agentHandledPrinterIds[] = (string) $p->id;
                    }
                }
            }

            $agentHandledPrinterIds = array_values(array_unique($agentHandledPrinterIds));
        }

        $fetchRows = function () use ($storeId, $tenantId, $status, $kind, $limit, $shouldClaim, $agentId, $agentHandledPrinterIds, $now) {
            $hasNextRetryCol = Schema::hasColumn('print_jobs', 'next_retry_at');
            $hasSequenceCol = Schema::hasColumn('print_jobs', 'sequence');
            $hasPrinterCol = Schema::hasColumn('print_jobs', 'printer_id');
            $hasClaimedAtCol = Schema::hasColumn('print_jobs', 'claimed_at');
            $hasExpiresAtCol = Schema::hasColumn('print_jobs', 'expires_at');

            // Sweep stale queued/pending/abandoned-claim jobs whose expiry TTL has elapsed
            // so expired backlog jobs surface accurately in /printers and are never claimed by browser pollers.
            if ($hasExpiresAtCol && ($shouldClaim || $status === null || $status === 'all' || in_array($status, [PrintJobStatus::QUEUED->value, PrintJobStatus::PENDING->value, PrintJobStatus::EXPIRED->value], true))) {
                $leaseExpiredBeforeSweep = $now->copy()->subSeconds(30);
                $sweepQuery = DB::table('print_jobs')
                    ->where('store_id', $storeId)
                    ->where(function ($q) use ($leaseExpiredBeforeSweep, $hasClaimedAtCol): void {
                        $q->whereIn('status', [PrintJobStatus::QUEUED->value, PrintJobStatus::PENDING->value]);
                        if ($hasClaimedAtCol) {
                            $q->orWhere(function ($sub) use ($leaseExpiredBeforeSweep): void {
                                $sub->where('status', PrintJobStatus::CLAIMED->value)
                                    ->where('claimed_at', '<', $leaseExpiredBeforeSweep);
                            });
                        }
                    })
                    ->whereNotNull('expires_at')
                    ->where('expires_at', '<', $now);
                if ($tenantId) {
                    $sweepQuery->where('tenant_id', $tenantId);
                }
                $sweepUpdate = [
                    'status' => PrintJobStatus::EXPIRED->value,
                    'failure_reason' => 'Job expired before printer came online (reprint manually from /printers if needed).',
                    'updated_at' => $now,
                ];
                if ($hasClaimedAtCol) {
                    $sweepUpdate['claimed_at'] = null;
                    $sweepUpdate['claimed_by_agent'] = null;
                }
                if ($hasNextRetryCol) {
                    $sweepUpdate['next_retry_at'] = null;
                }
                $sweepQuery->update($sweepUpdate);
            }

            $query = DB::table('print_jobs')->where('store_id', $storeId);
            if ($tenantId) {
                $query->where('tenant_id', $tenantId);
            }

            if ($status && $status !== 'all') {
                $query->where('status', $status);
                if ($shouldClaim && $hasExpiresAtCol) {
                    $query->where(function ($q) use ($now): void {
                        $q->whereNull('expires_at')
                            ->orWhere('expires_at', '>=', $now);
                    });
                }
            } elseif ($status === 'all' && ! $shouldClaim) {
                // Return full queue history across statuses for the standalone Print Queue page.
            } else {
                $leaseExpiredBefore = $now->copy()->subSeconds(30);
                $query->where(function ($q) use ($shouldClaim, $leaseExpiredBefore, $hasClaimedAtCol): void {
                    $q->whereIn('status', [PrintJobStatus::QUEUED->value, PrintJobStatus::PENDING->value]);
                    if ($shouldClaim && $hasClaimedAtCol) {
                        $q->orWhere(function ($sub) use ($leaseExpiredBefore): void {
                            $sub->where('status', PrintJobStatus::CLAIMED->value)
                                ->where('claimed_at', '<', $leaseExpiredBefore);
                        });
                    }
                });
                if ($hasNextRetryCol) {
                    $query->where(function ($q) use ($now): void {
                        $q->whereNull('next_retry_at')
                            ->orWhere('next_retry_at', '<=', $now);
                    });
                }
                if ($hasExpiresAtCol) {
                    $query->where(function ($q) use ($now): void {
                        $q->whereNull('expires_at')
                            ->orWhere('expires_at', '>=', $now);
                    });
                }
            }

            if ($kind) {
                $query->where('kind', $kind);
            }

            if ($agentHandledPrinterIds !== [] && $hasPrinterCol) {
                $query->where(function ($q) use ($agentHandledPrinterIds): void {
                    $q->whereNull('printer_id')
                        ->orWhereNotIn('printer_id', $agentHandledPrinterIds);
                });
            }

            $query->orderBy('created_at', ($status === 'all' && ! $shouldClaim) ? 'desc' : 'asc');
            if ($hasSequenceCol) {
                $query->orderBy('sequence', 'asc');
            }
            if ($shouldClaim) {
                if (DB::getDriverName() === 'pgsql') {
                    $query->lock('for update skip locked');
                } else {
                    $query->lockForUpdate();
                }
            }

            $selectCols = ['id', 'kind', 'sale_id', 'command_plan', 'cut', 'drawer', 'status', 'purpose', 'failure_reason', 'created_at'];
            if ($hasPrinterCol) {
                $selectCols[] = 'printer_id';
            }
            if ($hasSequenceCol) {
                $selectCols[] = 'sequence';
            }
            if (Schema::hasColumn('print_jobs', 'order_id')) {
                $selectCols[] = 'order_id';
            }
            if ($hasExpiresAtCol) {
                $selectCols[] = 'expires_at';
            }

            $rows = $query->limit($limit)->get($selectCols);

            $claimedIds = [];
            $presented = [];
            foreach ($rows as $row) {
                $commandPlan = null;
                if (! empty($row->command_plan)) {
                    $commandPlan = is_string($row->command_plan) ? json_decode($row->command_plan, true) : (array) $row->command_plan;
                }

                // Secondary agent-handled filter for legacy rows without printer_id column
                if ($agentHandledPrinterIds !== []) {
                    $targetPid = ($hasPrinterCol && ! empty($row->printer_id))
                        ? (string) $row->printer_id
                        : (string) ($commandPlan['printer_id'] ?? ($commandPlan['metadata']['printer_id'] ?? ''));
                    if ($targetPid !== '' && in_array($targetPid, $agentHandledPrinterIds, true)) {
                        continue;
                    }
                }

                if ($shouldClaim) {
                    $claimedIds[] = (string) $row->id;
                }

                $presented[] = [
                    'id' => $row->id,
                    'kind' => $row->kind,
                    'sale_id' => $row->sale_id,
                    'order_id' => $row->order_id ?? ($commandPlan['order_id'] ?? null),
                    'printer_id' => ($hasPrinterCol ? ($row->printer_id ?? null) : null) ?? ($commandPlan['printer_id'] ?? null),
                    'sequence' => $hasSequenceCol ? (int) ($row->sequence ?? 1) : 1,
                    'command_plan' => $commandPlan,
                    'cut' => $row->cut,
                    'drawer' => (bool) $row->drawer,
                    'status' => $shouldClaim ? PrintJobStatus::CLAIMED->value : $row->status,
                    'purpose' => $row->purpose ?? 'sale',
                    'failure_reason' => $row->failure_reason,
                    'expires_at' => $hasExpiresAtCol ? ($row->expires_at ?? null) : null,
                    'created_at' => $row->created_at,
                ];
            }

            if ($shouldClaim && $claimedIds !== []) {
                $claimUpdate = [
                    'status' => PrintJobStatus::CLAIMED->value,
                    'updated_at' => $now,
                ];
                if ($hasClaimedAtCol) {
                    $claimUpdate['claimed_at'] = $now;
                    $claimUpdate['claimed_by_agent'] = $agentId;
                }
                DB::table('print_jobs')->whereIn('id', $claimedIds)->update($claimUpdate);
            }

            return $presented;
        };

        $rows = $shouldClaim ? DB::transaction($fetchRows) : $fetchRows();

        return ApiResponse::ok($rows);
    }

    /**
     * Enqueue a new print job.
     */
    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'kind' => ['required', 'string', 'in:receipt,label,pick_list,delivery_note,invoice_pdf,report_pdf'],
            'sale_id' => ['nullable', 'uuid'],
            'order_id' => ['nullable', 'uuid'],
            'store_id' => ['nullable', 'string'],
            'store_item_id' => ['nullable', 'uuid'],
            'printer_id' => ['nullable', 'string'],
            'department_id' => ['nullable', 'uuid'],
            'cut' => ['nullable', 'in:none,full,partial'],
            'drawer' => ['nullable', 'boolean'],
            'purpose' => ['nullable', 'string', 'in:sale,reprint,test,store_copy,customer_receipt,raw_escpos,packing_slip,label,report,shift_report,credit_note,void_slip,estimate,cash_drawer'],
            'copy_type' => ['nullable', 'string', 'in:store_copy,customer_receipt,all'],
            'command_plan' => ['nullable', 'array'],
            'payload' => ['nullable', 'array'],
            'copies' => ['nullable', 'integer', 'min:1', 'max:100'],
        ]);

        $storeId = $data['store_id'] ?? $this->storeId($request);
        if (! $storeId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $tenantId = $this->resolveTenantId($request);
        if ($denied = $this->assertStoreAccess($request, (string) $storeId, $tenantId)) {
            return $denied;
        }

        // 1. Order reprint via unified ReceiptDispatch (adds *** DUPLICATE REPRINT *** watermark!)
        if (! empty($data['order_id'])) {
            $storeModel = Store::query()->withoutGlobalScopes()->find($storeId);
            if (! $storeModel) {
                return ApiResponse::error('resource.not_found', 'Store not found.', 404);
            }
            $orderRow = DB::table('orders')
                ->where('id', $data['order_id'])
                ->where(function ($q) use ($storeId): void {
                    $q->where('store_id', $storeId)
                        ->orWhere('allocated_store_id', $storeId);
                })
                ->first();
            if (! $orderRow) {
                return ApiResponse::error('resource.not_found', 'Order not found.', 404);
            }
            $brandStore = ((string) $orderRow->store_id !== (string) $storeModel->id)
                ? (Store::query()->withoutGlobalScopes()->find($orderRow->store_id) ?? $storeModel)
                : $storeModel;

            $explicitDrawer = array_key_exists('drawer', $data) && $data['drawer'] !== null
                ? (bool) $data['drawer']
                : null;
            $explicitCut = array_key_exists('cut', $data) && is_string($data['cut']) && $data['cut'] !== ''
                ? $data['cut']
                : null;

            $jobs = app(ReceiptDispatch::class)->forOrderCopy(
                store: $storeModel,
                orderId: (string) $data['order_id'],
                channel: (string) ($orderRow->channel ?: 'online'),
                copyMode: $data['copy_type'] ?? 'store_copy',
                force: true,
                departmentId: $data['department_id'] ?? null,
                brandStore: $brandStore,
                trigger: 'manual_reprint',
                handoverOptions: ['is_duplicate' => true],
                overridePrinterId: $data['printer_id'] ?? null,
                overrideDrawer: $explicitDrawer,
                overrideCut: $explicitCut,
            );
            if ($jobs !== []) {
                AuditLog::write(
                    $tenantId,
                    $request->user()?->id,
                    'print.manual_reprint',
                    (string) $data['order_id'],
                    ['store_id' => $storeId, 'copy_type' => $data['copy_type'] ?? 'store_copy', 'jobs_count' => count($jobs)],
                );

                return ApiResponse::ok([
                    'id' => $jobs[0]->id,
                    'status' => $jobs[0]->status,
                    'jobs' => array_map(fn ($j) => ['id' => $j->id, 'purpose' => $j->purpose, 'status' => $j->status], $jobs),
                ], 201);
            }

            return ApiResponse::error('print.skipped', 'No print job could be queued for this order.', 422);
        }

        // 2. Sale reprint / store copy via unified ReceiptDispatch (honors counters.receipt_printer_id + DUPLICATE watermark!)
        if (! empty($data['sale_id'])) {
            $saleQuery = DB::table('sales')->where('id', $data['sale_id']);
            if ($tenantId) {
                $saleQuery->where('tenant_id', $tenantId);
            }
            $saleRow = $saleQuery->first();
            if (! $saleRow) {
                return ApiResponse::error('resource.not_found', 'Sale not found.', 404);
            }
            if (! empty($saleRow->store_id) && (string) $saleRow->store_id !== (string) $storeId) {
                if ($denied = $this->assertStoreAccess($request, (string) $saleRow->store_id, $tenantId)) {
                    return $denied;
                }
            }

            $copyMode = $data['copy_type'] ?? null;
            if (! $copyMode) {
                $copyMode = ($data['purpose'] ?? null) === 'store_copy' ? 'store_copy' : 'customer_receipt';
            }

            $explicitDrawer = array_key_exists('drawer', $data) && $data['drawer'] !== null
                ? (bool) $data['drawer']
                : null;
            $explicitCut = array_key_exists('cut', $data) && is_string($data['cut']) && $data['cut'] !== ''
                ? $data['cut']
                : null;

            $jobs = app(ReceiptDispatch::class)->forSaleCopy(
                saleId: (string) $data['sale_id'],
                storeId: (string) ($saleRow->store_id ?: $storeId),
                copyMode: $copyMode,
                force: true,
                departmentId: $data['department_id'] ?? null,
                skipCustomerReceipt: false,
                triggerSource: 'manual_reprint',
                overridePrinterId: $data['printer_id'] ?? null,
                overrideDrawer: $explicitDrawer,
                overrideCut: $explicitCut,
            );

            if ($jobs !== []) {
                AuditLog::write(
                    $tenantId,
                    $request->user()?->id,
                    'print.sale_reprint',
                    (string) $data['sale_id'],
                    ['store_id' => $storeId, 'copy_type' => $copyMode, 'jobs_count' => count($jobs)],
                );

                return ApiResponse::ok([
                    'id' => $jobs[0]->id,
                    'status' => $jobs[0]->status,
                    'jobs' => array_map(fn ($j) => ['id' => $j->id, 'purpose' => $j->purpose, 'status' => $j->status], $jobs),
                ], 201);
            }

            return ApiResponse::error('print.skipped', 'No print job could be queued for this sale.', 422);
        }

        // 3. Test print job via unified ReceiptDispatch::forTestPrint()
        if (($data['purpose'] ?? null) === 'test') {
            $storeModel = Store::query()->withoutGlobalScopes()->find($storeId);
            $printerModel = $this->resolveTargetPrinter((string) $storeId, $data['printer_id'] ?? null, 'receipt');
            if ($ssrfDenied = $this->validatePrinterModelTarget($printerModel)) {
                return $ssrfDenied;
            }
            if ($storeModel && $printerModel) {
                $job = app(ReceiptDispatch::class)->forTestPrint($printerModel, $storeModel);
            } else {
                $job = $this->jobCreator->createTestJob((string) $storeId, $data['printer_id'] ?? null);
            }

            return ApiResponse::ok([
                'id' => $job->id,
                'status' => $job->status,
            ], 201);
        }

        // Resolve target printer for generic/raw/label jobs
        $printerModel = $this->resolveTargetPrinter((string) $storeId, $data['printer_id'] ?? null, $data['kind']);
        $resolvedPrinterId = $printerModel ? (string) $printerModel->id : ($data['printer_id'] ?? null);

        // CRIT-03: Validate target printer TCP host/port against SSRF (loopback, metadata, unspecified, invalid ports)
        if ($ssrfDenied = $this->validatePrinterModelTarget($printerModel)) {
            return $ssrfDenied;
        }

        // 4. Real Product Label compilation
        $labelItemId = $data['store_item_id'] ?? ($data['payload']['store_item_id'] ?? null);
        $commandPlan = $data['command_plan'] ?? null;

        // CRIT-03: Reject explicit SSRF metadata overrides and strip all untrusted routing keys from caller command_plan
        if (is_array($commandPlan) && is_array($commandPlan['metadata'] ?? null)) {
            $callerMeta = $commandPlan['metadata'];
            $callerHost = trim((string) ($callerMeta['printer_ip'] ?? $callerMeta['ip'] ?? $callerMeta['host'] ?? ''));
            $callerPort = $callerMeta['printer_port'] ?? $callerMeta['port'] ?? 9100;
            if ($callerHost !== '') {
                $ssrfError = self::validateTcpPrinterTarget($callerHost, $callerPort);
                if ($ssrfError !== null) {
                    return ApiResponse::error('validation.failed', $ssrfError, 422);
                }
            }
            foreach (self::UNTRUSTED_METADATA_ROUTING_KEYS as $routingKey) {
                unset($callerMeta[$routingKey]);
            }
            $commandPlan['metadata'] = $callerMeta;
        }

        if ($data['kind'] === 'label' && empty($commandPlan) && is_string($labelItemId) && $labelItemId !== '') {
            $commandPlan = $this->compileProductLabelPlan(
                (string) $storeId,
                $tenantId,
                $labelItemId,
                $printerModel,
                is_array($data['payload'] ?? null) ? $data['payload'] : [],
                (int) ($data['copies'] ?? ($data['payload']['copies'] ?? 1))
            );
        }

        // 5. Preserve explicit caller `command_plan` (normalizing `payload_base64` -> `data`)
        if (is_array($commandPlan)) {
            if (empty($commandPlan['data']) && ! empty($commandPlan['payload_base64'])) {
                $commandPlan['data'] = (string) $commandPlan['payload_base64'];
            }
            if (empty($commandPlan['format'])) {
                $commandPlan['format'] = 'escpos';
            }
            $commandPlan = $this->attachPrinterMetadata($commandPlan, $printerModel, $resolvedPrinterId);
        } else {
            // Compile fallback command plan if not explicitly supplied
            try {
                $kindEnum = DocumentKind::tryFrom($data['kind']) ?? DocumentKind::RECEIPT;
                $fixtureData = $this->compiler->getRepository()->getFixtureData($kindEnum);
                $driverName = ($printerModel && strtolower((string) $printerModel->driver) === 'system') ? 'system' : 'escpos';
                $compiled = $this->compiler->compile($tenantId, $kindEnum, 'en', $fixtureData, $driverName);
                $commandPlan = $this->attachPrinterMetadata($compiled->toArray(), $printerModel, $resolvedPrinterId);
            } catch (Throwable) {
                $commandPlan = null;
            }
        }

        $id = (string) Str::uuid7();
        $insertRow = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'kind' => $data['kind'],
            'sale_id' => null,
            'command_plan' => $commandPlan ? json_encode($commandPlan) : null,
            'cut' => $data['cut'] ?? 'partial',
            'drawer' => (bool) ($data['drawer'] ?? false),
            'status' => PrintJobStatus::QUEUED->value,
            'purpose' => $data['purpose'] ?? ($data['kind'] === 'label' ? 'label' : 'sale'),
            'retry_count' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('print_jobs', 'printer_id')) {
            $insertRow['printer_id'] = $resolvedPrinterId;
        }
        if (Schema::hasColumn('print_jobs', 'sequence')) {
            $insertRow['sequence'] = 1;
        }
        if (Schema::hasColumn('print_jobs', 'trigger_source')) {
            $insertRow['trigger_source'] = $data['purpose'] ?? 'manual';
        }
        if (Schema::hasColumn('print_jobs', 'expires_at')) {
            $storeForTtl = Store::query()->withoutGlobalScopes()->find($storeId);
            $insertRow['expires_at'] = ReceiptDispatch::resolveJobExpiresAt($storeForTtl);
        }
        DB::table('print_jobs')->insert($insertRow);

        ReceiptDispatch::notifyStoreQueue((string) $storeId);

        return ApiResponse::ok([
            'id' => $id,
            'printer_id' => $resolvedPrinterId,
            'status' => PrintJobStatus::QUEUED->value,
        ], 201);
    }

    /**
     * Acknowledge print job completion (idempotent, supports printed and failed).
     */
    public function ack(Request $request, string $job): JsonResponse
    {
        $data = $request->validate([
            'status' => ['nullable', 'string', 'in:printed,failed'],
            'failure_reason' => ['nullable', 'string', 'max:255'],
        ]);

        $status = $data['status'] ?? 'printed';
        $failureReason = $data['failure_reason'] ?? 'unknown';

        $tenantId = $this->resolveTenantId($request);

        $jobModelQuery = PrintJob::query()->where('id', $job);
        if ($tenantId) {
            $jobModelQuery->where('tenant_id', $tenantId);
        }
        $jobModel = $jobModelQuery->first();

        if (! $jobModel) {
            return ApiResponse::error('resource.not_found', 'Print job not found.', 404);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $jobModel->store_id, $tenantId)) {
            return $denied;
        }

        if ($jobModel->status === 'printed' && $status === 'printed') {
            return ApiResponse::ok(['id' => $job, 'status' => 'printed']);
        }

        if ($status === 'failed') {
            $this->failureHandler->handleFailure($jobModel, $failureReason);

            return ApiResponse::ok(['id' => $job, 'status' => 'failed', 'failure_reason' => $failureReason]);
        }

        $jobModel->status = PrintJobStatus::PRINTED->value;
        $jobModel->acknowledged_at = now();
        $jobModel->failure_reason = null;
        if (Schema::hasColumn('print_jobs', 'next_retry_at')) {
            $jobModel->next_retry_at = null;
        }
        if (Schema::hasColumn('print_jobs', 'claimed_at')) {
            $jobModel->claimed_at = null;
            $jobModel->claimed_by_agent = null;
        }
        $jobModel->save();

        $printedPrinterId = (Schema::hasColumn('print_jobs', 'printer_id') && ! empty($jobModel->printer_id))
            ? (string) $jobModel->printer_id
            : (is_array($jobModel->command_plan) ? ($jobModel->command_plan['printer_id'] ?? null) : null);
        if (is_string($printedPrinterId) && $printedPrinterId !== '') {
            DB::table('printers')
                ->where('id', $printedPrinterId)
                ->update(['last_printed_at' => now(), 'updated_at' => now()]);
        }

        return ApiResponse::ok(['id' => $job, 'status' => PrintJobStatus::PRINTED->value]);
    }

    /**
     * Requeue a failed, dead-letter, or expired print job (`FLOW-25` / 1-click reprint).
     */
    public function retry(Request $request, string $job): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $jobModel = PrintJob::withoutGlobalScopes()
            ->where('id', $job)
            ->when((string) $tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
            ->first();

        if (! $jobModel) {
            return ApiResponse::error('resource.not_found', 'Print job not found.', 404);
        }
        if ($denied = $this->assertStoreAccess($request, (string) $jobModel->store_id, $tenantId)) {
            return $denied;
        }
        if (! in_array((string) $jobModel->status, [
            PrintJobStatus::FAILED->value,
            PrintJobStatus::DEAD_LETTER->value,
            PrintJobStatus::EXPIRED->value,
            'dead_letter',
            'failed',
            'expired',
        ], true)) {
            return ApiResponse::error('conflict.transition', 'Only failed, dead-letter, or expired print jobs can be retried.', 409);
        }

        $storeModel = Store::query()->withoutGlobalScopes()->find($jobModel->store_id);

        $jobModel->status = PrintJobStatus::QUEUED->value;
        $jobModel->retry_count = 0;
        $jobModel->failure_reason = null;
        if (Schema::hasColumn('print_jobs', 'next_retry_at')) {
            $jobModel->next_retry_at = null;
        }
        if (Schema::hasColumn('print_jobs', 'claimed_at')) {
            $jobModel->claimed_at = null;
            $jobModel->claimed_by_agent = null;
        }
        if (Schema::hasColumn('print_jobs', 'expires_at')) {
            $jobModel->expires_at = ReceiptDispatch::resolveJobExpiresAt($storeModel);
        }
        $jobModel->save();

        ReceiptDispatch::notifyStoreQueue((string) $jobModel->store_id);

        AuditLog::write(
            $tenantId,
            $request->user()?->id,
            'print.job_retried',
            (string) $jobModel->id,
            ['store_id' => (string) $jobModel->store_id],
        );

        return ApiResponse::ok([
            'id' => (string) $jobModel->id,
            'status' => PrintJobStatus::QUEUED->value,
            'expires_at' => $jobModel->expires_at?->toIso8601String(),
        ]);
    }

    /**
     * Cancel a queued or in-progress print job (marks status = 'failed', failure_reason = 'Cancelled by staff').
     * Returns 409 if the job has already been printed or is no longer active.
     */
    public function cancel(Request $request, string $job): JsonResponse
    {
        if (! Str::isUuid($job)) {
            return ApiResponse::error('resource.not_found', 'Print job not found.', 404);
        }

        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:255'],
        ]);

        $tenantId = $this->resolveTenantId($request);
        $jobModel = PrintJob::withoutGlobalScopes()
            ->where('id', $job)
            ->when((string) $tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
            ->first();

        if (! $jobModel) {
            return ApiResponse::error('resource.not_found', 'Print job not found.', 404);
        }

        if ($denied = $this->assertStoreAccess($request, (string) $jobModel->store_id, $tenantId)) {
            return $denied;
        }

        $currentStatus = strtolower((string) $jobModel->status);
        if ($currentStatus === PrintJobStatus::PRINTED->value) {
            return ApiResponse::error('conflict.transition', 'Already printed jobs cannot be cancelled.', 409);
        }

        $cancellableStatuses = [
            PrintJobStatus::QUEUED->value,
            PrintJobStatus::PENDING->value,
            PrintJobStatus::CLAIMED->value,
            PrintJobStatus::PROCESSING->value,
            'printing',
        ];
        if (! in_array($currentStatus, $cancellableStatuses, true)) {
            return ApiResponse::error('conflict.transition', 'Only queued or in-progress print jobs can be cancelled.', 409);
        }

        $rawReason = trim((string) ($data['reason'] ?? ''));
        $failureReason = $rawReason !== '' ? $rawReason : 'Cancelled by staff';

        $jobModel->status = PrintJobStatus::FAILED->value;
        $jobModel->failure_reason = $failureReason;
        if (Schema::hasColumn('print_jobs', 'next_retry_at')) {
            $jobModel->next_retry_at = null;
        }
        if (Schema::hasColumn('print_jobs', 'claimed_at')) {
            $jobModel->claimed_at = null;
            $jobModel->claimed_by_agent = null;
        }
        $jobModel->save();

        AuditLog::write(
            $tenantId,
            $request->user()?->id,
            'print.job_cancelled',
            (string) $jobModel->id,
            ['store_id' => (string) $jobModel->store_id, 'reason' => $failureReason],
        );

        return ApiResponse::ok([
            'id' => (string) $jobModel->id,
            'status' => PrintJobStatus::FAILED->value,
            'failure_reason' => $failureReason,
        ]);
    }

    /**
     * Purge completed/failed/expired print jobs for a store (never deletes active queued/in-progress jobs).
     */
    public function purge(Request $request): JsonResponse
    {
        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'statuses' => ['nullable', 'array'],
            'statuses.*' => ['string', 'max:32'],
            'older_than_hours' => ['nullable', 'integer', 'min:0', 'max:8760'],
        ]);

        $storeId = $data['store_id'] ?? $request->query('store_id') ?? $this->storeId($request);
        if (! $storeId || ! Str::isUuid((string) $storeId)) {
            return ApiResponse::error('validation.failed', 'store_id parameter is required.', 422);
        }

        $tenantId = $this->resolveTenantId($request);
        if ($denied = $this->assertStoreAccess($request, (string) $storeId, $tenantId)) {
            return $denied;
        }

        $defaultPurgeStatuses = [
            PrintJobStatus::PRINTED->value,
            PrintJobStatus::EXPIRED->value,
            PrintJobStatus::FAILED->value,
            PrintJobStatus::DEAD_LETTER->value,
        ];
        $allowedPurgeStatuses = array_merge($defaultPurgeStatuses, [PrintJobStatus::CANCELLED->value]);

        if (isset($data['statuses']) && is_array($data['statuses']) && count($data['statuses']) > 0) {
            $requested = array_map(static fn (string $s): string => strtolower(trim($s)), $data['statuses']);
            $targetStatuses = array_values(array_unique(array_intersect($requested, $allowedPurgeStatuses)));
        } else {
            $targetStatuses = $defaultPurgeStatuses;
        }

        if ($targetStatuses === []) {
            return ApiResponse::ok([
                'deleted' => 0,
                'store_id' => (string) $storeId,
                'statuses' => [],
            ]);
        }

        $query = DB::table('print_jobs')
            ->where('store_id', $storeId)
            ->whereIn('status', $targetStatuses);
        if ($tenantId) {
            $query->where('tenant_id', $tenantId);
        }
        if (isset($data['older_than_hours']) && (int) $data['older_than_hours'] > 0) {
            $query->where('created_at', '<', now()->subHours((int) $data['older_than_hours']));
        }

        $deleted = (int) $query->delete();

        AuditLog::write(
            $tenantId,
            $request->user()?->id,
            'print.queue_purged',
            (string) $storeId,
            [
                'store_id' => (string) $storeId,
                'statuses' => $targetStatuses,
                'deleted' => $deleted,
            ],
        );

        return ApiResponse::ok([
            'deleted' => $deleted,
            'store_id' => (string) $storeId,
            'statuses' => $targetStatuses,
        ]);
    }

    /**
     * Preview template compilation (strictly side-effect free, 0 jobs created).
     */
    public function preview(Request $request): JsonResponse
    {
        $beforeCount = DB::table('print_jobs')->count();

        if ($request->has('kind')) {
            $data = $request->validate([
                'kind' => ['required', 'string', 'in:receipt,label,pick_list,delivery_note,invoice_pdf,report_pdf'],
                'locale' => ['nullable', 'string', 'in:en,te,hi'],
                'content' => ['nullable', 'array'],
                'driver' => ['nullable', 'string'],
            ]);

            $kindEnum = DocumentKind::from($data['kind']);
            $locale = $data['locale'] ?? 'en';
            $driver = $data['driver'] ?? 'system';
            $tenantId = $this->resolveTenantId($request);

            try {
                $result = $this->compiler->preview($tenantId, $kindEnum, $locale, $data['content'] ?? null, $driver);

                if (DB::table('print_jobs')->count() !== $beforeCount) {
                    return ApiResponse::error('validation.failed', 'Preview must not create a print job.', 500);
                }

                return ApiResponse::ok([
                    'html' => (string) ($result['html'] ?? ''),
                    'warnings' => is_array($result['warnings'] ?? null) ? $result['warnings'] : [],
                    'jobs' => 0,
                ]);
            } catch (Throwable $e) {
                return ApiResponse::error('preview.failed', $e->getMessage(), 422);
            }
        }

        $data = $request->validate(['text' => ['required', 'string', 'max:2000']]);
        if (str_contains(strtolower($data['text']), '<script') || str_contains($data['text'], "\x1b")) {
            return ApiResponse::error('validation.failed', 'The preview cannot contain script or printer commands.', 422);
        }

        $preview = $data['text'];

        if (DB::table('print_jobs')->count() !== $beforeCount) {
            return ApiResponse::error('validation.failed', 'Preview must not create a print job.', 500);
        }

        return ApiResponse::ok(['preview' => $preview, 'jobs' => 0]);
    }

    private function resolveTargetPrinter(string $storeId, ?string $printerId, string $kind): ?Printer
    {
        $base = Printer::withoutGlobalScopes()
            ->where('store_id', $storeId)
            ->whereNull('deleted_at')
            ->where('is_active', true);

        if ($printerId && ! str_starts_with($printerId, 'prn-')) {
            $found = (clone $base)->where('id', $printerId)->first();
            if ($found) {
                return $found;
            }
        }

        if ($kind === 'label') {
            $labelPrinter = (clone $base)->whereIn('driver', ['tspl', 'zpl'])->first();
            if ($labelPrinter) {
                return $labelPrinter;
            }
        }

        return (clone $base)
            ->orderByDesc('is_pos_receipt')
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
    }

    /**
     * @param  array<string, mixed>  $plan
     * @return array<string, mixed>
     */
    private function attachPrinterMetadata(array $plan, ?Printer $printer, ?string $resolvedPrinterId): array
    {
        if ($resolvedPrinterId) {
            $plan['printer_id'] = $resolvedPrinterId;
        }
        $meta = is_array($plan['metadata'] ?? null) ? $plan['metadata'] : [];
        foreach (self::UNTRUSTED_METADATA_ROUTING_KEYS as $routingKey) {
            unset($meta[$routingKey]);
        }
        if ($printer) {
            $params = is_array($printer->connection_params) ? $printer->connection_params : [];
            $paperWidthMm = ReceiptDispatch::parsePaperWidthMm($params['paper_width'] ?? $params['paper_mm'] ?? null) ?? 80;

            $meta['printer_id'] = $printer->id;
            $meta['printer_name'] = $printer->name;
            $meta['printer_transport'] = $printer->transport;
            $meta['paper_width_mm'] = $meta['paper_width_mm'] ?? $paperWidthMm;

            $ip = trim((string) ($params['ip'] ?? $params['host'] ?? ''));
            $port = $params['port'] ?? 9100;
            if ($ip !== '' && self::validateTcpPrinterTarget($ip, $port) === null) {
                $meta['printer_ip'] = $ip;
                $meta['printer_port'] = (string) ($params['port'] ?? '9100');
            }
            $devicePath = trim((string) ($params['device_path'] ?? $params['usb_path'] ?? $params['serial_port'] ?? ''));
            if ($devicePath !== '') {
                $meta['device_path'] = $devicePath;
            }
            $spoolerName = trim((string) ($params['spooler_name'] ?? $params['queue_name'] ?? $params['os_printer'] ?? ''));
            if ($spoolerName !== '') {
                $meta['spooler_name'] = $spoolerName;
            }
        }
        $plan['metadata'] = $meta;

        return $plan;
    }

    private function validatePrinterModelTarget(?Printer $printer): ?JsonResponse
    {
        if (! $printer) {
            return null;
        }

        $printerParams = is_array($printer->connection_params) ? $printer->connection_params : [];
        $connType = strtolower(trim((string) ($printerParams['connection_type'] ?? $printer->transport ?? '')));
        $printerHost = trim((string) ($printerParams['ip'] ?? $printerParams['host'] ?? ''));
        $printerPort = $printerParams['port'] ?? 9100;

        if ($printerHost !== '' || in_array($connType, ['network', 'lan', 'tcp'], true)) {
            $ssrfError = self::validateTcpPrinterTarget($printerHost, $printerPort);
            if ($ssrfError !== null) {
                return ApiResponse::error('validation.failed', $ssrfError, 422);
            }
        }

        return null;
    }

    /**
     * Validate a TCP/LAN printer host and port against SSRF targets:
     * blocks loopback (127.0.0.0/8, ::1, localhost), link-local/cloud metadata (169.254.0.0/16, fe80::/10),
     * unspecified (0.0.0.0, ::), multicast/reserved ranges, and disallowed ports.
     * Returns an error message when invalid, or null when valid.
     */
    public static function validateTcpPrinterTarget(string $host, mixed $port = 9100): ?string
    {
        $cleanHost = strtolower(trim($host, " \t\n\r\0\x0B[]"));
        if ($cleanHost === '') {
            return 'A valid network printer IP or hostname is required.';
        }
        if (strlen($cleanHost) > 253 || preg_match('/[\s\/\\\\@?#]/', $cleanHost) === 1) {
            return 'Invalid network printer host format.';
        }

        // Reject blocked loopback and cloud metadata hostnames
        if (
            in_array($cleanHost, [
                'localhost',
                'localhost.localdomain',
                'ip6-localhost',
                'ip6-loopback',
                'metadata.google.internal',
                'metadata.goog',
                'metadata',
                'instance-data',
            ], true)
            || str_ends_with($cleanHost, '.localhost')
            || str_ends_with($cleanHost, '.localdomain')
            || str_ends_with($cleanHost, '.internal')
        ) {
            return 'Network printer host cannot target loopback or cloud metadata endpoints.';
        }

        // Validate port: allow standard LAN printer ports (515, 631, 9100) and non-privileged 1024-65535
        $portVal = 9100;
        if ($port !== null && $port !== '') {
            if (is_int($port)) {
                $portVal = $port;
            } elseif (is_string($port) && preg_match('/^\d+$/', trim($port)) === 1) {
                $portVal = (int) trim($port);
            } else {
                return 'Network printer port must be a valid port number.';
            }
        }
        $portAllowed = in_array($portVal, [515, 631, 9100], true) || ($portVal >= 1024 && $portVal <= 65535);
        if (! $portAllowed) {
            return 'Network printer port is not allowed (permitted: 515, 631, or 1024-65535).';
        }

        // Validate IP literal directly (IPv4 or IPv6)
        if (filter_var($cleanHost, FILTER_VALIDATE_IP) !== false) {
            return self::validateTcpPrinterIp($cleanHost);
        }

        // Reject integer/hex/octal obfuscated IP literals (e.g. 2130706433, 0x7f000001, 0177.0.0.1)
        if (
            preg_match('/^(?:0x[0-9a-f]+|\d+)$/', $cleanHost) === 1
            || preg_match('/^0\d+\./', $cleanHost) === 1
        ) {
            return 'Invalid numeric or obfuscated IP format for network printer host.';
        }

        if (preg_match('/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/', $cleanHost) !== 1) {
            return 'Invalid network printer hostname.';
        }

        // Check resolved DNS records when available
        $v4 = @gethostbynamel($cleanHost);
        if (is_array($v4)) {
            foreach ($v4 as $ip) {
                if (is_string($ip) && ($err = self::validateTcpPrinterIp($ip)) !== null) {
                    return $err;
                }
            }
        }
        if (function_exists('dns_get_record')) {
            $aaaa = @dns_get_record($cleanHost, DNS_AAAA);
            if (is_array($aaaa)) {
                foreach ($aaaa as $rec) {
                    $ip = $rec['ipv6'] ?? null;
                    if (is_string($ip) && ($err = self::validateTcpPrinterIp($ip)) !== null) {
                        return $err;
                    }
                }
            }
        }

        return null;
    }

    private static function validateTcpPrinterIp(string $ip): ?string
    {
        $packed = @inet_pton($ip);
        if ($packed === false) {
            return 'Invalid network printer IP address.';
        }

        if (strlen($packed) === 16) {
            // IPv4-mapped IPv6 (::ffff:0:0/96)
            if (substr($packed, 0, 12) === "\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\xff\xff") {
                $mappedV4 = @inet_ntop(substr($packed, 12, 4));

                return is_string($mappedV4)
                    ? self::validateTcpPrinterIp($mappedV4)
                    : 'Invalid IPv4-mapped IPv6 printer address.';
            }

            // IPv4-compatible / unspecified / loopback (::/96 -> covers :: and ::1)
            if (substr($packed, 0, 12) === str_repeat("\x00", 12)) {
                return 'Network printer host cannot target loopback or unspecified IPv6 addresses.';
            }

            // Link-local fe80::/10 and multicast ff00::/8
            $b0 = ord($packed[0]);
            $b1 = ord($packed[1]);
            if ($b0 === 0xFE && ($b1 & 0xC0) === 0x80) {
                return 'Network printer host cannot target link-local IPv6 addresses.';
            }
            if ($b0 === 0xFF) {
                return 'Network printer host cannot target multicast IPv6 addresses.';
            }

            return null;
        }

        if (strlen($packed) === 4) {
            $b0 = ord($packed[0]);
            $b1 = ord($packed[1]);
            // Unspecified 0.0.0.0/8
            if ($b0 === 0) {
                return 'Network printer host cannot target unspecified address 0.0.0.0/8.';
            }
            // Loopback 127.0.0.0/8
            if ($b0 === 127) {
                return 'Network printer host cannot target loopback address 127.0.0.0/8.';
            }
            // Link-local / Cloud metadata 169.254.0.0/16
            if ($b0 === 169 && $b1 === 254) {
                return 'Network printer host cannot target link-local or cloud metadata address 169.254.0.0/16.';
            }
            // Multicast (224.0.0.0/4) and reserved (240.0.0.0/4)
            if ($b0 >= 224) {
                return 'Network printer host cannot target multicast or reserved IP addresses.';
            }

            return null;
        }

        return 'Invalid network printer IP address.';
    }

    /**
     * Compile a real product shelf/barcode label from `store_items` (ESC/POS + ZPL + TSPL).
     *
     * @param  array<string, mixed>  $extraPayload
     * @return array<string, mixed>|null
     */
    private function compileProductLabelPlan(
        string $storeId,
        ?string $tenantId,
        string $storeItemId,
        ?Printer $printer,
        array $extraPayload,
        int $copies
    ): ?array {
        $itemQuery = DB::table('store_items')->where('id', $storeItemId)->whereNull('deleted_at');
        if ($tenantId) {
            $itemQuery->where('tenant_id', $tenantId);
        }
        $item = $itemQuery->first();
        if (! $item) {
            return null;
        }

        $store = DB::table('stores')->where('id', $storeId)->first();
        $masterName = ! empty($item->master_product_id)
            ? Product::query()->where('id', $item->master_product_id)->value('name')
            : null;
        $priceRow = ActiveItemPrice::forItem((string) $item->id);

        $name = trim((string) ($extraPayload['name'] ?? ($item->name_override ?: ($masterName ?: $item->sku))));
        $barcode = trim((string) ($extraPayload['barcode'] ?? ($item->barcode ?? $item->sku ?? '000000')));
        $mrpPaise = isset($extraPayload['mrp_paise']) ? (int) $extraPayload['mrp_paise'] : ($priceRow?->mrp_paise !== null ? (int) $priceRow->mrp_paise : null);
        $sellPaise = isset($extraPayload['selling_price_paise']) ? (int) $extraPayload['selling_price_paise'] : ($priceRow?->selling_price_paise !== null ? (int) $priceRow->selling_price_paise : 0);

        $labelInput = [
            'store_name' => (string) ($store?->name ?? ''),
            'name' => $name,
            'barcode' => $barcode,
            'symbology' => preg_match('/^\d{13}$/', $barcode) ? 'EAN13' : 'CODE128',
            'mrp_paise' => $mrpPaise,
            'selling_price_paise' => $sellPaise,
            'net_weight' => $extraPayload['net_weight'] ?? null,
            'packed_date' => $extraPayload['packed_date'] ?? null,
            'expiry_date' => $extraPayload['expiry_date'] ?? null,
            'fssai' => $extraPayload['fssai'] ?? ($store?->fssai_number ?? null),
            'copies' => max(1, min(100, $copies)),
        ];

        $zplStr = app(ZplDriver::class)->compileProductLabel($labelInput);
        $tsplStr = app(TsplDriver::class)->compileProductLabel($labelInput);

        $printerDriver = strtolower((string) ($printer?->driver ?? 'escpos'));
        if ($printerDriver === 'tspl') {
            $plan = [
                'format' => 'tspl',
                'data' => base64_encode($tsplStr),
                'metadata' => [
                    'store_item_id' => $storeItemId,
                    'product_name' => $name,
                    'barcode' => $barcode,
                    'zpl' => $zplStr,
                    'tspl' => $tsplStr,
                    'copies' => $labelInput['copies'],
                ],
            ];

            return $this->attachPrinterMetadata($plan, $printer, $printer?->id);
        }
        if ($printerDriver === 'zpl') {
            $plan = [
                'format' => 'zpl',
                'data' => base64_encode($zplStr),
                'metadata' => [
                    'store_item_id' => $storeItemId,
                    'product_name' => $name,
                    'barcode' => $barcode,
                    'zpl' => $zplStr,
                    'tspl' => $tsplStr,
                    'copies' => $labelInput['copies'],
                ],
            ];

            return $this->attachPrinterMetadata($plan, $printer, $printer?->id);
        }

        // Default ESC/POS thermal label bytes + attached ZPL/TSPL metadata
        $priceLine = trim(
            ($mrpPaise !== null && $mrpPaise > $sellPaise ? 'MRP Rs.'.number_format($mrpPaise / 100, 2).'  ' : '')
            .'Price Rs.'.number_format($sellPaise / 100, 2)
        );
        $blocks = [
            ['type' => 'text', 'content' => '{{store_name}}', 'align' => 'center', 'size' => 'sm'],
            ['type' => 'text', 'content' => '{{name}}', 'align' => 'center', 'weight' => 'bold', 'size' => 'md'],
            ['type' => 'text', 'content' => $priceLine, 'align' => 'center', 'weight' => 'bold', 'size' => 'md'],
            ['type' => 'barcode', 'data' => '{{barcode}}', 'barcodeType' => $labelInput['symbology'], 'height' => 54],
            ['type' => 'text', 'content' => '{{barcode}}', 'align' => 'center', 'size' => 'sm'],
            ['type' => 'cut', 'mode' => 'partial'],
        ];
        $compiled = $this->compiler->compileCustom(
            ['paper_width_mm' => 58, 'blocks' => $blocks],
            'en',
            ['store_name' => $labelInput['store_name'], 'name' => $name, 'barcode' => $barcode],
            'escpos'
        );
        $plan = $compiled->toArray();
        $plan['metadata'] = array_merge($plan['metadata'] ?? [], [
            'store_item_id' => $storeItemId,
            'product_name' => $name,
            'barcode' => $barcode,
            'zpl' => $zplStr,
            'tspl' => $tsplStr,
            'copies' => $labelInput['copies'],
        ]);

        return $this->attachPrinterMetadata($plan, $printer, $printer?->id);
    }

    private function storeId(Request $request): ?string
    {
        $tenantId = $this->resolveTenantId($request);
        if (! $tenantId) {
            return null;
        }

        return Store::query()
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id') ?: Store::query()->where('tenant_id', $tenantId)->value('id');
    }
}
