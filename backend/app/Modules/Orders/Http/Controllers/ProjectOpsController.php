<?php

namespace App\Modules\Orders\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Services\OpeningStockService;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Models\Store;
use App\Services\BatchManagementService;
use App\Support\ApiResponse;
use App\Support\ApprovalGate;
use App\Support\AuditLog;
use App\Support\SpreadsheetSanitizer;
use App\Support\TenantSettings;
use App\Support\WorkflowNotifier;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ProjectOpsController
{
    public function __construct(
        private readonly PostStock $stock,
        private readonly ReceivePurchase $purchases,
    ) {}

    // =========================================================================
    // 1. PROCUREMENT REQUISITIONS (RS-066, RS-067, RS-270)
    // =========================================================================

    public function requisitions(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('purchase_requisitions')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get();

        $storeNames = DB::table('stores')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $linesByReq = DB::table('purchase_requisition_lines')
            ->where('tenant_id', $tenantId)
            ->whereIn('requisition_id', $rows->pluck('id'))
            ->get()
            ->groupBy('requisition_id');

        $payload = $rows->map(function ($r) use ($storeNames, $linesByReq) {
            $r->store_name = $r->store_id ? ($storeNames[$r->store_id] ?? 'Central') : 'Central Office';
            $r->lines = ($linesByReq[$r->id] ?? collect())->values();

            return $r;
        });

        return ApiResponse::ok($payload);
    }

    public function storeRequisition(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'requester_scope' => ['nullable', Rule::in(['central', 'regional', 'warehouse', 'store'])],
            'category_name' => ['nullable', 'string', 'max:120'],
            'status' => ['nullable', Rule::in(['draft', 'submitted'])],
            'notes' => ['nullable', 'string', 'max:2000'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['nullable', 'uuid'],
            'lines.*.item_name' => ['nullable', 'string', 'max:200'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.estimated_unit_cost_paise' => ['nullable', 'integer', 'min:0'],
        ]);

        if (! empty($data['store_id'])) {
            $deliveryStore = Store::query()->where('id', $data['store_id'])->where('tenant_id', $tenantId)->first();
            if (! $deliveryStore) {
                return ApiResponse::error('resource.not_found', 'Location not found.', 404);
            }
            $directStore = TenantSettings::flag($tenantId, 'direct_store_purchasing');
            if (! $directStore && ($deliveryStore->location_role ?: 'store') === 'store') {
                return ApiResponse::error(
                    'purchase.warehouse_required',
                    'Direct store purchasing is disabled. Select a warehouse as the delivery location.',
                    422
                );
            }
        }

        $id = (string) Str::uuid7();
        $seq = DB::table('purchase_requisitions')->where('tenant_id', $tenantId)->count() + 1;
        $number = 'PR-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);
        $requestedStatus = $data['status'] ?? 'submitted';
        $requiresApproval = $requestedStatus === 'submitted' && ApprovalGate::isFamilyEnabled($tenantId, 'purchases');
        $status = $requestedStatus === 'submitted' ? ($requiresApproval ? 'submitted' : 'approved') : $requestedStatus;

        $estimatedTotal = 0;
        $lineRows = [];
        foreach ($data['lines'] as $line) {
            $itemName = trim((string) ($line['item_name'] ?? ''));
            if ($itemName === '' && ! empty($line['store_item_id'])) {
                $si = StoreItem::query()->where('tenant_id', $tenantId)->find($line['store_item_id']);
                $itemName = $si ? ($si->name_override ?: $si->sku) : 'Item';
            }
            $unitCost = (int) ($line['estimated_unit_cost_paise'] ?? 0);
            $qty = (float) $line['qty'];
            $estimatedTotal += (int) round($unitCost * $qty);
            $lineRows[] = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'requisition_id' => $id,
                'store_item_id' => $line['store_item_id'] ?? null,
                'item_name' => $itemName !== '' ? $itemName : 'Requested Item',
                'qty' => $qty,
                'estimated_unit_cost_paise' => $unitCost,
                'created_at' => now(),
                'updated_at' => now(),
            ];
        }

        $approvalId = null;
        DB::transaction(function () use ($id, $tenantId, $data, $number, $estimatedTotal, $status, $requiresApproval, $request, $lineRows, &$approvalId) {
            DB::table('purchase_requisitions')->insert([
                'id' => $id,
                'tenant_id' => $tenantId,
                'store_id' => $data['store_id'] ?? null,
                'number' => $number,
                'requester_scope' => $data['requester_scope'] ?? 'store',
                'category_name' => $data['category_name'] ?? null,
                'estimated_total_paise' => $estimatedTotal,
                'status' => $status,
                'requested_by' => $request->user()?->id,
                'approved_by' => $status === 'approved' ? $request->user()?->id : null,
                'approved_at' => $status === 'approved' ? now() : null,
                'notes' => $data['notes'] ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('purchase_requisition_lines')->insert($lineRows);

            if ($requiresApproval) {
                $approvalId = (string) Str::uuid7();
                DB::table('approval_requests')->insert([
                    'id' => $approvalId,
                    'tenant_id' => $tenantId,
                    'store_id' => $data['store_id'] ?? null,
                    'family' => 'purchases',
                    'subject_type' => 'purchase_requisition',
                    'subject_id' => $id,
                    'amount_paise' => $estimatedTotal,
                    'status' => 'pending',
                    'reason' => "Purchase requisition {$number}",
                    'requested_by' => $request->user()?->id,
                    'payload' => json_encode(['number' => $number, 'requester_scope' => $data['requester_scope'] ?? 'store']),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });

        if ($approvalId !== null) {
            $task = DB::table('approval_requests')->where('id', $approvalId)->first();
            if ($task) {
                WorkflowNotifier::notifyApprovalRequired($tenantId, $task);
            }
        }

        $autoRfq = null;
        if ($status === 'approved') {
            $profile = TenantSettings::forTenant($tenantId);
            if (($profile['procurement']['rfq_send_mode'] ?? 'manual') === 'auto') {
                $prObj = DB::table('purchase_requisitions')->where('id', $id)->first();
                if ($prObj) {
                    $autoRfq = WorkflowNotifier::createAutoRfqForRequisition($tenantId, $prObj, $request->user()?->id);
                }
            }
        }

        AuditLog::write($tenantId, $request->user()?->id, 'requisition.created', $id, ['number' => $number]);

        $created = DB::table('purchase_requisitions')->where('id', $id)->first();
        $created->lines = DB::table('purchase_requisition_lines')->where('requisition_id', $id)->get();
        $created->approval_id = $approvalId;
        $created->auto_rfq = $autoRfq;

        return ApiResponse::ok($created, 201);
    }

    public function updateRequisitionStatus(Request $request, string $requisition): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('purchase_requisitions')->where('id', $requisition)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Requisition not found.', 404);
        }
        $data = $request->validate([
            'status' => ['required', Rule::in(['submitted', 'approved', 'rejected', 'cancelled'])],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);
        if ($data['status'] === 'cancelled' && trim((string) ($data['reason'] ?? '')) === '') {
            return ApiResponse::error('validation.failed', 'Cancelling a requisition requires a reason.', 422);
        }

        $updates = [
            'status' => $data['status'],
            'updated_at' => now(),
        ];
        if ($data['status'] === 'approved') {
            $updates['approved_by'] = $request->user()?->id;
            $updates['approved_at'] = now();
        }
        if ($data['status'] === 'cancelled') {
            $updates['cancel_reason'] = trim((string) $data['reason']);
        }
        DB::table('purchase_requisitions')->where('id', $requisition)->update($updates);

        if (in_array($data['status'], ['approved', 'rejected'], true)) {
            DB::table('approval_requests')
                ->where('tenant_id', $tenantId)
                ->where('subject_type', 'purchase_requisition')
                ->where('subject_id', $requisition)
                ->where('status', 'pending')
                ->update([
                    'status' => $data['status'],
                    'decided_by' => $request->user()?->id,
                    'decided_at' => now(),
                    'decision_note' => $data['reason'] ?? null,
                    'updated_at' => now(),
                ]);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'requisition.status_changed', $requisition, ['status' => $data['status']]);

        return ApiResponse::ok(DB::table('purchase_requisitions')->where('id', $requisition)->first());
    }

    public function convertRequisitionToPo(Request $request, string $requisition): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('purchase_requisitions')->where('id', $requisition)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Requisition not found.', 404);
        }
        if ($row->status !== 'approved') {
            return ApiResponse::error('requisition.not_approved', 'Approve the requisition before converting it to a purchase order.', 422);
        }

        $data = $request->validate([
            'supplier_id' => ['required', 'uuid'],
            'store_id' => ['required', 'uuid'],
            'expected_date' => ['nullable', 'date'],
        ]);

        $store = Store::query()->where('id', $data['store_id'])->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Delivery location not found.', 404);
        }

        $reqLines = DB::table('purchase_requisition_lines')->where('requisition_id', $requisition)->get();
        $poLines = [];
        foreach ($reqLines as $rl) {
            if (! $rl->store_item_id) {
                continue;
            }
            $poLines[] = [
                'store_item_id' => $rl->store_item_id,
                'qty' => (float) $rl->qty,
                'cost_paise' => (int) $rl->estimated_unit_cost_paise,
            ];
        }
        if ($poLines === []) {
            return ApiResponse::error('validation.failed', 'Requisition lines must map to catalog items before generating a PO.', 422);
        }

        $po = $this->purchases->createPurchase($store, [
            'store_id' => $store->id,
            'supplier_id' => $data['supplier_id'],
            'status' => 'draft',
            'expected_at' => $data['expected_date'] ?? null,
            'notes' => "Converted from requisition {$row->number}",
            'lines' => $poLines,
        ]);

        $poId = (string) ($po['id'] ?? '');
        DB::table('purchase_requisitions')->where('id', $requisition)->update([
            'status' => 'converted_to_po',
            'converted_purchase_order_id' => $poId !== '' ? $poId : null,
            'updated_at' => now(),
        ]);
        AuditLog::write($tenantId, $request->user()?->id, 'requisition.converted_to_po', $requisition, ['purchase_order_id' => $poId]);

        return ApiResponse::ok($po, 201);
    }

    // =========================================================================
    // 2. SUPPLIER QUOTATIONS & COMPARISON (RS-069, RS-270)
    // =========================================================================

    public function quotations(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $reqFilter = trim((string) $request->query('requisition_id', ''));
        $query = DB::table('supplier_quotations')->where('tenant_id', $tenantId);
        if ($reqFilter !== '') {
            $query->where('requisition_id', $reqFilter);
        }
        $rows = $query->orderByDesc('created_at')->limit(100)->get();
        $supplierNames = DB::table('suppliers')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $reqNumbers = DB::table('purchase_requisitions')->where('tenant_id', $tenantId)->pluck('number', 'id');
        $linesByQuote = DB::table('supplier_quotation_lines')
            ->where('tenant_id', $tenantId)
            ->whereIn('quotation_id', $rows->pluck('id'))
            ->get()
            ->groupBy('quotation_id');

        $payload = $rows->map(function ($q) use ($supplierNames, $reqNumbers, $linesByQuote) {
            $q->supplier_name = $supplierNames[$q->supplier_id] ?? 'Supplier';
            $q->requisition_number = $q->requisition_id ? ($reqNumbers[$q->requisition_id] ?? null) : null;
            $q->lines = ($linesByQuote[$q->id] ?? collect())->values();

            return $q;
        });

        return ApiResponse::ok($payload);
    }

    public function storeQuotation(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'requisition_id' => ['nullable', 'uuid'],
            'supplier_id' => ['required', 'uuid'],
            'quote_number' => ['nullable', 'string', 'max:80'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'freight_paise' => ['nullable', 'integer', 'min:0'],
            'handling_paise' => ['nullable', 'integer', 'min:0'],
            'valid_until' => ['nullable', 'date'],
            'selection_note' => ['nullable', 'string', 'max:1000'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['nullable', 'uuid'],
            'lines.*.item_name' => ['nullable', 'string', 'max:200'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.unit_cost_paise' => ['required', 'integer', 'min:0'],
            'lines.*.tax_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.discount_paise' => ['nullable', 'integer', 'min:0'],
        ]);

        $supplier = DB::table('suppliers')->where('id', $data['supplier_id'])->where('tenant_id', $tenantId)->first();
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        $id = (string) Str::uuid7();
        $seq = DB::table('supplier_quotations')->where('tenant_id', $tenantId)->count() + 1;
        $quoteNumber = ! empty($data['quote_number']) ? trim($data['quote_number']) : ('SQ-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT));

        $linesSubtotal = 0;
        $totalTax = 0;
        $totalDiscount = 0;
        $lineRows = [];

        foreach ($data['lines'] as $line) {
            $qty = (float) $line['qty'];
            $unit = (int) $line['unit_cost_paise'];
            $tax = (int) ($line['tax_paise'] ?? 0);
            $disc = (int) ($line['discount_paise'] ?? 0);
            $lineTotal = max(0, (int) round($unit * $qty) + $tax - $disc);
            $linesSubtotal += (int) round($unit * $qty);
            $totalTax += $tax;
            $totalDiscount += $disc;
            $itemName = trim((string) ($line['item_name'] ?? ''));
            if ($itemName === '' && ! empty($line['store_item_id'])) {
                $si = StoreItem::query()->where('tenant_id', $tenantId)->find($line['store_item_id']);
                $itemName = $si ? ($si->name_override ?: $si->sku) : 'Quoted Item';
            }
            $lineRows[] = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'quotation_id' => $id,
                'store_item_id' => $line['store_item_id'] ?? null,
                'item_name' => $itemName !== '' ? $itemName : 'Quoted Item',
                'qty' => $qty,
                'unit_cost_paise' => $unit,
                'tax_paise' => $tax,
                'discount_paise' => $disc,
                'line_total_paise' => $lineTotal,
                'created_at' => now(),
                'updated_at' => now(),
            ];
        }

        $freight = (int) ($data['freight_paise'] ?? 0);
        $handling = (int) ($data['handling_paise'] ?? 0);
        $grandTotal = max(0, $linesSubtotal + $totalTax - $totalDiscount + $freight + $handling);

        DB::transaction(function () use ($id, $tenantId, $data, $quoteNumber, $freight, $handling, $totalDiscount, $totalTax, $grandTotal, $lineRows) {
            DB::table('supplier_quotations')->insert([
                'id' => $id,
                'tenant_id' => $tenantId,
                'requisition_id' => $data['requisition_id'] ?? null,
                'supplier_id' => $data['supplier_id'],
                'quote_number' => $quoteNumber,
                'status' => 'received',
                'lead_time_days' => $data['lead_time_days'] ?? null,
                'freight_paise' => $freight,
                'handling_paise' => $handling,
                'discount_paise' => $totalDiscount,
                'tax_paise' => $totalTax,
                'total_paise' => $grandTotal,
                'valid_until' => $data['valid_until'] ?? null,
                'selection_note' => $data['selection_note'] ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            DB::table('supplier_quotation_lines')->insert($lineRows);
        });

        AuditLog::write($tenantId, $request->user()?->id, 'quotation.created', $id, ['quote_number' => $quoteNumber]);

        $created = DB::table('supplier_quotations')->where('id', $id)->first();
        $created->lines = DB::table('supplier_quotation_lines')->where('quotation_id', $id)->get();

        return ApiResponse::ok($created, 201);
    }

    public function selectQuotation(Request $request, string $quotation): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('supplier_quotations')->where('id', $quotation)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Quotation not found.', 404);
        }
        $data = $request->validate([
            'status' => ['nullable', Rule::in(['shortlisted', 'selected', 'rejected'])],
            'selection_note' => ['nullable', 'string', 'max:1000'],
        ]);
        $status = $data['status'] ?? 'selected';

        DB::transaction(function () use ($tenantId, $quotation, $row, $status, $data, $request) {
            DB::table('supplier_quotations')->where('id', $quotation)->update([
                'status' => $status,
                'selection_note' => $data['selection_note'] ?? $row->selection_note,
                'selected_by' => $status === 'selected' ? $request->user()?->id : $row->selected_by,
                'selected_at' => $status === 'selected' ? now() : $row->selected_at,
                'updated_at' => now(),
            ]);
            if ($status === 'selected' && $row->requisition_id) {
                DB::table('supplier_quotations')
                    ->where('tenant_id', $tenantId)
                    ->where('requisition_id', $row->requisition_id)
                    ->where('id', '!=', $quotation)
                    ->where('status', '!=', 'rejected')
                    ->update(['status' => 'rejected', 'updated_at' => now()]);
            }
        });

        AuditLog::write($tenantId, $request->user()?->id, 'quotation.status_changed', $quotation, ['status' => $status]);

        return ApiResponse::ok(DB::table('supplier_quotations')->where('id', $quotation)->first());
    }

    // =========================================================================
    // 3. SIX-FAMILY APPROVAL WORKFLOW & EXCEPTIONS (RS-200, RS-260, RS-265)
    // =========================================================================

    public function approvals(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! ApprovalGate::isManagerOrOwner($request, $tenantId)) {
            return ApiResponse::error('approval.manager_only', 'Only managers and owners can access approvals.', 403);
        }

        $family = trim((string) $request->query('family', ''));
        $status = trim((string) $request->query('status', ''));

        $query = DB::table('approval_requests')
            ->leftJoin('users as req_user', 'req_user.id', '=', 'approval_requests.requested_by')
            ->where('approval_requests.tenant_id', $tenantId);
        if ($family !== '' && $family !== 'all') {
            $query->where('approval_requests.family', $family);
        }
        if ($status !== '' && $status !== 'all') {
            $query->where('approval_requests.status', $status);
        }

        $profile = TenantSettings::forTenant($tenantId);
        $threshold = $profile['approval_amount_paise'] ?? null;
        $pendingCount = DB::table('approval_requests')
            ->where('tenant_id', $tenantId)
            ->where('status', 'pending')
            ->count();

        return ApiResponse::ok([
            'enabled' => (bool) ($profile['approvals']['enabled'] ?? true),
            'popup_enabled' => ApprovalGate::popupEnabled($tenantId),
            'pending_count' => $pendingCount,
            'approval_amount_paise' => TenantSettings::blank($threshold) ? null : (int) $threshold,
            'rows' => $query->orderByDesc('approval_requests.created_at')->limit(100)->get([
                'approval_requests.*',
                'req_user.name as requested_by_name',
            ]),
        ]);
    }

    public function approvalsPendingSummary(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! ApprovalGate::isManagerOrOwner($request, $tenantId)) {
            return ApiResponse::error('approval.manager_only', 'Only managers and owners can view pending approvals.', 403);
        }

        $profile = TenantSettings::forTenant($tenantId);
        $enabled = (bool) ($profile['approvals']['enabled'] ?? true);
        $popupEnabled = ApprovalGate::popupEnabled($tenantId);

        if (! $enabled) {
            return ApiResponse::ok([
                'enabled' => false,
                'popup_enabled' => false,
                'pending_count' => 0,
                'items' => [],
            ]);
        }

        $pendingCount = DB::table('approval_requests')
            ->where('tenant_id', $tenantId)
            ->where('status', 'pending')
            ->count();

        $items = DB::table('approval_requests')
            ->leftJoin('users as req_user', 'req_user.id', '=', 'approval_requests.requested_by')
            ->where('approval_requests.tenant_id', $tenantId)
            ->where('approval_requests.status', 'pending')
            ->orderByDesc('approval_requests.created_at')
            ->limit(10)
            ->get([
                'approval_requests.id',
                'approval_requests.family',
                'approval_requests.subject_type',
                'approval_requests.subject_id',
                'approval_requests.amount_paise',
                'approval_requests.reason',
                'approval_requests.created_at',
                'req_user.name as requested_by_name',
            ]);

        return ApiResponse::ok([
            'enabled' => true,
            'popup_enabled' => $popupEnabled,
            'pending_count' => $pendingCount,
            'items' => $items,
        ]);
    }

    public function storeApproval(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'store_id' => ['nullable', 'uuid'],
            'family' => ['required', Rule::in(['purchases', 'price_changes', 'stock_adjustments', 'transfers', 'refunds', 'write_offs'])],
            'subject_type' => ['required', 'string', 'max:80'],
            'subject_id' => ['nullable', 'uuid'],
            'amount_paise' => ['nullable', 'integer', 'min:0'],
            'reason' => ['required', 'string', 'max:1000'],
            'require_threshold_check' => ['nullable', 'boolean'],
            'payload' => ['nullable', 'array'],
        ]);

        if (($data['require_threshold_check'] ?? false) === true) {
            $threshold = TenantSettings::forTenant($tenantId)['approval_amount_paise'] ?? null;
            if (TenantSettings::blank($threshold)) {
                return ApiResponse::error(
                    'approval_amount.unset',
                    'Approval amount is not set in Business & Regional settings.',
                    422
                );
            }
        }

        $id = (string) Str::uuid7();
        DB::table('approval_requests')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => $data['store_id'] ?? null,
            'family' => $data['family'],
            'subject_type' => $data['subject_type'],
            'subject_id' => $data['subject_id'] ?? null,
            'amount_paise' => $data['amount_paise'] ?? null,
            'status' => 'pending',
            'reason' => $data['reason'],
            'requested_by' => $request->user()?->id,
            'payload' => isset($data['payload']) ? json_encode($data['payload']) : null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        AuditLog::write($tenantId, $request->user()?->id, 'approval.requested', $id, ['family' => $data['family']]);

        return ApiResponse::ok(DB::table('approval_requests')->where('id', $id)->first(), 201);
    }

    public function decideApproval(Request $request, string $approval): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! ApprovalGate::isManagerOrOwner($request, $tenantId)) {
            return ApiResponse::error('approval.manager_only', 'Only managers and owners can decide approvals.', 403);
        }

        $data = $request->validate([
            'decision' => ['required', Rule::in(['approved', 'rejected'])],
            'decision_note' => ['nullable', 'string', 'max:1000'],
        ]);

        // DB-17: Wrap entire approval decision + target entity mutation in DB::transaction() with lockForUpdate()
        $autoRfq = null;
        $row = null;
        try {
            DB::transaction(function () use ($approval, $tenantId, $data, $request, &$autoRfq, &$row): void {
                $locked = DB::table('approval_requests')
                    ->where('id', $approval)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if (! $locked) {
                    throw new \RuntimeException('resource.not_found');
                }
                if ((string) $locked->status !== 'pending') {
                    throw new \RuntimeException('conflict.already_decided:This approval request has already been decided.');
                }
                $row = $locked;

                DB::table('approval_requests')->where('id', $approval)->update([
                    'status' => $data['decision'],
                    'decided_by' => $request->user()?->id,
                    'decided_at' => now(),
                    'decision_note' => $data['decision_note'] ?? null,
                    'updated_at' => now(),
                ]);

                if ($locked->subject_id) {
                    if ($locked->subject_type === 'purchase_requisition') {
                        DB::table('purchase_requisitions')
                            ->where('id', $locked->subject_id)
                            ->where('tenant_id', $tenantId)
                            ->update([
                                'status' => $data['decision'],
                                'approved_by' => $data['decision'] === 'approved' ? $request->user()?->id : null,
                                'approved_at' => $data['decision'] === 'approved' ? now() : null,
                                'updated_at' => now(),
                            ]);
                        if ($data['decision'] === 'approved') {
                            $profile = TenantSettings::forTenant($tenantId);
                            if (($profile['procurement']['rfq_send_mode'] ?? 'manual') === 'auto') {
                                $pr = DB::table('purchase_requisitions')->where('id', $locked->subject_id)->first();
                                if ($pr) {
                                    $autoRfq = WorkflowNotifier::createAutoRfqForRequisition($tenantId, $pr, $request->user()?->id);
                                }
                            }
                        }
                    } elseif ($locked->subject_type === 'supplier_quotation') {
                        DB::table('supplier_quotations')
                            ->where('id', $locked->subject_id)
                            ->where('tenant_id', $tenantId)
                            ->whereNotIn('status', ['accepted', 'selected', 'converted'])
                            ->update([
                                'status' => $data['decision'] === 'approved' ? 'selected' : 'rejected',
                                'selected_by' => $data['decision'] === 'approved' ? $request->user()?->id : null,
                                'selected_at' => $data['decision'] === 'approved' ? now() : null,
                                'updated_at' => now(),
                            ]);
                    } elseif ($locked->subject_type === 'purchase_order') {
                        DB::table('purchase_orders')
                            ->where('id', $locked->subject_id)
                            ->where('tenant_id', $tenantId)
                            ->whereIn('status', ['draft', 'submitted'])
                            ->update([
                                'status' => $data['decision'] === 'approved' ? 'approved' : 'cancelled',
                                'updated_at' => now(),
                            ]);
                    } elseif ($locked->subject_type === 'goods_receipt' && Schema::hasColumn('goods_receipts', 'approved_by')) {
                        DB::table('goods_receipts')
                            ->where('id', $locked->subject_id)
                            ->where('tenant_id', $tenantId)
                            ->update([
                                'approved_by' => $data['decision'] === 'approved' ? $request->user()?->id : null,
                                'approved_at' => $data['decision'] === 'approved' ? now() : null,
                                'updated_at' => now(),
                            ]);
                    } elseif ($locked->subject_type === 'stock_transfer') {
                        DB::table('stock_transfers')
                            ->where('id', $locked->subject_id)
                            ->where('tenant_id', $tenantId)
                            ->whereIn('status', ['draft', 'requested'])
                            ->update([
                                'status' => $data['decision'] === 'approved' ? 'approved' : 'rejected',
                                'updated_at' => now(),
                            ]);
                    }
                }
            });
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'resource.not_found') {
                return ApiResponse::error('resource.not_found', 'Approval request not found.', 404);
            }
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            throw $e;
        }

        AuditLog::write($tenantId, $request->user()?->id, 'approval.decided', $approval, [
            'family' => $row?->family,
            'decision' => $data['decision'],
        ]);

        $updated = DB::table('approval_requests')->where('id', $approval)->first();
        if ($updated) {
            $updated->auto_rfq = $autoRfq;
        }

        return ApiResponse::ok($updated);
    }

    public function operationalExceptions(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $inTransitTransfers = DB::table('stock_transfers')
            ->where('tenant_id', $tenantId)
            ->where('status', 'in_transit')
            ->count();

        $pendingApprovals = Schema::hasTable('approval_requests')
            ? DB::table('approval_requests')->where('tenant_id', $tenantId)->where('status', 'pending')->count()
            : 0;

        $failedNotifications = Schema::hasTable('notification_logs')
            ? DB::table('notification_logs')->where('tenant_id', $tenantId)->where('status', 'failed')->count()
            : 0;

        $grnExceptions = Schema::hasTable('goods_receipt_lines')
            ? DB::table('goods_receipt_lines')
                ->join('goods_receipts', 'goods_receipts.id', '=', 'goods_receipt_lines.goods_receipt_id')
                ->where('goods_receipts.tenant_id', $tenantId)
                ->whereNotNull('goods_receipt_lines.exception')
                ->count()
            : 0;

        return ApiResponse::ok([
            'in_transit_transfers' => $inTransitTransfers,
            'pending_approvals' => $pendingApprovals,
            'failed_notifications' => $failedNotifications,
            'grn_exceptions' => $grnExceptions,
        ]);
    }

    // =========================================================================
    // 4. WAREHOUSE BINS, PUT-AWAY, CONDITION BUCKETS & 6-STAGE TRANSFERS
    // =========================================================================

    public function bins(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $bins = DB::table('warehouse_bins')
            ->where('store_id', $storeModel->id)
            ->orderBy('zone')
            ->orderBy('bin_code')
            ->get();

        $locCapsByCode = Schema::hasTable('warehouse_locations')
            ? DB::table('warehouse_locations')
                ->where('store_id', $storeModel->id)
                ->whereNotNull('max_capacity_units')
                ->pluck('max_capacity_units', 'code')
            : collect();

        $balances = DB::table('warehouse_bin_balances')
            ->join('store_items', 'store_items.id', '=', 'warehouse_bin_balances.store_item_id')
            ->where('warehouse_bin_balances.store_id', $storeModel->id)
            ->where('warehouse_bin_balances.qty', '>', 0)
            ->get([
                'warehouse_bin_balances.*',
                'store_items.sku',
                'store_items.name_override',
            ])
            ->groupBy('bin_id');

        $payload = $bins->map(function ($b) use ($balances, $locCapsByCode) {
            $items = ($balances[$b->id] ?? collect())->values();
            $b->total_qty = (float) $items->sum('qty');
            $b->items = $items;
            $rawBinCap = property_exists($b, 'max_capacity_units') ? $b->max_capacity_units : null;
            $locCap = $locCapsByCode->get((string) $b->bin_code);
            $b->max_capacity_units = $rawBinCap !== null
                ? (int) $rawBinCap
                : ($locCap !== null ? (int) round((float) $locCap) : null);

            return $b;
        });

        // Compute unbinned stock queue: items at this store with on_hand > 0 and on_hand - binned_qty > 0
        $binnedByItem = DB::table('warehouse_bin_balances')
            ->where('store_id', $storeModel->id)
            ->where('qty', '>', 0)
            ->groupBy('store_item_id')
            ->selectRaw('store_item_id, COALESCE(SUM(qty), 0) as binned_qty')
            ->pluck('binned_qty', 'store_item_id')
            ->map(static fn ($v): float => (float) $v)
            ->all();

        $stockedItems = DB::table('stock_balances as sb')
            ->join('store_items as si', 'si.id', '=', 'sb.store_item_id')
            ->where('sb.store_id', $storeModel->id)
            ->where('si.store_id', $storeModel->id)
            ->where('si.tenant_id', $storeModel->tenant_id)
            ->whereNull('si.deleted_at')
            ->where('sb.on_hand', '>', 0)
            ->get([
                'si.id as store_item_id',
                'si.sku',
                'si.name_override',
                'si.master_product_id',
                'sb.on_hand',
            ]);

        $masterIds = $stockedItems->pluck('master_product_id')->filter()->unique()->values()->all();
        $masterNames = $masterIds !== []
            ? Product::query()->whereIn('id', $masterIds)->pluck('name', 'id')
            : collect();

        $unbinnedItems = [];
        foreach ($stockedItems as $si) {
            $itemId = (string) $si->store_item_id;
            $onHand = round((float) $si->on_hand, 3);
            $binnedQty = round((float) ($binnedByItem[$itemId] ?? 0.0), 3);
            $unbinnedQty = round($onHand - $binnedQty, 3);
            if ($unbinnedQty <= 0.0001) {
                continue;
            }
            $masterName = $si->master_product_id ? ($masterNames[$si->master_product_id] ?? null) : null;
            $unbinnedItems[] = [
                'store_item_id' => $itemId,
                'sku' => (string) ($si->sku ?? ''),
                'name' => (string) ($si->name_override ?: ($masterName ?: ($si->sku ?: 'Item'))),
                'on_hand' => $onHand,
                'binned_qty' => $binnedQty,
                'unbinned_qty' => $unbinnedQty,
            ];
        }
        usort($unbinnedItems, static fn (array $a, array $b): int => $b['unbinned_qty'] <=> $a['unbinned_qty']);
        $unbinnedItems = array_slice($unbinnedItems, 0, 100);

        if ($request->filled('page') || $request->filled('per_page')) {
            $page = max(1, (int) $request->query('page', 1));
            $perPage = max(1, min(100, (int) $request->query('per_page', 25)));
            $total = $payload->count();

            $response = ApiResponse::paginated($payload->forPage($page, $perPage)->values(), $total, $page, $perPage);
            $body = $response->getData(true);
            $body['meta']['unbinned_items'] = $unbinnedItems;
            $body['unbinned_items'] = $unbinnedItems;
            $response->setData($body);

            return $response;
        }

        $response = ApiResponse::ok($payload, 200, ['unbinned_items' => $unbinnedItems]);
        $body = $response->getData(true);
        $body['unbinned_items'] = $unbinnedItems;
        $response->setData($body);

        return $response;
    }

    public function storeBin(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $data = $request->validate([
            'zone' => ['required', 'string', 'max:80'],
            'aisle' => ['nullable', 'string', 'max:80'],
            'rack' => ['nullable', 'string', 'max:80'],
            'shelf' => ['nullable', 'string', 'max:80'],
            'bin_code' => ['required', 'string', 'max:80'],
            'status' => ['nullable', Rule::in(['active', 'inactive'])],
            'max_capacity_units' => ['nullable', 'integer', 'min:1', 'max:1000000'],
        ]);
        $binCode = strtoupper(trim($data['bin_code']));
        $exists = DB::table('warehouse_bins')
            ->where('store_id', $storeModel->id)
            ->where('bin_code', $binCode)
            ->exists();
        if ($exists) {
            return ApiResponse::error('conflict.duplicate_bin', 'A bin with this code already exists in this location.', 422);
        }

        $id = (string) Str::uuid7();
        $insert = [
            'id' => $id,
            'tenant_id' => $storeModel->tenant_id,
            'store_id' => $storeModel->id,
            'zone' => trim($data['zone']),
            'aisle' => $data['aisle'] ?? null,
            'rack' => $data['rack'] ?? null,
            'shelf' => $data['shelf'] ?? null,
            'bin_code' => $binCode,
            'status' => $data['status'] ?? 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('warehouse_bins', 'max_capacity_units')) {
            $insert['max_capacity_units'] = array_key_exists('max_capacity_units', $data) && $data['max_capacity_units'] !== null
                ? (int) $data['max_capacity_units']
                : null;
        }
        DB::table('warehouse_bins')->insert($insert);

        if (array_key_exists('max_capacity_units', $data) && Schema::hasTable('warehouse_locations')) {
            DB::table('warehouse_locations')
                ->where('store_id', $storeModel->id)
                ->where('code', $binCode)
                ->update([
                    'max_capacity_units' => $data['max_capacity_units'] !== null ? (int) $data['max_capacity_units'] : null,
                    'updated_at' => now(),
                ]);
        }

        AuditLog::write($storeModel->tenant_id, $request->user()?->id, 'warehouse.bin_created', $id, [
            'bin_code' => $binCode,
            'max_capacity_units' => $data['max_capacity_units'] ?? null,
        ]);

        return ApiResponse::ok(DB::table('warehouse_bins')->where('id', $id)->first(), 201);
    }

    public function updateBin(Request $request, string $store, string $bin): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $existing = DB::table('warehouse_bins')
            ->where('id', $bin)
            ->where('store_id', $storeModel->id)
            ->where('tenant_id', $storeModel->tenant_id)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Storage bin not found in this location.', 404);
        }

        $data = $request->validate([
            'zone' => ['sometimes', 'required', 'string', 'max:80'],
            'aisle' => ['sometimes', 'nullable', 'string', 'max:80'],
            'rack' => ['sometimes', 'nullable', 'string', 'max:80'],
            'shelf' => ['sometimes', 'nullable', 'string', 'max:80'],
            'bin_code' => ['sometimes', 'required', 'string', 'max:80'],
            'status' => ['sometimes', Rule::in(['active', 'inactive'])],
            'max_capacity_units' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:1000000'],
        ]);

        $newCode = array_key_exists('bin_code', $data)
            ? strtoupper(trim((string) $data['bin_code']))
            : (string) $existing->bin_code;

        if ($newCode !== (string) $existing->bin_code) {
            $dup = DB::table('warehouse_bins')
                ->where('store_id', $storeModel->id)
                ->where('bin_code', $newCode)
                ->where('id', '!=', $bin)
                ->exists();
            if ($dup) {
                return ApiResponse::error('conflict.duplicate_bin', 'A bin with this code already exists in this location.', 422);
            }
        }

        $updates = ['updated_at' => now()];
        if (array_key_exists('zone', $data)) {
            $updates['zone'] = trim((string) $data['zone']);
        }
        foreach (['aisle', 'rack', 'shelf'] as $field) {
            if (array_key_exists($field, $data)) {
                $val = $data[$field];
                $updates[$field] = ($val !== null && trim((string) $val) !== '') ? trim((string) $val) : null;
            }
        }
        if (array_key_exists('bin_code', $data)) {
            $updates['bin_code'] = $newCode;
        }
        if (array_key_exists('status', $data)) {
            $updates['status'] = (string) $data['status'];
        }
        if (array_key_exists('max_capacity_units', $data) && Schema::hasColumn('warehouse_bins', 'max_capacity_units')) {
            $updates['max_capacity_units'] = $data['max_capacity_units'] !== null ? (int) $data['max_capacity_units'] : null;
        }

        DB::transaction(function () use ($bin, $storeModel, $existing, $updates, $newCode, $data): void {
            DB::table('warehouse_bins')->where('id', $bin)->update($updates);

            if (Schema::hasTable('warehouse_locations')) {
                $locRow = DB::table('warehouse_locations')
                    ->where('store_id', $storeModel->id)
                    ->where('code', (string) $existing->bin_code)
                    ->first(['id']);
                if ($locRow) {
                    $locUpd = ['updated_at' => now()];
                    if (array_key_exists('zone', $updates)) {
                        $locUpd['zone'] = $updates['zone'];
                    }
                    foreach (['aisle', 'rack', 'shelf'] as $field) {
                        if (array_key_exists($field, $updates)) {
                            $locUpd[$field] = $updates[$field];
                        }
                    }
                    if (array_key_exists('status', $updates)) {
                        $locUpd['is_active'] = $updates['status'] === 'active';
                    }
                    if (array_key_exists('max_capacity_units', $data)) {
                        $locUpd['max_capacity_units'] = $data['max_capacity_units'] !== null ? (int) $data['max_capacity_units'] : null;
                    }
                    if ($newCode !== (string) $existing->bin_code) {
                        $locDup = DB::table('warehouse_locations')
                            ->where('store_id', $storeModel->id)
                            ->where('code', $newCode)
                            ->where('id', '!=', $locRow->id)
                            ->exists();
                        if (! $locDup) {
                            $locUpd['code'] = $newCode;
                        }
                    }
                    DB::table('warehouse_locations')->where('id', $locRow->id)->update($locUpd);
                }
            }
        });

        AuditLog::write($storeModel->tenant_id, $request->user()?->id, 'warehouse.bin_updated', $bin, [
            'store_id' => (string) $storeModel->id,
            'bin_code' => $newCode,
            'after' => $updates,
        ]);

        $updated = DB::table('warehouse_bins')->where('id', $bin)->first();
        if ($updated) {
            $items = DB::table('warehouse_bin_balances')
                ->join('store_items', 'store_items.id', '=', 'warehouse_bin_balances.store_item_id')
                ->where('warehouse_bin_balances.store_id', $storeModel->id)
                ->where('warehouse_bin_balances.bin_id', $bin)
                ->where('warehouse_bin_balances.qty', '>', 0)
                ->get(['warehouse_bin_balances.*', 'store_items.sku', 'store_items.name_override'])
                ->values();
            $updated->total_qty = (float) $items->sum('qty');
            $updated->items = $items;
        }

        return ApiResponse::ok($updated);
    }

    public function deleteBin(Request $request, string $store, string $bin): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $existing = DB::table('warehouse_bins')
            ->where('id', $bin)
            ->where('store_id', $storeModel->id)
            ->where('tenant_id', $storeModel->tenant_id)
            ->first();
        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Storage bin not found in this location.', 404);
        }

        $binnedQty = (float) DB::table('warehouse_bin_balances')
            ->where('store_id', $storeModel->id)
            ->where('bin_id', $bin)
            ->sum('qty');
        if ($binnedQty > 0.0001) {
            return ApiResponse::error(
                'bin.not_empty',
                'Move or clear units out of this bin before deleting.',
                422,
                ['total_qty' => $binnedQty],
            );
        }

        DB::transaction(function () use ($storeModel, $bin): void {
            DB::table('warehouse_bin_balances')
                ->where('store_id', $storeModel->id)
                ->where('bin_id', $bin)
                ->where('qty', '<=', 0)
                ->delete();
            DB::table('warehouse_bins')
                ->where('id', $bin)
                ->where('store_id', $storeModel->id)
                ->delete();
        });

        AuditLog::write($storeModel->tenant_id, $request->user()?->id, 'warehouse.bin_deleted', $bin, [
            'store_id' => (string) $storeModel->id,
            'bin_code' => (string) $existing->bin_code,
        ]);

        return ApiResponse::ok(['deleted' => true, 'id' => $bin]);
    }

    public function transferBin(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $data = $request->validate([
            'from_bin_id' => ['required', 'uuid'],
            'to_bin_id' => ['required', 'uuid', 'different:from_bin_id'],
            'store_item_id' => ['required', 'uuid'],
            'qty' => ['required', 'numeric', 'gt:0'],
            'notes' => ['nullable', 'string', 'max:240'],
        ]);

        $qty = round((float) $data['qty'], 3);
        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;

        try {
            $result = DB::transaction(function () use ($storeModel, $data, $qty, $actorId, $notes): array {
                $fromBin = DB::table('warehouse_bins')
                    ->where('id', $data['from_bin_id'])
                    ->where('store_id', $storeModel->id)
                    ->where('tenant_id', $storeModel->tenant_id)
                    ->lockForUpdate()
                    ->first();
                if (! $fromBin) {
                    throw new \RuntimeException('resource.not_found:Source storage bin not found in this location.');
                }

                $toBin = DB::table('warehouse_bins')
                    ->where('id', $data['to_bin_id'])
                    ->where('store_id', $storeModel->id)
                    ->where('tenant_id', $storeModel->tenant_id)
                    ->lockForUpdate()
                    ->first();
                if (! $toBin) {
                    throw new \RuntimeException('resource.not_found:Destination storage bin not found in this location.');
                }
                if ((string) ($toBin->status ?? 'active') !== 'active') {
                    throw new \RuntimeException('validation.failed:Destination bin is inactive.');
                }

                $item = StoreItem::query()
                    ->where('id', $data['store_item_id'])
                    ->where('store_id', $storeModel->id)
                    ->where('tenant_id', $storeModel->tenant_id)
                    ->first();
                if (! $item) {
                    throw new \RuntimeException('resource.not_found:Item not found in this location.');
                }

                $sourceRows = DB::table('warehouse_bin_balances')
                    ->where('store_id', $storeModel->id)
                    ->where('bin_id', $fromBin->id)
                    ->where('store_item_id', $item->id)
                    ->where('qty', '>', 0)
                    ->orderBy('created_at')
                    ->lockForUpdate()
                    ->get();

                $sourceAvailable = (float) $sourceRows->sum('qty');
                if ($sourceAvailable + 0.0001 < $qty) {
                    throw new \RuntimeException("bin.insufficient_qty:Source bin {$fromBin->bin_code} only has {$sourceAvailable} unit(s) of this item.");
                }

                // Resolve destination bin capacity from warehouse_bins.max_capacity_units (fallback warehouse_locations)
                $destCap = property_exists($toBin, 'max_capacity_units') && $toBin->max_capacity_units !== null
                    ? (float) $toBin->max_capacity_units
                    : null;
                if ($destCap === null && Schema::hasTable('warehouse_locations')) {
                    $locCap = DB::table('warehouse_locations')
                        ->where('store_id', $storeModel->id)
                        ->where('code', $toBin->bin_code)
                        ->value('max_capacity_units');
                    if ($locCap !== null && (float) $locCap > 0) {
                        $destCap = (float) $locCap;
                    }
                }

                $destTotalBefore = (float) DB::table('warehouse_bin_balances')
                    ->where('store_id', $storeModel->id)
                    ->where('bin_id', $toBin->id)
                    ->lockForUpdate()
                    ->sum('qty');

                if ($destCap !== null && $destCap > 0 && ($destTotalBefore + $qty > $destCap + 0.0001)) {
                    $remaining = max(0.0, round($destCap - $destTotalBefore, 3));
                    throw new \RuntimeException("bin.capacity_exceeded:Bin {$toBin->bin_code} capacity exceeded (max {$destCap} units, remaining {$remaining}).");
                }

                $remainingToMove = $qty;
                $movedBatchId = null;
                foreach ($sourceRows as $sRow) {
                    if ($remainingToMove <= 0.0001) {
                        break;
                    }
                    $take = min((float) $sRow->qty, $remainingToMove);
                    if ($movedBatchId === null && ! empty($sRow->batch_id)) {
                        $movedBatchId = (string) $sRow->batch_id;
                    }
                    $nextSrcQty = max(0.0, round((float) $sRow->qty - $take, 3));
                    DB::table('warehouse_bin_balances')->where('id', $sRow->id)->update([
                        'qty' => $nextSrcQty <= 0.0001 ? 0.0 : $nextSrcQty,
                        'updated_at' => now(),
                    ]);
                    $remainingToMove = round($remainingToMove - $take, 3);
                }

                $destBal = DB::table('warehouse_bin_balances')
                    ->where('store_id', $storeModel->id)
                    ->where('bin_id', $toBin->id)
                    ->where('store_item_id', $item->id)
                    ->where('status', 'available')
                    ->lockForUpdate()
                    ->first();

                if ($destBal) {
                    DB::table('warehouse_bin_balances')->where('id', $destBal->id)->update([
                        'qty' => round((float) $destBal->qty + $qty, 3),
                        'updated_at' => now(),
                    ]);
                } else {
                    DB::table('warehouse_bin_balances')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $storeModel->tenant_id,
                        'store_id' => $storeModel->id,
                        'bin_id' => $toBin->id,
                        'store_item_id' => $item->id,
                        'batch_id' => $movedBatchId,
                        'qty' => $qty,
                        'status' => 'available',
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }

                if (Schema::hasTable('putaway_movements')) {
                    DB::table('putaway_movements')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $storeModel->tenant_id,
                        'store_id' => $storeModel->id,
                        'goods_receipt_id' => null,
                        'store_item_id' => $item->id,
                        'batch_id' => $movedBatchId,
                        'bin_id' => $toBin->id,
                        'qty' => $qty,
                        'scanned_barcode' => null,
                        'status' => 'completed',
                        'client_uuid' => (string) Str::uuid7(),
                        'user_id' => $actorId,
                        'notes' => trim("Re-slot from {$fromBin->bin_code} → {$toBin->bin_code}".($notes ? " · {$notes}" : '')),
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }

                $fromItemQty = (float) DB::table('warehouse_bin_balances')
                    ->where('store_id', $storeModel->id)
                    ->where('bin_id', $fromBin->id)
                    ->where('store_item_id', $item->id)
                    ->sum('qty');
                $toItemQty = (float) DB::table('warehouse_bin_balances')
                    ->where('store_id', $storeModel->id)
                    ->where('bin_id', $toBin->id)
                    ->where('store_item_id', $item->id)
                    ->sum('qty');
                $fromTotal = (float) DB::table('warehouse_bin_balances')
                    ->where('store_id', $storeModel->id)
                    ->where('bin_id', $fromBin->id)
                    ->sum('qty');
                $toTotal = (float) DB::table('warehouse_bin_balances')
                    ->where('store_id', $storeModel->id)
                    ->where('bin_id', $toBin->id)
                    ->sum('qty');

                return [
                    'from_bin_id' => (string) $fromBin->id,
                    'from_bin_code' => (string) $fromBin->bin_code,
                    'to_bin_id' => (string) $toBin->id,
                    'to_bin_code' => (string) $toBin->bin_code,
                    'store_item_id' => (string) $item->id,
                    'qty' => $qty,
                    'from_bin_qty' => round($fromItemQty, 3),
                    'to_bin_qty' => round($toItemQty, 3),
                    'from_bin_total_qty' => round($fromTotal, 3),
                    'to_bin_total_qty' => round($toTotal, 3),
                ];
            });
        } catch (\RuntimeException $e) {
            [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());
            $httpStatus = $code === 'resource.not_found' ? 404 : 422;

            return ApiResponse::error($code, $msg, $httpStatus);
        }

        AuditLog::write($storeModel->tenant_id, $actorId, 'warehouse.bin_transferred', (string) $data['from_bin_id'], [
            'store_id' => (string) $storeModel->id,
            'from_bin_id' => (string) $data['from_bin_id'],
            'to_bin_id' => (string) $data['to_bin_id'],
            'store_item_id' => (string) $data['store_item_id'],
            'qty' => $qty,
            'notes' => $notes,
        ]);

        return ApiResponse::ok($result);
    }

    public function putaways(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $rows = DB::table('putaway_movements')
            ->join('warehouse_bins', 'warehouse_bins.id', '=', 'putaway_movements.bin_id')
            ->join('store_items', 'store_items.id', '=', 'putaway_movements.store_item_id')
            ->where('putaway_movements.store_id', $storeModel->id)
            ->orderByDesc('putaway_movements.created_at')
            ->limit(100)
            ->get([
                'putaway_movements.*',
                'warehouse_bins.zone',
                'warehouse_bins.bin_code',
                'store_items.sku',
                'store_items.name_override as item_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storePutaway(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $data = $request->validate([
            'client_uuid' => ['required', 'uuid'],
            'bin_id' => ['required', 'uuid'],
            'store_item_id' => ['required', 'uuid'],
            'goods_receipt_id' => ['nullable', 'uuid'],
            'batch_id' => ['nullable', 'uuid'],
            'qty' => ['required', 'numeric', 'gt:0'],
            'scanned_barcode' => ['nullable', 'string', 'max:120'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $existing = DB::table('putaway_movements')
            ->where('tenant_id', $storeModel->tenant_id)
            ->where('client_uuid', $data['client_uuid'])
            ->first();
        if ($existing) {
            return ApiResponse::ok($existing);
        }

        $bin = DB::table('warehouse_bins')->where('id', $data['bin_id'])->where('store_id', $storeModel->id)->first();
        if (! $bin) {
            return ApiResponse::error('resource.not_found', 'Storage bin not found in this location.', 404);
        }
        $item = StoreItem::query()->where('id', $data['store_item_id'])->where('store_id', $storeModel->id)->first();
        if (! $item) {
            return ApiResponse::error('resource.not_found', 'Item not found in this location.', 404);
        }

        $onHand = (float) (DB::table('stock_balances')->where('store_item_id', $item->id)->value('on_hand') ?? 0);
        $alreadyPutAway = (float) DB::table('warehouse_bin_balances')
            ->where('store_id', $storeModel->id)
            ->where('store_item_id', $item->id)
            ->sum('qty');

        if ($alreadyPutAway + (float) $data['qty'] > $onHand + 0.0001) {
            return ApiResponse::error(
                'putaway.exceeds_on_hand',
                'Put-away quantity exceeds received on-hand stock. Post an authorised goods receipt first.',
                422
            );
        }

        // Enforce max_capacity_units if configured on warehouse_bins or corresponding warehouse_locations (INV-18)
        $maxUnits = property_exists($bin, 'max_capacity_units') && $bin->max_capacity_units !== null && (float) $bin->max_capacity_units > 0
            ? (float) $bin->max_capacity_units
            : null;
        if ($maxUnits === null && Schema::hasTable('warehouse_locations')) {
            $locMeta = DB::table('warehouse_locations')
                ->where('store_id', $storeModel->id)
                ->where('code', $bin->bin_code)
                ->first(['max_capacity_units']);
            if ($locMeta && $locMeta->max_capacity_units !== null && (float) $locMeta->max_capacity_units > 0) {
                $maxUnits = (float) $locMeta->max_capacity_units;
            }
        }
        if ($maxUnits !== null) {
            $currentBinUnits = (float) DB::table('warehouse_bin_balances')
                ->where('store_id', $storeModel->id)
                ->where('bin_id', $bin->id)
                ->sum('qty');
            if ($currentBinUnits + (float) $data['qty'] > $maxUnits + 0.0001) {
                $remaining = max(0.0, $maxUnits - $currentBinUnits);

                return ApiResponse::error(
                    'bin.capacity_exceeded',
                    "Bin {$bin->bin_code} capacity exceeded (max {$maxUnits} units, remaining {$remaining}).",
                    422,
                    [
                        'bin_code' => $bin->bin_code,
                        'max_capacity_units' => $maxUnits,
                        'current_units' => $currentBinUnits,
                        'remaining_units' => $remaining,
                    ],
                );
            }
        }

        $id = (string) Str::uuid7();
        DB::transaction(function () use ($id, $storeModel, $data, $request) {
            DB::table('putaway_movements')->insert([
                'id' => $id,
                'tenant_id' => $storeModel->tenant_id,
                'store_id' => $storeModel->id,
                'goods_receipt_id' => $data['goods_receipt_id'] ?? null,
                'store_item_id' => $data['store_item_id'],
                'batch_id' => $data['batch_id'] ?? null,
                'bin_id' => $data['bin_id'],
                'qty' => (float) $data['qty'],
                'scanned_barcode' => $data['scanned_barcode'] ?? null,
                'status' => 'completed',
                'client_uuid' => $data['client_uuid'],
                'user_id' => $request->user()?->id,
                'notes' => $data['notes'] ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $existingBal = DB::table('warehouse_bin_balances')
                ->where('store_id', $storeModel->id)
                ->where('bin_id', $data['bin_id'])
                ->where('store_item_id', $data['store_item_id'])
                ->where('status', 'available')
                ->lockForUpdate()
                ->first();

            if ($existingBal) {
                DB::table('warehouse_bin_balances')->where('id', $existingBal->id)->update([
                    'qty' => (float) $existingBal->qty + (float) $data['qty'],
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('warehouse_bin_balances')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $storeModel->tenant_id,
                    'store_id' => $storeModel->id,
                    'bin_id' => $data['bin_id'],
                    'store_item_id' => $data['store_item_id'],
                    'batch_id' => $data['batch_id'] ?? null,
                    'qty' => (float) $data['qty'],
                    'status' => 'available',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });

        AuditLog::write($storeModel->tenant_id, $request->user()?->id, 'warehouse.putaway', $id, [
            'bin_id' => $data['bin_id'],
            'store_item_id' => $data['store_item_id'],
            'qty' => (float) $data['qty'],
        ]);

        return ApiResponse::ok(DB::table('putaway_movements')->where('id', $id)->first(), 201);
    }

    public function conditionBuckets(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $rows = DB::table('stock_condition_buckets')
            ->join('store_items', 'store_items.id', '=', 'stock_condition_buckets.store_item_id')
            ->where('stock_condition_buckets.store_id', $storeModel->id)
            ->orderByDesc('stock_condition_buckets.created_at')
            ->limit(100)
            ->get([
                'stock_condition_buckets.*',
                'store_items.sku',
                'store_items.name_override as item_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function storeConditionBucket(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $data = $request->validate([
            'store_item_id' => ['required', 'uuid'],
            'batch_id' => ['nullable', 'uuid'],
            'condition' => ['required', Rule::in(['damaged', 'expired', 'near_expiry', 'quarantined', 'write_off'])],
            'qty' => ['required', 'numeric', 'gt:0'],
            'reason' => ['required', 'string', 'max:255'],
        ]);

        $item = StoreItem::query()->where('id', $data['store_item_id'])->where('store_id', $storeModel->id)->first();
        if (! $item) {
            return ApiResponse::error('resource.not_found', 'Item not found in this location.', 404);
        }

        $id = (string) Str::uuid7();
        try {
            DB::transaction(function () use ($id, $storeModel, $item, $data, $request) {
                // Near-expiry remains sellable unless quarantined/expired; the other four segregate out of sellable on_hand via ledger.
                if (in_array($data['condition'], ['damaged', 'expired', 'quarantined', 'write_off'], true)) {
                    $segCost = (int) ($item->cost_paise ?? 0);
                    $this->stock->post(
                        $item,
                        -1 * (float) $data['qty'],
                        $data['condition'],
                        $segCost > 0 ? $segCost : null,
                        false,
                        'manual_segregation',
                        $id,
                        $request->user()?->id ? (string) $request->user()->id : null,
                        null,
                        $data['condition'],
                        $data['reason'],
                    );

                    if (! empty($data['batch_id']) && Schema::hasTable('stock_batches')) {
                        $batch = DB::table('stock_batches')
                            ->where('id', $data['batch_id'])
                            ->where('tenant_id', $storeModel->tenant_id)
                            ->where('store_item_id', $item->id)
                            ->lockForUpdate()
                            ->first();
                        if ($batch) {
                            $newRem = max(0.0, (float) $batch->qty_remaining - (float) $data['qty']);
                            $batchUpdate = [
                                'qty_remaining' => $newRem <= 0.0001 ? 0.0 : $newRem,
                                'updated_at' => now(),
                            ];
                            if ($newRem <= 0.0001) {
                                $batchUpdate['status'] = $data['condition'] === 'expired' ? 'expired' : 'depleted';
                            }
                            DB::table('stock_batches')->where('id', $batch->id)->update($batchUpdate);
                        }
                    }
                }

                DB::table('stock_condition_buckets')->insert([
                    'id' => $id,
                    'tenant_id' => $storeModel->tenant_id,
                    'store_id' => $storeModel->id,
                    'store_item_id' => $item->id,
                    'batch_id' => $data['batch_id'] ?? null,
                    'condition' => $data['condition'],
                    'qty' => (float) $data['qty'],
                    'reason' => $data['reason'],
                    'reference_type' => 'manual_segregation',
                    'reference_id' => $id,
                    'user_id' => $request->user()?->id,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            });
        } catch (\RuntimeException $e) {
            return ApiResponse::error('conflict.insufficient_stock', 'Not enough sellable on-hand stock to segregate.', 422);
        }

        AuditLog::write($storeModel->tenant_id, $request->user()?->id, 'stock.condition_recorded', $id, [
            'condition' => $data['condition'],
            'qty' => (float) $data['qty'],
        ]);

        return ApiResponse::ok(DB::table('stock_condition_buckets')->where('id', $id)->first(), 201);
    }

    public function createTransferRequest(Request $request, string $store): JsonResponse
    {
        $sourceStore = $this->resolveStore($request, $store);
        if ($sourceStore instanceof JsonResponse) {
            return $sourceStore;
        }
        $data = $request->validate([
            'to_store_id' => ['required', 'uuid'],
            'transfer_type' => ['nullable', Rule::in(['replenishment', 'reverse_return', 'inter_store', 'emergency'])],
            'return_reason' => ['nullable', 'string', 'max:255'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'fleet_vehicle_id' => ['nullable', 'uuid'],
            'driver_id' => ['nullable', 'uuid'],
            'create_fleet_trip' => ['nullable', 'boolean'],
            'expected_eta_at' => ['nullable', 'date'],
            'as_draft' => ['nullable', 'boolean'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.requested_qty' => ['required', 'numeric', 'gt:0'],
            'vehicle_number' => ['nullable', 'string', 'max:60'],
            'route_name' => ['nullable', 'string', 'max:140'],
            'driver_name' => ['nullable', 'string', 'max:140'],
            'driver_phone' => ['nullable', 'string', 'max:40'],
            'carrier_name' => ['nullable', 'string', 'max:140'],
        ]);
        if ($data['to_store_id'] === $sourceStore->id) {
            return ApiResponse::error('validation.failed', 'Source and destination locations must be different.', 422);
        }
        $destStore = Store::query()->where('id', $data['to_store_id'])->where('tenant_id', $sourceStore->tenant_id)->first();
        if (! $destStore) {
            return ApiResponse::error('resource.not_found', 'Destination location not found.', 404);
        }

        // TRF-03: Verify every store_item_id belongs to $sourceStore->id and $sourceStore->tenant_id (prevents cross-tenant/cross-branch item IDOR)
        $lineItemIds = array_values(array_unique(array_map(static fn (array $l): string => (string) $l['store_item_id'], $data['lines'])));
        $sourceItemsById = DB::table('store_items')
            ->where('tenant_id', $sourceStore->tenant_id)
            ->where('store_id', $sourceStore->id)
            ->whereNull('deleted_at')
            ->whereIn('id', $lineItemIds)
            ->get(['id', 'sku', 'name_override', 'track_stock', 'details'])
            ->keyBy('id');
        if ($sourceItemsById->count() !== count($lineItemIds)) {
            return ApiResponse::error('validation.invalid_items', 'One or more transfer items do not belong to the selected source location.', 422);
        }

        // Per-warehouse auto_approve_transfers toggle (functional for both linked & unlinked warehouses):
        // - ON (true)  => transfer between warehouse & store is immediately 'approved'
        // - OFF (false) => transfer starts in 'draft' / 'requested' and waits for Warehouse or Store Manager approval
        $srcSettings = is_array($sourceStore->settings) ? $sourceStore->settings : [];
        $destSettings = is_array($destStore->settings) ? $destStore->settings : [];
        $srcAuto = $sourceStore->location_role === 'warehouse' && (
            (bool) ($sourceStore->auto_approve_transfers ?? false)
            || (bool) ($srcSettings['warehouse']['auto_approve_transfers'] ?? false)
            || (bool) ($srcSettings['auto_approve_transfers'] ?? false)
        );
        $destAuto = (
            ($destStore->location_role === 'warehouse' && (bool) ($destStore->auto_approve_transfers ?? false))
            || (bool) ($destSettings['warehouse']['auto_approve_transfers'] ?? false)
            || ($destStore->location_role === 'warehouse' && (bool) ($destSettings['auto_approve_transfers'] ?? false))
        );
        $autoApprove = ($srcAuto || $destAuto) && ! $request->boolean('as_draft');
        $initialStatus = $autoApprove
            ? 'approved'
            : ($request->boolean('as_draft') ? 'draft' : 'requested');

        // Validate requested quantities against available source stock when submitting a non-draft transfer
        $negPolicy = strtolower(trim((string) ($srcSettings['inventory']['allow_negative_stock'] ?? 'block')));
        if ($initialStatus !== 'draft' && $negPolicy !== 'allow') {
            $requestedByItem = [];
            foreach ($data['lines'] as $l) {
                $iid = (string) $l['store_item_id'];
                $requestedByItem[$iid] = ($requestedByItem[$iid] ?? 0.0) + (float) $l['requested_qty'];
            }
            $balancesByItem = DB::table('stock_balances')
                ->where('store_id', $sourceStore->id)
                ->whereIn('store_item_id', $lineItemIds)
                ->get(['store_item_id', 'on_hand', 'reserved'])
                ->keyBy('store_item_id');

            foreach ($requestedByItem as $iid => $reqQty) {
                $si = $sourceItemsById->get($iid);
                if (! $si) {
                    continue;
                }
                $details = is_string($si->details ?? null) ? (json_decode($si->details, true) ?: []) : (is_array($si->details ?? null) ? $si->details : []);
                $isUntracked = ! (bool) $si->track_stock
                    || ! empty($details['always_in_stock'])
                    || in_array(strtolower(trim((string) ($details['type'] ?? $details['product_type'] ?? ''))), ['service', 'service product'], true);
                if ($isUntracked) {
                    continue;
                }
                $bal = $balancesByItem->get($iid);
                $available = max(0.0, (float) ($bal->on_hand ?? 0) - (float) ($bal->reserved ?? 0));
                if ($reqQty > $available + 0.0001) {
                    $label = trim((string) ($si->name_override ?: $si->sku ?: $iid));

                    return ApiResponse::error(
                        'conflict.insufficient_stock',
                        "Requested quantity ({$reqQty}) exceeds available stock ({$available}) at source location for {$label}.",
                        422,
                    );
                }
            }
        }

        // Resolve optional fleet vehicle & assigned driver without overwriting explicit overrides
        $fleetVehicleId = ! empty($data['fleet_vehicle_id']) ? (string) $data['fleet_vehicle_id'] : null;
        $driverId = ! empty($data['driver_id']) ? (string) $data['driver_id'] : null;
        $vehicleNumber = trim((string) ($data['vehicle_number'] ?? '')) !== '' ? trim((string) $data['vehicle_number']) : null;
        $driverName = trim((string) ($data['driver_name'] ?? '')) !== '' ? trim((string) $data['driver_name']) : null;
        $driverPhone = trim((string) ($data['driver_phone'] ?? '')) !== '' ? trim((string) $data['driver_phone']) : null;

        if ($fleetVehicleId !== null) {
            $resolvedFleet = $this->resolveFleetVehicleDetails((string) $sourceStore->tenant_id, $fleetVehicleId, [
                'vehicle_number' => $vehicleNumber,
                'driver_name' => $driverName,
                'driver_phone' => $driverPhone,
            ]);
            if ($resolvedFleet === null) {
                return ApiResponse::error('validation.invalid_vehicle', 'Selected fleet vehicle does not belong to this workspace.', 422);
            }
            $vehicleNumber = $resolvedFleet['vehicle_number'];
            $driverId = $driverId ?? $resolvedFleet['driver_id'];
            $driverName = $driverName ?? $resolvedFleet['driver_name'];
            $driverPhone = $driverPhone ?? $resolvedFleet['driver_phone'];
        }

        if ($driverId !== null) {
            $resolvedDriver = $this->resolveFleetDriverDetails((string) $sourceStore->tenant_id, $driverId, [
                'driver_name' => $driverName,
                'driver_phone' => $driverPhone,
            ]);
            if ($resolvedDriver === null) {
                return ApiResponse::error('validation.invalid_driver', 'Selected driver does not belong to this workspace.', 422);
            }
            $driverName = $resolvedDriver['driver_name'];
            $driverPhone = $resolvedDriver['driver_phone'];
        }

        $createFleetTrip = ! empty($data['create_fleet_trip']);
        $expectedEtaAt = ! empty($data['expected_eta_at']) ? (string) $data['expected_eta_at'] : null;

        $notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;

        $transferId = (string) Str::uuid7();
        $seq = DB::table('stock_transfers')->where('tenant_id', $sourceStore->tenant_id)->count() + 1;
        $number = 'TR-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;

        DB::transaction(function () use (
            $transferId,
            $number,
            $sourceStore,
            $destStore,
            $data,
            $initialStatus,
            $autoApprove,
            $actorId,
            $fleetVehicleId,
            $driverId,
            $vehicleNumber,
            $driverName,
            $driverPhone,
            $notes,
        ) {
            $header = [
                'id' => $transferId,
                'tenant_id' => $sourceStore->tenant_id,
                'from_store_id' => $sourceStore->id,
                'to_store_id' => $destStore->id,
                'status' => $initialStatus,
                'vehicle_number' => $vehicleNumber,
                'route_name' => $data['route_name'] ?? null,
                'driver_name' => $driverName,
                'driver_phone' => $driverPhone,
                'carrier_name' => $data['carrier_name'] ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('stock_transfers', 'fleet_vehicle_id')) {
                $header['fleet_vehicle_id'] = $fleetVehicleId;
            }
            if (Schema::hasColumn('stock_transfers', 'driver_id')) {
                $header['driver_id'] = $driverId;
            }
            if (Schema::hasColumn('stock_transfers', 'notes')) {
                $header['notes'] = $notes;
            }
            if ($autoApprove && Schema::hasColumn('stock_transfers', 'approved_at')) {
                $header['approved_at'] = now();
                if (Schema::hasColumn('stock_transfers', 'approved_by')) {
                    $header['approved_by'] = $actorId;
                }
            }
            if (Schema::hasColumn('stock_transfers', 'transfer_type')) {
                $header['transfer_type'] = $data['transfer_type'] ?? 'replenishment';
                $header['return_reason'] = $data['return_reason'] ?? null;
                $header['discrepancy_status'] = 'none';
            }
            if (Schema::hasColumn('stock_transfers', 'transfer_number')) {
                $header['transfer_number'] = $number;
            }
            DB::table('stock_transfers')->insert($header);

            foreach ($data['lines'] as $line) {
                DB::table('stock_transfer_lines')->insert([
                    'id' => (string) Str::uuid7(),
                    'transfer_id' => $transferId,
                    'store_item_id' => $line['store_item_id'],
                    'qty' => (float) $line['requested_qty'],
                    'requested_qty' => (float) $line['requested_qty'],
                    'approved_qty' => $autoApprove ? (float) $line['requested_qty'] : null,
                    'dispatched_qty' => null,
                    'received_qty' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        });

        AuditLog::write(
            $sourceStore->tenant_id,
            $request->user()?->id,
            $autoApprove ? 'transfer.auto_approved' : 'transfer.'.$initialStatus,
            $transferId
        );

        if (! $autoApprove && ApprovalGate::isFamilyEnabled($sourceStore->tenant_id, 'transfers')) {
            $approvalId = (string) Str::uuid7();
            DB::table('approval_requests')->insert([
                'id' => $approvalId,
                'tenant_id' => $sourceStore->tenant_id,
                'store_id' => $sourceStore->id,
                'family' => 'transfers',
                'subject_type' => 'stock_transfer',
                'subject_id' => $transferId,
                'amount_paise' => 0,
                'status' => 'pending',
                'reason' => "Stock transfer {$number}: {$sourceStore->name} → {$destStore->name}",
                'requested_by' => $request->user()?->id,
                'payload' => json_encode(['transfer_number' => $number, 'from_store_id' => $sourceStore->id, 'to_store_id' => $destStore->id]),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $task = DB::table('approval_requests')->where('id', $approvalId)->first();
            if ($task) {
                WorkflowNotifier::notifyApprovalRequired($sourceStore->tenant_id, $task);
            }
        }

        $createdTransfer = DB::table('stock_transfers')->where('id', $transferId)->first();
        if ($createdTransfer && $createFleetTrip) {
            $linkedTrip = $this->ensureLinkedFleetTripForTransfer(
                $createdTransfer,
                $sourceStore,
                $destStore,
                true,
                $expectedEtaAt,
                $actorId,
            );
            $createdTransfer = DB::table('stock_transfers')->where('id', $transferId)->first();
            if ($createdTransfer && $linkedTrip) {
                $createdTransfer->fleet_trip_number = (string) $linkedTrip->trip_number;
            }
        }

        if ($createdTransfer) {
            $this->dispatchTransferNotification(
                (string) $sourceStore->tenant_id,
                $createdTransfer,
                $initialStatus,
                $sourceStore->name,
                $destStore->name,
            );
        }

        return ApiResponse::ok($createdTransfer, 201);
    }

    /**
     * GET /api/v1/transfers
     */
    public function listAllTransfers(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $hasFleetTripCol = Schema::hasColumn('stock_transfers', 'fleet_trip_id') && Schema::hasTable('fleet_trips');
        $q = DB::table('stock_transfers as st')
            ->leftJoin('stores as src', 'src.id', '=', 'st.from_store_id')
            ->leftJoin('stores as dst', 'dst.id', '=', 'st.to_store_id')
            ->when($hasFleetTripCol, static fn ($qb) => $qb->leftJoin('fleet_trips as ft', 'ft.id', '=', 'st.fleet_trip_id'))
            ->where('st.tenant_id', $tenantId);

        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
        if ($assignedStoreIds !== null) {
            $q->where(function ($sub) use ($assignedStoreIds): void {
                $sub->whereIn('st.from_store_id', $assignedStoreIds)
                    ->orWhereIn('st.to_store_id', $assignedStoreIds);
            });
        }

        if ($from = $request->query('from_store_id')) {
            $q->where('st.from_store_id', $from);
        }
        if ($to = $request->query('to_store_id')) {
            $q->where('st.to_store_id', $to);
        }
        if ($status = $request->query('status')) {
            if ($status !== 'all') {
                $q->where('st.status', $status);
            }
        }
        $search = trim((string) $request->query('search', ''));
        if ($search !== '') {
            $needle = '%'.mb_strtolower($search).'%';
            $q->where(function ($sub) use ($needle): void {
                $sub->whereRaw("LOWER(COALESCE(st.transfer_number, '')) LIKE ?", [$needle])
                    ->orWhereRaw("LOWER(COALESCE(src.name, '')) LIKE ?", [$needle])
                    ->orWhereRaw("LOWER(COALESCE(dst.name, '')) LIKE ?", [$needle])
                    ->orWhereRaw("LOWER(COALESCE(st.vehicle_number, '')) LIKE ?", [$needle])
                    ->orWhereRaw("LOWER(COALESCE(st.driver_name, '')) LIKE ?", [$needle]);
            });
        }

        $page = max(1, (int) $request->query('page', 1));
        $defaultPerPage = ($request->has('page') || $request->has('per_page')) ? 25 : 100;
        $perPage = max(1, min(100, (int) $request->query('per_page', $defaultPerPage)));
        $total = (clone $q)->count();

        $selectCols = [
            'st.*',
            'src.name as from_store_name',
            'src.location_role as from_location_role',
            'dst.name as to_store_name',
            'dst.location_role as to_location_role',
        ];
        if ($hasFleetTripCol) {
            $selectCols[] = 'ft.trip_number as fleet_trip_number';
            $selectCols[] = 'ft.status as fleet_trip_status';
        }
        $rows = $q->orderByDesc('st.created_at')
            ->forPage($page, $perPage)
            ->get($selectCols);

        $transferIds = $rows->pluck('id')->filter()->values()->all();
        $rawLines = empty($transferIds)
            ? collect()
            : DB::table('stock_transfer_lines as stl')
                ->leftJoin('store_items as si', 'si.id', '=', 'stl.store_item_id')
                ->leftJoin('tenant_units as tu', 'tu.id', '=', 'si.unit_id')
                ->whereIn('stl.transfer_id', $transferIds)
                ->orderBy('stl.created_at')
                ->get([
                    'stl.*',
                    'si.sku',
                    'si.name_override',
                    'si.master_product_id',
                    'tu.short_name as unit_short',
                ]);

        $masterIds = $rawLines->pluck('master_product_id')->filter()->unique()->values()->all();
        $masterNames = empty($masterIds)
            ? collect()
            : Product::query()->whereIn('id', $masterIds)->pluck('name', 'id');

        $linesByTransfer = $rawLines->groupBy('transfer_id');

        $enriched = $rows->map(function ($tr) use ($linesByTransfer, $masterNames) {
            $trStatus = (string) ($tr->status ?? 'requested');
            $isDispatchedOrLater = in_array($trStatus, ['in_transit', 'received', 'partially_received', 'discrepancy_open', 'closed'], true);

            $tr->fleet_vehicle_id = $tr->fleet_vehicle_id ?? null;
            $tr->fleet_trip_id = $tr->fleet_trip_id ?? null;
            $tr->fleet_trip_number = $tr->fleet_trip_number ?? null;
            $tr->fleet_trip_status = $tr->fleet_trip_status ?? null;
            $tr->driver_id = $tr->driver_id ?? null;
            $tr->notes = $tr->notes ?? null;
            $tr->lines = ($linesByTransfer->get($tr->id) ?? collect())->map(function ($l) use ($masterNames, $isDispatchedOrLater): array {
                $masterName = $l->master_product_id ? ($masterNames[$l->master_product_id] ?? null) : null;
                $name = (string) ($l->name_override ?: ($masterName ?: ($l->sku ?: 'Item')));
                $requestedQty = (float) ($l->requested_qty ?? $l->qty ?? 0);
                $approvedQty = $l->approved_qty !== null ? (float) $l->approved_qty : null;
                $dispatchedQty = $l->dispatched_qty !== null
                    ? (float) $l->dispatched_qty
                    : ($isDispatchedOrLater ? (float) ($l->qty ?? 0) : null);
                $receivedQty = $l->received_qty !== null ? (float) $l->received_qty : 0.0;
                $damagedQty = (float) ($l->damaged_qty ?? 0);
                $shortQty = (float) ($l->short_qty ?? 0);
                $baseQty = $dispatchedQty ?? $approvedQty ?? $requestedQty;
                $remainingQty = max(0.0, round($baseQty - $receivedQty - $damagedQty - $shortQty, 3));

                return [
                    'id' => (string) $l->id,
                    'store_item_id' => (string) $l->store_item_id,
                    'name' => $name,
                    'item_name' => $name,
                    'sku' => (string) ($l->sku ?? ''),
                    'unit_short' => (string) ($l->unit_short ?: 'pcs'),
                    'requested_qty' => $requestedQty,
                    'approved_qty' => $approvedQty,
                    'dispatched_qty' => $dispatchedQty,
                    'received_qty' => $receivedQty,
                    'damaged_qty' => $damagedQty,
                    'short_qty' => $shortQty,
                    'remaining_qty' => $remainingQty,
                ];
            })->values()->all();

            return $tr;
        })->values();

        return ApiResponse::paginated($enriched, $total, $page, $perPage);
    }

    /**
     * Resolve tenant-scoped fleet vehicle registration/code and assigned driver name/phone
     * without overwriting any explicit overrides provided by the caller.
     *
     * @param  array{vehicle_number?: ?string, driver_name?: ?string, driver_phone?: ?string}  $overrides
     * @return array{fleet_vehicle_id: string, vehicle_number: ?string, driver_id: ?string, driver_name: ?string, driver_phone: ?string}|null
     */
    private function resolveFleetVehicleDetails(string $tenantId, string $fleetVehicleId, array $overrides = []): ?array
    {
        if (! Schema::hasTable('fleet_vehicles')) {
            return null;
        }

        $vehicle = DB::table('fleet_vehicles')
            ->where('id', $fleetVehicleId)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->first(['id', 'code', 'registration_number', 'assigned_driver_id']);

        if (! $vehicle) {
            return null;
        }

        $overrideVehicleNo = trim((string) ($overrides['vehicle_number'] ?? ''));
        $overrideDriverName = trim((string) ($overrides['driver_name'] ?? ''));
        $overrideDriverPhone = trim((string) ($overrides['driver_phone'] ?? ''));

        $vehicleNumber = $overrideVehicleNo !== ''
            ? $overrideVehicleNo
            : (trim((string) ($vehicle->registration_number ?? '')) !== ''
                ? trim((string) $vehicle->registration_number)
                : (trim((string) ($vehicle->code ?? '')) !== '' ? trim((string) $vehicle->code) : null));

        $driverId = ! empty($vehicle->assigned_driver_id) ? (string) $vehicle->assigned_driver_id : null;
        $driverName = $overrideDriverName !== '' ? $overrideDriverName : null;
        $driverPhone = $overrideDriverPhone !== '' ? $overrideDriverPhone : null;

        if ($driverId !== null && ($driverName === null || $driverPhone === null) && Schema::hasTable('staff_profiles')) {
            $driver = DB::table('staff_profiles as sp')
                ->leftJoin('users as u', 'u.id', '=', 'sp.user_id')
                ->where('sp.tenant_id', $tenantId)
                ->where('sp.id', $driverId)
                ->first(['sp.display_name', 'u.name as user_name', 'u.phone_e164']);

            if ($driver) {
                if ($driverName === null) {
                    $resolvedName = trim((string) ($driver->display_name ?: ($driver->user_name ?: '')));
                    $driverName = $resolvedName !== '' ? $resolvedName : null;
                }
                if ($driverPhone === null) {
                    $resolvedPhone = trim((string) ($driver->phone_e164 ?? ''));
                    $driverPhone = $resolvedPhone !== '' ? $resolvedPhone : null;
                }
            }
        }

        return [
            'fleet_vehicle_id' => (string) $vehicle->id,
            'vehicle_number' => $vehicleNumber,
            'driver_id' => $driverId,
            'driver_name' => $driverName,
            'driver_phone' => $driverPhone,
        ];
    }

    /**
     * Resolve tenant-scoped driver profile name/phone without overwriting explicit caller overrides.
     *
     * @param  array{driver_name?: ?string, driver_phone?: ?string}  $overrides
     * @return array{driver_id: string, driver_name: ?string, driver_phone: ?string}|null
     */
    private function resolveFleetDriverDetails(string $tenantId, string $driverId, array $overrides = []): ?array
    {
        if (! Schema::hasTable('staff_profiles')) {
            return null;
        }

        $driver = DB::table('staff_profiles as sp')
            ->leftJoin('users as u', 'u.id', '=', 'sp.user_id')
            ->where('sp.tenant_id', $tenantId)
            ->where('sp.id', $driverId)
            ->first(['sp.id', 'sp.display_name', 'u.name as user_name', 'u.phone_e164']);

        if (! $driver) {
            return null;
        }

        $overrideName = trim((string) ($overrides['driver_name'] ?? ''));
        $overridePhone = trim((string) ($overrides['driver_phone'] ?? ''));
        $resolvedName = trim((string) ($driver->display_name ?: ($driver->user_name ?: '')));
        $resolvedPhone = trim((string) ($driver->phone_e164 ?? ''));

        return [
            'driver_id' => (string) $driver->id,
            'driver_name' => $overrideName !== '' ? $overrideName : ($resolvedName !== '' ? $resolvedName : null),
            'driver_phone' => $overridePhone !== '' ? $overridePhone : ($resolvedPhone !== '' ? $resolvedPhone : null),
        ];
    }

    /**
     * Ensure a Stock Transfer has a real linked `fleet_trips` (`branch_replenishment`) + 2 `fleet_trip_stops`
     * (`hub_pickup` at source, `branch_transfer` at destination) when `create_fleet_trip = true`,
     * and synchronize linked trip state when the transfer advances to `in_transit` or `rejected`.
     */
    private function ensureLinkedFleetTripForTransfer(
        object $tr,
        Store $sourceStore,
        Store $destStore,
        bool $createFleetTrip,
        ?string $expectedEtaAt = null,
        ?string $actorId = null,
    ): ?object {
        if (! Schema::hasTable('fleet_trips') || ! Schema::hasTable('fleet_trip_stops') || ! Schema::hasTable('fleet_vehicles')) {
            return null;
        }

        $tenantId = (string) $tr->tenant_id;
        $trStatus = (string) ($tr->status ?? 'requested');
        $isInTransit = $trStatus === 'in_transit';

        // If already linked to a fleet trip, keep its lifecycle synced
        $existingTripId = property_exists($tr, 'fleet_trip_id') && ! empty($tr->fleet_trip_id)
            ? (string) $tr->fleet_trip_id
            : null;
        if ($existingTripId !== null) {
            $existingTrip = DB::table('fleet_trips')->where('id', $existingTripId)->where('tenant_id', $tenantId)->first();
            if ($existingTrip) {
                if ($isInTransit && (string) $existingTrip->status === 'planned') {
                    DB::table('fleet_trips')->where('id', $existingTripId)->update([
                        'status' => 'in_transit',
                        'started_at' => $existingTrip->started_at ?? now(),
                        'eta_at' => $expectedEtaAt ? Carbon::parse($expectedEtaAt) : $existingTrip->eta_at,
                        'updated_at' => now(),
                    ]);
                    DB::table('fleet_trip_stops')
                        ->where('trip_id', $existingTripId)
                        ->where('sequence', 1)
                        ->update(['status' => 'completed', 'completed_at' => now(), 'updated_at' => now()]);
                    DB::table('fleet_trip_stops')
                        ->where('trip_id', $existingTripId)
                        ->where('sequence', 2)
                        ->update(['status' => 'en_route', 'updated_at' => now()]);
                    if (! empty($existingTrip->vehicle_id)) {
                        DB::table('fleet_vehicles')->where('id', $existingTrip->vehicle_id)->update([
                            'status' => 'in_transit',
                            'updated_at' => now(),
                        ]);
                    }
                } elseif (in_array($trStatus, ['rejected', 'cancelled'], true) && ! in_array((string) $existingTrip->status, ['completed', 'cancelled'], true)) {
                    DB::table('fleet_trips')->where('id', $existingTripId)->update([
                        'status' => 'cancelled',
                        'updated_at' => now(),
                    ]);
                    if (! empty($existingTrip->vehicle_id)) {
                        DB::table('fleet_vehicles')->where('id', $existingTrip->vehicle_id)->update([
                            'status' => 'idle',
                            'updated_at' => now(),
                        ]);
                    }
                }

                return DB::table('fleet_trips')->where('id', $existingTripId)->first();
            }
        }

        if (! $createFleetTrip) {
            return null;
        }

        $fleetVehicleId = property_exists($tr, 'fleet_vehicle_id') && ! empty($tr->fleet_vehicle_id)
            ? (string) $tr->fleet_vehicle_id
            : null;
        $driverId = property_exists($tr, 'driver_id') && ! empty($tr->driver_id)
            ? (string) $tr->driver_id
            : null;

        if ($fleetVehicleId === null && $driverId === null) {
            return null;
        }

        $vehicle = null;
        if ($fleetVehicleId !== null) {
            $vehicle = DB::table('fleet_vehicles')
                ->where('id', $fleetVehicleId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->first();
        }
        if (! $vehicle && $driverId !== null) {
            $vehicle = DB::table('fleet_vehicles')
                ->where('tenant_id', $tenantId)
                ->where('assigned_driver_id', $driverId)
                ->whereNull('deleted_at')
                ->first();
        }
        if (! $vehicle) {
            $vehicle = DB::table('fleet_vehicles')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->orderByRaw('CASE WHEN home_store_id = ? THEN 0 ELSE 1 END', [(string) $sourceStore->id])
                ->orderBy('created_at')
                ->first();
        }
        if (! $vehicle) {
            return null;
        }

        if ($driverId === null && ! empty($vehicle->assigned_driver_id)) {
            $driverId = (string) $vehicle->assigned_driver_id;
        }

        // Generate unique tenant-scoped trip_number
        $prefix = 'TRP-'.now()->format('ymd').'-';
        $tripNumber = null;
        for ($i = 0; $i < 10; $i++) {
            $candidate = $prefix.strtoupper(Str::random(4));
            if (! DB::table('fleet_trips')->where('tenant_id', $tenantId)->where('trip_number', $candidate)->exists()) {
                $tripNumber = $candidate;
                break;
            }
        }
        if ($tripNumber === null) {
            $tripNumber = $prefix.strtoupper(substr(str_replace('-', '', (string) Str::uuid7()), 0, 6));
        }

        $tripId = (string) Str::uuid7();
        $now = now();
        $etaAt = $expectedEtaAt ? Carbon::parse($expectedEtaAt) : $now->copy()->addHours(2);
        $trNumber = (string) ($tr->transfer_number ?: ('TR-'.substr((string) $tr->id, 0, 8)));

        $formatAddress = static function (Store $st): ?string {
            $parts = array_filter([
                trim((string) ($st->address_line ?? '')),
                trim((string) ($st->city ?? '')),
                trim((string) ($st->pincode ?? '')),
            ]);

            return $parts !== [] ? mb_substr(implode(', ', $parts), 0, 320) : null;
        };

        DB::transaction(function () use (
            $tripId,
            $tenantId,
            $sourceStore,
            $destStore,
            $vehicle,
            $driverId,
            $tripNumber,
            $isInTransit,
            $now,
            $etaAt,
            $tr,
            $trNumber,
            $formatAddress
        ): void {
            DB::table('fleet_trips')->insert([
                'id' => $tripId,
                'tenant_id' => $tenantId,
                'origin_store_id' => (string) $sourceStore->id,
                'vehicle_id' => (string) $vehicle->id,
                'driver_id' => $driverId,
                'trip_number' => $tripNumber,
                'trip_kind' => 'branch_replenishment',
                'status' => $isInTransit ? 'in_transit' : 'planned',
                'total_load_kg' => 0.0,
                'total_distance_km' => 0.0,
                'remaining_distance_km' => 0.0,
                'planned_start_at' => $now,
                'started_at' => $isInTransit ? $now : null,
                'eta_at' => $etaAt,
                'completed_at' => null,
                'route_polyline' => null,
                'notes' => trim("Auto-linked from Stock Transfer {$trNumber}".(! empty($tr->route_name) ? " · Route: {$tr->route_name}" : '')),
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('fleet_trip_stops')->insert([
                [
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'trip_id' => $tripId,
                    'sequence' => 1,
                    'stop_type' => 'hub_pickup',
                    'order_id' => null,
                    'stock_transfer_id' => (string) $tr->id,
                    'store_id' => (string) $sourceStore->id,
                    'label' => mb_substr('Pickup: '.$sourceStore->name, 0, 160),
                    'address' => $formatAddress($sourceStore),
                    'lat' => $sourceStore->lat ?? null,
                    'lng' => $sourceStore->lng ?? null,
                    'load_kg' => 0.0,
                    'status' => $isInTransit ? 'completed' : 'pending',
                    'eta_at' => $now,
                    'arrived_at' => $isInTransit ? $now : null,
                    'completed_at' => $isInTransit ? $now : null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
                [
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'trip_id' => $tripId,
                    'sequence' => 2,
                    'stop_type' => 'branch_transfer',
                    'order_id' => null,
                    'stock_transfer_id' => (string) $tr->id,
                    'store_id' => (string) $destStore->id,
                    'label' => mb_substr('Deliver: '.$destStore->name, 0, 160),
                    'address' => $formatAddress($destStore),
                    'lat' => $destStore->lat ?? null,
                    'lng' => $destStore->lng ?? null,
                    'load_kg' => 0.0,
                    'status' => $isInTransit ? 'en_route' : 'pending',
                    'eta_at' => $etaAt,
                    'arrived_at' => null,
                    'completed_at' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ],
            ]);

            $trUpdate = ['updated_at' => $now];
            if (Schema::hasColumn('stock_transfers', 'fleet_trip_id')) {
                $trUpdate['fleet_trip_id'] = $tripId;
            }
            if (Schema::hasColumn('stock_transfers', 'fleet_vehicle_id') && empty($tr->fleet_vehicle_id)) {
                $trUpdate['fleet_vehicle_id'] = (string) $vehicle->id;
            }
            if (Schema::hasColumn('stock_transfers', 'driver_id') && empty($tr->driver_id) && $driverId !== null) {
                $trUpdate['driver_id'] = $driverId;
            }
            DB::table('stock_transfers')->where('id', $tr->id)->update($trUpdate);

            if ($isInTransit) {
                DB::table('fleet_vehicles')->where('id', $vehicle->id)->update([
                    'status' => 'in_transit',
                    'updated_at' => $now,
                ]);
            }
        });

        AuditLog::write($tenantId, $actorId, 'fleet.trip_created', $tripId, [
            'trip_number' => $tripNumber,
            'trip_kind' => 'branch_replenishment',
            'stock_transfer_id' => (string) $tr->id,
            'vehicle_id' => (string) $vehicle->id,
            'driver_id' => $driverId,
        ]);

        return DB::table('fleet_trips')->where('id', $tripId)->first();
    }

    /**
     * Dispatch persistent in-app notification + live SSE `transfer.updated` event for transfer lifecycle stages.
     */
    private function dispatchTransferNotification(
        string $tenantId,
        object $tr,
        string $stage,
        ?string $fromStoreName = null,
        ?string $toStoreName = null,
        ?string $note = null,
    ): void {
        $transferId = (string) $tr->id;
        $trNumber = (string) ($tr->transfer_number ?: ('TR-'.substr($transferId, 0, 8)));

        if ($fromStoreName === null || $toStoreName === null) {
            $storeNames = DB::table('stores')
                ->whereIn('id', array_filter([(string) $tr->from_store_id, (string) $tr->to_store_id]))
                ->pluck('name', 'id');
            $fromStoreName = $fromStoreName ?: (string) ($storeNames[$tr->from_store_id] ?? 'Source Branch');
            $toStoreName = $toStoreName ?: (string) ($storeNames[$tr->to_store_id] ?? 'Destination Branch');
        }

        $stageLabel = match ($stage) {
            'draft' => 'Draft Saved',
            'requested' => 'Requested',
            'approved' => 'Approved',
            'rejected' => 'Rejected',
            'picking' => 'Picking Started',
            'in_transit' => 'Dispatched (In Transit)',
            'partially_received' => 'Partially Received',
            'received' => 'Received',
            'cancelled' => 'Cancelled',
            default => ucwords(str_replace('_', ' ', $stage)),
        };

        $payload = [
            'transfer_id' => $transferId,
            'transfer_number' => $trNumber,
            'status' => (string) ($tr->status ?? $stage),
            'stage' => $stage,
            'from_store_id' => (string) $tr->from_store_id,
            'to_store_id' => (string) $tr->to_store_id,
            'from_store_name' => $fromStoreName,
            'to_store_name' => $toStoreName,
            'fleet_trip_id' => property_exists($tr, 'fleet_trip_id') ? ($tr->fleet_trip_id ?: null) : null,
            'fleet_trip_number' => property_exists($tr, 'fleet_trip_number') ? ($tr->fleet_trip_number ?: null) : null,
        ];

        $body = "{$fromStoreName} → {$toStoreName} · {$stageLabel}"
            .(! empty($payload['fleet_trip_number']) ? " · Fleet Trip {$payload['fleet_trip_number']}" : '')
            .($note ? " · {$note}" : '');

        InAppNotificationService::dispatch(
            tenantId: $tenantId,
            category: 'transfer',
            eventKey: "transfer.{$stage}",
            title: "Transfer {$trNumber}: {$stageLabel}",
            body: $body,
            actionUrl: "/warehouse/transfers/{$transferId}",
            meta: $payload,
            storeId: null,
            audience: 'staff',
        );

        RealtimeBroker::publish(
            tenantId: $tenantId,
            topic: 'transfer.updated',
            payload: $payload,
            storeId: null,
            audience: 'staff',
        );
    }

    /**
     * GET /api/v1/transfers/{transfer}/document
     * Returns the complete Warehouse Transfer Quotation & Store Cross-Check Slip payload.
     */
    public function transferDocument(Request $request, string $transfer): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $tr = DB::table('stock_transfers')
            ->where('id', $transfer)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $tr) {
            return ApiResponse::error('resource.not_found', 'Stock transfer not found.', 404);
        }

        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
        if ($assignedStoreIds !== null) {
            $allowed = in_array((string) $tr->from_store_id, $assignedStoreIds, true)
                || in_array((string) $tr->to_store_id, $assignedStoreIds, true);
            if (! $allowed) {
                return ApiResponse::error(
                    'permission.branch_denied',
                    'You do not have permission to view transfers outside your assigned branch or warehouse.',
                    403,
                );
            }
        }

        $mapLoc = static function (?object $loc): ?object {
            if (! $loc) {
                return null;
            }
            $settings = is_string($loc->settings ?? null) ? (json_decode($loc->settings, true) ?: []) : (is_array($loc->settings ?? null) ? $loc->settings : []);
            $loc->address = $loc->address_line ?? null;
            $loc->phone = $settings['phone'] ?? ($settings['contact_phone'] ?? ($settings['manager_phone'] ?? null));
            unset($loc->settings);

            return $loc;
        };

        $fromLocation = $mapLoc(DB::table('stores')->where('id', $tr->from_store_id)->first(['id', 'name', 'code', 'location_role', 'address_line', 'city', 'pincode', 'settings']));
        $toLocation = $mapLoc(DB::table('stores')->where('id', $tr->to_store_id)->first(['id', 'name', 'code', 'location_role', 'address_line', 'city', 'pincode', 'settings']));
        $tenant = DB::table('tenants')->where('id', $tenantId)->first(['id', 'name']);
        $approvedByName = $tr->approved_by ? DB::table('users')->where('id', $tr->approved_by)->value('name') : null;

        $rawLines = DB::table('stock_transfer_lines as stl')
            ->leftJoin('store_items as si', 'si.id', '=', 'stl.store_item_id')
            ->leftJoin('stock_balances as sb', 'sb.store_item_id', '=', 'stl.store_item_id')
            ->where('stl.transfer_id', $tr->id)
            ->get([
                'stl.*',
                'si.sku',
                'si.name_override as item_name',
                'si.cost_paise',
                'si.hsn_code',
                'si.gst_bps',
                'sb.on_hand as warehouse_on_hand',
            ]);

        $itemIds = $rawLines->pluck('store_item_id')->filter()->values()->all();
        $binsByItem = (Schema::hasTable('warehouse_bin_balances') && Schema::hasTable('warehouse_bins') && ! empty($itemIds))
            ? DB::table('warehouse_bin_balances as wbb')
                ->join('warehouse_bins as wb', 'wb.id', '=', 'wbb.bin_id')
                ->where('wbb.store_id', $tr->from_store_id)
                ->whereIn('wbb.store_item_id', $itemIds)
                ->where('wbb.qty', '>', 0)
                ->get(['wbb.store_item_id', 'wb.bin_code', 'wb.zone', 'wb.aisle', 'wb.rack', 'wb.shelf', 'wbb.qty'])
                ->groupBy('store_item_id')
            : collect();

        $totals = [
            'total_requested_qty' => 0.0,
            'total_approved_qty' => 0.0,
            'total_dispatched_qty' => 0.0,
            'total_received_qty' => 0.0,
            'total_requested_value_paise' => 0,
            'total_dispatched_value_paise' => 0,
            'total_received_value_paise' => 0,
        ];

        $lines = $rawLines->map(function ($l) use ($binsByItem, &$totals) {
            $unitCost = (int) ($l->cost_paise ?? 0);
            $reqQty = (float) ($l->requested_qty ?? $l->qty ?? 0);
            $appQty = $l->approved_qty !== null ? (float) $l->approved_qty : null;
            $dispQty = $l->dispatched_qty !== null ? (float) $l->dispatched_qty : null;
            $recvQty = $l->received_qty !== null ? (float) $l->received_qty : null;

            $reqVal = (int) round($reqQty * $unitCost);
            $dispVal = $dispQty !== null ? (int) round($dispQty * $unitCost) : 0;
            $recvVal = $recvQty !== null ? (int) round($recvQty * $unitCost) : 0;

            $totals['total_requested_qty'] += $reqQty;
            $totals['total_approved_qty'] += (float) ($appQty ?? 0);
            $totals['total_dispatched_qty'] += (float) ($dispQty ?? 0);
            $totals['total_received_qty'] += (float) ($recvQty ?? 0);
            $totals['total_requested_value_paise'] += $reqVal;
            $totals['total_dispatched_value_paise'] += $dispVal;
            $totals['total_received_value_paise'] += $recvVal;

            return [
                'id' => $l->id,
                'store_item_id' => $l->store_item_id,
                'sku' => $l->sku,
                'item_name' => $l->item_name ?: $l->sku ?: 'Item',
                'hsn' => ! empty($l->hsn_code) ? (string) $l->hsn_code : '—',
                'hsn_code' => $l->hsn_code ?? null,
                'gst_bps' => (int) ($l->gst_bps ?? 0),
                'unit_cost_paise' => $unitCost,
                'warehouse_on_hand' => (float) ($l->warehouse_on_hand ?? 0),
                'bin_locations' => ($binsByItem->get($l->store_item_id) ?? collect())->values()->all(),
                'requested_qty' => $reqQty,
                'approved_qty' => $appQty,
                'dispatched_qty' => $dispQty,
                'received_qty' => $recvQty,
                'damaged_qty' => (float) ($l->damaged_qty ?? 0),
                'short_qty' => (float) ($l->short_qty ?? 0),
                'excess_qty' => (float) ($l->excess_qty ?? 0),
                'variance_qty' => (float) ($l->variance_qty ?? 0),
                'discrepancy_reason' => $l->discrepancy_reason ?? null,
                'requested_value_paise' => $reqVal,
                'dispatched_value_paise' => $dispVal,
                'received_value_paise' => $recvVal,
            ];
        })->values()->all();

        $stageOrder = ['requested', 'approved', 'picking', 'in_transit', 'received', 'closed'];
        $statusMap = ['partially_received' => 'received', 'discrepancy_open' => 'received'];
        $effective = $statusMap[$tr->status] ?? $tr->status;
        $currentIdx = array_search($effective, $stageOrder, true);
        if ($currentIdx === false) {
            $currentIdx = 0;
        }

        $stages = [
            ['key' => 'requested', 'label' => '1. Store Request & Quotation Slip', 'completed' => $currentIdx >= 0, 'at' => $tr->created_at],
            ['key' => 'approved', 'label' => '2. Warehouse Approved', 'completed' => $currentIdx >= 1 || ! empty($tr->approved_at), 'at' => $tr->approved_at],
            ['key' => 'picking', 'label' => '3. Warehouse Picked', 'completed' => $currentIdx >= 2 || ! empty($tr->picked_at), 'at' => $tr->picked_at],
            ['key' => 'in_transit', 'label' => '4. Dispatched / In Transit', 'completed' => $currentIdx >= 3 || ! empty($tr->dispatched_at), 'at' => $tr->dispatched_at],
            ['key' => 'received', 'label' => '5. Store Cross-Check & Receipt', 'completed' => $currentIdx >= 4 || ! empty($tr->received_at), 'at' => $tr->received_at],
            ['key' => 'closed', 'label' => '6. Closed & Reconciled', 'completed' => $tr->status === 'closed' || ($tr->status === 'received' && ($tr->discrepancy_status ?? 'none') === 'none'), 'at' => $tr->received_at],
        ];

        $docNumber = 'TRQ-'.preg_replace('/^TR-/', '', (string) ($tr->transfer_number ?: substr($tr->id, 0, 6)));

        $fleetTripId = property_exists($tr, 'fleet_trip_id') && ! empty($tr->fleet_trip_id)
            ? (string) $tr->fleet_trip_id
            : null;
        $fleetTrip = ($fleetTripId !== null && Schema::hasTable('fleet_trips'))
            ? DB::table('fleet_trips')
                ->where('id', $fleetTripId)
                ->where('tenant_id', $tenantId)
                ->first(['id', 'trip_number', 'trip_kind', 'status', 'vehicle_id', 'driver_id', 'eta_at', 'started_at', 'completed_at'])
            : null;
        $tr->fleet_trip_id = $fleetTripId;
        $tr->fleet_trip_number = $fleetTrip ? (string) $fleetTrip->trip_number : null;
        $tr->fleet_trip_status = $fleetTrip ? (string) $fleetTrip->status : null;

        return ApiResponse::ok([
            'document_number' => $docNumber,
            'fleet_trip_id' => $fleetTripId,
            'fleet_trip_number' => $fleetTrip ? (string) $fleetTrip->trip_number : null,
            'fleet_trip' => $fleetTrip,
            'transfer' => $tr,
            'tenant' => $tenant,
            'from_location' => $fromLocation,
            'to_location' => $toLocation,
            'approved_by_name' => $approvedByName,
            'stages' => $stages,
            'lines' => $lines,
            'totals' => $totals,
        ]);
    }

    /**
     * GET /api/v1/transfers/{transfer}/challan.pdf
     * Streams a GST Rule 55 Delivery Challan PDF for transit & driver verification (`TRF-11`).
     */
    public function transferChallanPdf(Request $request, string $transfer): Response|JsonResponse
    {
        $docRes = $this->transferDocument($request, $transfer);
        if ($docRes->getStatusCode() >= 400) {
            return $docRes;
        }
        $payload = $docRes->getData(true)['data'] ?? [];
        $tr = (array) ($payload['transfer'] ?? []);
        $from = (array) ($payload['from_location'] ?? []);
        $to = (array) ($payload['to_location'] ?? []);

        $fromStoreGstin = ! empty($tr['from_store_id'])
            ? (string) (DB::table('stores')->where('id', $tr['from_store_id'])->value('gstin') ?? '')
            : '';
        $toStoreGstin = ! empty($tr['to_store_id'])
            ? (string) (DB::table('stores')->where('id', $tr['to_store_id'])->value('gstin') ?? '')
            : '';

        $pdfLines = [];
        foreach ((array) ($payload['lines'] ?? []) as $line) {
            $l = (array) $line;
            $qty = (float) ($l['dispatched_qty'] ?? $l['approved_qty'] ?? $l['requested_qty'] ?? 0);
            $cost = (int) ($l['unit_cost_paise'] ?? 0);
            $pdfLines[] = [
                'name' => (string) ($l['item_name'] ?? 'Item'),
                'sku' => (string) ($l['sku'] ?? '—'),
                'hsn' => (string) ($l['hsn'] ?? '—'),
                'qty' => $qty,
                'unit_cost_paise' => $cost,
                'value_paise' => (int) round($qty * $cost),
            ];
        }

        $number = (string) ($tr['transfer_number'] ?? $payload['document_number'] ?? 'TR-CHALLAN');
        $pdfBytes = app(DocumentPdfService::class)->renderTransferChallanPdf([
            'transfer_number' => $number,
            'status' => (string) ($tr['status'] ?? 'in_transit'),
            'date' => (string) ($tr['dispatched_at'] ?? $tr['created_at'] ?? now()->format('d M Y, h:i A')),
            'from_store_name' => (string) ($from['name'] ?? 'Dispatch Warehouse'),
            'from_store_address' => trim(implode(', ', array_filter([$from['address'] ?? null, $from['city'] ?? null, $from['pincode'] ?? null]))),
            'from_store_gstin' => $fromStoreGstin,
            'to_store_name' => (string) ($to['name'] ?? 'Destination Store'),
            'to_store_address' => trim(implode(', ', array_filter([$to['address'] ?? null, $to['city'] ?? null, $to['pincode'] ?? null]))),
            'to_store_gstin' => $toStoreGstin,
            'vehicle_number' => (string) ($tr['vehicle_number'] ?? ''),
            'driver_name' => (string) ($tr['driver_name'] ?? ''),
            'notes' => (string) ($tr['notes'] ?? ''),
            'lines' => $pdfLines,
        ]);

        $safeFile = preg_replace('/[^A-Za-z0-9._-]/', '-', $number) ?: 'transfer-challan';

        return response($pdfBytes, 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => 'inline; filename="'.$safeFile.'.pdf"',
        ]);
    }

    public function advanceTransferStage(Request $request, string $store, string $transfer): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $data = $request->validate([
            'stage' => ['required', Rule::in(['requested', 'approved', 'rejected', 'picking', 'in_transit'])],
            'approved_quantities' => ['nullable', 'array'],
            'approved_quantities.*' => ['numeric', 'gt:0'],
            'dispatched_quantities' => ['nullable', 'array'],
            'dispatched_quantities.*' => ['numeric', 'gt:0'],
            'reason' => ['nullable', 'string', 'max:500'],
            'fleet_vehicle_id' => ['nullable', 'uuid'],
            'driver_id' => ['nullable', 'uuid'],
            'create_fleet_trip' => ['nullable', 'boolean'],
            'expected_eta_at' => ['nullable', 'date'],
            'vehicle_number' => ['nullable', 'string', 'max:60'],
            'route_name' => ['nullable', 'string', 'max:140'],
            'driver_name' => ['nullable', 'string', 'max:140'],
            'driver_phone' => ['nullable', 'string', 'max:40'],
            'carrier_name' => ['nullable', 'string', 'max:140'],
        ]);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $stage = (string) $data['stage'];
        $createFleetTrip = ! empty($data['create_fleet_trip']);
        $expectedEtaAt = ! empty($data['expected_eta_at']) ? (string) $data['expected_eta_at'] : null;

        try {
            $updated = DB::transaction(function () use ($transfer, $storeModel, $data, $stage, $actorId) {
                // DB-17 / DB-25 / TRF-03: Lock stock_transfers row inside transaction before checking/mutating stage
                $tr = DB::table('stock_transfers')
                    ->where('id', $transfer)
                    ->where('tenant_id', $storeModel->tenant_id)
                    ->lockForUpdate()
                    ->first();
                if (! $tr) {
                    throw new \RuntimeException('resource.not_found:Transfer not found.');
                }

                // Verify store ownership: picking & dispatch MUST come from source store (TRF-03)
                if (in_array($stage, ['picking', 'in_transit'], true) && (string) $tr->from_store_id !== (string) $storeModel->id) {
                    throw new \RuntimeException('auth.forbidden:Only the source location can pick or dispatch this transfer.');
                }
                if ((string) $tr->from_store_id !== (string) $storeModel->id && (string) $tr->to_store_id !== (string) $storeModel->id) {
                    throw new \RuntimeException('auth.forbidden:This location is not part of the transfer.');
                }

                $lines = DB::table('stock_transfer_lines')
                    ->where('transfer_id', $transfer)
                    ->lockForUpdate()
                    ->get();

                if ($stage === 'requested') {
                    if ((string) $tr->status !== 'draft') {
                        throw new \RuntimeException('conflict.invalid_stage:Only draft transfers can be submitted for approval.');
                    }
                    DB::table('stock_transfers')->where('id', $transfer)->update([
                        'status' => 'requested',
                        'updated_at' => now(),
                    ]);

                    return DB::table('stock_transfers')->where('id', $transfer)->first();
                }

                if ($stage === 'rejected') {
                    if (! in_array((string) $tr->status, ['draft', 'requested'], true)) {
                        throw new \RuntimeException('conflict.invalid_stage:Only draft or requested transfers can be rejected.');
                    }
                    DB::table('stock_transfers')->where('id', $transfer)->update([
                        'status' => 'rejected',
                        'variance_notes' => ! empty($data['reason']) ? trim((string) $data['reason']) : ($tr->variance_notes ?? null),
                        'updated_at' => now(),
                    ]);

                    return DB::table('stock_transfers')->where('id', $transfer)->first();
                }

                if ($stage === 'approved') {
                    if (! in_array((string) $tr->status, ['requested', 'draft'], true)) {
                        throw new \RuntimeException('conflict.invalid_stage:Only requested transfers can be approved.');
                    }
                    $map = is_array($data['approved_quantities'] ?? null) ? $data['approved_quantities'] : [];
                    foreach ($lines as $l) {
                        $appQty = isset($map[$l->id]) ? (float) $map[$l->id] : (float) ($l->requested_qty ?? $l->qty);
                        if ($appQty <= 0) {
                            throw new \RuntimeException('validation.failed:Approved quantity must be greater than zero.');
                        }
                        DB::table('stock_transfer_lines')->where('id', $l->id)->update([
                            'approved_qty' => $appQty,
                            'qty' => $appQty,
                            'updated_at' => now(),
                        ]);
                    }
                    DB::table('stock_transfers')->where('id', $transfer)->update([
                        'status' => 'approved',
                        'approved_by' => $actorId,
                        'approved_at' => now(),
                        'updated_at' => now(),
                    ]);

                    return DB::table('stock_transfers')->where('id', $transfer)->first();
                }

                if ($stage === 'picking') {
                    if ((string) $tr->status !== 'approved') {
                        throw new \RuntimeException('conflict.invalid_stage:Transfer must be approved before picking.');
                    }
                    // Validate pick_rule upfront if any line is batch-tracked, but defer actual FEFO batch deduction to atomic in_transit dispatch (TRF-07 / DB-17)
                    foreach ($lines as $l) {
                        $si = StoreItem::query()->find($l->store_item_id);
                        if ($si && ! empty($si->enable_batch_tracking)) {
                            $pickRule = trim((string) (TenantSettings::forTenant($storeModel->tenant_id)['pick_rule'] ?? 'FEFO'));
                            if ($pickRule === '') {
                                $pickRule = 'FEFO';
                            }
                            if (! in_array(strtoupper($pickRule), ['FEFO', 'FIFO'], true)) {
                                throw new \RuntimeException('pick_rule.invalid:Configured pick rule must be FEFO or FIFO.');
                            }
                        }
                    }
                    DB::table('stock_transfers')->where('id', $transfer)->update([
                        'status' => 'picking',
                        'picked_at' => now(),
                        'updated_at' => now(),
                    ]);

                    return DB::table('stock_transfers')->where('id', $transfer)->first();
                }

                // Dispatch -> in_transit: deducts source on_hand + FEFO batches + bins atomically inside one tx!
                if (in_array((string) $tr->status, ['in_transit', 'received', 'partially_received', 'discrepancy_open', 'closed'], true)) {
                    throw new \RuntimeException('conflict.already_dispatched:Transfer has already been dispatched.');
                }
                if ((string) $tr->status !== 'picking') {
                    throw new \RuntimeException('conflict.invalid_stage:Transfer must complete picking before dispatch.');
                }

                $dispMap = is_array($data['dispatched_quantities'] ?? null) ? $data['dispatched_quantities'] : [];
                $destStore = Store::query()->findOrFail($tr->to_store_id);
                $provisioner = app(OpeningStockService::class);
                $batchSvc = app(BatchManagementService::class);

                foreach ($lines as $l) {
                    $approvedQty = (float) ($l->approved_qty ?? $l->qty);
                    $dispQty = isset($dispMap[$l->id]) ? (float) $dispMap[$l->id] : $approvedQty;
                    if ($dispQty <= 0) {
                        throw new \RuntimeException('validation.failed:Dispatched quantity must be greater than zero.');
                    }
                    if ($dispQty > $approvedQty + 0.0001) {
                        throw new \RuntimeException('validation.failed:Dispatched quantity cannot exceed approved quantity.');
                    }

                    $sourceItem = StoreItem::query()->where('store_id', $tr->from_store_id)->findOrFail($l->store_item_id);

                    // TRF-10: Pass unit_cost_paise, reference_type='stock_transfer', reference_id, actor_id
                    $this->stock->post(
                        $sourceItem,
                        -1 * $dispQty,
                        'transfer_out',
                        (int) ($sourceItem->cost_paise ?? 0) ?: null,
                        false,
                        'stock_transfer',
                        (string) $tr->id,
                        $actorId,
                    );

                    // TRF-07 / DB-17: Deduct FEFO/FIFO stock_batches atomically inside dispatch transaction
                    $lineUpdate = [
                        'dispatched_qty' => $dispQty,
                        'qty' => $dispQty,
                        'updated_at' => now(),
                    ];
                    if (! empty($sourceItem->enable_batch_tracking) || $batchSvc->hasBatchesForItem((string) $sourceItem->id)) {
                        $pickRule = strtoupper(trim((string) (TenantSettings::forTenant($storeModel->tenant_id)['pick_rule'] ?? 'FEFO')));
                        $strategy = in_array($pickRule, ['FEFO', 'FIFO'], true) ? $pickRule : 'FEFO';
                        $allocated = $batchSvc->allocateBatch($sourceItem, $dispQty, $strategy);
                        if ($allocated !== [] && Schema::hasColumn('stock_transfer_lines', 'batch_id')) {
                            $primary = $allocated[0];
                            $lineUpdate['batch_id'] = $primary['batch_id'] ?? null;
                            $lineUpdate['batch_number'] = $primary['batch_number'] ?? null;
                            $lineUpdate['expiry_date'] = $primary['expiry_date'] ?? null;
                            $lineUpdate['manufacturing_date'] = $primary['manufacturing_date'] ?? null;
                            $lineUpdate['batch_allocations_json'] = json_encode($allocated);
                        }
                    }

                    // Deduct dispatched qty FIFO from warehouse_bin_balances so bin totals stay synced with on_hand
                    if (Schema::hasTable('warehouse_bin_balances')) {
                        $binRows = DB::table('warehouse_bin_balances')
                            ->where('store_id', $tr->from_store_id)
                            ->where('store_item_id', $sourceItem->id)
                            ->where('status', 'available')
                            ->where('qty', '>', 0)
                            ->orderBy('created_at')
                            ->lockForUpdate()
                            ->get();
                        $remBin = $dispQty;
                        foreach ($binRows as $bRow) {
                            if ($remBin <= 0.0001) {
                                break;
                            }
                            $take = min((float) $bRow->qty, $remBin);
                            DB::table('warehouse_bin_balances')->where('id', $bRow->id)->update([
                                'qty' => max(0, (float) $bRow->qty - $take),
                                'updated_at' => now(),
                            ]);
                            $remBin -= $take;
                        }
                    }

                    // TRF-06: Provision full destination StoreItem (metadata + active store_item_prices + store-scoped barcodes)
                    $provisioner->resolveOrProvisionItem($destStore, $sourceItem);

                    DB::table('stock_transfer_lines')->where('id', $l->id)->update($lineUpdate);
                }

                $dispatchUpdate = [
                    'status' => 'in_transit',
                    'dispatched_at' => now(),
                    'vehicle_number' => $data['vehicle_number'] ?? $tr->vehicle_number,
                    'route_name' => $data['route_name'] ?? $tr->route_name,
                    'driver_name' => $data['driver_name'] ?? $tr->driver_name,
                    'driver_phone' => $data['driver_phone'] ?? $tr->driver_phone,
                    'carrier_name' => $data['carrier_name'] ?? $tr->carrier_name,
                    'updated_at' => now(),
                ];

                $resolvedDriverId = ! empty($data['driver_id']) ? (string) $data['driver_id'] : null;
                if (! empty($data['fleet_vehicle_id'])) {
                    $resolvedFleet = $this->resolveFleetVehicleDetails((string) $storeModel->tenant_id, (string) $data['fleet_vehicle_id'], [
                        'vehicle_number' => trim((string) ($data['vehicle_number'] ?? '')) !== '' ? trim((string) $data['vehicle_number']) : null,
                        'driver_name' => trim((string) ($data['driver_name'] ?? '')) !== '' ? trim((string) $data['driver_name']) : null,
                        'driver_phone' => trim((string) ($data['driver_phone'] ?? '')) !== '' ? trim((string) $data['driver_phone']) : null,
                    ]);
                    if ($resolvedFleet === null) {
                        throw new \RuntimeException('validation.invalid_vehicle:Selected fleet vehicle does not belong to this workspace.');
                    }
                    if (Schema::hasColumn('stock_transfers', 'fleet_vehicle_id')) {
                        $dispatchUpdate['fleet_vehicle_id'] = $resolvedFleet['fleet_vehicle_id'];
                    }
                    $resolvedDriverId = $resolvedDriverId ?? $resolvedFleet['driver_id'];
                    $dispatchUpdate['vehicle_number'] = $resolvedFleet['vehicle_number'] ?? $dispatchUpdate['vehicle_number'];
                    $dispatchUpdate['driver_name'] = $resolvedFleet['driver_name'] ?? $dispatchUpdate['driver_name'];
                    $dispatchUpdate['driver_phone'] = $resolvedFleet['driver_phone'] ?? $dispatchUpdate['driver_phone'];
                }

                if ($resolvedDriverId !== null) {
                    $resolvedDriver = $this->resolveFleetDriverDetails((string) $storeModel->tenant_id, $resolvedDriverId, [
                        'driver_name' => trim((string) ($data['driver_name'] ?? '')) !== '' ? trim((string) $data['driver_name']) : null,
                        'driver_phone' => trim((string) ($data['driver_phone'] ?? '')) !== '' ? trim((string) $data['driver_phone']) : null,
                    ]);
                    if ($resolvedDriver === null) {
                        throw new \RuntimeException('validation.invalid_driver:Selected driver does not belong to this workspace.');
                    }
                    if (Schema::hasColumn('stock_transfers', 'driver_id')) {
                        $dispatchUpdate['driver_id'] = $resolvedDriver['driver_id'];
                    }
                    $dispatchUpdate['driver_name'] = $resolvedDriver['driver_name'] ?? $dispatchUpdate['driver_name'];
                    $dispatchUpdate['driver_phone'] = $resolvedDriver['driver_phone'] ?? $dispatchUpdate['driver_phone'];
                }

                DB::table('stock_transfers')->where('id', $transfer)->update($dispatchUpdate);

                return DB::table('stock_transfers')->where('id', $transfer)->first();
            });
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'conflict.insufficient_stock') {
                return ApiResponse::error('conflict.insufficient_stock', 'Not enough stock at source location to dispatch.', 422);
            }
            if ($e->getMessage() === 'batch.recalled') {
                return ApiResponse::error('batch.recalled', 'Cannot dispatch recalled batch stock.', 422);
            }
            [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());
            $httpStatus = match (true) {
                $code === 'resource.not_found' => 404,
                $code === 'auth.forbidden' => 403,
                $code === 'conflict.already_dispatched' => 422,
                str_starts_with($code, 'conflict.') => 422,
                default => 422,
            };

            return ApiResponse::error($code, $msg, $httpStatus);
        }

        // Apply optional vehicle/driver metadata when sent on approved/picking stages as well
        if ($updated && in_array($stage, ['approved', 'picking'], true) && (! empty($data['fleet_vehicle_id']) || ! empty($data['driver_id']) || ! empty($data['carrier_name']) || ! empty($data['route_name']))) {
            $metaUpd = ['updated_at' => now()];
            if (! empty($data['carrier_name'])) {
                $metaUpd['carrier_name'] = $data['carrier_name'];
            }
            if (! empty($data['route_name'])) {
                $metaUpd['route_name'] = $data['route_name'];
            }
            if (! empty($data['vehicle_number'])) {
                $metaUpd['vehicle_number'] = $data['vehicle_number'];
            }
            if (! empty($data['fleet_vehicle_id'])) {
                $rf = $this->resolveFleetVehicleDetails((string) $storeModel->tenant_id, (string) $data['fleet_vehicle_id'], [
                    'vehicle_number' => $data['vehicle_number'] ?? null,
                    'driver_name' => $data['driver_name'] ?? null,
                    'driver_phone' => $data['driver_phone'] ?? null,
                ]);
                if ($rf !== null) {
                    if (Schema::hasColumn('stock_transfers', 'fleet_vehicle_id')) {
                        $metaUpd['fleet_vehicle_id'] = $rf['fleet_vehicle_id'];
                    }
                    if (Schema::hasColumn('stock_transfers', 'driver_id') && empty($data['driver_id']) && $rf['driver_id'] !== null) {
                        $metaUpd['driver_id'] = $rf['driver_id'];
                    }
                    $metaUpd['vehicle_number'] = $rf['vehicle_number'] ?? ($metaUpd['vehicle_number'] ?? null);
                    $metaUpd['driver_name'] = $rf['driver_name'] ?? ($data['driver_name'] ?? null);
                    $metaUpd['driver_phone'] = $rf['driver_phone'] ?? ($data['driver_phone'] ?? null);
                }
            }
            if (! empty($data['driver_id'])) {
                $rd = $this->resolveFleetDriverDetails((string) $storeModel->tenant_id, (string) $data['driver_id'], [
                    'driver_name' => $data['driver_name'] ?? null,
                    'driver_phone' => $data['driver_phone'] ?? null,
                ]);
                if ($rd !== null) {
                    if (Schema::hasColumn('stock_transfers', 'driver_id')) {
                        $metaUpd['driver_id'] = $rd['driver_id'];
                    }
                    $metaUpd['driver_name'] = $rd['driver_name'];
                    $metaUpd['driver_phone'] = $rd['driver_phone'];
                }
            }
            if (count($metaUpd) > 1) {
                DB::table('stock_transfers')->where('id', $transfer)->update($metaUpd);
                $updated = DB::table('stock_transfers')->where('id', $transfer)->first();
            }
        }

        if ($updated) {
            $srcStore = Store::query()->where('id', $updated->from_store_id)->where('tenant_id', $storeModel->tenant_id)->first();
            $dstStore = Store::query()->where('id', $updated->to_store_id)->where('tenant_id', $storeModel->tenant_id)->first();
            if ($srcStore && $dstStore) {
                $linkedTrip = $this->ensureLinkedFleetTripForTransfer(
                    $updated,
                    $srcStore,
                    $dstStore,
                    $createFleetTrip,
                    $expectedEtaAt,
                    $actorId,
                );
                $updated = DB::table('stock_transfers')->where('id', $transfer)->first();
                if ($updated && $linkedTrip) {
                    $updated->fleet_trip_number = (string) $linkedTrip->trip_number;
                }
            }

            $this->dispatchTransferNotification(
                (string) $storeModel->tenant_id,
                $updated,
                $stage,
                $srcStore?->name,
                $dstStore?->name,
                ! empty($data['reason']) ? trim((string) $data['reason']) : null,
            );
        }

        AuditLog::write($storeModel->tenant_id, $actorId, 'transfer.'.($stage === 'in_transit' ? 'dispatched' : $stage), $transfer);

        return ApiResponse::ok($updated);
    }

    public function resolveTransferDiscrepancy(Request $request, string $store, string $transfer): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }

        $data = $request->validate([
            'resolution' => ['required', Rule::in(['accept_short', 'restock_source', 'write_off', 'close'])],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;

        try {
            DB::transaction(function () use ($transfer, $storeModel, $data, $actorId, $request): void {
                // TRF-02 / DB-25: Lock transfer row & require open discrepancy state (prevents infinite restock_source stock minting!)
                $tr = DB::table('stock_transfers')
                    ->where('id', $transfer)
                    ->where('tenant_id', $storeModel->tenant_id)
                    ->lockForUpdate()
                    ->first();
                if (! $tr) {
                    throw new \RuntimeException('resource.not_found:Transfer not found.');
                }

                if ((string) $tr->from_store_id !== (string) $storeModel->id && (string) $tr->to_store_id !== (string) $storeModel->id) {
                    throw new \RuntimeException('resource.not_found:Transfer does not belong to this store.');
                }

                if ($data['resolution'] === 'restock_source' && ! empty($tr->from_store_id)) {
                    $denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $tr->from_store_id, (string) $storeModel->tenant_id);
                    if ($denied !== null) {
                        throw new \RuntimeException('auth.forbidden:You do not have access to restock the source warehouse for this transfer.');
                    }
                }

                $discStatus = Schema::hasColumn('stock_transfers', 'discrepancy_status')
                    ? (string) ($tr->discrepancy_status ?? '')
                    : 'open';
                if (! in_array((string) $tr->status, ['discrepancy_open', 'partially_received'], true) || $discStatus !== 'open') {
                    throw new \RuntimeException('conflict.invalid_state:Transfer has no open discrepancy to resolve.');
                }

                $lines = DB::table('stock_transfer_lines')
                    ->where('transfer_id', $tr->id)
                    ->lockForUpdate()
                    ->get();

                if ($data['resolution'] === 'restock_source') {
                    foreach ($lines as $line) {
                        // CRIT-16 / TRF-02: Strictly cap restock_source against (dispatched - received - damaged) so phantom stock can never be minted
                        $dispatchedQty = max(0.0, (float) ($line->dispatched_qty ?? $line->qty ?? 0));
                        $receivedQty = max(0.0, (float) ($line->received_qty ?? 0));
                        $damagedQty = max(0.0, (float) ($line->damaged_qty ?? 0));
                        $maxRestockable = max(0.0, $dispatchedQty - $receivedQty - $damagedQty);
                        $shortQty = min(max(0.0, (float) ($line->short_qty ?? 0)), $maxRestockable);
                        if ($shortQty > 0.0001) {
                            $srcItem = StoreItem::query()->find($line->store_item_id);
                            if ($srcItem) {
                                $alreadyRestocked = DB::table('stock_ledger_entries')
                                    ->where('store_item_id', $srcItem->id)
                                    ->where('reference_type', 'stock_transfer')
                                    ->where('reference_id', (string) $tr->id)
                                    ->where('reason', 'transfer_variance_reconcile')
                                    ->exists();
                                if ($alreadyRestocked) {
                                    continue;
                                }
                                $this->stock->post(
                                    $srcItem,
                                    $shortQty,
                                    'transfer_variance_reconcile',
                                    (int) ($srcItem->cost_paise ?? 0) ?: null,
                                    false,
                                    'stock_transfer',
                                    (string) $tr->id,
                                    $actorId,
                                    null,
                                    'transfer_restock_source',
                                    $data['notes'] ?? 'Discrepancy resolved: restock source'
                                );

                                // TRF-02: Restore stock_batches on restock_source
                                if (Schema::hasTable('stock_batches')) {
                                    $restored = false;
                                    if (! empty($line->batch_allocations_json) && is_string($line->batch_allocations_json)) {
                                        $allocs = json_decode($line->batch_allocations_json, true);
                                        if (is_array($allocs)) {
                                            $rem = $shortQty;
                                            foreach ($allocs as $alloc) {
                                                if ($rem <= 0.0001) {
                                                    break;
                                                }
                                                $take = min((float) ($alloc['qty'] ?? $rem), $rem);
                                                if ($take <= 0.0001) {
                                                    continue;
                                                }
                                                $bq = DB::table('stock_batches')->where('store_item_id', $srcItem->id);
                                                if (! empty($alloc['batch_id'])) {
                                                    $bq->where('id', $alloc['batch_id']);
                                                } elseif (! empty($alloc['batch_number'])) {
                                                    $bq->where('batch_number', $alloc['batch_number']);
                                                } else {
                                                    continue;
                                                }
                                                $bRow = $bq->lockForUpdate()->first();
                                                if ($bRow) {
                                                    DB::table('stock_batches')->where('id', $bRow->id)->update([
                                                        'qty_remaining' => (float) $bRow->qty_remaining + $take,
                                                        'status' => $bRow->status === 'depleted' ? 'active' : $bRow->status,
                                                        'updated_at' => now(),
                                                    ]);
                                                    $rem -= $take;
                                                    $restored = true;
                                                }
                                            }
                                        }
                                    }
                                    if (! $restored && ! empty($line->batch_id)) {
                                        $bRow = DB::table('stock_batches')->where('id', $line->batch_id)->lockForUpdate()->first();
                                        if ($bRow) {
                                            DB::table('stock_batches')->where('id', $bRow->id)->update([
                                                'qty_remaining' => (float) $bRow->qty_remaining + $shortQty,
                                                'status' => $bRow->status === 'depleted' ? 'active' : $bRow->status,
                                                'updated_at' => now(),
                                            ]);
                                        }
                                    }
                                }
                            }
                        }
                    }
                } elseif ($data['resolution'] === 'write_off') {
                    // TRF-02: Post auditable shrinkage ledger entry + write_off condition bucket
                    foreach ($lines as $line) {
                        $dispatchedQty = max(0.0, (float) ($line->dispatched_qty ?? $line->qty ?? 0));
                        $receivedQty = max(0.0, (float) ($line->received_qty ?? 0));
                        $damagedQty = max(0.0, (float) ($line->damaged_qty ?? 0));
                        $maxShort = max(0.0, $dispatchedQty - $receivedQty - $damagedQty);
                        $shortQty = min(max(0.0, (float) ($line->short_qty ?? 0)), $maxShort);
                        if ($shortQty > 0.0001) {
                            $srcItem = StoreItem::query()->find($line->store_item_id);
                            if ($srcItem) {
                                // Record 0-delta shrinkage audit entry (stock was already deducted at dispatch) to preserve ledger==on_hand parity
                                $entry = [
                                    'id' => (string) Str::uuid7(),
                                    'tenant_id' => $tr->tenant_id,
                                    'store_id' => $tr->from_store_id,
                                    'store_item_id' => $srcItem->id,
                                    'qty_delta' => 0,
                                    'unit_cost_paise' => (int) ($srcItem->cost_paise ?? 0) ?: null,
                                    'reason' => 'transfer_write_off',
                                    'reference_type' => 'stock_transfer',
                                    'reference_id' => (string) $tr->id,
                                    'occurred_at' => now(),
                                    'created_at' => now(),
                                ];
                                if (Schema::hasColumn('stock_ledger_entries', 'actor_id')) {
                                    $entry['actor_id'] = $actorId;
                                }
                                if (Schema::hasColumn('stock_ledger_entries', 'reason_code')) {
                                    $entry['reason_code'] = 'lost';
                                    $entry['notes'] = trim("Transit shrinkage write-off ({$shortQty} units): ".($data['notes'] ?? ''));
                                }
                                DB::table('stock_ledger_entries')->insert($entry);

                                if (Schema::hasTable('stock_condition_buckets')) {
                                    DB::table('stock_condition_buckets')->insert([
                                        'id' => (string) Str::uuid7(),
                                        'tenant_id' => $tr->tenant_id,
                                        'store_id' => $tr->from_store_id,
                                        'store_item_id' => $srcItem->id,
                                        'condition' => 'write_off',
                                        'qty' => $shortQty,
                                        'reason' => trim('Transfer shortage write-off: '.($data['notes'] ?? '')),
                                        'reference_type' => 'stock_transfer',
                                        'reference_id' => (string) $tr->id,
                                        'user_id' => $actorId,
                                        'created_at' => now(),
                                        'updated_at' => now(),
                                    ]);
                                }
                            }
                        }
                    }
                }

                $updates = [
                    'status' => 'closed',
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('stock_transfers', 'discrepancy_status')) {
                    $updates['discrepancy_status'] = 'resolved';
                    $updates['discrepancy_notes'] = trim(($tr->discrepancy_notes ? $tr->discrepancy_notes.' | ' : '').'Resolved ('.$data['resolution'].'): '.($data['notes'] ?? ''));
                }
                DB::table('stock_transfers')->where('id', $tr->id)->update($updates);
            });
        } catch (\RuntimeException $e) {
            [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());
            if ($code === 'resource.not_found') {
                return ApiResponse::error($code, $msg, 404);
            }
            if ($code === 'auth.forbidden') {
                return ApiResponse::error('permission.denied', $msg, 403);
            }
            if (str_starts_with($code, 'conflict.')) {
                return ApiResponse::error($code, $msg, 409);
            }
            throw $e;
        }

        AuditLog::write($storeModel->tenant_id, $actorId, 'transfer.discrepancy_resolved', $transfer, [
            'resolution' => $data['resolution'],
        ]);

        return ApiResponse::ok(DB::table('stock_transfers')->where('id', $transfer)->first());
    }

    // =========================================================================
    // 6. ACCOUNTING / ERP JOURNAL EXPORT (RS-183, RS-194)
    // =========================================================================

    public function accountingExport(Request $request): StreamedResponse|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $format = strtolower(trim((string) $request->query('format', 'csv')));
        $from = trim((string) $request->query('from', ''));
        $to = trim((string) $request->query('to', ''));
        $storeId = trim((string) $request->query('store_id', ''));

        $storeNames = DB::table('stores')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $entries = [];

        // 1. Company Customer Sales vs Vendor-Owned Sales (strictly separated per QC-151)
        $salesQuery = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->leftJoin('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');
        if ($from !== '') {
            $salesQuery->whereDate('sales.created_at', '>=', $from);
        }
        if ($to !== '') {
            $salesQuery->whereDate('sales.created_at', '<=', $to);
        }
        if ($storeId !== '' && $storeId !== 'ALL') {
            $salesQuery->where('sales.store_id', $storeId);
        }
        foreach ($salesQuery->get([
            'sales.id as doc_id',
            'sales.number as doc_number',
            'sales.store_id',
            'sales.created_at',
            'sale_lines.taxable_paise',
            'sale_lines.cgst_paise',
            'sale_lines.sgst_paise',
            'sale_lines.igst_paise',
            'sale_lines.discount_paise',
            'sale_lines.line_total_paise',
        ]) as $s) {
            $taxPaise = (int) ($s->cgst_paise ?? 0) + (int) ($s->sgst_paise ?? 0) + (int) ($s->igst_paise ?? 0);
            $entries[] = [
                'date' => (string) $s->created_at,
                'ledger_family' => 'CUSTOMER_SALE',
                'document_type' => 'POS_SALE',
                'document_number' => (string) $s->doc_number,
                'document_id' => (string) $s->doc_id,
                'location' => (string) ($storeNames[$s->store_id] ?? ''),
                'ownership_class' => 'company_purchased',
                'gross_amount_paise' => (int) $s->line_total_paise,
                'tax_paise' => $taxPaise,
                'discount_paise' => (int) ($s->discount_paise ?? 0),
                'is_external_sale' => true,
                'is_external_purchase' => false,
            ];
        }

        // 2. Supplier Purchases / Payables (RS-183, RS-184)
        $suppQuery = DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId);
        if ($from !== '') {
            $suppQuery->whereDate('created_at', '>=', $from);
        }
        if ($to !== '') {
            $suppQuery->whereDate('created_at', '<=', $to);
        }
        foreach ($suppQuery->get() as $sl) {
            $amt = (int) ($sl->amount_paise ?? ($sl->debit_paise ?? ($sl->credit_paise ?? 0)));
            $entries[] = [
                'date' => (string) $sl->created_at,
                'ledger_family' => 'SUPPLIER_PAYABLE',
                'document_type' => strtoupper((string) ($sl->type ?? 'SUPPLIER_ENTRY')),
                'document_number' => (string) ($sl->reference ?? $sl->id),
                'document_id' => (string) $sl->id,
                'location' => isset($sl->store_id) ? (string) ($storeNames[$sl->store_id] ?? '') : '',
                'ownership_class' => 'company_purchased',
                'gross_amount_paise' => $amt,
                'tax_paise' => 0,
                'discount_paise' => 0,
                'is_external_sale' => false,
                'is_external_purchase' => true,
            ];
        }

        // 4. Customer Sale Credit Notes / Refunds (RS-183)
        if (Schema::hasTable('sale_credit_notes')) {
            $cnQuery = DB::table('sale_credit_notes')->where('tenant_id', $tenantId);
            if ($from !== '') {
                $cnQuery->whereDate('created_at', '>=', $from);
            }
            if ($to !== '') {
                $cnQuery->whereDate('created_at', '<=', $to);
            }
            foreach ($cnQuery->get() as $cn) {
                $entries[] = [
                    'date' => (string) $cn->created_at,
                    'ledger_family' => 'CUSTOMER_REFUND',
                    'document_type' => 'CREDIT_NOTE',
                    'document_number' => (string) $cn->number,
                    'document_id' => (string) $cn->id,
                    'location' => '',
                    'ownership_class' => 'company_purchased',
                    'gross_amount_paise' => -1 * (int) $cn->total_paise,
                    'tax_paise' => 0,
                    'discount_paise' => 0,
                    'is_external_sale' => false,
                    'is_external_purchase' => false,
                ];
            }
        }

        // 4C. Supplier Payments & Franchise Receipts
        if (Schema::hasTable('supplier_payments')) {
            $spQuery = DB::table('supplier_payments')->where('tenant_id', $tenantId);
            if ($from !== '') {
                $spQuery->whereDate('created_at', '>=', $from);
            }
            if ($to !== '') {
                $spQuery->whereDate('created_at', '<=', $to);
            }
            foreach ($spQuery->get() as $sp) {
                $entries[] = [
                    'date' => (string) $sp->created_at,
                    'ledger_family' => 'SUPPLIER_PAYABLE_PAYMENT',
                    'document_type' => 'SUPPLIER_PAYMENT',
                    'document_number' => 'SP-'.substr((string) $sp->id, 0, 8),
                    'document_id' => (string) $sp->id,
                    'location' => '',
                    'ownership_class' => 'company_purchased',
                    'gross_amount_paise' => -1 * (int) $sp->amount_paise,
                    'tax_paise' => 0,
                    'discount_paise' => 0,
                    'is_external_sale' => false,
                    'is_external_purchase' => false,
                ];
            }
        }
        if (Schema::hasTable('franchise_payments')) {
            $fpQuery = DB::table('franchise_payments')->where('tenant_id', $tenantId)->where('status', 'paid');
            if ($from !== '') {
                $fpQuery->whereDate('paid_at', '>=', $from);
            }
            if ($to !== '') {
                $fpQuery->whereDate('paid_at', '<=', $to);
            }
            foreach ($fpQuery->get() as $fp) {
                $entries[] = [
                    'date' => (string) ($fp->paid_at ?? $fp->created_at),
                    'ledger_family' => 'FRANCHISE_FEE_RECEIPT',
                    'document_type' => 'FRANCHISE_PAYMENT',
                    'document_number' => (string) ($fp->payment_reference ?? ('FR-'.substr((string) $fp->id, 0, 8))),
                    'document_id' => (string) $fp->id,
                    'location' => '',
                    'ownership_class' => 'company_purchased',
                    'gross_amount_paise' => (int) $fp->amount_paise,
                    'tax_paise' => 0,
                    'discount_paise' => 0,
                    'is_external_sale' => true,
                    'is_external_purchase' => false,
                ];
            }
        }

        // 5. Internal Stock Transfers — strictly non-sale and non-purchase (RS-183, RS-197, RS-264)
        $trQuery = DB::table('stock_transfers')->where('tenant_id', $tenantId);
        if ($from !== '') {
            $trQuery->whereDate('created_at', '>=', $from);
        }
        if ($to !== '') {
            $trQuery->whereDate('created_at', '<=', $to);
        }
        $transfers = $trQuery->get();
        $transferIds = $transfers->pluck('id')->all();
        $trLinesByTransfer = $transferIds === []
            ? collect()
            : DB::table('stock_transfer_lines')
                ->join('store_items', 'store_items.id', '=', 'stock_transfer_lines.store_item_id')
                ->whereIn('stock_transfer_lines.transfer_id', $transferIds)
                ->get(['stock_transfer_lines.transfer_id', 'stock_transfer_lines.qty', 'store_items.cost_paise'])
                ->groupBy('transfer_id');

        foreach ($transfers as $tr) {
            $trLines = $trLinesByTransfer->get($tr->id, collect());
            $costValPaise = (int) $trLines->sum(fn ($l) => round(((float) $l->qty) * ((int) ($l->cost_paise ?? 0))));
            $fromName = $storeNames[$tr->from_store_id] ?? 'Source';
            $toName = $storeNames[$tr->to_store_id] ?? 'Destination';
            $entries[] = [
                'date' => (string) $tr->created_at,
                'ledger_family' => 'INTERNAL_TRANSFER',
                'document_type' => 'STOCK_TRANSFER_'.strtoupper((string) $tr->status),
                'document_number' => (string) ($tr->transfer_number ?? ('TR-'.substr((string) $tr->id, 0, 8))),
                'document_id' => (string) $tr->id,
                'location' => "{$fromName} -> {$toName}",
                'ownership_class' => 'company_purchased',
                'gross_amount_paise' => $costValPaise,
                'tax_paise' => 0,
                'discount_paise' => 0,
                'is_external_sale' => false,
                'is_external_purchase' => false,
            ];
        }

        // 6. Stock Adjustments / Wastage / Write-offs (RS-183)
        $adjRows = DB::table('stock_ledger_entries')
            ->join('store_items', 'store_items.id', '=', 'stock_ledger_entries.store_item_id')
            ->where('store_items.tenant_id', $tenantId)
            ->whereIn('stock_ledger_entries.reason', ['adjustment', 'count', 'damaged', 'expired', 'quarantined', 'write_off', 'wastage'])
            ->when($from !== '', fn ($q) => $q->whereDate('stock_ledger_entries.created_at', '>=', $from))
            ->when($to !== '', fn ($q) => $q->whereDate('stock_ledger_entries.created_at', '<=', $to))
            ->get([
                'stock_ledger_entries.id',
                'stock_ledger_entries.store_id',
                'stock_ledger_entries.qty_delta',
                'stock_ledger_entries.reason',
                'stock_ledger_entries.created_at',
                'store_items.cost_paise',
            ]);

        foreach ($adjRows as $adj) {
            $valPaise = (int) round(((float) $adj->qty_delta) * ((int) ($adj->cost_paise ?? 0)));
            $entries[] = [
                'date' => (string) $adj->created_at,
                'ledger_family' => 'INVENTORY_ADJUSTMENT',
                'document_type' => strtoupper((string) $adj->reason),
                'document_number' => 'ADJ-'.substr((string) $adj->id, 0, 8),
                'document_id' => (string) $adj->id,
                'location' => (string) ($storeNames[$adj->store_id] ?? ''),
                'ownership_class' => 'company_purchased',
                'gross_amount_paise' => $valPaise,
                'tax_paise' => 0,
                'discount_paise' => 0,
                'is_external_sale' => false,
                'is_external_purchase' => false,
            ];
        }

        AuditLog::write($tenantId, $request->user()?->id, 'finance.accounting_exported', null, [
            'format' => $format,
            'entries_count' => count($entries),
        ]);

        if ($format === 'json') {
            return ApiResponse::ok([
                'format' => 'json',
                'entries_count' => count($entries),
                'entries' => $entries,
            ]);
        }

        $filename = 'accounting-journal-'.now()->format('Ymd-His').'.csv';

        return response()->streamDownload(function () use ($entries) {
            $out = fopen('php://output', 'w');
            fputcsv($out, [
                'date',
                'ledger_family',
                'document_type',
                'document_number',
                'document_id',
                'location',
                'ownership_class',
                'gross_amount_paise',
                'gross_amount_inr',
                'tax_paise',
                'discount_paise',
                'is_external_sale',
                'is_external_purchase',
            ]);
            foreach ($entries as $e) {
                fputcsv($out, [
                    SpreadsheetSanitizer::cell($e['date']),
                    SpreadsheetSanitizer::cell($e['ledger_family']),
                    SpreadsheetSanitizer::cell($e['document_type']),
                    SpreadsheetSanitizer::cell($e['document_number']),
                    SpreadsheetSanitizer::cell($e['document_id']),
                    SpreadsheetSanitizer::cell($e['location']),
                    SpreadsheetSanitizer::cell($e['ownership_class']),
                    $e['gross_amount_paise'],
                    number_format($e['gross_amount_paise'] / 100, 2, '.', ''),
                    $e['tax_paise'],
                    $e['discount_paise'],
                    $e['is_external_sale'] ? 'true' : 'false',
                    $e['is_external_purchase'] ? 'true' : 'false',
                ]);
            }
            fclose($out);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
        ]);
    }

    public function warehouseChecklists(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $rows = DB::table('warehouse_checklists')
            ->leftJoin('users', 'users.id', '=', 'warehouse_checklists.user_id')
            ->where('warehouse_checklists.tenant_id', $storeModel->tenant_id)
            ->where('warehouse_checklists.store_id', $storeModel->id)
            ->orderByDesc('warehouse_checklists.created_at')
            ->limit(40)
            ->get([
                'warehouse_checklists.*',
                'users.name as completed_by_name',
            ])
            ->map(function ($row) {
                $row->items = is_string($row->items_json) ? json_decode($row->items_json, true) : ($row->items_json ?? []);

                return $row;
            });

        return ApiResponse::ok($rows);
    }

    public function storeWarehouseChecklist(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $data = $request->validate([
            'checklist_type' => ['required', Rule::in(['opening', 'closing', 'shift_handover', 'cycle_count'])],
            'shift_label' => ['nullable', 'string', 'max:80'],
            'items' => ['nullable', 'array'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'status' => ['nullable', Rule::in(['open', 'completed'])],
        ]);

        $id = (string) Str::uuid7();
        $status = $data['status'] ?? 'completed';
        DB::table('warehouse_checklists')->insert([
            'id' => $id,
            'tenant_id' => $storeModel->tenant_id,
            'store_id' => $storeModel->id,
            'user_id' => $request->user()?->id,
            'checklist_type' => $data['checklist_type'],
            'shift_label' => $data['shift_label'] ?? null,
            'items_json' => json_encode($data['items'] ?? []),
            'notes' => $data['notes'] ?? null,
            'status' => $status,
            'completed_at' => $status === 'completed' ? now() : null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        AuditLog::write($storeModel->tenant_id, $request->user()?->id, 'warehouse.checklist_logged', $id, [
            'store_id' => $storeModel->id,
            'type' => $data['checklist_type'],
        ]);

        return ApiResponse::ok(DB::table('warehouse_checklists')->where('id', $id)->first(), 201);
    }

    public function stockCounts(Request $request, string $store): JsonResponse
    {
        $storeModel = $this->resolveStore($request, $store);
        if ($storeModel instanceof JsonResponse) {
            return $storeModel;
        }
        $counts = DB::table('stock_counts')
            ->where('tenant_id', $storeModel->tenant_id)
            ->where('store_id', $storeModel->id)
            ->orderByDesc('created_at')
            ->limit(40)
            ->get();
        $lines = DB::table('stock_count_lines')
            ->join('store_items', 'store_items.id', '=', 'stock_count_lines.store_item_id')
            ->whereIn('stock_count_lines.stock_count_id', $counts->pluck('id'))
            ->get([
                'stock_count_lines.*',
                'store_items.sku',
                'store_items.name_override as item_name',
            ])
            ->groupBy('stock_count_id');

        $payload = $counts->map(function ($c) use ($lines) {
            $c->lines = ($lines[$c->id] ?? collect())->values();

            return $c;
        });

        if ($request->filled('page') || $request->filled('per_page')) {
            $page = max(1, (int) $request->query('page', 1));
            $perPage = max(1, min(100, (int) $request->query('per_page', 20)));
            $total = $payload->count();

            return ApiResponse::paginated($payload->forPage($page, $perPage)->values(), $total, $page, $perPage);
        }

        return ApiResponse::ok($payload);
    }

    private function resolveStore(Request $request, string $store): Store|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $model = Store::query()->where('id', $store)->where('tenant_id', $tenantId)->first();
        if (! $model) {
            return ApiResponse::error('resource.not_found', 'Location not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $model->id, $tenantId)) {
            return $denied;
        }

        return $model;
    }
}
