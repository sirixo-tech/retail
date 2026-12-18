<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Strictly read-only cross-tenant Orders & POS Sales browser for Super Admin.
 * - Customer PII is masked by default.
 * - Unmasking requires explicit `orders.reveal_pii` permission and writes an audit entry.
 * - Every list, detail, and CSV export is audit-logged.
 * - No destructive delete endpoint exists.
 */
class PlatformOrderController
{
    public function index(Request $request): JsonResponse
    {
        $page = max(1, (int) $request->query('page', 1));
        $perPage = min(100, max(1, (int) $request->query('per_page', 25)));
        $sort = $request->query('sort', 'created_at');
        $dir = strtolower((string) $request->query('dir', 'desc')) === 'asc' ? 'asc' : 'desc';

        $filters = [
            'q' => trim((string) $request->query('q', '')),
            'payment_status' => trim((string) $request->query('payment_status', '')),
            'status' => trim((string) $request->query('status', '')),
            'tenant_id' => trim((string) $request->query('tenant_id', '')),
            'source' => trim((string) $request->query('source', '')),
            'from' => trim((string) $request->query('from', '')),
            'to' => trim((string) $request->query('to', '')),
        ];

        $rows = $this->collectUnifiedRows($filters);

        // Sort safely
        usort($rows, function (array $a, array $b) use ($sort, $dir): int {
            $cmp = match ($sort) {
                'total_paise' => $a['total_paise'] <=> $b['total_paise'],
                default => strcmp((string) $a['created_at'], (string) $b['created_at']),
            };

            return $dir === 'asc' ? $cmp : -$cmp;
        });

        $total = count($rows);
        $paidCount = 0;
        $pendingPaymentCount = 0;
        $onlineCount = 0;
        foreach ($rows as $r) {
            if ($r['payment_status'] === 'paid') {
                $paidCount++;
            } elseif (in_array($r['payment_status'], ['pending', 'unpaid', 'partial'], true)) {
                $pendingPaymentCount++;
            }
            if ($r['source'] !== 'POS') {
                $onlineCount++;
            }
        }

        $slice = array_slice($rows, ($page - 1) * $perPage, $perPage);

        $tenants = Schema::hasTable('tenants')
            ? DB::table('tenants')->orderBy('name')->get(['id', 'name', 'slug'])
            : collect();

        $this->writeAudit($request, 'platform.orders.viewed', null, [
            'filters' => array_filter($filters, fn ($v) => $v !== ''),
            'page' => $page,
            'per_page' => $perPage,
            'matching' => $total,
        ]);

        return ApiResponse::ok([
            'items' => $slice,
            'meta' => [
                'page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'total_pages' => max(1, (int) ceil($total / $perPage)),
            ],
            'summary' => [
                'matching' => $total,
                'paid' => $paidCount,
                'pending_payment' => $pendingPaymentCount,
                'online' => $onlineCount,
            ],
            'tenants' => $tenants,
        ]);
    }

    public function show(Request $request, string $source, string $id): JsonResponse
    {
        $detail = $this->loadDetail($source, $id, false);
        if (! $detail) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $this->writeAudit($request, 'platform.orders.detail_viewed', $id, [
            'source' => $source,
            'tenant_id' => $detail['tenant_id'],
            'order_number' => $detail['number'],
        ]);

        return ApiResponse::ok($detail);
    }

    public function revealPii(Request $request, string $source, string $id): JsonResponse
    {
        $detail = $this->loadDetail($source, $id, true);
        if (! $detail) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        $this->writeAudit($request, 'platform.orders.pii_revealed', $id, [
            'source' => $source,
            'tenant_id' => $detail['tenant_id'],
            'order_number' => $detail['number'],
            'ip' => $request->ip(),
        ]);

        return ApiResponse::ok([
            'customer_name' => $detail['customer_name'],
            'customer_phone' => $detail['customer_phone'],
            'address_snapshot' => $detail['address_snapshot'],
            'pii_masked' => false,
        ]);
    }

