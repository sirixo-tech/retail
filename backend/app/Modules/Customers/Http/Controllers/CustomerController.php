<?php

namespace App\Modules\Customers\Http\Controllers;

use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Plans\Support\Entitlement;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\PhoneNumber;
use App\Support\SettingsDiffHelper;
use App\Support\SpreadsheetSanitizer;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\QueryException;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class CustomerController
{
    public function __construct(private Entitlement $entitlements) {}

    private function resolveTenantId(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $term = trim((string) $request->query('q', ''));
        $source = (string) $request->query('source', 'all');
        $perPage = min(200, max(1, (int) $request->query('per_page', $request->query('limit', 100))));
        $page = max(1, (int) $request->query('page', 1));
        $isPaginated = $request->has('page') || $request->has('per_page');

        $query = DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->when($term !== '', function ($q) use ($term) {
                $q->where(function ($inner) use ($term) {
                    $inner->where('name', 'like', '%'.$term.'%')
                        ->orWhere('phone_e164', 'like', '%'.$term.'%')
                        ->orWhere('email', 'like', '%'.$term.'%')
                        ->orWhere('gstin', 'like', '%'.$term.'%');
                });
            });

        $total = (clone $query)->count();
        $rows = $query->orderBy('name')
            ->forPage($page, $perPage)
            ->get(['id', 'tenant_id', 'name', 'phone_e164', 'email', 'gstin', 'loyalty_points', 'created_at']);

        // Gather sales and online orders aggregates for these customers
        $customerIds = $rows->pluck('id')->all();
        $phones = $rows->pluck('phone_e164')->filter()->all();

        $salesStats = ! empty($customerIds)
            ? DB::table('sales')
                ->where('tenant_id', $tenantId)
                ->whereIn('customer_id', $customerIds)
                ->whereNotIn('status', ['voided', 'cancelled'])
                ->groupBy('customer_id')
                ->selectRaw('customer_id, count(id) as bills_count, coalesce(sum(total_paise), 0) as total_paise, max(created_at) as last_sale_at')
                ->get()
                ->keyBy('customer_id')
            : collect();

        // DB-38: Exclude invoiced orders (whereNull('sale_id')) so invoiced online orders are not double-counted with sales.
        $ordersStats = ! empty($phones)
            ? DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->whereIn('customer_phone', $phones)
                ->whereNull('sale_id')
                ->whereNotIn('status', ['cancelled', 'rejected'])
                ->groupBy('customer_phone')
                ->selectRaw('customer_phone, count(id) as orders_count, coalesce(sum(total_paise), 0) as total_paise, max(created_at) as last_order_at')
                ->get()
                ->keyBy('customer_phone')
            : collect();

        $enriched = $rows->map(function ($c) use ($salesStats, $ordersStats) {
            $s = $salesStats->get($c->id);
            $o = $ordersStats->get($c->phone_e164);

            $billsCount = (int) ($s?->bills_count ?? 0);
            $onlineCount = (int) ($o?->orders_count ?? 0);
            $totalSpend = (int) ($s?->total_paise ?? 0) + (int) ($o?->total_paise ?? 0);
            $totalOrders = $billsCount + $onlineCount;

            $channels = [];
            if ($billsCount > 0) {
                $channels[] = 'pos';
            }
            if ($onlineCount > 0) {
                $channels[] = 'online';
            }
            if (empty($channels)) {
                $channels[] = 'pos';
            } // default enrolled via store

            $lastDate = $s?->last_sale_at ?? $o?->last_order_at ?? $c->created_at;

            return [
                'id' => $c->id,
                'name' => $c->name,
                'phone_e164' => $c->phone_e164,
                'email' => $c->email,
                'gstin' => $c->gstin,
                'loyalty_points' => (int) $c->loyalty_points,
                'orders_count' => $totalOrders,
                'total_spend_paise' => $totalSpend,
                'channels' => $channels,
                'last_order_at' => $lastDate,
                'created_at' => $c->created_at,
            ];
        });

        if ($source === 'pos') {
            $enriched = $enriched->filter(fn ($c) => in_array('pos', $c['channels']));
        } elseif ($source === 'online') {
            $enriched = $enriched->filter(fn ($c) => in_array('online', $c['channels']));
        }

        $lastPage = max(1, (int) ceil($total / $perPage));
        $meta = $isPaginated
            ? [
                'current_page' => $page,
                'per_page' => $perPage,
                'total' => $total,
                'last_page' => $lastPage,
                'pagination' => [
                    'page' => $page,
                    'per_page' => $perPage,
                    'total' => $total,
                    'last_page' => $lastPage,
                    'next_cursor' => null,
                ],
            ]
            : ['total' => $total];

        return ApiResponse::ok($enriched->values(), 200, $meta);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'phone' => ['required', 'string', 'max:20'],
            'email' => ['nullable', 'email', 'max:160'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'portal_password' => ['nullable', 'string', 'min:6', 'max:120'],
        ]);
        $tenantId = $this->resolveTenantId($request);
        $phone = preg_replace('/\D+/', '', $data['phone']) ?? '';
        $existing = DB::table('customers')->where('tenant_id', $tenantId)->where('phone_e164', $phone)->whereNull('deleted_at')->first();
        if ($existing) {
            return ApiResponse::ok([
                'id' => $existing->id,
                'name' => $existing->name,
                'phone_e164' => $existing->phone_e164,
                'email' => $existing->email,
                'gstin' => $existing->gstin,
                'loyalty_points' => (int) $existing->loyalty_points,
            ]);
        }

        $id = (string) Str::uuid7();

        $insert = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $data['name'],
            'phone_e164' => $phone,
            'email' => $data['email'] ?? null,
            'gstin' => $data['gstin'] ?? null,
            'loyalty_points' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (! empty($data['portal_password']) && Schema::hasColumn('customers', 'portal_password_hash')) {
            $insert['portal_password_hash'] = Hash::make((string) $data['portal_password']);
        }

        $welcomeBonus = DB::transaction(function () use ($insert, $tenantId, $id): int {
            DB::table('customers')->insert($insert);

            return app(LoyaltyProgramService::class)
                ->creditWelcomeBonus($tenantId, $id);
        });

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'customers',
            action: 'customer.created',
            entityType: 'customer',
            entityId: $id,
            entityLabel: (string) $data['name'],
            after: [
                'name' => $data['name'],
                'phone_e164' => $phone,
                'email' => $data['email'] ?? null,
                'gstin' => $data['gstin'] ?? null,
                'loyalty_points' => $welcomeBonus,
                'has_portal_password' => ! empty($data['portal_password']),
            ],
            request: $request,
        );

        return ApiResponse::ok([
            'id' => $id,
            'name' => $data['name'],
            'phone_e164' => $phone,
            'email' => $data['email'] ?? null,
            'gstin' => $data['gstin'] ?? null,
            'loyalty_points' => $welcomeBonus,
        ], 201);
    }

    public function update(Request $request, string $customer): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $row = DB::table('customers')->where('id', $customer)->where('tenant_id', $tenantId)->whereNull('deleted_at')->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'phone' => ['required', 'string', 'max:20'],
            'email' => ['nullable', 'email', 'max:160'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'portal_password' => ['nullable', 'string', 'min:6', 'max:120'],
        ]);

        $phone = preg_replace('/\D+/', '', $data['phone']) ?? '';

        if ($phone !== '') {
            $last10 = strlen($phone) >= 10 ? substr($phone, -10) : $phone;
            $phoneConflict = DB::table('customers')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where('id', '!=', $customer)
                ->where(function ($q) use ($phone, $last10): void {
                    $q->where('phone_e164', $phone);
                    if (strlen($last10) === 10) {
                        $q->orWhere('phone_e164', $last10)
                            ->orWhere('phone_e164', '+91'.$last10)
                            ->orWhere('phone_e164', '91'.$last10);
                    }
                })
                ->exists();
            if ($phoneConflict) {
                return ApiResponse::error('conflict.duplicate', 'Another customer already uses this mobile number.', 422);
            }
        }

        $updates = [
            'name' => $data['name'],
            'phone_e164' => $phone,
            'email' => $data['email'] ?? null,
            'gstin' => $data['gstin'] ?? null,
            'updated_at' => now(),
        ];
        if (! empty($data['portal_password']) && Schema::hasColumn('customers', 'portal_password_hash')) {
            $updates['portal_password_hash'] = Hash::make((string) $data['portal_password']);
        }

        $beforeSnapshot = [
            'name' => $row->name,
            'phone_e164' => $row->phone_e164,
            'email' => $row->email,
            'gstin' => $row->gstin,
        ];

        try {
            DB::table('customers')->where('id', $customer)->update($updates);
        } catch (QueryException) {
            return ApiResponse::error('conflict.duplicate', 'Another customer already uses this mobile number.', 422);
        }

        $updated = DB::table('customers')->where('id', $customer)->first();
        if ($updated) {
            unset($updated->portal_password_hash, $updated->khata_balance_paise, $updated->credit_limit_paise);
        }

        $afterSnapshot = [
            'name' => $updated?->name ?? $data['name'],
            'phone_e164' => $updated?->phone_e164 ?? $phone,
            'email' => $updated?->email ?? ($data['email'] ?? null),
            'gstin' => $updated?->gstin ?? ($data['gstin'] ?? null),
        ];
        $diff = SettingsDiffHelper::diff($beforeSnapshot, $afterSnapshot);
        $portalPasswordChanged = ! empty($data['portal_password']);

        if ($diff['changes'] !== [] || $portalPasswordChanged) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'customers',
                action: 'customer.updated',
                entityType: 'customer',
                entityId: $customer,
                entityLabel: (string) ($updated?->name ?? $data['name']),
                before: $diff['before'],
                after: $diff['after'],
                metadata: [
                    'changed_fields' => array_column($diff['changes'], 'field'),
                    'portal_password_updated' => $portalPasswordChanged,
                ],
                request: $request,
            );
        }

        return ApiResponse::ok($updated);
    }

    public function destroy(Request $request, string $customer): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $row = DB::table('customers')->where('id', $customer)->where('tenant_id', $tenantId)->whereNull('deleted_at')->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
        }

        // DB-42: Block customer deletion with 409 if open orders exist.
        $hasOpenOrders = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['delivered', 'picked_up', 'cancelled', 'rejected', 'completed'])
            ->where(function ($q) use ($customer, $row): void {
                if (Schema::hasColumn('orders', 'customer_id')) {
                    $q->where('customer_id', $customer);
                    if (! empty($row->phone_e164)) {
                        $q->orWhere('customer_phone', $row->phone_e164);
                    }
                } elseif (! empty($row->phone_e164)) {
                    $q->where('customer_phone', $row->phone_e164);
                } else {
                    $q->whereRaw('1 = 0');
                }
            })
            ->exists();
        if ($hasOpenOrders) {
            return ApiResponse::error('conflict.in_use', 'Cannot delete customer with active open orders.', 409);
        }

        DB::transaction(function () use ($customer, $tenantId): void {
            DB::table('customers')->where('id', $customer)->where('tenant_id', $tenantId)->update([
                'deleted_at' => now(),
                'updated_at' => now(),
            ]);
            if (Schema::hasTable('customer_sessions')) {
                DB::table('customer_sessions')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customer)
                    ->delete();
            }
        });

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'customers',
            action: 'customer.deleted',
            entityType: 'customer',
            entityId: $customer,
            entityLabel: (string) $row->name,
            severity: 'warning',
            before: [
                'name' => $row->name,
                'phone_e164' => $row->phone_e164,
                'email' => $row->email,
                'gstin' => $row->gstin,
            ],
            request: $request,
        );

        return ApiResponse::ok(['success' => true]);
    }

    public function export(Request $request): Response
    {
        $rows = DB::table('customers')
            ->where('tenant_id', $this->resolveTenantId($request))
            ->whereNull('deleted_at')
            ->orderBy('name')
            ->get(['name', 'phone_e164', 'loyalty_points']);

        $stream = fopen('php://temp', 'r+');
        fputcsv($stream, ['name', 'phone', 'loyalty_points']);
        foreach ($rows as $row) {
            fputcsv($stream, [
                SpreadsheetSanitizer::cell($row->name),
                SpreadsheetSanitizer::cell($row->phone_e164),
                (int) $row->loyalty_points,
            ]);
        }
        rewind($stream);
        $csv = (string) stream_get_contents($stream);
        fclose($stream);

        return response($csv, 200, ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    public function import(Request $request): JsonResponse
    {
        $data = $request->validate([
            'csv' => ['required', 'string', 'max:20000'],
        ]);
        $lines = preg_split('/\r\n|\n|\r/', trim($data['csv'])) ?: [];
        $lines = array_values(array_filter($lines, fn ($line) => trim($line) !== ''));
        if ($lines === []) {
            return ApiResponse::error('validation.failed', 'The list is empty.', 422);
        }
        if (count($lines) > 201) {
            return ApiResponse::error('validation.failed', 'Import at most 200 customers at a time.', 422);
        }
        $start = 0;
        $header = strtolower(str_replace(' ', '', $lines[0]));
        if (str_contains($header, 'name') && str_contains($header, 'phone')) {
            $start = 1;
        }
        $tenantId = $this->resolveTenantId($request);
        $created = 0;
        $skipped = 0;
        $invalid = 0;
        $report = [];
        $seen = [];
        for ($index = $start; $index < count($lines); $index++) {
            $parts = str_getcsv($lines[$index]);
            $name = trim((string) ($parts[0] ?? ''));
            $rawPhone = trim((string) ($parts[1] ?? ''));
            $digits = preg_replace('/\D+/', '', $rawPhone) ?? '';
            $lineNo = $index + 1;
            if ($name === '' || strlen($digits) < 10 || strlen($digits) > 15) {
                $invalid++;
                $report[] = ['line' => $lineNo, 'status' => 'invalid', 'phone' => $digits, 'message' => 'Name and a 10-digit mobile are required.'];

                continue;
            }
            // FLOW-39: Normalize imported phones via PhoneNumber::normalizeE164() so E.164 format is preserved consistently.
            $phoneE164 = PhoneNumber::normalizeE164($rawPhone);
            $last10 = substr($digits, -10);
            $existsInDb = DB::table('customers')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($q) use ($phoneE164, $digits, $last10): void {
                    $q->where('phone_e164', $phoneE164)
                        ->orWhere('phone_e164', $digits);
                    if (strlen($last10) === 10) {
                        $q->orWhere('phone_e164', $last10);
                    }
                })
                ->exists();
            if (isset($seen[$phoneE164]) || $existsInDb) {
                $skipped++;
                $seen[$phoneE164] = true;
                $report[] = ['line' => $lineNo, 'status' => 'skipped', 'phone' => $phoneE164, 'message' => 'That mobile is already a customer.'];

                continue;
            }
            $seen[$phoneE164] = true;
            DB::table('customers')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'name' => $name,
                'phone_e164' => $phoneE164,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $created++;
            $report[] = ['line' => $lineNo, 'status' => 'created', 'phone' => $phoneE164, 'message' => null];
        }

        return ApiResponse::ok([
            'created' => $created,
            'skipped' => $skipped,
            'invalid' => $invalid,
            'rows' => $report,
        ]);
    }

    public function sales(Request $request, string $customer): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $owns = DB::table('customers')->where('id', $customer)->where('tenant_id', $tenantId)->exists();
        if (! $owns) {
            return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
        }
        $sales = DB::table('sales')->where('tenant_id', $tenantId)->where('customer_id', $customer)->orderByDesc('created_at')->get(['id', 'number', 'total_paise', 'status', 'created_at']);

        return ApiResponse::ok($sales);
    }

    public function show(Request $request, string $customer): JsonResponse
    {
        $row = $this->customer($request, $customer);
        if ($row instanceof JsonResponse) {
            return $row;
        }
        $addresses = DB::table('customer_addresses')->where('customer_id', $row->id)->orderBy('created_at')->get(['id', 'line1', 'city', 'pincode']);
        $loyalty = DB::table('loyalty_entries')->where('customer_id', $row->id)->orderByDesc('created_at')->limit(20)->get(['id', 'direction', 'points', 'created_at']);

        return ApiResponse::ok([
            'id' => $row->id,
            'name' => $row->name,
            'phone_e164' => $row->phone_e164,
            'email' => $row->email ?? null,
            'gstin' => $row->gstin ?? null,
            'loyalty_points' => (int) $row->loyalty_points,
            'loyalty_enrolled_at' => $row->loyalty_enrolled_at ?? null,
            'loyalty_tier' => null,
            'loyalty_tier_name' => null,
            'addresses' => $addresses,
            'loyalty' => $loyalty,
            'feedback' => DB::table('customer_feedback')->where('customer_id', $row->id)->orderByDesc('created_at')->limit(10)->get(['id', 'rating', 'comment', 'created_at']),
        ]);
    }

    public function address(Request $request, string $customer): JsonResponse
    {
        $row = $this->customer($request, $customer);
        if ($row instanceof JsonResponse) {
            return $row;
        }
        $data = $request->validate([
            'line1' => ['required', 'string', 'max:180'],
            'city' => ['nullable', 'string', 'max:80'],
            'pincode' => ['nullable', 'string', 'max:12'],
        ]);
        $id = (string) Str::uuid7();
        DB::table('customer_addresses')->insert([
            'id' => $id,
            'tenant_id' => $row->tenant_id,
            'customer_id' => $row->id,
            'line1' => $data['line1'],
            'city' => $data['city'] ?? null,
            'pincode' => $data['pincode'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id], 201);
    }

    public function feedback(Request $request, string $customer): JsonResponse
    {
        $row = $this->customer($request, $customer);
        if ($row instanceof JsonResponse) {
            return $row;
        }
        $data = $request->validate([
            'rating' => ['required', 'integer', 'between:1,5'],
            'comment' => ['nullable', 'string', 'max:240'],
        ]);
        $id = (string) Str::uuid7();
        DB::table('customer_feedback')->insert([
            'id' => $id,
            'tenant_id' => $row->tenant_id,
            'customer_id' => $row->id,
            'rating' => $data['rating'],
            'comment' => $data['comment'] ?? null,
            'created_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id], 201);
    }

    public function segments(Request $request): JsonResponse
    {
        $rows = DB::table('customer_segments')
            ->where('tenant_id', $this->resolveTenantId($request))
            ->orderBy('name')
            ->get(['id', 'name']);

        return ApiResponse::ok($rows);
    }

    public function storeSegment(Request $request): JsonResponse
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
        ]);
        $tenantId = $this->resolveTenantId($request);
        if (DB::table('customer_segments')->where('tenant_id', $tenantId)->where('name', $data['name'])->exists()) {
            return ApiResponse::error('validation.failed', 'That segment already exists.', 422);
        }
        $id = (string) Str::uuid7();
        DB::table('customer_segments')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $data['name'],
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['id' => $id, 'name' => $data['name']], 201);
    }

    public function showSegment(Request $request, string $segment): JsonResponse
    {
        $row = DB::table('customer_segments')->where('id', $segment)->where('tenant_id', $this->resolveTenantId($request))->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Segment not found.', 404);
        }
        $members = DB::table('customer_segment_members')
            ->join('customers', 'customers.id', '=', 'customer_segment_members.customer_id')
            ->where('customer_segment_members.segment_id', $row->id)
            ->orderBy('customers.name')
            ->get(['customers.id', 'customers.name', 'customers.phone_e164']);

        return ApiResponse::ok(['id' => $row->id, 'name' => $row->name, 'customers' => $members]);
    }

    public function attachSegment(Request $request, string $segment): JsonResponse
    {
        $row = DB::table('customer_segments')->where('id', $segment)->where('tenant_id', $this->resolveTenantId($request))->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Segment not found.', 404);
        }
        $data = $request->validate([
            'customer_id' => ['required', 'uuid'],
        ]);
        $customer = $this->customer($request, $data['customer_id']);
        if ($customer instanceof JsonResponse) {
            return $customer;
        }
        $exists = DB::table('customer_segment_members')->where('segment_id', $row->id)->where('customer_id', $customer->id)->exists();
        if (! $exists) {
            DB::table('customer_segment_members')->insert([
                'segment_id' => $row->id,
                'customer_id' => $customer->id,
                'created_at' => now(),
            ]);
        }

        return ApiResponse::ok(['segment_id' => $row->id, 'customer_id' => $customer->id]);
    }

    private function customer(Request $request, string $customer): \stdClass|JsonResponse
    {
        $row = DB::table('customers')
            ->where('id', $customer)
            ->where('tenant_id', $this->resolveTenantId($request))
            ->whereNull('deleted_at')
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Customer not found.', 404);
        }

        return $row;
    }
}
