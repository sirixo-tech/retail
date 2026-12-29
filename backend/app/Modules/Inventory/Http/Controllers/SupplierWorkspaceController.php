<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Inventory\Support\PurchaseLifecycleStateMachine;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Support\ApiResponse;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

final class SupplierWorkspaceController
{
    /**
     * Resolve the active supplier_id for the authenticated user.
     * - If the user is a supplier staff user (`suppliers.user_id = user.id` or supplier role), ALWAYS lock to their active supplier_id.
     * - Fail closed (403) if a supplier user has no active non-deleted supplier row (SUP-02).
     * - If the user is an owner/manager, optionally filter by `?supplier_id=...` or return across all suppliers.
     *
     * @return array{tenant_id: string, locked_supplier_id: ?string, filter_supplier_id: ?string}|JsonResponse
     */
    private function resolveScope(Request $request): array|JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant session required.', 401);
        }

        $lockedSupplierId = null;
        $userId = $request->user()?->id ? (string) $request->user()->id : null;
        if ($userId && Schema::hasColumn('suppliers', 'user_id')) {
            $sup = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->whereNull('deleted_at')
                ->first(['id']);
            if ($sup) {
                $lockedSupplierId = (string) $sup->id;
            } else {
                // SUP-02: Fail closed with 403 whenever a supplier user has no active non-deleted supplier row!
                $isSupplierKind = (string) ($request->user()?->kind ?? '') === 'supplier';
                $hadDeletedSupplier = DB::table('suppliers')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $userId)
                    ->whereNotNull('deleted_at')
                    ->exists();
                $staffRole = Schema::hasTable('staff_profiles') && Schema::hasColumn('staff_profiles', 'role')
                    ? (string) (DB::table('staff_profiles')->where('tenant_id', $tenantId)->where('user_id', $userId)->value('role') ?? '')
                    : '';
                $hasSupplierRole = false;
                if (Schema::hasTable('model_has_roles') && Schema::hasTable('roles')) {
                    $roleNames = DB::table('model_has_roles as mhr')
                        ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                        ->where('mhr.model_id', $userId)
                        ->where('r.tenant_id', $tenantId)
                        ->pluck('r.name')
                        ->map(static fn ($n): string => strtolower((string) $n))
                        ->all();
                    $hasNonSupplierRole = false;
                    foreach ($roleNames as $rn) {
                        if ($rn === 'supplier' || str_starts_with($rn, 'supplier_')) {
                            $hasSupplierRole = true;
                        } else {
                            $hasNonSupplierRole = true;
                        }
                    }
                    if ($hasNonSupplierRole) {
                        $hasSupplierRole = false;
                    }
                }

                if ($isSupplierKind || $hadDeletedSupplier || $staffRole === 'supplier' || $hasSupplierRole) {
                    return ApiResponse::error('auth.forbidden', 'Supplier account is inactive or no longer linked to an active supplier.', 403);
                }
            }
        }

        $requested = trim((string) $request->query('supplier_id', ''));
        $filterSupplierId = $lockedSupplierId ?? ($requested !== '' ? $requested : null);

        return [
            'tenant_id' => $tenantId,
            'locked_supplier_id' => $lockedSupplierId,
            'filter_supplier_id' => $filterSupplierId,
        ];
    }

    public function dashboard(Request $request): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }

        $poQuery = DB::table('purchase_orders')
            ->where('purchase_orders.tenant_id', $scope['tenant_id'])
            ->when($scope['filter_supplier_id'], fn ($q, $sid) => $q->where('purchase_orders.supplier_id', $sid));

        $orders = (clone $poQuery)
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'purchase_orders.supplier_id')
            ->orderByDesc('purchase_orders.created_at')
            ->limit(15)
            ->get([
                'purchase_orders.id',
                'purchase_orders.number',
                'purchase_orders.order_reference',
                'purchase_orders.status',
                'purchase_orders.lifecycle_stage',
                'purchase_orders.quotation_status',
                'purchase_orders.supplier_stage',
                'purchase_orders.delivery_qr_token',
                'purchase_orders.total_paise',
                'purchase_orders.paid_paise',
                'purchase_orders.due_paise',
                'purchase_orders.payment_status',
                'purchase_orders.supplier_delivery_date',
                'purchase_orders.created_at',
                'stores.name as store_name',
                'suppliers.name as supplier_name',
            ]);

        $deliveryQrEnabled = $this->resolveDeliveryQrEnabled($scope['tenant_id']);
        $orders = $orders->map(fn (object $po): object => $this->attachCanonicalOrderState($po, $deliveryQrEnabled));

        $allOrders = (clone $poQuery)->get([
            'id',
            'supplier_id',
            'status',
            'lifecycle_stage',
            'quotation_status',
            'supplier_stage',
            'supplier_status',
            'payment_status',
            'delivery_qr_token',
            'total_paise',
            'paid_paise',
            'due_paise',
            'expected_delivery_date',
            'supplier_delivery_date',
            'grn_accepted_at',
            'created_at',
        ]);

        $quotationsQuery = DB::table('supplier_quotations')
            ->where('supplier_quotations.tenant_id', $scope['tenant_id'])
            ->when($scope['filter_supplier_id'], fn ($q, $sid) => $q->where('supplier_quotations.supplier_id', $sid));

        $recentQuotations = (clone $quotationsQuery)
            ->leftJoin('suppliers', 'suppliers.id', '=', 'supplier_quotations.supplier_id')
            ->leftJoin('purchase_orders', 'purchase_orders.id', '=', 'supplier_quotations.purchase_order_id')
            ->orderByDesc('supplier_quotations.created_at')
            ->limit(10)
            ->get([
                'supplier_quotations.id',
                'supplier_quotations.quote_number',
                'supplier_quotations.purchase_order_id',
                'supplier_quotations.status',
                'supplier_quotations.total_paise',
                'supplier_quotations.valid_until',
                'supplier_quotations.lead_time_days',
                'supplier_quotations.created_at',
                'suppliers.name as supplier_name',
                'purchase_orders.number as po_number',
            ]);

        $quoteStats = (clone $quotationsQuery)->get(['status', 'total_paise', 'lead_time_days']);

        $supplierCols = [
            'id',
            'name',
            'supplier_code',
            'email',
            'phone',
            'status',
            'onboarding_status',
            'gstin',
            'pan',
            'msme_number',
            'fssai_number',
            'kyc_document_ref',
            'payment_terms',
            'lead_time_days',
            'bank_account_number',
            'bank_ifsc',
            'upi_id',
            'user_id',
        ];
        $existingCols = array_values(array_filter($supplierCols, fn (string $c) => Schema::hasColumn('suppliers', $c)));

        $supplierProfile = null;
        if ($scope['filter_supplier_id']) {
            $supplierProfile = DB::table('suppliers')
                ->where('id', $scope['filter_supplier_id'])
                ->where('tenant_id', $scope['tenant_id'])
                ->first($existingCols);
            if ($supplierProfile) {
                $missing = [];
                if (empty($supplierProfile->gstin)) {
                    $missing[] = 'GSTIN';
                }
                if (empty($supplierProfile->bank_account_number) && empty($supplierProfile->upi_id)) {
                    $missing[] = 'Bank / UPI';
                }
                if (empty($supplierProfile->phone) && empty($supplierProfile->email)) {
                    $missing[] = 'Contact';
                }
                $supplierProfile->bank_configured = ! empty($supplierProfile->bank_account_number) || ! empty($supplierProfile->upi_id);
                $supplierProfile->kyc_complete = count($missing) === 0;
                $supplierProfile->missing_kyc_fields = $missing;
                $supplierProfile->has_login = ! empty($supplierProfile->user_id);
            }
        }

        // KYC & Directory compliance overview (for Retailer aggregate or single supplier)
        $allSuppliers = DB::table('suppliers')
            ->where('tenant_id', $scope['tenant_id'])
            ->whereNull('deleted_at')
            ->when($scope['filter_supplier_id'], fn ($q, $sid) => $q->where('id', $sid))
            ->orderBy('name')
            ->get($existingCols);

        $ordersBySupplier = $allOrders->groupBy('supplier_id');
        $kycVerifiedCount = 0;
        $kycIncompleteCount = 0;
        $portalEnabledCount = 0;
        $kycOverview = $allSuppliers->map(function ($sup) use ($ordersBySupplier, &$kycVerifiedCount, &$kycIncompleteCount, &$portalEnabledCount) {
            $missing = [];
            if (empty($sup->gstin)) {
                $missing[] = 'GSTIN';
            }
            if (empty($sup->bank_account_number) && empty($sup->upi_id)) {
                $missing[] = 'Bank / UPI';
            }
            if (empty($sup->pan) && empty($sup->kyc_document_ref)) {
                $missing[] = 'PAN / KYC Ref';
            }
            $complete = empty($sup->gstin) === false && (! empty($sup->bank_account_number) || ! empty($sup->upi_id));
            if ($complete) {
                $kycVerifiedCount++;
            } else {
                $kycIncompleteCount++;
            }
            if (! empty($sup->user_id)) {
                $portalEnabledCount++;
            }
            $sOrders = $ordersBySupplier->get($sup->id, collect());

            return [
                'id' => (string) $sup->id,
                'name' => (string) $sup->name,
                'supplier_code' => (string) ($sup->supplier_code ?? ''),
                'status' => (string) ($sup->status ?? 'active'),
                'onboarding_status' => (string) ($sup->onboarding_status ?? 'approved'),
                'gstin' => $sup->gstin ?? null,
                'bank_configured' => ! empty($sup->bank_account_number) || ! empty($sup->upi_id),
                'has_login' => ! empty($sup->user_id),
                'kyc_complete' => $complete,
                'missing_fields' => $missing,
                'orders_count' => $sOrders->count(),
                'total_spend_paise' => (int) $sOrders->sum('total_paise'),
                'pending_due_paise' => (int) $sOrders->sum('due_paise'),
            ];
        })->values();

        // 6-month Order Volume & Payment Trend for Recharts Area/Bar chart
        $monthlyTrend = [];
        for ($i = 5; $i >= 0; $i--) {
            $m = now()->subMonths($i);
            $key = $m->format('Y-m');
            $monthlyTrend[$key] = [
                'month_key' => $key,
                'month' => $m->format('M Y'),
                'orders' => 0,
                'billed_paise' => 0,
                'paid_paise' => 0,
            ];
        }
        foreach ($allOrders as $ord) {
            $k = Carbon::parse($ord->created_at)->format('Y-m');
            if (isset($monthlyTrend[$k])) {
                $monthlyTrend[$k]['orders']++;
                $monthlyTrend[$k]['billed_paise'] += (int) ($ord->total_paise ?? 0);
                $monthlyTrend[$k]['paid_paise'] += (int) ($ord->paid_paise ?? 0);
            }
        }

        // Order Stage Breakdown for Donut Chart
        $stageMap = [
            'new' => ['label' => 'Quote / New', 'count' => 0],
            'accepted' => ['label' => 'Accepted', 'count' => 0],
            'preparing' => ['label' => 'Preparing', 'count' => 0],
            'dispatched' => ['label' => 'Dispatched', 'count' => 0],
            'delivered' => ['label' => 'Delivered', 'count' => 0],
        ];
        foreach ($allOrders as $ord) {
            $st = (string) ($ord->supplier_stage ?: $this->deriveStage($ord));
            if (! isset($stageMap[$st])) {
                $stageMap[$st] = ['label' => ucfirst(str_replace('_', ' ', $st)), 'count' => 0];
            }
            $stageMap[$st]['count']++;
        }

        // Quotation Status Breakdown (including 'received' quotes!)
        $sentQuotesCount = $quoteStats->whereIn('status', ['sent', 'submitted', 'received'])->count();
        $acceptedQuotesCount = $quoteStats->whereIn('status', ['accepted', 'selected'])->count();
        $pendingQuotesCount = $quoteStats->where('status', 'pending')->count();
        $rejectedQuotesCount = $quoteStats->where('status', 'rejected')->count();

        // Lead-time & on-time performance
        $leadDaysList = $quoteStats->pluck('lead_time_days')->filter(fn ($v) => $v !== null && (int) $v > 0);
        $avgLeadDays = $leadDaysList->isNotEmpty() ? round((float) $leadDaysList->avg(), 1) : null;
        $deliveredOrders = $allOrders->filter(fn ($o) => ! empty($o->grn_accepted_at));
        $onTimeOrders = $deliveredOrders->filter(function ($o): bool {
            $target = $o->supplier_delivery_date ?: $o->expected_delivery_date;
            if (! $target) {
                return true;
            }

            return Carbon::parse($o->grn_accepted_at)->lte(Carbon::parse($target)->endOfDay());
        });
        $onTimePct = $deliveredOrders->count() > 0
            ? round(($onTimeOrders->count() / $deliveredOrders->count()) * 100, 1)
            : null;

        $pendingActionCount = $allOrders->filter(function (object $ord): bool {
            $ls = strtolower(trim((string) ($ord->lifecycle_stage ?? '')));
            $st = strtolower(trim((string) ($ord->status ?? '')));
            $qs = strtolower(trim((string) ($ord->quotation_status ?? '')));
            if ($ls === 'cancelled' || $st === 'cancelled' || $ls === 'payment_clearance' || in_array($st, ['received', 'fully_received', 'closed'], true)) {
                return false;
            }
            if (in_array($ls, ['po_created', 'quotation_accepted', 'order_confirmed', 'delivery_date_set', 'partially_received'], true)) {
                return true;
            }
            if ($ls === 'quotation_sent' && $qs === 'rejected') {
                return true;
            }
            if ($ls === '') {
                $derived = $this->deriveStage($ord);

                return in_array($derived, ['new', 'accepted', 'preparing', 'dispatched'], true);
            }

            return false;
        })->count();

        $unreadNotificationsCount = 0;
        if (Schema::hasTable('in_app_notifications')) {
            $notifQuery = DB::table('in_app_notifications')
                ->where('tenant_id', $scope['tenant_id'])
                ->whereNull('read_at');
            if ($scope['filter_supplier_id'] !== null) {
                $notifQuery->where('audience', 'supplier')
                    ->where('recipient_supplier_id', $scope['filter_supplier_id']);
            } else {
                $notifQuery->where('audience', 'staff');
            }
            $unreadNotificationsCount = (int) $notifQuery->count();
        }

        return ApiResponse::ok([
            'is_locked_supplier' => $scope['locked_supplier_id'] !== null,
            'supplier' => $supplierProfile,
            'kpis' => [
                'total_orders' => $allOrders->count(),
                'pending_action_count' => (int) $pendingActionCount,
                'unread_notifications_count' => $unreadNotificationsCount,
                'quote_requested' => $stageMap['new']['count'],
                'accepted_preparing' => $stageMap['accepted']['count'] + $stageMap['preparing']['count'],
                'dispatched' => $stageMap['dispatched']['count'],
                'delivered' => $stageMap['delivered']['count'],
                'total_billed_paise' => (int) $allOrders->sum('total_paise'),
                'total_paid_paise' => (int) $allOrders->sum('paid_paise'),
                'total_due_paise' => (int) $allOrders->sum('due_paise'),
                'quotations_total' => $quoteStats->count(),
                'quotations_sent' => $sentQuotesCount,
                'quotations_accepted' => $acceptedQuotesCount,
                'quotations_pending' => (int) $pendingQuotesCount,
                'quotations_rejected' => $rejectedQuotesCount,
                'quote_win_rate_pct' => $quoteStats->count() > 0 ? round(($acceptedQuotesCount / $quoteStats->count()) * 100, 1) : 0.0,
                'avg_lead_time_days' => $avgLeadDays,
                'on_time_rate_pct' => $onTimePct,
                'total_suppliers' => $allSuppliers->count(),
                'active_suppliers' => $allSuppliers->where('status', 'active')->count(),
                'portal_enabled_suppliers' => $portalEnabledCount,
                'kyc_verified_count' => $kycVerifiedCount,
                'kyc_incomplete_count' => $kycIncompleteCount,
            ],
            'monthly_order_trend' => array_values($monthlyTrend),
            'order_status_breakdown' => array_values($stageMap),
            'quotation_status_breakdown' => [
                ['key' => 'sent', 'label' => 'Submitted / Received', 'count' => $sentQuotesCount],
                ['key' => 'accepted', 'label' => 'Accepted', 'count' => $acceptedQuotesCount],
                ['key' => 'pending', 'label' => 'Pending', 'count' => $pendingQuotesCount],
                ['key' => 'rejected', 'label' => 'Rejected', 'count' => $rejectedQuotesCount],
            ],
            'kyc_overview' => $kycOverview,
            'recent_orders' => $orders,
            'recent_quotations' => $recentQuotations,
        ]);
    }

    public function orders(Request $request): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }

        $stage = trim((string) $request->query('stage', ''));
        $search = trim((string) $request->query('search', ''));

        $orders = DB::table('purchase_orders')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'purchase_orders.supplier_id')
            ->where('purchase_orders.tenant_id', $scope['tenant_id'])
            ->when($scope['filter_supplier_id'], fn ($q, $sid) => $q->where('purchase_orders.supplier_id', $sid))
            ->when($stage !== '', fn ($q) => $q->where('purchase_orders.supplier_stage', $stage))
            ->when($search !== '', function ($q) use ($search) {
                $q->where(function ($inner) use ($search) {
                    $inner->where('purchase_orders.number', 'like', "%{$search}%")
                        ->orWhere('purchase_orders.order_reference', 'like', "%{$search}%")
                        ->orWhere('suppliers.name', 'like', "%{$search}%")
                        ->orWhere('stores.name', 'like', "%{$search}%");
                });
            })
            ->orderByDesc('purchase_orders.created_at')
            ->limit(150)
            ->get([
                'purchase_orders.*',
                'stores.name as store_name',
                'stores.location_role as store_type',
                'suppliers.name as supplier_name',
                'suppliers.phone as supplier_phone',
            ]);

        $poIds = $orders->pluck('id')->all();
        $linesByPo = empty($poIds) ? collect() : DB::table('purchase_order_lines')
            ->leftJoin('store_items', 'store_items.id', '=', 'purchase_order_lines.store_item_id')
            ->whereIn('purchase_order_lines.purchase_order_id', $poIds)
            ->get([
                'purchase_order_lines.*',
                'store_items.name_override as item_name',
                'store_items.sku',
            ])
            ->groupBy('purchase_order_id');

        $quotesByPo = empty($poIds) ? collect() : DB::table('supplier_quotations')
            ->where('tenant_id', $scope['tenant_id'])
            ->whereIn('purchase_order_id', $poIds)
            ->orderByDesc('created_at')
            ->get(['id', 'purchase_order_id', 'quote_number', 'status', 'total_paise', 'created_at'])
            ->groupBy('purchase_order_id');

        $deliveryQrEnabled = $this->resolveDeliveryQrEnabled($scope['tenant_id']);

        $enriched = $orders->map(function ($po) use ($linesByPo, $quotesByPo, $deliveryQrEnabled) {
            $po->lines = $linesByPo->get($po->id, collect())->values();
            $po->quotations = $quotesByPo->get($po->id, collect())->values();
            $po->supplier_stage = $po->supplier_stage ?: $this->deriveStage($po);

            return $this->attachCanonicalOrderState($po, $deliveryQrEnabled);
        });

        return ApiResponse::ok([
            'is_locked_supplier' => $scope['locked_supplier_id'] !== null,
            'delivery_qr_enabled' => $deliveryQrEnabled,
            'orders' => $enriched,
        ]);
    }

    public function showOrder(Request $request, string $po): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }

        $order = DB::table('purchase_orders as po')
            ->leftJoin('stores as st', 'st.id', '=', 'po.store_id')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'po.supplier_id')
            ->where('po.id', $po)
            ->where('po.tenant_id', $scope['tenant_id'])
            ->when($scope['locked_supplier_id'], fn ($q, $sid) => $q->where('po.supplier_id', $sid))
            ->first([
                'po.*',
                'st.name as store_name',
                'st.address_line as store_address',
                'sup.name as supplier_name',
                'sup.phone as supplier_phone',
                'sup.email as supplier_email',
            ]);

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        $lines = DB::table('purchase_order_lines as l')
            ->leftJoin('store_items as si', 'si.id', '=', 'l.store_item_id')
            ->where('l.purchase_order_id', $order->id)
            ->get([
                'l.*',
                DB::raw('COALESCE(si.name_override, si.sku) as product_name'),
                'si.sku',
            ]);

        $quotations = DB::table('supplier_quotations')
            ->where('purchase_order_id', $order->id)
            ->orderByDesc('created_at')
            ->get();

        $logs = Schema::hasTable('purchase_order_status_logs')
            ? DB::table('purchase_order_status_logs')
                ->where('purchase_order_id', $order->id)
                ->orderBy('created_at')
                ->get()
            : collect();

        $stage = (string) ($order->lifecycle_stage ?? 'po_created');
        $deliveryQrEnabled = $this->resolveDeliveryQrEnabled($scope['tenant_id']);
        $order->supplier_stage = $order->supplier_stage ?: $this->deriveStage($order);
        $canonical = $this->resolveCanonicalOrderState($order, $deliveryQrEnabled);
        $order->ui_stage = $canonical['ui_stage'];
        $order->allowed_actions = $canonical['allowed_actions'];
        $order->next_step_label = $canonical['next_step_label'];

        return ApiResponse::ok([
            'order' => $order,
            'retailer_status_label' => PurchaseLifecycleStateMachine::retailerLabel($stage),
            'supplier_status_label' => PurchaseLifecycleStateMachine::supplierLabel($stage),
            'ui_stage' => $canonical['ui_stage'],
            'allowed_actions' => $canonical['allowed_actions'],
            'next_step_label' => $canonical['next_step_label'],
            'lines' => $lines,
            'quotations' => $quotations,
            'status_logs' => $logs,
        ]);
    }

    public function updateDeliveryDate(Request $request, string $po): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        if ($scope['locked_supplier_id'] === null) {
            return ApiResponse::error('auth.forbidden', 'Only the assigned supplier can set or update the delivery date.', 403);
        }

        $data = $request->validate([
            'delivery_date' => ['required', 'date'],
            'tracking_number' => ['nullable', 'string', 'max:120'],
            'vehicle_number' => ['nullable', 'string', 'max:60'],
            'note' => ['nullable', 'string', 'max:500'],
        ]);

        $order = DB::table('purchase_orders')
            ->where('id', $po)
            ->where('tenant_id', $scope['tenant_id'])
            ->where('supplier_id', $scope['locked_supplier_id'])
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        $extra = [
            'supplier_delivery_date' => $data['delivery_date'],
            'expected_delivery_date' => $data['delivery_date'],
        ];
        if (! empty($data['tracking_number'])) {
            $extra['tracking_number'] = $data['tracking_number'];
            $extra['dispatch_tracking_ref'] = $data['tracking_number'];
        }
        if (! empty($data['vehicle_number'])) {
            $extra['vehicle_number'] = $data['vehicle_number'];
        }

        try {
            $updated = PurchaseLifecycleStateMachine::transition(
                $order,
                'delivery_date_set',
                'supplier',
                $request->user()?->id ? (string) $request->user()->id : null,
                $data['note'] ?? "Delivery date set to {$data['delivery_date']}",
                $extra,
                ['delivery_date' => $data['delivery_date']]
            );
        } catch (\RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $deliveryQrEnabled = $this->resolveDeliveryQrEnabled($scope['tenant_id']);
        $updated = $this->attachCanonicalOrderState($updated, $deliveryQrEnabled);

        return ApiResponse::ok($updated);
    }

    public function updateOrderStage(Request $request, string $po): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        if ($scope['locked_supplier_id'] === null) {
            return ApiResponse::error('auth.forbidden', 'Only the assigned supplier can update supplier fulfillment stages.', 403);
        }

        $data = $request->validate([
            'stage' => ['required', 'string', 'in:accepted,preparing,order_confirmed,dispatched,delivery_date_set,delivered,order_delivered'],
            'supplier_delivery_date' => ['nullable', 'date'],
            'tracking_number' => ['nullable', 'string', 'max:120'],
            'vehicle_number' => ['nullable', 'string', 'max:60'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $order = DB::table('purchase_orders')
            ->where('id', $po)
            ->where('tenant_id', $scope['tenant_id'])
            ->where('supplier_id', $scope['locked_supplier_id'])
            ->first();

        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        $targetStage = match ($data['stage']) {
            'accepted', 'preparing', 'order_confirmed' => 'order_confirmed',
            'dispatched', 'delivery_date_set' => 'delivery_date_set',
            'delivered', 'order_delivered' => 'order_delivered',
            default => $data['stage'],
        };

        $extra = [];
        if (! empty($data['supplier_delivery_date'])) {
            $extra['supplier_delivery_date'] = $data['supplier_delivery_date'];
            $extra['expected_delivery_date'] = $data['supplier_delivery_date'];
        }
        if (! empty($data['tracking_number'])) {
            $extra['tracking_number'] = $data['tracking_number'];
            $extra['dispatch_tracking_ref'] = $data['tracking_number'];
        }
        if (! empty($data['vehicle_number'])) {
            $extra['vehicle_number'] = $data['vehicle_number'];
        }
        if (! empty($data['notes'])) {
            $extra['notes'] = trim(((string) $order->notes)."\n[Supplier] ".$data['notes']);
        }

        try {
            $updated = PurchaseLifecycleStateMachine::transition(
                $order,
                $targetStage,
                'supplier',
                $request->user()?->id ? (string) $request->user()->id : null,
                $data['notes'] ?? null,
                $extra,
                ! empty($data['supplier_delivery_date']) ? ['delivery_date' => $data['supplier_delivery_date']] : []
            );
        } catch (\RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $deliveryQrEnabled = $this->resolveDeliveryQrEnabled($scope['tenant_id']);
        $updated = $this->attachCanonicalOrderState($updated, $deliveryQrEnabled);

        return ApiResponse::ok($updated);
    }

    public function quotations(Request $request): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }

        $status = trim((string) $request->query('status', ''));
        $search = trim((string) $request->query('search', ''));
        $poIdFilter = trim((string) $request->query('po_id', ''));

        $rows = DB::table('supplier_quotations')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'supplier_quotations.supplier_id')
            ->leftJoin('purchase_orders', 'purchase_orders.id', '=', 'supplier_quotations.purchase_order_id')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->where('supplier_quotations.tenant_id', $scope['tenant_id'])
            ->when($scope['filter_supplier_id'], fn ($q, $sid) => $q->where('supplier_quotations.supplier_id', $sid))
            ->when($poIdFilter !== '', fn ($q) => $q->where('supplier_quotations.purchase_order_id', $poIdFilter))
            ->when($status !== '', fn ($q) => $q->where('supplier_quotations.status', $status))
            ->when($search !== '', function ($q) use ($search) {
                $q->where(function ($inner) use ($search) {
                    $inner->where('supplier_quotations.quote_number', 'like', "%{$search}%")
                        ->orWhere('suppliers.name', 'like', "%{$search}%")
                        ->orWhere('purchase_orders.number', 'like', "%{$search}%");
                });
            })
            ->orderByDesc('supplier_quotations.created_at')
            ->limit(150)
            ->get([
                'supplier_quotations.*',
                'suppliers.name as supplier_name',
                'purchase_orders.number as po_number',
                'purchase_orders.store_id as po_store_id',
                'stores.name as store_name',
            ]);

        $qIds = $rows->pluck('id')->all();
        $linesByQ = empty($qIds) ? collect() : DB::table('supplier_quotation_lines')
            ->whereIn('quotation_id', $qIds)
            ->get()
            ->groupBy('quotation_id');

        $enriched = $rows->map(function ($q) use ($linesByQ) {
            $q->lines = $linesByQ->get($q->id, collect())->values();

            return $q;
        });

        return ApiResponse::ok([
            'is_locked_supplier' => $scope['locked_supplier_id'] !== null,
            'summary' => [
                'count' => $enriched->count(),
                'total_paise' => (int) $enriched->sum('total_paise'),
                'sent_count' => $enriched->whereIn('status', ['sent', 'submitted', 'received'])->count(),
                'pending_count' => $enriched->where('status', 'pending')->count(),
                'accepted_count' => $enriched->whereIn('status', ['accepted', 'selected'])->count(),
            ],
            'quotations' => $enriched,
        ]);
    }

    /**
     * GET /api/v1/supplier-workspace/quotations/{quotation}
     * Single quotation detail lookup (avoids list truncation on tenants with >150 quotations).
     */
    public function showQuotation(Request $request, string $quotation): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }

        $row = DB::table('supplier_quotations')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'supplier_quotations.supplier_id')
            ->leftJoin('purchase_orders', 'purchase_orders.id', '=', 'supplier_quotations.purchase_order_id')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->where('supplier_quotations.tenant_id', $scope['tenant_id'])
            ->where('supplier_quotations.id', $quotation)
            ->when($scope['filter_supplier_id'], fn ($q, $sid) => $q->where('supplier_quotations.supplier_id', $sid))
            ->first([
                'supplier_quotations.*',
                'suppliers.name as supplier_name',
                'purchase_orders.number as po_number',
                'purchase_orders.store_id as po_store_id',
                'stores.name as store_name',
            ]);

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Quotation not found.', 404);
        }

        $row->lines = DB::table('supplier_quotation_lines')
            ->where('quotation_id', $row->id)
            ->get()
            ->values();

        return ApiResponse::ok([
            'is_locked_supplier' => $scope['locked_supplier_id'] !== null,
            'quotation' => $row,
        ]);
    }

    public function storeQuotation(Request $request): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        if ($scope['locked_supplier_id'] === null) {
            return ApiResponse::error('auth.forbidden', 'Only a supplier can create and submit a quotation.', 403);
        }

        $data = $request->validate([
            'purchase_order_id' => ['nullable', 'uuid'],
            'supplier_id' => ['nullable', 'uuid'],
            'date' => ['nullable', 'date'],
            'valid_until' => ['nullable', 'date'],
            'expected_delivery_date' => ['nullable', 'date'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'order_tax_rate' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'discount_paise' => ['nullable', 'integer', 'min:0'],
            'shipping_paise' => ['nullable', 'integer', 'min:0'],
            'status' => ['nullable', 'string', 'in:pending,sent,submitted'],
            'payment_terms' => ['nullable', 'string', 'max:120'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['nullable', 'uuid'],
            'lines.*.item_name' => ['required', 'string', 'max:200'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.unit_cost_paise' => ['required', 'integer', 'min:0'],
            'lines.*.discount_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.tax_bps' => ['nullable', 'integer', 'min:0'],
        ]);

        $po = null;
        if (! empty($data['purchase_order_id'])) {
            $po = DB::table('purchase_orders')
                ->where('id', $data['purchase_order_id'])
                ->where('tenant_id', $scope['tenant_id'])
                ->first();
            if (! $po) {
                return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
            }
        }

        $supplierId = $scope['locked_supplier_id'] ?? ($data['supplier_id'] ?? ($po?->supplier_id ?? null));
        if (! $supplierId) {
            return ApiResponse::error('validation.failed', 'Supplier is required.', 422);
        }

        if ($scope['locked_supplier_id'] && $po && (string) $po->supplier_id !== $scope['locked_supplier_id']) {
            return ApiResponse::error('auth.forbidden', 'You cannot quote another supplier\'s purchase order.', 403);
        }

        // SUP-04: Never allow submitting quotations against confirmed/delivered/paid/cancelled POs
        if ($po) {
            $poStage = (string) ($po->lifecycle_stage ?? 'po_created');
            $poStatus = (string) ($po->status ?? 'draft');
            if (
                ! in_array($poStage, ['po_created', 'quotation_sent'], true)
                || in_array($poStatus, ['received', 'fully_received', 'partially_received', 'closed', 'cancelled'], true)
            ) {
                return ApiResponse::error(
                    'conflict.invalid_transition',
                    "Cannot submit a quotation for purchase order in stage '{$poStage}' / status '{$poStatus}'.",
                    409
                );
            }
        }

        $linesBaseSubtotal = 0;
        $lineTaxTotal = 0;
        $computedLines = [];
        foreach ($data['lines'] as $l) {
            $qty = (float) $l['qty'];
            $unitCost = (int) $l['unit_cost_paise'];
            $disc = (int) ($l['discount_paise'] ?? 0);
            $taxBps = (int) ($l['tax_bps'] ?? 0);
            $gross = max(0, (int) round($qty * $unitCost) - $disc);
            $tax = (int) round($gross * ($taxBps / 10000));
            $lineTotal = $gross + $tax;
            $linesBaseSubtotal += $gross;
            $lineTaxTotal += $tax;
            $computedLines[] = [
                'store_item_id' => $l['store_item_id'] ?? null,
                'item_name' => $l['item_name'],
                'qty' => $qty,
                'unit_cost_paise' => $unitCost,
                'discount_paise' => $disc,
                'tax_bps' => $taxBps,
                'tax_paise' => $tax,
                'line_total_paise' => $lineTotal,
            ];
        }

        // SUP-08: Eliminate tax-on-tax compounding (apply order_tax_rate only on pre-tax base after discount when no line tax)
        $orderTaxRate = (float) ($data['order_tax_rate'] ?? 0);
        $orderDiscountPaise = (int) ($data['discount_paise'] ?? 0);
        $shippingPaise = (int) ($data['shipping_paise'] ?? 0);
        $taxableBase = max(0, $linesBaseSubtotal - $orderDiscountPaise);
        $orderTaxPaise = ($orderTaxRate > 0 && $lineTaxTotal === 0)
            ? (int) round($taxableBase * ($orderTaxRate / 100))
            : 0;
        $grandTotal = max(0, $taxableBase + $lineTaxTotal + $orderTaxPaise + $shippingPaise);

        $seq = DB::table('supplier_quotations')->where('tenant_id', $scope['tenant_id'])->count() + 1;
        $quoteNumber = 'QT-'.str_pad((string) $seq, 5, '0', STR_PAD_LEFT);
        $quoteId = (string) Str::uuid7();
        $status = $data['status'] ?? 'sent';

        try {
            DB::transaction(function () use ($scope, $quoteId, $quoteNumber, $supplierId, $po, $data, $computedLines, $orderTaxRate, $orderTaxPaise, $lineTaxTotal, $orderDiscountPaise, $shippingPaise, $grandTotal, $status, $request) {
                $lockedPo = null;
                if ($po) {
                    $lockedPo = DB::table('purchase_orders')->where('id', $po->id)->lockForUpdate()->first();
                    $lockedStage = (string) ($lockedPo->lifecycle_stage ?? 'po_created');
                    if (
                        ! $lockedPo
                        || ! in_array($lockedStage, ['po_created', 'quotation_sent'], true)
                        || in_array((string) ($lockedPo->status ?? ''), ['received', 'fully_received', 'partially_received', 'closed', 'cancelled'], true)
                    ) {
                        throw new \RuntimeException('conflict.invalid_transition:Purchase order is no longer open for quotation.');
                    }
                }

                DB::table('supplier_quotations')->insert([
                    'id' => $quoteId,
                    'tenant_id' => $scope['tenant_id'],
                    'purchase_order_id' => $po?->id,
                    'supplier_id' => $supplierId,
                    'quote_number' => $quoteNumber,
                    'reference_no' => $quoteNumber,
                    'status' => $status,
                    'lead_time_days' => $data['lead_time_days'] ?? null,
                    'freight_paise' => $shippingPaise,
                    'shipping_paise' => $shippingPaise,
                    'handling_paise' => 0,
                    'discount_paise' => $orderDiscountPaise,
                    'tax_bps' => (int) round($orderTaxRate * 100),
                    'tax_paise' => $lineTaxTotal + $orderTaxPaise,
                    'total_paise' => $grandTotal,
                    'valid_until' => $data['valid_until'] ?? null,
                    'expected_delivery_date' => $data['expected_delivery_date'] ?? null,
                    'payment_terms' => $data['payment_terms'] ?? null,
                    'notes' => $data['notes'] ?? null,
                    'submitted_by_source' => $scope['locked_supplier_id'] ? 'supplier_user' : 'retailer_console',
                    'lines_json' => json_encode($computedLines),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                foreach ($computedLines as $cl) {
                    DB::table('supplier_quotation_lines')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $scope['tenant_id'],
                        'quotation_id' => $quoteId,
                        'store_item_id' => $cl['store_item_id'],
                        'item_name' => $cl['item_name'],
                        'qty' => $cl['qty'],
                        'unit_cost_paise' => $cl['unit_cost_paise'],
                        'tax_paise' => $cl['tax_paise'],
                        'discount_paise' => $cl['discount_paise'],
                        'line_total_paise' => $cl['line_total_paise'],
                        'created_at' => now(),
                        'updated_at' => now(),
                    ]);
                }

                if ($lockedPo) {
                    PurchaseLifecycleStateMachine::transition(
                        $lockedPo,
                        'quotation_sent',
                        'supplier',
                        $request->user()?->id ? (string) $request->user()->id : null,
                        "Quotation {$quoteNumber} submitted.",
                        [
                            'quotation_id' => $quoteId,
                            'supplier_delivery_date' => $data['expected_delivery_date'] ?? $lockedPo->supplier_delivery_date,
                        ],
                        ['quotation_id' => $quoteId, 'quote_number' => $quoteNumber]
                    );
                }
            });
        } catch (\RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }

            return ApiResponse::error('conflict.invalid_transition', $e->getMessage(), 409);
        }

        $created = DB::table('supplier_quotations')->where('id', $quoteId)->first();
        if ($created) {
            $created->lines = DB::table('supplier_quotation_lines')->where('quotation_id', $quoteId)->get();
        }

        $poStoreId = $po && ! empty($po->store_id) ? (string) $po->store_id : null;
        if (! $po) {
            $supplierName = (string) (DB::table('suppliers')->where('id', $supplierId)->value('name') ?? 'Supplier');
            InAppNotificationService::dispatch(
                tenantId: $scope['tenant_id'],
                category: 'purchase',
                eventKey: 'quotation.submitted',
                title: "Quotation {$quoteNumber} submitted by {$supplierName}",
                body: 'Total ₹'.number_format($grandTotal / 100, 2).(! empty($data['expected_delivery_date']) ? " · ETA {$data['expected_delivery_date']}" : ''),
                actionUrl: '/purchases/quotations',
                meta: [
                    'quotation_id' => $quoteId,
                    'quote_number' => $quoteNumber,
                    'supplier_id' => (string) $supplierId,
                    'total_paise' => $grandTotal,
                ],
                storeId: $poStoreId,
                audience: 'staff',
            );
        }

        $rtQuotePayload = [
            'quotation_id' => $quoteId,
            'quote_number' => $quoteNumber,
            'purchase_order_id' => $po?->id ? (string) $po->id : null,
            'supplier_id' => (string) $supplierId,
            'status' => $status,
            'total_paise' => $grandTotal,
        ];
        RealtimeBroker::publish(
            tenantId: $scope['tenant_id'],
            topic: 'quotation.updated',
            payload: $rtQuotePayload,
            storeId: $poStoreId,
            audience: 'staff',
        );
        RealtimeBroker::publish(
            tenantId: $scope['tenant_id'],
            topic: 'quotation.updated',
            payload: $rtQuotePayload,
            storeId: $poStoreId,
            audience: 'supplier',
            supplierId: (string) $supplierId,
        );

        return ApiResponse::ok($created, 201);
    }

    public function acceptQuotation(Request $request, string $quotation): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        if ($scope['locked_supplier_id'] !== null) {
            return ApiResponse::error('auth.forbidden', 'Only the retailer can accept a supplier quotation.', 403);
        }

        $q = DB::table('supplier_quotations')
            ->where('id', $quotation)
            ->where('tenant_id', $scope['tenant_id'])
            ->first();
        if (! $q) {
            return ApiResponse::error('resource.not_found', 'Quotation not found.', 404);
        }

        try {
            DB::transaction(function () use ($q, $request) {
                $lockedQuote = DB::table('supplier_quotations')->where('id', $q->id)->lockForUpdate()->first();
                if (! $lockedQuote) {
                    throw new \RuntimeException('resource.not_found');
                }
                if (in_array((string) ($lockedQuote->status ?? ''), ['accepted', 'rejected', 'cancelled'], true)) {
                    throw new \RuntimeException("conflict.invalid_transition:Quotation in status '{$lockedQuote->status}' cannot be accepted.");
                }

                $lockedPo = null;
                if ($lockedQuote->purchase_order_id) {
                    $lockedPo = DB::table('purchase_orders')->where('id', $lockedQuote->purchase_order_id)->lockForUpdate()->first();
                    if ($lockedPo) {
                        $poStage = (string) ($lockedPo->lifecycle_stage ?? 'po_created');
                        $poStatus = (string) ($lockedPo->status ?? 'draft');
                        if (
                            ! in_array($poStage, ['quotation_sent'], true)
                            || in_array($poStatus, ['received', 'fully_received', 'partially_received', 'closed', 'cancelled'], true)
                        ) {
                            throw new \RuntimeException("conflict.invalid_transition:Cannot accept quotation for purchase order in stage '{$poStage}' / status '{$poStatus}'.");
                        }
                    }
                }

                DB::table('supplier_quotations')->where('id', $lockedQuote->id)->update([
                    'status' => 'accepted',
                    'selected_by' => $request->user()?->id,
                    'selected_at' => now(),
                    'selection_note' => trim((string) $request->input('note', 'Accepted by retailer')),
                    'updated_at' => now(),
                ]);

                if ($lockedPo) {
                    $paid = (int) ($lockedPo->paid_paise ?? 0);
                    $newTotal = (int) $lockedQuote->total_paise;
                    $newDue = max(0, $newTotal - $paid);
                    $extraPoUpdates = [
                        'quotation_id' => $lockedQuote->id,
                        'supplier_status' => 'accepted',
                        'supplier_accepted_at' => now(),
                        'total_paise' => $newTotal,
                        'due_paise' => $newDue,
                        'order_tax_paise' => (int) ($lockedQuote->tax_paise ?? 0),
                        'discount_paise' => (int) ($lockedQuote->discount_paise ?? 0),
                        'shipping_paise' => (int) ($lockedQuote->shipping_paise ?? 0),
                    ];
                    if (Schema::hasColumn('purchase_orders', 'price_locked_at')) {
                        $extraPoUpdates['price_locked_at'] = now();
                    }

                    // SUP-04: Enforce FSM strictly without catch fallback!
                    PurchaseLifecycleStateMachine::transition(
                        $lockedPo,
                        'quotation_accepted',
                        'retailer',
                        $request->user()?->id ? (string) $request->user()->id : null,
                        "Quotation {$lockedQuote->quote_number} accepted.",
                        $extraPoUpdates
                    );

                    // Update PO line costs from accepted quotation lines
                    $qLines = DB::table('supplier_quotation_lines')->where('quotation_id', $lockedQuote->id)->get();
                    foreach ($qLines as $ql) {
                        if ($ql->store_item_id) {
                            DB::table('purchase_order_lines')
                                ->where('purchase_order_id', $lockedPo->id)
                                ->where('store_item_id', $ql->store_item_id)
                                ->update([
                                    'cost_paise' => (int) $ql->unit_cost_paise,
                                    'discount_paise' => (int) $ql->discount_paise,
                                    'subtotal_paise' => (int) $ql->line_total_paise,
                                    'updated_at' => now(),
                                ]);
                        }
                    }
                }
            });
        } catch (\RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }

            return ApiResponse::error('conflict.invalid_transition', $e->getMessage(), 409);
        }

        $freshQuote = DB::table('supplier_quotations')->where('id', $q->id)->first();
        $freshPo = $q->purchase_order_id ? DB::table('purchase_orders')->where('id', $q->purchase_order_id)->first() : null;
        $poStoreId = $freshPo && ! empty($freshPo->store_id) ? (string) $freshPo->store_id : null;
        $supplierId = ! empty($q->supplier_id) ? (string) $q->supplier_id : null;

        if (! $freshPo && $supplierId !== null) {
            InAppNotificationService::dispatch(
                tenantId: $scope['tenant_id'],
                category: 'purchase',
                eventKey: 'quotation.accepted',
                title: "Quotation {$q->quote_number} accepted",
                body: trim((string) $request->input('note', 'Your quotation has been accepted by the retailer.')),
                actionUrl: '/suppliers/quotations',
                meta: [
                    'quotation_id' => (string) $q->id,
                    'quote_number' => (string) $q->quote_number,
                    'supplier_id' => $supplierId,
                ],
                storeId: $poStoreId,
                audience: 'supplier',
                recipientSupplierId: $supplierId,
            );
        }

        $rtQuotePayload = [
            'quotation_id' => (string) $q->id,
            'quote_number' => (string) ($q->quote_number ?? ''),
            'purchase_order_id' => $q->purchase_order_id ? (string) $q->purchase_order_id : null,
            'supplier_id' => $supplierId,
            'status' => 'accepted',
        ];
        RealtimeBroker::publish(
            tenantId: $scope['tenant_id'],
            topic: 'quotation.updated',
            payload: $rtQuotePayload,
            storeId: $poStoreId,
            audience: 'staff',
        );
        if ($supplierId !== null) {
            RealtimeBroker::publish(
                tenantId: $scope['tenant_id'],
                topic: 'quotation.updated',
                payload: $rtQuotePayload,
                storeId: $poStoreId,
                audience: 'supplier',
                supplierId: $supplierId,
            );
        }

        return ApiResponse::ok([
            'quotation' => $freshQuote,
            'purchase_order' => $freshPo,
        ]);
    }

    public function downloadQuotationPdf(Request $request, string $quotation)
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }

        $q = DB::table('supplier_quotations')
            ->where('id', $quotation)
            ->where('tenant_id', $scope['tenant_id'])
            ->when($scope['locked_supplier_id'], fn ($qr, $sid) => $qr->where('supplier_id', $sid))
            ->first();

        if (! $q) {
            return ApiResponse::error('resource.not_found', 'Quotation not found.', 404);
        }

        $supplier = DB::table('suppliers')->where('id', $q->supplier_id)->first();
        $po = $q->purchase_order_id ? DB::table('purchase_orders')->where('id', $q->purchase_order_id)->first() : null;
        $store = $po ? DB::table('stores')->where('id', $po->store_id)->first() : null;
        $lines = DB::table('supplier_quotation_lines')->where('quotation_id', $q->id)->get()->map(fn ($l) => [
            'name' => $l->item_name,
            'sku' => '—',
            'qty' => (float) $l->qty,
            'unit_cost_paise' => (int) $l->unit_cost_paise,
            'tax_bps' => 0,
            'subtotal_paise' => (int) $l->line_total_paise,
        ])->all();

        $bytes = app(DocumentPdfService::class)->renderProcurementDocPdf('Supplier Quotation', [
            'number' => $q->quote_number ?? $q->id,
            'date' => date('d M Y', strtotime((string) $q->created_at)),
            'status' => ucfirst((string) ($q->status ?? 'sent')),
            'buyer_name' => $store->name ?? 'Retailer',
            'buyer_address' => $store->address_line ?? '',
            'buyer_gstin' => $store->gstin ?? '',
            'supplier_name' => $supplier->name ?? 'Supplier',
            'supplier_phone' => $supplier->phone ?? '',
            'supplier_email' => $supplier->email ?? '',
            'supplier_gstin' => $supplier->gstin ?? '',
            'delivery_date' => $q->expected_delivery_date ?? '',
            'notes' => $q->notes ?? '',
            'lines' => $lines,
            'tax_paise' => (int) ($q->tax_paise ?? 0),
            'discount_paise' => (int) ($q->discount_paise ?? 0),
            'shipping_paise' => (int) ($q->shipping_paise ?? 0),
            'total_paise' => (int) ($q->total_paise ?? 0),
        ]);

        $safe = preg_replace('/[^A-Za-z0-9\-_]/', '_', (string) ($q->quote_number ?? 'quotation'));

        return response($bytes, 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => "attachment; filename=\"{$safe}.pdf\"",
        ]);
    }

    public function rejectQuotation(Request $request, string $quotation): JsonResponse
    {
        $scope = $this->resolveScope($request);
        if ($scope instanceof JsonResponse) {
            return $scope;
        }
        if ($scope['locked_supplier_id'] !== null) {
            return ApiResponse::error('auth.forbidden', 'Only the retailer can reject a supplier quotation.', 403);
        }

        $q = DB::table('supplier_quotations')
            ->where('id', $quotation)
            ->where('tenant_id', $scope['tenant_id'])
            ->first();
        if (! $q) {
            return ApiResponse::error('resource.not_found', 'Quotation not found.', 404);
        }

        try {
            DB::transaction(function () use ($q, $request): void {
                $lockedQuote = DB::table('supplier_quotations')->where('id', $q->id)->lockForUpdate()->first();
                if (! $lockedQuote) {
                    throw new \RuntimeException('resource.not_found');
                }
                if (in_array((string) ($lockedQuote->status ?? ''), ['accepted', 'selected', 'converted', 'rejected'], true)) {
                    throw new \RuntimeException("conflict.invalid_transition:Quotation in status '{$lockedQuote->status}' cannot be rejected.");
                }

                DB::table('supplier_quotations')->where('id', $lockedQuote->id)->update([
                    'status' => 'rejected',
                    'selection_note' => trim((string) $request->input('note', 'Rejected by retailer')),
                    'updated_at' => now(),
                ]);

                if ($lockedQuote->purchase_order_id) {
                    $po = DB::table('purchase_orders')->where('id', $lockedQuote->purchase_order_id)->lockForUpdate()->first();
                    if (
                        $po
                        && (string) ($po->quotation_id ?? '') === (string) $lockedQuote->id
                        && in_array((string) ($po->lifecycle_stage ?? 'po_created'), ['po_created', 'quotation_sent'], true)
                    ) {
                        DB::table('purchase_orders')->where('id', $po->id)->update([
                            'quotation_status' => 'rejected',
                            'supplier_stage' => 'new',
                            'updated_at' => now(),
                        ]);
                    }
                }
            });
        } catch (\RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }

            return ApiResponse::error('conflict.invalid_transition', $e->getMessage(), 409);
        }

        $rejected = DB::table('supplier_quotations')->where('id', $q->id)->first();
        $linkedPo = $q->purchase_order_id ? DB::table('purchase_orders')->where('id', $q->purchase_order_id)->first() : null;
        $poStoreId = $linkedPo && ! empty($linkedPo->store_id) ? (string) $linkedPo->store_id : null;
        $supplierId = ! empty($q->supplier_id) ? (string) $q->supplier_id : null;
        $rejectNote = trim((string) $request->input('note', 'Rejected by retailer'));

        if ($supplierId !== null) {
            InAppNotificationService::dispatch(
                tenantId: $scope['tenant_id'],
                category: 'purchase',
                eventKey: 'quotation.rejected',
                title: "Quotation {$q->quote_number} rejected",
                body: $rejectNote !== '' ? $rejectNote : 'The retailer rejected your quotation. You may submit a revised quotation.',
                actionUrl: $q->purchase_order_id ? "/suppliers/orders/{$q->purchase_order_id}" : '/suppliers/quotations',
                meta: [
                    'quotation_id' => (string) $q->id,
                    'quote_number' => (string) ($q->quote_number ?? ''),
                    'purchase_order_id' => $q->purchase_order_id ? (string) $q->purchase_order_id : null,
                    'supplier_id' => $supplierId,
                    'note' => $rejectNote,
                ],
                storeId: $poStoreId,
                audience: 'supplier',
                recipientSupplierId: $supplierId,
            );
        }

        $rtPayload = [
            'quotation_id' => (string) $q->id,
            'quote_number' => (string) ($q->quote_number ?? ''),
            'purchase_order_id' => $q->purchase_order_id ? (string) $q->purchase_order_id : null,
            'supplier_id' => $supplierId,
            'status' => 'rejected',
        ];
        RealtimeBroker::publish(
            tenantId: $scope['tenant_id'],
            topic: 'quotation.updated',
            payload: $rtPayload,
            storeId: $poStoreId,
            audience: 'staff',
        );
        if ($supplierId !== null) {
            RealtimeBroker::publish(
                tenantId: $scope['tenant_id'],
                topic: 'quotation.updated',
                payload: $rtPayload,
                storeId: $poStoreId,
                audience: 'supplier',
                supplierId: $supplierId,
            );
        }

        if ($linkedPo) {
            $poPayload = [
                'purchase_order_id' => (string) $linkedPo->id,
                'po_number' => (string) ($linkedPo->number ?? $linkedPo->id),
                'stage' => (string) ($linkedPo->lifecycle_stage ?? 'po_created'),
                'quotation_status' => 'rejected',
                'supplier_id' => $supplierId,
                'store_id' => $poStoreId,
            ];
            RealtimeBroker::publish(
                tenantId: $scope['tenant_id'],
                topic: 'po.updated',
                payload: $poPayload,
                storeId: $poStoreId,
                audience: 'staff',
            );
            if ($supplierId !== null) {
                RealtimeBroker::publish(
                    tenantId: $scope['tenant_id'],
                    topic: 'po.updated',
                    payload: $poPayload,
                    storeId: $poStoreId,
                    audience: 'supplier',
                    supplierId: $supplierId,
                );
            }
        }

        return ApiResponse::ok($rejected);
    }

    private function resolveDeliveryQrEnabled(string $tenantId): bool
    {
        $firstStoreRaw = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderBy('created_at')
            ->value('settings');
        $firstStoreSettings = is_string($firstStoreRaw) ? (json_decode($firstStoreRaw, true) ?: []) : [];

        return ($firstStoreSettings['tenant']['supplierDeliveryQrEnabled'] ?? true) !== false;
    }

    private function attachCanonicalOrderState(object $po, bool $deliveryQrEnabled): object
    {
        $canonical = $this->resolveCanonicalOrderState($po, $deliveryQrEnabled);
        $po->ui_stage = $canonical['ui_stage'];
        $po->allowed_actions = $canonical['allowed_actions'];
        $po->next_step_label = $canonical['next_step_label'];

        return $po;
    }

    /**
     * Canonical supplier pipeline stage, allowed supplier actions, and mobile CTA label
     * derived from PurchaseLifecycleStateMachine + legacy status fallbacks.
     *
     * @return array{ui_stage: string, allowed_actions: list<string>, next_step_label: string}
     */
    private function resolveCanonicalOrderState(object $po, bool $deliveryQrEnabled = true): array
    {
        $ls = strtolower(trim((string) ($po->lifecycle_stage ?? '')));
        $st = strtolower(trim((string) ($po->status ?? '')));
        $qs = strtolower(trim((string) ($po->quotation_status ?? '')));
        $ss = strtolower(trim((string) ($po->supplier_stage ?? '')));
        $paymentStatus = strtolower(trim((string) ($po->payment_status ?? '')));
        $hasDeliveryQr = $deliveryQrEnabled && ! empty($po->delivery_qr_token);

        if ($ls === 'cancelled' || $st === 'cancelled') {
            return [
                'ui_stage' => 'cancelled',
                'allowed_actions' => [],
                'next_step_label' => 'Order cancelled',
            ];
        }

        if ($ls === 'payment_clearance' || in_array($st, ['received', 'fully_received', 'closed'], true)) {
            return [
                'ui_stage' => 'delivered_completed',
                'allowed_actions' => [],
                'next_step_label' => $paymentStatus === 'paid'
                    ? 'Completed & Paid'
                    : 'GRN accepted — payment pending',
            ];
        }

        if ($ls === 'order_delivered' || $ss === 'delivered' || $st === 'partially_received') {
            return [
                'ui_stage' => 'delivered_completed',
                'allowed_actions' => $hasDeliveryQr ? ['show_delivery_qr'] : [],
                'next_step_label' => $hasDeliveryQr
                    ? 'Show delivery QR for GRN'
                    : 'Awaiting GRN confirmation',
            ];
        }

        if ($ls === 'delivery_date_set' || $ss === 'dispatched') {
            return [
                'ui_stage' => 'accepted_dispatch',
                'allowed_actions' => ['set_delivery_date', 'mark_delivered'],
                'next_step_label' => 'Mark order delivered',
            ];
        }

        if ($ls === 'order_confirmed' || $ss === 'preparing' || ($ls === '' && $st === 'sent')) {
            return [
                'ui_stage' => 'accepted_dispatch',
                'allowed_actions' => ['set_delivery_date', 'mark_in_transit', 'mark_delivered'],
                'next_step_label' => 'Set delivery date & dispatch',
            ];
        }

        if ($ls === 'quotation_accepted' || ($ls === '' && ($qs === 'accepted' || $st === 'approved' || $ss === 'accepted'))) {
            return [
                'ui_stage' => 'accepted_dispatch',
                'allowed_actions' => ['confirm_order', 'set_delivery_date'],
                'next_step_label' => 'Confirm order & schedule delivery',
            ];
        }

        if ($ls === 'quotation_sent' && $qs === 'rejected') {
            return [
                'ui_stage' => 'new_po',
                'allowed_actions' => ['submit_quotation'],
                'next_step_label' => 'Quotation rejected — submit revised quotation',
            ];
        }

        if ($ls === 'quotation_sent' || ($ls === '' && ($qs === 'submitted' || $ss === 'quoted'))) {
            return [
                'ui_stage' => 'quoted',
                'allowed_actions' => ['submit_quotation'],
                'next_step_label' => 'Awaiting retailer approval',
            ];
        }

        return [
            'ui_stage' => 'new_po',
            'allowed_actions' => ['submit_quotation', 'accept_order'],
            'next_step_label' => 'Submit quotation or accept order',
        ];
    }

    private function deriveStage(object $po): string
    {
        if (in_array($po->status, ['received', 'fully_received', 'closed'], true) || $po->supplier_status === 'delivered') {
            return 'delivered';
        }
        if ($po->supplier_status === 'dispatched' || $po->status === 'sent') {
            return 'dispatched';
        }
        if ($po->supplier_status === 'accepted' || $po->status === 'approved' || $po->quotation_status === 'accepted') {
            return 'accepted';
        }
        if ($po->quotation_status === 'submitted') {
            return 'quoted';
        }

        return 'new';
    }
}