    public function export(Request $request): StreamedResponse
    {
        $filters = [
            'q' => trim((string) $request->query('q', '')),
            'payment_status' => trim((string) $request->query('payment_status', '')),
            'status' => trim((string) $request->query('status', '')),
            'tenant_id' => trim((string) $request->query('tenant_id', '')),
            'source' => trim((string) $request->query('source', '')),
            'from' => trim((string) $request->query('from', '')),
            'to' => trim((string) $request->query('to', '')),
        ];

        $rows = array_slice($this->collectUnifiedRows($filters), 0, 5000);

        $this->writeAudit($request, 'platform.orders.exported', null, [
            'filters' => array_filter($filters, fn ($v) => $v !== ''),
            'exported_count' => count($rows),
        ]);

        $filename = 'platform-orders-'.now()->format('Y-m-d-His').'.csv';

        return response()->streamDownload(function () use ($rows): void {
            $out = fopen('php://output', 'w');
            if (! $out) {
                return;
            }
            fputcsv($out, ['Order Number', 'Created At', 'Tenant', 'Location', 'Source', 'Status', 'Payment Status', 'Customer (Masked)', 'Total (INR)']);
            foreach ($rows as $r) {
                fputcsv($out, [
                    $r['number'],
                    $r['created_at'],
                    $r['tenant_name'],
                    $r['store_name'],
                    $r['source'],
                    $r['status'],
                    $r['payment_status'],
                    $r['customer_name'],
                    number_format(((int) $r['total_paise']) / 100, 2, '.', ''),
                ]);
            }
            fclose($out);
        }, $filename, [
            'Content-Type' => 'text/csv; charset=UTF-8',
        ]);
    }

