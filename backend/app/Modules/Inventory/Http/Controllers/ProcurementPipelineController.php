<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\TenantSettings;
use App\Support\WorkflowNotifier;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;

class ProcurementPipelineController
{
    public function __construct(
        private ReceivePurchase $purchases,
        private PostStock $stock
    ) {}

    /**
     * GET /api/v1/procurement/delivery-locations
     * Blocks retail stores when direct_store_purchasing = false.
     */
    public function deliveryLocations(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $directStore = TenantSettings::flag($tenantId, 'direct_store_purchasing');
        $query = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderBy('name');

        if (! $directStore) {
            $query->whereIn('location_role', ['warehouse', 'dark_store']);
        }

        $select = ['id', 'name', 'code', 'location_role', 'city'];
        if (Schema::hasColumn('stores', 'address_line')) {
            $select[] = 'address_line';
        }

        $locations = $query
            ->whereNull('deleted_at')
            ->get($select)
            ->map(static function (object $loc): object {
                $loc->address = $loc->address_line ?? null;

                return $loc;
            });

        return ApiResponse::ok([
            'direct_store_purchasing' => $directStore,
            'locations' => $locations,
        ]);
    }

    /**
     * GET /api/v1/procurement/rfqs
     */
    public function listRfqs(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $rfqs = DB::table('purchase_rfqs')
            ->leftJoin('purchase_requisitions', 'purchase_requisitions.id', '=', 'purchase_rfqs.requisition_id')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_rfqs.store_id')
            ->where('purchase_rfqs.tenant_id', $tenantId)
            ->orderByDesc('purchase_rfqs.created_at')
            ->limit(100)
            ->get([
                'purchase_rfqs.*',
                'purchase_requisitions.number as requisition_number',
                'stores.name as store_name',
                'stores.location_role',
            ]);

        $rfqIds = $rfqs->pluck('id')->all();
        $invited = empty($rfqIds) ? collect() : DB::table('purchase_rfq_suppliers')
            ->join('suppliers', 'suppliers.id', '=', 'purchase_rfq_suppliers.supplier_id')
            ->whereIn('purchase_rfq_suppliers.rfq_id', $rfqIds)
            ->get([
                'purchase_rfq_suppliers.*',
                'suppliers.name as supplier_name',
                'suppliers.email as supplier_email',
                'suppliers.whatsapp_number',
            ])
            ->groupBy('rfq_id');

        $rows = $rfqs->map(function ($r) use ($invited) {
            $r->lines = $r->lines_json ? json_decode((string) $r->lines_json, true) : [];
            $r->suppliers = ($invited->get($r->id) ?? collect())->values()->all();

            return $r;
        });

        return ApiResponse::ok($rows);
    }

    /**
     * POST /api/v1/procurement/rfqs
     */
    public function createRfq(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $request->validate([
            'requisition_id' => ['nullable', 'uuid'],
            'store_id' => ['nullable', 'uuid'],
            'title' => ['nullable', 'string', 'max:200'],
            'supplier_ids' => ['required', 'array', 'min:1'],
            'supplier_ids.*' => ['uuid'],
            'expected_delivery_date' => ['nullable', 'date'],
            'response_deadline' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:2000'],
            'send_now' => ['nullable', 'boolean'],
            'lines' => ['nullable', 'array'],
            'lines.*.store_item_id' => ['nullable', 'uuid'],
            'lines.*.item_name' => ['nullable', 'string', 'max:200'],
            'lines.*.qty' => ['required_with:lines', 'numeric', 'gt:0'],
            'lines.*.estimated_unit_cost_paise' => ['nullable', 'integer', 'min:0'],
        ]);

        $pr = null;
        $storeId = $data['store_id'] ?? null;
        $lines = $data['lines'] ?? [];

        if (! empty($data['requisition_id'])) {
            $pr = DB::table('purchase_requisitions')
                ->where('id', $data['requisition_id'])
                ->where('tenant_id', $tenantId)
                ->first();
            if (! $pr) {
                return ApiResponse::error('resource.not_found', 'Purchase requisition not found.', 404);
            }
            if ($pr->status !== 'approved') {
                return ApiResponse::error('validation.failed', 'Purchase requisition must be approved before issuing an RFQ.', 422);
            }
            $storeId = $storeId ?: $pr->store_id;
            if (empty($lines)) {
                $prLines = DB::table('purchase_requisition_lines')->where('requisition_id', $pr->id)->get();
                $lines = $prLines->map(fn ($l) => [
                    'store_item_id' => $l->store_item_id,
                    'item_name' => $l->item_name,
                    'qty' => (float) $l->qty,
                    'estimated_unit_cost_paise' => (int) ($l->estimated_unit_cost_paise ?? 0),
                ])->all();
            }
        }

        if (empty($lines)) {
            return ApiResponse::error('validation.failed', 'At least one item line is required for an RFQ.', 422);
        }

        if (! $storeId) {
            return ApiResponse::error('validation.failed', 'Delivery location is required.', 422);
        }

        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Delivery location not found.', 404);
        }
        $directStore = TenantSettings::flag($tenantId, 'direct_store_purchasing');
        if (! $directStore && ($store->location_role ?: 'store') === 'store') {
            return ApiResponse::error('purchase.warehouse_required', 'Direct store purchasing is disabled. Choose a warehouse delivery location.', 422);
        }

        $validSuppliers = DB::table('suppliers')
            ->where('tenant_id', $tenantId)
            ->whereIn('id', $data['supplier_ids'])
            ->whereNull('deleted_at')
            ->pluck('id')
            ->all();
        if (empty($validSuppliers)) {
            return ApiResponse::error('validation.failed', 'No valid suppliers selected.', 422);
        }

        $rfqId = (string) Str::uuid7();
        $seq = DB::table('purchase_rfqs')->where('tenant_id', $tenantId)->count() + 1;
        $rfqNumber = 'RFQ-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);
        $sendNow = (bool) ($data['send_now'] ?? true);

        DB::table('purchase_rfqs')->insert([
            'id' => $rfqId,
            'tenant_id' => $tenantId,
            'requisition_id' => $pr?->id,
            'store_id' => $store->id,
            'rfq_number' => $rfqNumber,
            'title' => $data['title'] ?? ($pr ? "RFQ for {$pr->number}" : "Request for Quotation {$rfqNumber}"),
            'status' => $sendNow ? 'sent' : 'draft',
            'send_mode' => 'manual',
            'delivery_location_id' => $store->id,
            'expected_delivery_date' => $data['expected_delivery_date'] ?? null,
            'response_deadline' => $data['response_deadline'] ?? null,
            'notes' => $data['notes'] ?? null,
            'lines_json' => json_encode($lines),
            'sent_at' => $sendNow ? now() : null,
            'created_by' => $request->user()?->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        $profile = TenantSettings::forTenant($tenantId);
        foreach ($validSuppliers as $supId) {
            $channels = $sendNow ? WorkflowNotifier::notifySupplierRfq($tenantId, $rfqId, $rfqNumber, (string) $supId, $profile) : [];
            DB::table('purchase_rfq_suppliers')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'rfq_id' => $rfqId,
                'supplier_id' => $supId,
                'status' => $sendNow ? 'sent' : 'invited',
                'notified_channels_json' => json_encode($channels),
                'sent_at' => $sendNow ? now() : null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'procurement.rfq_created', $rfqId, ['rfq_number' => $rfqNumber]);

        $created = DB::table('purchase_rfqs')->where('id', $rfqId)->first();
        $created->lines = $lines;
        $created->suppliers = DB::table('purchase_rfq_suppliers')->where('rfq_id', $rfqId)->get();

        return ApiResponse::ok($created, 201);
    }

    /**
     * POST /api/v1/procurement/rfqs/{rfq}/send
     */
    public function sendRfq(Request $request, string $rfq): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        $row = DB::table('purchase_rfqs')->where('id', $rfq)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'RFQ not found.', 404);
        }

        $profile = TenantSettings::forTenant($tenantId);
        $invited = DB::table('purchase_rfq_suppliers')->where('rfq_id', $rfq)->get();
        foreach ($invited as $inv) {
            $channels = WorkflowNotifier::notifySupplierRfq($tenantId, $rfq, (string) $row->rfq_number, (string) $inv->supplier_id, $profile);
            DB::table('purchase_rfq_suppliers')->where('id', $inv->id)->update([
                'status' => $inv->status === 'quoted' ? 'quoted' : 'sent',
                'notified_channels_json' => json_encode($channels),
                'sent_at' => now(),
                'updated_at' => now(),
            ]);
        }

        DB::table('purchase_rfqs')->where('id', $rfq)->update([
            'status' => $row->status === 'draft' ? 'sent' : $row->status,
            'sent_at' => $row->sent_at ?: now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('purchase_rfqs')->where('id', $rfq)->first());
    }

    /**
     * GET /api/v1/public/supplier-portal/{token}/rfqs  OR  GET /api/v1/supplier-portal/rfqs
     */
    public function supplierPortalRfqs(Request $request, ?string $token = null): JsonResponse
    {
        $supplier = $this->resolvePortalSupplier($request, $token);
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier portal session not found.', 404);
        }

        $invitations = DB::table('purchase_rfq_suppliers')
            ->join('purchase_rfqs', 'purchase_rfqs.id', '=', 'purchase_rfq_suppliers.rfq_id')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_rfqs.store_id')
            ->where('purchase_rfq_suppliers.supplier_id', $supplier->id)
            ->orderByDesc('purchase_rfqs.created_at')
            ->get([
                'purchase_rfqs.*',
                'purchase_rfq_suppliers.status as supplier_rfq_status',
                'purchase_rfq_suppliers.quotation_id',
                'purchase_rfq_suppliers.sent_at as invited_at',
                'stores.name as delivery_location_name',
                'stores.city as delivery_city',
            ])
            ->map(function ($r) {
                $r->lines = $r->lines_json ? json_decode((string) $r->lines_json, true) : [];

                return $r;
            });

        return ApiResponse::ok($invitations);
    }

    /**
     * POST /api/v1/public/supplier-portal/{token}/rfqs/{rfq}/quote  OR  POST /api/v1/supplier-portal/rfqs/{rfq}/quote
     */
    public function submitSupplierRfqQuote(Request $request, string $rfq, ?string $token = null): JsonResponse
    {
        // Route parameter order when token is first in public route: handle both signatures cleanly
        if ($token !== null && ! Str::isUuid($rfq) && Str::isUuid($token)) {
            [$token, $rfq] = [$rfq, $token];
        }

        $supplier = $this->resolvePortalSupplier($request, $token);
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier portal session not found.', 404);
        }

        $rfqRow = DB::table('purchase_rfqs')
            ->where('id', $rfq)
            ->where('tenant_id', $supplier->tenant_id)
            ->first();
        if (! $rfqRow) {
            return ApiResponse::error('resource.not_found', 'RFQ not found.', 404);
        }

        $data = $request->validate([
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['nullable', 'uuid'],
            'lines.*.item_name' => ['required', 'string', 'max:200'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.unit_cost_paise' => ['required', 'integer', 'min:0'],
            'lines.*.tax_bps' => ['nullable', 'integer', 'min:0'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'freight_paise' => ['nullable', 'integer', 'min:0'],
            'handling_paise' => ['nullable', 'integer', 'min:0'],
            'discount_paise' => ['nullable', 'integer', 'min:0'],
            'expected_delivery_date' => ['nullable', 'date'],
            'valid_until' => ['nullable', 'date'],
            'payment_terms' => ['nullable', 'string', 'max:100'],
            'submitted_by_source' => ['nullable', Rule::in(['supplier_portal', 'email', 'whatsapp', 'retailer_entry'])],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);

        $subtotal = 0;
        $taxTotal = 0;
        $normalizedLines = [];
        foreach ($data['lines'] as $l) {
            $qty = (float) $l['qty'];
            $unitCost = (int) $l['unit_cost_paise'];
            $taxBps = (int) ($l['tax_bps'] ?? 0);
            $base = (int) round($qty * $unitCost);
            $lineTax = (int) round($base * ($taxBps / 10000));
            $subtotal += $base;
            $taxTotal += $lineTax;
            $normalizedLines[] = [
                'store_item_id' => $l['store_item_id'] ?? null,
                'item_name' => $l['item_name'],
                'qty' => $qty,
                'unit_cost_paise' => $unitCost,
                'tax_bps' => $taxBps,
                'line_total_paise' => $base + $lineTax,
            ];
        }

        $freight = (int) ($data['freight_paise'] ?? 0);
        $handling = (int) ($data['handling_paise'] ?? 0);
        $discount = (int) ($data['discount_paise'] ?? 0);
        $totalPaise = max(0, $subtotal + $taxTotal + $freight + $handling - $discount);

        $quoteId = (string) Str::uuid7();
        $seq = DB::table('supplier_quotations')->where('tenant_id', $supplier->tenant_id)->count() + 1;
        $quoteNumber = 'SQ-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);

        DB::transaction(function () use ($quoteId, $supplier, $rfqRow, $quoteNumber, $data, $freight, $handling, $discount, $taxTotal, $totalPaise, $normalizedLines) {
            $insert = [
                'id' => $quoteId,
                'tenant_id' => $supplier->tenant_id,
                'requisition_id' => $rfqRow->requisition_id,
                'supplier_id' => $supplier->id,
                'quote_number' => $quoteNumber,
                'status' => 'submitted',
                'lead_time_days' => $data['lead_time_days'] ?? $supplier->lead_time_days ?? 3,
                'freight_paise' => $freight,
                'handling_paise' => $handling,
                'discount_paise' => $discount,
                'tax_paise' => $taxTotal,
                'total_paise' => $totalPaise,
                'valid_until' => $data['valid_until'] ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('supplier_quotations', 'rfq_id')) {
                $insert['rfq_id'] = $rfqRow->id;
                $insert['submitted_by_source'] = $data['submitted_by_source'] ?? 'supplier_portal';
                $insert['expected_delivery_date'] = $data['expected_delivery_date'] ?? null;
                $insert['payment_terms'] = $data['payment_terms'] ?? $supplier->payment_terms ?? null;
                $insert['notes'] = $data['notes'] ?? null;
                $insert['lines_json'] = json_encode($normalizedLines);
            }
            DB::table('supplier_quotations')->insert($insert);

            if (Schema::hasTable('supplier_quotation_lines')) {
                foreach ($normalizedLines as $nl) {
                    $lineBase = (int) round($nl['qty'] * $nl['unit_cost_paise']);
                    $lineTaxPaise = max(0, $nl['line_total_paise'] - $lineBase);
                    DB::table('supplier_quotation_lines')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $supplier->tenant_id,
                        'quotation_id' => $quoteId,
                        'store_item_id' => $nl['store_item_id'],
                        'item_name' => $nl['item_name'],
                        'qty' => $nl['qty'],
                        'unit_cost_paise' => $nl['unit_cost_paise'],
                        'tax_paise' => $lineTaxPaise,
                        'discount_paise' => 0,
                        'line_total_paise' => $nl['line_total_paise'],
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }
            }

            DB::table('purchase_rfq_suppliers')
                ->where('rfq_id', $rfqRow->id)
                ->where('supplier_id', $supplier->id)
                ->update([
                    'status' => 'quoted',
                    'quotation_id' => $quoteId,
                    'responded_at' => now(),
                    'updated_at' => now(),
                ]);

            DB::table('purchase_rfqs')->where('id', $rfqRow->id)->update([
                'status' => 'quoted',
                'updated_at' => now(),
            ]);
        });

        $created = DB::table('supplier_quotations')->where('id', $quoteId)->first();
        $created->lines = $normalizedLines;

        return ApiResponse::ok($created, 201);
    }

    /**
     * POST /api/v1/procurement/quotations/{quotation}/convert-to-po
     * Accepts a supplier quotation and generates a Purchase Order with due_paise=0 and zero stock added.
     */
    public function convertQuotationToPo(Request $request, string $quotation): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        try {
            $po = DB::transaction(function () use ($quotation, $tenantId, $request) {
                $quote = DB::table('supplier_quotations')
                    ->where('id', $quotation)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if (! $quote) {
                    throw new RuntimeException('resource.not_found:Supplier quotation not found.');
                }

                // SUP-13: Block double-conversion and expired quotations
                if (
                    in_array((string) ($quote->status ?? ''), ['selected', 'converted', 'accepted', 'rejected'], true)
                    || ! empty($quote->converted_purchase_order_id)
                ) {
                    throw new RuntimeException('conflict.already_converted:This quotation has already been converted or closed.');
                }
                if (! empty($quote->valid_until) && (string) $quote->valid_until < now()->toDateString()) {
                    throw new RuntimeException('validation.quotation_expired:This quotation expired on '.$quote->valid_until.'.');
                }

                $rfq = ! empty($quote->rfq_id) ? DB::table('purchase_rfqs')->where('id', $quote->rfq_id)->first() : null;
                $pr = ! empty($quote->requisition_id) ? DB::table('purchase_requisitions')->where('id', $quote->requisition_id)->first() : null;

                $storeId = $request->input('store_id') ?: ($rfq->store_id ?? $pr->store_id ?? null);
                if (! $storeId) {
                    throw new RuntimeException('validation.failed:Delivery location (warehouse/store) is required.');
                }

                $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
                if (! $store) {
                    throw new RuntimeException('resource.not_found:Delivery location not found.');
                }
                $directStore = TenantSettings::flag($tenantId, 'direct_store_purchasing');
                if (! $directStore && ($store->location_role ?: 'store') === 'store') {
                    throw new RuntimeException('purchase.warehouse_required:Direct store purchasing is disabled. POs must deliver to a warehouse.');
                }

                $lines = [];
                if (! empty($quote->lines_json)) {
                    $decoded = json_decode((string) $quote->lines_json, true) ?: [];
                    foreach ($decoded as $dl) {
                        if (! empty($dl['store_item_id'])) {
                            $taxBps = (int) ($dl['tax_bps'] ?? 0);
                            if ($taxBps === 0 && ! empty($dl['tax_paise'])) {
                                $base = max(0, (int) round(((float) $dl['qty']) * ((int) $dl['unit_cost_paise'])) - (int) ($dl['discount_paise'] ?? 0));
                                if ($base > 0) {
                                    $taxBps = (int) round((((int) $dl['tax_paise']) / $base) * 10000);
                                }
                            }
                            $lines[] = [
                                'store_item_id' => $dl['store_item_id'],
                                'qty' => (float) $dl['qty'],
                                'cost_paise' => (int) $dl['unit_cost_paise'],
                                'discount_paise' => (int) ($dl['discount_paise'] ?? 0),
                                'tax_bps' => $taxBps,
                            ];
                        }
                    }
                }
                if (empty($lines) && Schema::hasTable('supplier_quotation_lines')) {
                    $qLines = DB::table('supplier_quotation_lines')->where('quotation_id', $quote->id)->get();
                    foreach ($qLines as $ql) {
                        if (! empty($ql->store_item_id)) {
                            $taxBps = property_exists($ql, 'tax_bps') && $ql->tax_bps !== null ? (int) $ql->tax_bps : 0;
                            if ($taxBps === 0 && property_exists($ql, 'tax_paise') && (int) ($ql->tax_paise ?? 0) > 0) {
                                $base = max(0, (int) round(((float) $ql->qty) * ((int) $ql->unit_cost_paise)) - (int) ($ql->discount_paise ?? 0));
                                if ($base > 0) {
                                    $taxBps = (int) round((((int) $ql->tax_paise) / $base) * 10000);
                                }
                            }
                            $lines[] = [
                                'store_item_id' => $ql->store_item_id,
                                'qty' => (float) $ql->qty,
                                'cost_paise' => (int) $ql->unit_cost_paise,
                                'discount_paise' => (int) ($ql->discount_paise ?? 0),
                                'tax_bps' => $taxBps,
                            ];
                        }
                    }
                }
                if (empty($lines)) {
                    throw new RuntimeException('validation.failed:Quotation has no mapped store items to convert into a Purchase Order.');
                }

                $createdPo = $this->purchases->createPurchase($store, [
                    'store_id' => $store->id,
                    'supplier_id' => $quote->supplier_id,
                    'status' => 'sent',
                    'shipping_paise' => (int) ($quote->freight_paise ?? 0) + (int) ($quote->handling_paise ?? 0),
                    'discount_paise' => (int) ($quote->discount_paise ?? 0),
                    'notes' => trim("Converted from Quotation {$quote->quote_number}".(! empty($quote->notes) ? " · {$quote->notes}" : '')),
                    'requisition_id' => $quote->requisition_id,
                    'quotation_id' => $quote->id,
                    'rfq_id' => $quote->rfq_id ?? null,
                    'expected_delivery_date' => $quote->expected_delivery_date ?? $request->input('expected_delivery_date'),
                    'lines' => $lines,
                ]);

                DB::table('supplier_quotations')->where('id', $quote->id)->update([
                    'status' => 'selected',
                    'selected_by' => $request->user()?->id,
                    'selected_at' => now(),
                    'converted_purchase_order_id' => $createdPo['id'],
                    'updated_at' => now(),
                ]);

                if ($rfq) {
                    DB::table('purchase_rfqs')->where('id', $rfq->id)->update(['status' => 'awarded', 'updated_at' => now()]);
                    DB::table('purchase_rfq_suppliers')
                        ->where('rfq_id', $rfq->id)
                        ->where('supplier_id', $quote->supplier_id)
                        ->update(['status' => 'awarded', 'updated_at' => now()]);
                }

                if ($pr) {
                    DB::table('purchase_requisitions')->where('id', $pr->id)->update([
                        'status' => 'converted',
                        'converted_purchase_order_id' => $createdPo['id'],
                        'updated_at' => now(),
                    ]);
                }

                return $createdPo;
            });
        } catch (RuntimeException $e) {
            [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());
            if ($code === 'resource.not_found') {
                return ApiResponse::error($code, $msg, 404);
            }
            if (str_starts_with($code, 'conflict.')) {
                return ApiResponse::error($code, $msg, 409);
            }

            return ApiResponse::error($code === 'purchase.warehouse_required' ? $code : 'validation.failed', $msg, 422);
        }

        $poRow = DB::table('purchase_orders')->where('id', $po['id'])->first();
        if ($poRow) {
            WorkflowNotifier::notifySupplierPo($tenantId, $poRow);
        }

        return ApiResponse::ok($po, 201);
    }

    /**
     * POST /api/v1/public/supplier-portal/{token}/purchase-orders/{po}/respond
     */
    public function supplierRespondPo(Request $request, string $token, string $po): JsonResponse
    {
        $supplier = $this->resolvePortalSupplier($request, $token);
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier portal link is invalid.', 404);
        }

        $order = DB::table('purchase_orders')
            ->where('id', $po)
            ->where('supplier_id', $supplier->id)
            ->first();
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        $data = $request->validate([
            'action' => ['required', Rule::in(['accept', 'reject'])],
            'expected_delivery_date' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        // SUP-04: Status guard preventing resurrection/mutation of delivered, received, closed, or cancelled POs
        try {
            $updatedOrder = DB::transaction(function () use ($po, $supplier, $data) {
                $order = DB::table('purchase_orders')
                    ->where('id', $po)
                    ->where('supplier_id', $supplier->id)
                    ->lockForUpdate()
                    ->first();
                if (! $order) {
                    return null;
                }
                if (in_array((string) $order->status, ['received', 'fully_received', 'partially_received', 'closed', 'cancelled'], true)
                    || in_array((string) ($order->supplier_status ?? ''), ['dispatched', 'delivered'], true)
                ) {
                    throw new RuntimeException('conflict.invalid_transition:Purchase order can no longer be accepted or rejected in its current state.');
                }

                $accepted = $data['action'] === 'accept';
                $updates = [
                    'status' => $accepted ? 'approved' : 'cancelled',
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('purchase_orders', 'supplier_status')) {
                    $updates['supplier_status'] = $accepted ? 'accepted' : 'rejected';
                    $updates['supplier_accepted_at'] = $accepted ? now() : null;
                    if (! empty($data['expected_delivery_date'])) {
                        $updates['expected_delivery_date'] = $data['expected_delivery_date'];
                    }
                }
                if (! empty($data['notes'])) {
                    $prefix = $order->notes ? $order->notes.' | ' : '';
                    $updates['notes'] = $prefix.'Supplier ('.($accepted ? 'Accepted' : 'Rejected').'): '.$data['notes'];
                }
                if (! $accepted) {
                    $updates['cancel_reason'] = $data['notes'] ?? 'Rejected by supplier';
                }

                DB::table('purchase_orders')->where('id', $order->id)->update($updates);

                return DB::table('purchase_orders')->where('id', $order->id)->first();
            });
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            throw $e;
        }

        if ($updatedOrder === null) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        return ApiResponse::ok($updatedOrder);
    }

    /**
     * POST /api/v1/public/supplier-portal/{token}/purchase-orders/{po}/dispatch
     */
    public function supplierDispatchPo(Request $request, string $token, string $po): JsonResponse
    {
        $supplier = $this->resolvePortalSupplier($request, $token);
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier portal link is invalid.', 404);
        }

        $data = $request->validate([
            'dispatch_tracking_ref' => ['nullable', 'string', 'max:160'],
            'vehicle_number' => ['nullable', 'string', 'max:60'],
            'expected_delivery_date' => ['nullable', 'date'],
            'notes' => ['nullable', 'string', 'max:1000'],
        ]);

        try {
            $updatedOrder = DB::transaction(function () use ($po, $supplier, $data) {
                $order = DB::table('purchase_orders')
                    ->where('id', $po)
                    ->where('supplier_id', $supplier->id)
                    ->lockForUpdate()
                    ->first();
                if (! $order) {
                    return null;
                }
                if (in_array((string) $order->status, ['draft', 'received', 'fully_received', 'closed', 'cancelled'], true)
                    || (string) ($order->supplier_status ?? '') === 'rejected'
                ) {
                    throw new RuntimeException('conflict.invalid_transition:Purchase order cannot be dispatched in its current state.');
                }

                $updates = [
                    'status' => 'sent',
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('purchase_orders', 'supplier_status')) {
                    $updates['supplier_status'] = 'dispatched';
                    $updates['supplier_dispatched_at'] = now();
                    $updates['dispatch_tracking_ref'] = $data['dispatch_tracking_ref'] ?? null;
                    $updates['vehicle_number'] = $data['vehicle_number'] ?? null;
                    if (! empty($data['expected_delivery_date'])) {
                        $updates['expected_delivery_date'] = $data['expected_delivery_date'];
                    }
                }
                if (! empty($data['notes'])) {
                    $prefix = $order->notes ? $order->notes.' | ' : '';
                    $updates['notes'] = $prefix.'Supplier Dispatched: '.$data['notes'];
                }

                DB::table('purchase_orders')->where('id', $order->id)->update($updates);

                return DB::table('purchase_orders')->where('id', $order->id)->first();
            });
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            throw $e;
        }

        if ($updatedOrder === null) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        return ApiResponse::ok($updatedOrder);
    }

    /**
     * GET /api/v1/procurement/return-replacements
     */
    public function listReturnReplacements(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $assignedStoreIds = app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);

        $rows = DB::table('supplier_return_replacements as r')
            ->leftJoin('suppliers as s', 's.id', '=', 'r.supplier_id')
            ->leftJoin('store_items as si', 'si.id', '=', 'r.store_item_id')
            ->leftJoin('stores as st', 'st.id', '=', 'r.store_id')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'r.purchase_order_id')
            ->leftJoin('goods_receipts as grn', 'grn.id', '=', 'r.goods_receipt_id')
            ->where('r.tenant_id', $tenantId)
            ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('r.store_id', $assignedStoreIds))
            ->orderByDesc('r.created_at')
            ->limit(100)
            ->get([
                'r.*',
                's.name as supplier_name',
                'si.sku',
                'si.name_override as item_name',
                'st.name as store_name',
                'po.number as po_number',
                'grn.grn_number',
            ])
            ->map(function ($row) {
                $row->timeline = $row->timeline_json ? json_decode((string) $row->timeline_json, true) : [];

                return $row;
            });

        return ApiResponse::ok($rows);
    }

    /**
     * POST /api/v1/procurement/return-replacements
     */
    public function createReturnReplacement(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
            'supplier_id' => ['nullable', 'required_unless:request_type,internal_spoilage', 'uuid'],
            'store_item_id' => ['required', 'uuid'],
            'batch_id' => ['nullable', 'uuid'],
            'purchase_order_id' => ['nullable', 'uuid'],
            'goods_receipt_id' => ['nullable', 'uuid'],
            'request_type' => ['required', Rule::in(['return', 'replacement', 'internal_spoilage'])],
            'qty' => ['required', 'numeric', 'gt:0'],
            'unit_cost_paise' => ['required', 'integer', 'min:0'],
            'reason' => ['required', 'string', 'max:500'],
            'segregate_from_sellable' => ['nullable', 'boolean'],
        ]);

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $data['store_id'], $tenantId)) {
            return $denied;
        }

        $storeExists = DB::table('stores')
            ->where('id', $data['store_id'])
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->exists();
        if (! $storeExists) {
            return ApiResponse::error('resource.not_found', 'Store location not found.', 404);
        }

        if (! empty($data['supplier_id'])) {
            $supplierExists = DB::table('suppliers')
                ->where('id', $data['supplier_id'])
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $supplierExists) {
                return ApiResponse::error('validation.failed', 'Selected supplier does not belong to this workspace.', 422);
            }
        }

        if (! empty($data['purchase_order_id'])) {
            $poExists = DB::table('purchase_orders')
                ->where('id', $data['purchase_order_id'])
                ->where('tenant_id', $tenantId)
                ->exists();
            if (! $poExists) {
                return ApiResponse::error('validation.failed', 'Selected purchase order does not belong to this workspace.', 422);
            }
        }

        if (! empty($data['goods_receipt_id'])) {
            $grnExists = DB::table('goods_receipts')
                ->where('id', $data['goods_receipt_id'])
                ->where('tenant_id', $tenantId)
                ->exists();
            if (! $grnExists) {
                return ApiResponse::error('validation.failed', 'Selected goods receipt does not belong to this workspace.', 422);
            }
        }

        $isInternalSpoilage = $data['request_type'] === 'internal_spoilage';
        $qtyRequested = (float) $data['qty'];
        $segregate = $isInternalSpoilage ? (bool) ($data['segregate_from_sellable'] ?? true) : (bool) ($data['segregate_from_sellable'] ?? false);

        $id = (string) Str::uuid7();
        $prefix = match ($data['request_type']) {
            'replacement' => 'REP',
            'internal_spoilage' => 'SPL',
            default => 'RET',
        };
        $totalPaise = (int) round($qtyRequested * (int) $data['unit_cost_paise']);
        $initialStatus = $isInternalSpoilage ? 'written_off' : 'requested';
        $timeline = [
            [
                'status' => $initialStatus,
                'actor' => 'retailer',
                'note' => $data['reason'],
                'at' => now()->toIso8601String(),
            ],
        ];

        try {
            DB::transaction(function () use ($id, $tenantId, $data, $qtyRequested, $segregate, $isInternalSpoilage, $prefix, $totalPaise, $initialStatus, $timeline, $request): void {
                // CRIT-16 / CRIT-11: Lock item, damaged buckets, and open claims inside a single transaction to prevent double-recovery
                $item = StoreItem::query()
                    ->where('tenant_id', $tenantId)
                    ->where('store_id', $data['store_id'])
                    ->where('id', $data['store_item_id'])
                    ->lockForUpdate()
                    ->first();
                if (! $item) {
                    throw new RuntimeException('resource.not_found:Selected item does not exist in this location.');
                }

                $damagedRows = DB::table('stock_condition_buckets')
                    ->where('tenant_id', $tenantId)
                    ->where('store_id', $data['store_id'])
                    ->where('store_item_id', $data['store_item_id'])
                    ->where('condition', 'damaged')
                    ->where('qty', '>', 0)
                    ->lockForUpdate()
                    ->get(['id', 'qty']);
                $damagedTotal = (float) $damagedRows->sum('qty');

                $openClaims = DB::table('supplier_return_replacements')
                    ->where('tenant_id', $tenantId)
                    ->where('store_id', $data['store_id'])
                    ->where('store_item_id', $data['store_item_id'])
                    ->whereNotIn('status', ['resolved', 'rejected', 'written_off', 'replacement_received', 'debit_note_issued'])
                    ->lockForUpdate()
                    ->get(['id', 'qty']);
                $openClaimedQty = (float) $openClaims->sum('qty');
                $unclaimedDamaged = max(0.0, round($damagedTotal - $openClaimedQty, 4));

                $seq = DB::table('supplier_return_replacements')->where('tenant_id', $tenantId)->count() + 1;
                $returnNumber = "{$prefix}-".str_pad((string) $seq, 5, '0', STR_PAD_LEFT);

                if ($isInternalSpoilage) {
                    // Internal spoilage writes off stock strictly as loss ('write_off') and NEVER adds units to the claimable 'damaged' supplier bucket!
                    if ($segregate) {
                        $balRow = DB::table('stock_balances')
                            ->where('store_item_id', $item->id)
                            ->where('store_id', $data['store_id'])
                            ->lockForUpdate()
                            ->first();
                        $sellable = (float) ($balRow->on_hand ?? 0);
                        if ($sellable + 0.0001 < $qtyRequested) {
                            throw new RuntimeException("conflict.insufficient_stock:Need {$qtyRequested} unit(s) from sellable stock to write off, but only {$sellable} available on hand.");
                        }

                        $this->stock->post(
                            item: $item,
                            qtyDelta: -$qtyRequested,
                            reason: 'spoilage_write_off',
                            unitCostPaise: (int) $data['unit_cost_paise'],
                            allowNegative: false,
                            referenceType: 'return_replacement',
                            referenceId: $id,
                            actorId: $request->user()?->id ? (string) $request->user()->id : null,
                            warehouseHubId: null,
                            reasonCode: 'spoilage',
                            notes: 'Internal spoilage write-off '.$returnNumber.': '.$data['reason'],
                        );

                        if (! empty($data['batch_id']) && Schema::hasTable('stock_batches')) {
                            $batchRow = DB::table('stock_batches')
                                ->where('id', $data['batch_id'])
                                ->where('tenant_id', $tenantId)
                                ->where('store_item_id', $item->id)
                                ->lockForUpdate()
                                ->first();
                            if ($batchRow) {
                                $nextRem = max(0.0, (float) $batchRow->qty_remaining - $qtyRequested);
                                DB::table('stock_batches')->where('id', $batchRow->id)->update([
                                    'qty_remaining' => $nextRem <= 0.0001 ? 0.0 : $nextRem,
                                    'status' => $nextRem <= 0.0001 ? 'depleted' : $batchRow->status,
                                    'updated_at' => now(),
                                ]);
                            }
                        }
                    } else {
                        if ($unclaimedDamaged + 0.0001 < $qtyRequested) {
                            throw new RuntimeException("conflict.insufficient_damaged_stock:Only {$unclaimedDamaged} unclaimed damaged unit(s) available to write off.");
                        }
                        $this->deductDamagedBucket($tenantId, (string) $data['store_id'], (string) $data['store_item_id'], $qtyRequested);
                    }

                    DB::table('stock_condition_buckets')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'store_id' => $data['store_id'],
                        'store_item_id' => $data['store_item_id'],
                        'batch_id' => $data['batch_id'] ?? null,
                        'condition' => 'write_off',
                        'qty' => $qtyRequested,
                        'reason' => 'Internal spoilage '.$returnNumber.': '.$data['reason'],
                        'reference_type' => 'return_replacement',
                        'reference_id' => $id,
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                } else {
                    if ($unclaimedDamaged + 0.0001 < $qtyRequested) {
                        if (! $segregate) {
                            throw new RuntimeException("conflict.insufficient_damaged_stock:Only {$unclaimedDamaged} unclaimed damaged unit(s) available in condition bucket for this item. Enable 'Segregate damaged stock now' to move units from sellable stock automatically.");
                        }
                        $shortfall = round($qtyRequested - $unclaimedDamaged, 4);
                        $balRow = DB::table('stock_balances')
                            ->where('store_item_id', $item->id)
                            ->where('store_id', $data['store_id'])
                            ->lockForUpdate()
                            ->first();
                        $sellable = (float) ($balRow->on_hand ?? 0);
                        if ($sellable + 0.0001 < $shortfall) {
                            throw new RuntimeException("conflict.insufficient_stock:Need {$shortfall} unit(s) from sellable stock to segregate, but only {$sellable} available on hand.");
                        }

                        $this->stock->post(
                            item: $item,
                            qtyDelta: -$shortfall,
                            reason: 'damaged_segregation',
                            unitCostPaise: (int) $data['unit_cost_paise'],
                            allowNegative: false,
                            referenceType: 'return_replacement',
                            referenceId: $id,
                            actorId: $request->user()?->id ? (string) $request->user()->id : null,
                            warehouseHubId: null,
                            reasonCode: 'damaged',
                            notes: 'Segregated for supplier claim '.$returnNumber.': '.$data['reason'],
                        );
                        if (! empty($data['batch_id']) && Schema::hasTable('stock_batches')) {
                            $batchRow = DB::table('stock_batches')
                                ->where('id', $data['batch_id'])
                                ->where('tenant_id', $tenantId)
                                ->where('store_item_id', $item->id)
                                ->lockForUpdate()
                                ->first();
                            if ($batchRow) {
                                $nextRem = max(0.0, (float) $batchRow->qty_remaining - $shortfall);
                                DB::table('stock_batches')->where('id', $batchRow->id)->update([
                                    'qty_remaining' => $nextRem <= 0.0001 ? 0.0 : $nextRem,
                                    'status' => $nextRem <= 0.0001 ? 'depleted' : $batchRow->status,
                                    'updated_at' => now(),
                                ]);
                            }
                        }
                        DB::table('stock_condition_buckets')->insert([
                            'id' => (string) Str::uuid7(),
                            'tenant_id' => $tenantId,
                            'store_id' => $data['store_id'],
                            'store_item_id' => $data['store_item_id'],
                            'batch_id' => $data['batch_id'] ?? null,
                            'condition' => 'damaged',
                            'qty' => $shortfall,
                            'reason' => 'Segregated for '.$returnNumber.': '.$data['reason'],
                            'reference_type' => 'return_replacement',
                            'reference_id' => $id,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    }
                }

                DB::table('supplier_return_replacements')->insert([
                    'id' => $id,
                    'tenant_id' => $tenantId,
                    'store_id' => $data['store_id'],
                    'supplier_id' => $isInternalSpoilage ? ($data['supplier_id'] ?? null) : $data['supplier_id'],
                    'purchase_order_id' => $data['purchase_order_id'] ?? null,
                    'goods_receipt_id' => $data['goods_receipt_id'] ?? null,
                    'store_item_id' => $data['store_item_id'],
                    'return_number' => $returnNumber,
                    'request_type' => $data['request_type'],
                    'status' => $initialStatus,
                    'qty' => $qtyRequested,
                    'unit_cost_paise' => (int) $data['unit_cost_paise'],
                    'total_paise' => $totalPaise,
                    'reason' => $data['reason'],
                    'timeline_json' => json_encode($timeline),
                    'created_by' => $request->user()?->id,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            });
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'resource.not_found:')) {
                return ApiResponse::error('resource.not_found', substr($e->getMessage(), strlen('resource.not_found:')), 404);
            }
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 422);
            }
            throw $e;
        }

        $created = DB::table('supplier_return_replacements')->where('id', $id)->first();
        $created->timeline = $timeline;

        return ApiResponse::ok($created, 201);
    }

    /**
     * POST /api/v1/procurement/return-replacements/{id}/status
     */
    public function updateReturnReplacementStatus(Request $request, string $id): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        $row = DB::table('supplier_return_replacements')->where('id', $id)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Return/replacement request not found.', 404);
        }

        // Detect whether the authenticated user is a Supplier Workspace account locked to this supplier
        $actor = 'retailer';
        $userId = $request->user()?->id ? (string) $request->user()->id : '';
        if ($userId !== '' && Schema::hasColumn('suppliers', 'user_id')) {
            $linkedSupplierId = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->value('id');
            if ($linkedSupplierId) {
                if ((string) $linkedSupplierId !== (string) $row->supplier_id) {
                    return ApiResponse::error('auth.forbidden', 'This return request belongs to another supplier.', 403);
                }
                $actor = 'supplier';
            }
        }

        if ($actor === 'retailer') {
            if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($row->store_id ?? ''), $tenantId)) {
                return $denied;
            }
        }

        return $this->applyReturnReplacementTransition($request, $row, $actor);
    }

    /**
     * POST /api/v1/public/supplier-portal/{token}/return-replacements/{id}/status
     */
    public function supplierUpdateReturnReplacement(Request $request, string $token, string $id): JsonResponse
    {
        $supplier = $this->resolvePortalSupplier($request, $token);
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier portal link is invalid.', 404);
        }
        $row = DB::table('supplier_return_replacements')
            ->where('id', $id)
            ->where('supplier_id', $supplier->id)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Return/replacement request not found.', 404);
        }

        return $this->applyReturnReplacementTransition($request, $row, 'supplier');
    }

    private function applyReturnReplacementTransition(Request $request, object $row, string $actor): JsonResponse
    {
        $allowed = $actor === 'supplier'
            ? ['supplier_acknowledged', 'pickup_scheduled', 'replacement_dispatched', 'rejected']
            : ['dispatched_back', 'replacement_received', 'debit_note_issued', 'resolved', 'rejected'];

        $data = $request->validate([
            'status' => ['required', Rule::in($allowed)],
            'note' => ['nullable', 'string', 'max:500'],
        ]);

        $nextStatus = (string) $data['status'];

        // SUP-04: Strict acyclic from -> to FSM preventing stock-minting loops and double recovery (stock + debit note)
        $transitions = [
            'requested' => ['supplier_acknowledged', 'pickup_scheduled', 'dispatched_back', 'replacement_dispatched', 'replacement_received', 'debit_note_issued', 'rejected'],
            'supplier_acknowledged' => ['pickup_scheduled', 'dispatched_back', 'replacement_dispatched', 'replacement_received', 'debit_note_issued', 'rejected'],
            'pickup_scheduled' => ['dispatched_back', 'replacement_dispatched', 'replacement_received', 'debit_note_issued', 'rejected'],
            'dispatched_back' => ['replacement_dispatched', 'replacement_received', 'debit_note_issued', 'rejected'],
            'replacement_dispatched' => ['replacement_received', 'debit_note_issued', 'rejected'],
            'replacement_received' => ['resolved'],
            'debit_note_issued' => ['resolved'],
            'resolved' => [],
            'rejected' => [],
            'written_off' => [],
        ];

        try {
            $timeline = [];
            DB::transaction(function () use ($row, $nextStatus, $actor, $data, $transitions, $request, &$timeline): void {
                $locked = DB::table('supplier_return_replacements')
                    ->where('id', $row->id)
                    ->lockForUpdate()
                    ->first();
                if (! $locked) {
                    throw new RuntimeException('resource.not_found:Return/replacement claim not found.');
                }

                $currentStatus = (string) $locked->status;
                if (! in_array($nextStatus, $transitions[$currentStatus] ?? [], true)) {
                    throw new RuntimeException("conflict.invalid_transition:Invalid return/replacement transition from '{$currentStatus}' to '{$nextStatus}'.");
                }

                $timeline = $locked->timeline_json ? (json_decode((string) $locked->timeline_json, true) ?: []) : [];
                $timeline[] = [
                    'status' => $nextStatus,
                    'actor' => $actor,
                    'note' => $data['note'] ?? null,
                    'at' => now()->toIso8601String(),
                ];

                $updates = [
                    'status' => $nextStatus,
                    'timeline_json' => json_encode($timeline),
                    'updated_at' => now(),
                ];
                if ($actor === 'supplier' && ! empty($data['note'])) {
                    $updates['supplier_notes'] = $data['note'];
                }

                if ($nextStatus === 'replacement_received') {
                    // Idempotent single-posting guard: ensure stock replacement is posted AT MOST ONCE per claim
                    $alreadyPosted = DB::table('stock_ledger_entries')
                        ->where('reference_type', 'supplier_return_replacement')
                        ->where('reference_id', (string) $locked->id)
                        ->exists();
                    if (! $alreadyPosted && empty($locked->debit_note_number)) {
                        $this->deductDamagedBucket((string) $locked->tenant_id, (string) $locked->store_id, (string) $locked->store_item_id, (float) $locked->qty);
                        $item = StoreItem::query()->find($locked->store_item_id);
                        if ($item) {
                            $this->stock->post(
                                $item,
                                (float) $locked->qty,
                                'replacement_receipt',
                                (int) $locked->unit_cost_paise,
                                false,
                                'supplier_return_replacement',
                                (string) $locked->id,
                                $request->user()?->id ? (string) $request->user()->id : null
                            );
                        }
                    }
                } elseif ($nextStatus === 'debit_note_issued') {
                    $alreadyReplaced = DB::table('stock_ledger_entries')
                        ->where('reference_type', 'supplier_return_replacement')
                        ->where('reference_id', (string) $locked->id)
                        ->exists();
                    if ($alreadyReplaced) {
                        throw new RuntimeException('conflict.double_recovery:Cannot issue a debit note after replacement stock was already received.');
                    }
                    if (empty($locked->debit_note_number)) {
                        $this->deductDamagedBucket((string) $locked->tenant_id, (string) $locked->store_id, (string) $locked->store_item_id, (float) $locked->qty);
                        $dnSeq = DB::table('purchase_returns')->where('tenant_id', $locked->tenant_id)->count() + 1;
                        $dnNumber = 'DN-'.str_pad((string) $dnSeq, 5, '0', STR_PAD_LEFT);
                        $updates['debit_note_number'] = $dnNumber;
                        $updates['debit_note_paise'] = (int) $locked->total_paise;

                        $prId = (string) Str::uuid7();
                        DB::table('purchase_returns')->insert([
                            'id' => $prId,
                            'tenant_id' => $locked->tenant_id,
                            'store_id' => $locked->store_id,
                            'supplier_id' => $locked->supplier_id,
                            'store_item_id' => $locked->store_item_id,
                            'qty' => (float) $locked->qty,
                            'cost_paise' => (int) $locked->unit_cost_paise,
                            'amount_paise' => (int) $locked->total_paise,
                            'purchase_order_id' => $locked->purchase_order_id,
                            'debit_note_number' => $dnNumber,
                            'reason' => $locked->reason,
                            'source_condition' => 'damaged',
                            'created_by' => $request->user()?->id,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);

                        if ((int) $locked->total_paise > 0 && Schema::hasTable('supplier_ledger_entries')) {
                            DB::table('supplier_ledger_entries')->insert([
                                'id' => (string) Str::uuid7(),
                                'tenant_id' => $locked->tenant_id,
                                'supplier_id' => $locked->supplier_id,
                                'direction' => 'debit',
                                'amount_paise' => (int) $locked->total_paise,
                                'reference_type' => 'purchase_return',
                                'reference_id' => $prId,
                                'created_at' => now(),
                            ]);
                        }

                        if ($locked->purchase_order_id) {
                            $po = DB::table('purchase_orders')->where('id', $locked->purchase_order_id)->lockForUpdate()->first();
                            if ($po) {
                                $newDue = max(0, (int) $po->due_paise - (int) $locked->total_paise);
                                $poUpdate = [
                                    'due_paise' => $newDue,
                                    'payment_status' => $newDue === 0
                                        ? ((int) $po->paid_paise > 0 ? 'paid' : 'returned')
                                        : ((int) $po->paid_paise > 0 ? 'partial' : 'unpaid'),
                                    'updated_at' => now(),
                                ];
                                if (Schema::hasColumn('purchase_orders', 'debit_note_paise')) {
                                    $poUpdate['debit_note_paise'] = (int) ($po->debit_note_paise ?? 0) + (int) $locked->total_paise;
                                }
                                DB::table('purchase_orders')->where('id', $po->id)->update($poUpdate);
                            }
                        }
                    }
                }

                DB::table('supplier_return_replacements')->where('id', $locked->id)->update($updates);
            });
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            if (str_starts_with($e->getMessage(), 'resource.not_found')) {
                return ApiResponse::error('resource.not_found', 'Return/replacement claim not found.', 404);
            }
            throw $e;
        }

        $updated = DB::table('supplier_return_replacements')->where('id', $row->id)->first();
        $updated->timeline = $timeline;

        return ApiResponse::ok($updated);
    }

    private function deductDamagedBucket(string $tenantId, string $storeId, string $storeItemId, float $qty): void
    {
        $buckets = DB::table('stock_condition_buckets')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $storeId)
            ->where('store_item_id', $storeItemId)
            ->where('condition', 'damaged')
            ->where('qty', '>', 0)
            ->orderBy('created_at')
            ->lockForUpdate()
            ->get();

        $rem = $qty;
        foreach ($buckets as $b) {
            if ($rem <= 0.0001) {
                break;
            }
            $deduct = min((float) $b->qty, $rem);
            DB::table('stock_condition_buckets')->where('id', $b->id)->update([
                'qty' => max(0, (float) $b->qty - $deduct),
                'updated_at' => now(),
            ]);
            $rem -= $deduct;
        }

        if ($rem > 0.0001) {
            throw new RuntimeException('conflict.insufficient_damaged_stock:Insufficient damaged stock available in condition bucket to fulfill this claim.');
        }
    }

    private function resolvePortalSupplier(Request $request, ?string $token): ?object
    {
        if ($token) {
            return DB::table('suppliers')->where('portal_token', $token)->whereNull('deleted_at')->first();
        }
        $supplierId = $request->query('supplier_id') ?: $request->input('supplier_id');
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if ($supplierId) {
            $q = DB::table('suppliers')->where('id', $supplierId)->whereNull('deleted_at');
            if ($tenantId) {
                $q->where('tenant_id', $tenantId);
            }

            return $q->first();
        }

        return null;
    }
}