    /**
     * @param  array<string, string>  $filters
     * @return array<int, array<string, mixed>>
     */
    private function collectUnifiedRows(array $filters): array
    {
        $tenants = Schema::hasTable('tenants')
            ? DB::table('tenants')->pluck('name', 'id')->all()
            : [];
        $stores = Schema::hasTable('stores')
            ? DB::table('stores')->pluck('name', 'id')->all()
            : [];

        $out = [];
        $sourceFilter = strtolower($filters['source']);

        // 1. Online / Kiosk / Delivery Orders
        if (Schema::hasTable('orders') && ($sourceFilter === '' || $sourceFilter !== 'pos')) {
            $orderCols = [
                'id', 'tenant_id', 'store_id', 'number', 'status', 'fulfillment',
                'customer_name', 'customer_phone', 'total_paise', 'payment_status', 'created_at',
            ];
            if (Schema::hasColumn('orders', 'channel')) {
                $orderCols[] = 'channel';
            }
            $oq = DB::table('orders')->select($orderCols);
            if ($filters['tenant_id'] !== '') {
                $oq->where('tenant_id', $filters['tenant_id']);
            }
            if ($filters['from'] !== '') {
                $oq->where('created_at', '>=', $filters['from'].' 00:00:00');
            }
            if ($filters['to'] !== '') {
                $oq->where('created_at', '<=', $filters['to'].' 23:59:59');
            }
            foreach ($oq->orderByDesc('created_at')->limit(2000)->get() as $o) {
                $src = strtolower((string) ($o->channel ?? '')) === 'kiosk' ? 'Kiosk' : 'Online';
                $pay = $this->normalizePaymentStatus((string) $o->payment_status);
                $row = [
                    'id' => (string) $o->id,
                    'record_type' => 'order',
                    'number' => (string) $o->number,
                    'tenant_id' => (string) $o->tenant_id,
                    'tenant_name' => (string) ($tenants[$o->tenant_id] ?? 'Unknown Tenant'),
                    'store_id' => (string) $o->store_id,
                    'store_name' => (string) ($stores[$o->store_id] ?? 'Main'),
                    'source' => $src,
                    'status' => (string) $o->status,
                    'payment_status' => $pay,
                    'customer_name' => $this->maskName((string) $o->customer_name),
                    'customer_phone' => $this->maskPhone((string) $o->customer_phone),
                    'total_paise' => (int) $o->total_paise,
                    'created_at' => (string) $o->created_at,
                ];
                if ($this->matchesFilters($row, $filters)) {
                    $out[] = $row;
                }
            }
        }

        // 2. Standalone POS Counter Sales (order_id IS NULL)
        if (Schema::hasTable('sales') && ($sourceFilter === '' || $sourceFilter === 'pos')) {
            $sq = DB::table('sales as s')
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->whereNull('s.order_id')
                ->select([
                    's.id', 's.tenant_id', 's.store_id', 's.number', 's.status', 's.total_paise', 's.created_at',
                    'c.name as customer_name', 'c.phone_e164 as customer_phone',
                ]);
            if ($filters['tenant_id'] !== '') {
                $sq->where('s.tenant_id', $filters['tenant_id']);
            }
            if ($filters['from'] !== '') {
                $sq->where('s.created_at', '>=', $filters['from'].' 00:00:00');
            }
            if ($filters['to'] !== '') {
                $sq->where('s.created_at', '<=', $filters['to'].' 23:59:59');
            }
            foreach ($sq->orderByDesc('s.created_at')->limit(2000)->get() as $s) {
                $status = (string) $s->status;
                $pay = match ($status) {
                    'voided', 'cancelled' => 'refunded',
                    'completed' => 'paid',
                    default => 'pending',
                };
                $custName = ! empty($s->customer_name) ? $this->maskName((string) $s->customer_name) : 'Walk-in';
                $custPhone = ! empty($s->customer_phone) ? $this->maskPhone((string) $s->customer_phone) : null;
                $row = [
                    'id' => (string) $s->id,
                    'record_type' => 'sale',
                    'number' => (string) $s->number,
                    'tenant_id' => (string) $s->tenant_id,
                    'tenant_name' => (string) ($tenants[$s->tenant_id] ?? 'Unknown Tenant'),
                    'store_id' => (string) $s->store_id,
                    'store_name' => (string) ($stores[$s->store_id] ?? 'Main'),
                    'source' => 'POS',
                    'status' => $status,
                    'payment_status' => $pay,
                    'customer_name' => $custName,
                    'customer_phone' => $custPhone,
                    'total_paise' => (int) $s->total_paise,
                    'created_at' => (string) $s->created_at,
                ];
                if ($this->matchesFilters($row, $filters)) {
                    $out[] = $row;
                }
            }
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $row
     * @param  array<string, string>  $filters
     */
    private function matchesFilters(array $row, array $filters): bool
    {
        if ($filters['payment_status'] !== '' && $filters['payment_status'] !== 'all') {
            if ($row['payment_status'] !== strtolower($filters['payment_status'])) {
                return false;
            }
        }
        if ($filters['status'] !== '' && $filters['status'] !== 'all') {
            if (strtolower((string) $row['status']) !== strtolower($filters['status'])) {
                return false;
            }
        }
        if ($filters['source'] !== '' && $filters['source'] !== 'all') {
            if (strtolower((string) $row['source']) !== strtolower($filters['source'])) {
                return false;
            }
        }
        if ($filters['q'] !== '') {
            $q = strtolower($filters['q']);
            $haystack = strtolower(
                $row['number'].' '.$row['tenant_name'].' '.$row['store_name'].' '.($row['customer_name'] ?? '')
            );
            if (! str_contains($haystack, $q)) {
                return false;
            }
        }

        return true;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function loadDetail(string $source, string $id, bool $unmasked): ?array
    {
        $type = strtolower($source);
        if ($type === 'order' && Schema::hasTable('orders')) {
            $o = DB::table('orders')->where('id', $id)->first();
            if (! $o) {
                return null;
            }
            $tenantName = Schema::hasTable('tenants') ? (DB::table('tenants')->where('id', $o->tenant_id)->value('name') ?? 'Unknown Tenant') : 'Unknown Tenant';
            $storeName = Schema::hasTable('stores') ? (DB::table('stores')->where('id', $o->store_id)->value('name') ?? 'Main') : 'Main';
            $lines = Schema::hasTable('order_lines')
                ? DB::table('order_lines')->where('order_id', $o->id)->get(['name_snapshot as name', 'qty', 'unit_price_paise'])->all()
                : [];
            $events = Schema::hasTable('order_status_events')
                ? DB::table('order_status_events')->where('order_id', $o->id)->orderBy('created_at')->get(['from_status', 'to_status', 'note', 'created_at'])->all()
                : [];
            $addr = is_string($o->address_snapshot) ? json_decode($o->address_snapshot, true) : $o->address_snapshot;

            return [
                'id' => (string) $o->id,
                'record_type' => 'order',
                'number' => (string) $o->number,
                'tenant_id' => (string) $o->tenant_id,
                'tenant_name' => (string) $tenantName,
                'store_name' => (string) $storeName,
                'source' => strtolower((string) ($o->channel ?? '')) === 'kiosk' ? 'Kiosk' : 'Online',
                'status' => (string) $o->status,
                'payment_status' => $this->normalizePaymentStatus((string) $o->payment_status),
                'subtotal_paise' => (int) $o->subtotal_paise,
                'delivery_fee_paise' => (int) $o->delivery_fee_paise,
                'total_paise' => (int) $o->total_paise,
                'customer_name' => $unmasked ? (string) $o->customer_name : $this->maskName((string) $o->customer_name),
                'customer_phone' => $unmasked ? (string) $o->customer_phone : $this->maskPhone((string) $o->customer_phone),
                'address_snapshot' => $unmasked ? $addr : ($addr ? ['redacted' => true] : null),
                'pii_masked' => ! $unmasked,
                'lines' => $lines,
                'payments' => [],
                'events' => $events,
                'created_at' => (string) $o->created_at,
            ];
        }

        if ($type === 'sale' && Schema::hasTable('sales')) {
            $saleQuery = DB::table('sales as s')->where('s.id', $id);
            if (Schema::hasTable('customers')) {
                $s = $saleQuery
                    ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                    ->first([
                        's.*',
                        'c.name as customer_name',
                        'c.phone_e164 as customer_phone',
                    ]);
            } else {
                $s = $saleQuery->first();
            }
            if (! $s) {
                return null;
            }
            $tenantName = Schema::hasTable('tenants') ? (DB::table('tenants')->where('id', $s->tenant_id)->value('name') ?? 'Unknown Tenant') : 'Unknown Tenant';
            $storeName = Schema::hasTable('stores') ? (DB::table('stores')->where('id', $s->store_id)->value('name') ?? 'Main') : 'Main';
            $lines = Schema::hasTable('sale_lines')
                ? DB::table('sale_lines')->where('sale_id', $s->id)->get(['description_snapshot as name', 'qty', 'unit_price_paise', 'line_total_paise'])->all()
                : [];
            $payments = Schema::hasTable('sale_payments')
                ? DB::table('sale_payments')->where('sale_id', $s->id)->get(['method', 'amount_paise', 'reference', 'created_at'])->all()
                : [];

            $rawName = property_exists($s, 'customer_name') ? trim((string) ($s->customer_name ?? '')) : '';
            $rawPhone = property_exists($s, 'customer_phone') ? trim((string) ($s->customer_phone ?? '')) : '';
            $hasCustomer = $rawName !== '' || $rawPhone !== '';

            return [
                'id' => (string) $s->id,
                'record_type' => 'sale',
                'number' => (string) $s->number,
                'tenant_id' => (string) $s->tenant_id,
                'tenant_name' => (string) $tenantName,
                'store_name' => (string) $storeName,
                'source' => 'POS',
                'status' => (string) $s->status,
                'payment_status' => $s->status === 'completed' ? 'paid' : ($s->status === 'voided' ? 'refunded' : 'pending'),
                'subtotal_paise' => (int) $s->subtotal_paise,
                'discount_paise' => (int) $s->discount_paise,
                'tax_paise' => (int) ($s->cgst_paise + $s->sgst_paise + $s->igst_paise + $s->cess_paise),
                'total_paise' => (int) $s->total_paise,
                'customer_name' => $rawName !== '' ? ($unmasked ? $rawName : $this->maskName($rawName)) : 'Walk-in',
                'customer_phone' => $rawPhone !== '' ? ($unmasked ? $rawPhone : $this->maskPhone($rawPhone)) : null,
                'address_snapshot' => null,
                'pii_masked' => $hasCustomer ? ! $unmasked : false,
                'lines' => $lines,
                'payments' => $payments,
                'events' => [],
                'created_at' => (string) $s->created_at,
            ];
        }

        return null;
    }

    private function normalizePaymentStatus(string $raw): string
    {
        return match (strtolower($raw)) {
            'paid', 'captured', 'settled' => 'paid',
            'unpaid', 'pending', 'authorized' => 'pending',
            'partial', 'partially_paid' => 'partial',
            'refunded', 'partially_refunded' => 'refunded',
            'failed', 'declined' => 'failed',
            default => 'pending',
        };
    }

    private function maskName(string $name): string
    {
        $parts = preg_split('/\s+/', trim($name)) ?: [];
        if ($parts === [] || $parts[0] === '') {
            return 'Customer';
        }

        return implode(' ', array_map(static function (string $p): string {
            if (mb_strlen($p) <= 1) {
                return '*';
            }

            return mb_substr($p, 0, 1).str_repeat('*', min(4, mb_strlen($p) - 1));
        }, $parts));
    }

    private function maskPhone(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if (strlen($digits) < 4) {
            return '******';
        }

        return str_repeat('*', max(4, strlen($digits) - 4)).substr($digits, -4);
    }

    /**
     * @param  array<string, mixed>  $meta
     */
    private function writeAudit(Request $request, string $action, ?string $subjectId, array $meta): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }
        AuditLog::write(
            null,
            $request->user()?->id ? (string) $request->user()->id : null,
            $action,
            $subjectId,
            $meta
        );
    }
}
