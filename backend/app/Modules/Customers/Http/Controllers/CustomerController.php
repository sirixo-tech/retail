<?php

namespace App\Modules\Customers\Http\Controllers;

use App\Modules\Customers\Support\KhataLedger;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Plans\Support\Entitlement;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\PhoneNumber;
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

    /**
     * Resolve effective store_id & decoded settings for Khata/shift attribution across
     * session, X-Store-Id header, token attribute, explicit input, or primary retail store fallback.
     *
     * @return array{0: ?string, 1: array<string, mixed>}
     */
    private function resolveStoreContext(Request $request, string $tenantId, ?string $explicitStoreId = null): array
    {
        $candidates = [
            $explicitStoreId,
            $request->header('X-Store-Id'),
            $request->attributes->get('token_store_id'),
            $request->hasSession() ? $request->session()->get('active_store_id') : null,
            $request->query('store_id'),
        ];

        $storeRow = null;
        foreach ($candidates as $cand) {
            $id = is_string($cand) ? trim($cand) : '';
            if ($id !== '' && Str::isUuid($id)) {
                $found = DB::table('stores')
                    ->where('id', $id)
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->first(['id', 'settings']);
                if ($found) {
                    $storeRow = $found;
                    break;
                }
            }
        }

        if (! $storeRow) {
            $storeRow = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->orderByRaw("CASE WHEN location_role = 'store' THEN 0 ELSE 1 END")
                ->orderByDesc('is_default')
                ->orderBy('created_at')
                ->first(['id', 'settings']);
        }

        if (! $storeRow) {
            return [null, []];
        }

        $decoded = is_string($storeRow->settings ?? null)
            ? json_decode($storeRow->settings, true)
            : (is_array($storeRow->settings ?? null) ? $storeRow->settings : []);

        return [(string) $storeRow->id, is_array($decoded) ? $decoded : []];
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
            ->get(['id', 'tenant_id', 'name', 'phone_e164', 'email', 'gstin', 'khata_balance_paise', 'credit_limit_paise', 'loyalty_points', 'created_at']);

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
                'khata_balance_paise' => (int) $c->khata_balance_paise,
                'credit_limit_paise' => isset($c->credit_limit_paise) && $c->credit_limit_paise !== null ? (int) $c->credit_limit_paise : null,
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
            'opening_khata_paise' => ['nullable', 'integer', 'min:0'],
            'credit_limit_paise' => ['nullable', 'integer', 'min:0'],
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
                'khata_balance_paise' => (int) $existing->khata_balance_paise,
                'credit_limit_paise' => isset($existing->credit_limit_paise) && $existing->credit_limit_paise !== null ? (int) $existing->credit_limit_paise : null,
                'loyalty_points' => (int) $existing->loyalty_points,
            ]);
        }

        $id = (string) Str::uuid7();
        $openingBalance = (int) ($data['opening_khata_paise'] ?? 0);

        $insert = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $data['name'],
            'phone_e164' => $phone,
            'email' => $data['email'] ?? null,
            'gstin' => $data['gstin'] ?? null,
            'khata_balance_paise' => 0,
            'credit_limit_paise' => $data['credit_limit_paise'] ?? null,
            'loyalty_points' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (! empty($data['portal_password']) && Schema::hasColumn('customers', 'portal_password_hash')) {
            $insert['portal_password_hash'] = Hash::make((string) $data['portal_password']);
        }

        // DB-22: Wrap customer creation, opening Khata posting, and welcome loyalty bonus atomically.
        $welcomeBonus = DB::transaction(function () use ($insert, $openingBalance, $tenantId, $id, $request): int {
            DB::table('customers')->insert($insert);

            if ($openingBalance > 0) {
                KhataLedger::post($tenantId, $id, 'charge', $openingBalance, [
                    'note' => 'Opening Khata Balance',
                    'payment_method' => 'khata',
                    'source' => 'console',
                    'store_id' => $request->hasSession() ? ($request->session()->get('active_store_id') ?: null) : ($request->attributes->get('token_store_id') ?: null),
                    'recorded_by' => $request->user()?->id ? (string) $request->user()->id : null,
                    'skip_limit' => true,
                ]);
            }

            return app(LoyaltyProgramService::class)
                ->creditWelcomeBonus($tenantId, $id);
        });

        return ApiResponse::ok([
            'id' => $id,
            'name' => $data['name'],
            'phone_e164' => $phone,
            'email' => $data['email'] ?? null,
            'gstin' => $data['gstin'] ?? null,
            'khata_balance_paise' => $openingBalance,
            'credit_limit_paise' => isset($data['credit_limit_paise']) ? (int) $data['credit_limit_paise'] : null,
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
            'credit_limit_paise' => ['nullable', 'integer', 'min:0'],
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
        if (array_key_exists('credit_limit_paise', $data)) {
            $updates['credit_limit_paise'] = $data['credit_limit_paise'] !== null ? (int) $data['credit_limit_paise'] : null;
        }
        if (! empty($data['portal_password']) && Schema::hasColumn('customers', 'portal_password_hash')) {
            $updates['portal_password_hash'] = Hash::make((string) $data['portal_password']);
        }

        try {
            DB::table('customers')->where('id', $customer)->update($updates);
        } catch (QueryException) {
            return ApiResponse::error('conflict.duplicate', 'Another customer already uses this mobile number.', 422);
        }

        $updated = DB::table('customers')->where('id', $customer)->first();
        if ($updated) {
            unset($updated->portal_password_hash);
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

        // DB-42: Block customer deletion with 409 if unpaid Khata, non-zero wallet balance, or open orders exist.
        if ((int) ($row->khata_balance_paise ?? 0) !== 0) {
            return ApiResponse::error('conflict.in_use', 'Cannot delete customer with an unpaid Khata balance. Settle Khata first.', 409);
        }

        if (Schema::hasTable('customer_wallets')) {
            $walletBalance = (int) DB::table('customer_wallets')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customer)
                ->sum('balance_paise');
            if ($walletBalance !== 0) {
                return ApiResponse::error('conflict.in_use', 'Cannot delete customer with a non-zero wallet balance.', 409);
            }
        }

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

        return ApiResponse::ok(['success' => true]);
    }

    public function export(Request $request): Response
    {
        $rows = DB::table('customers')
            ->where('tenant_id', $this->resolveTenantId($request))
            ->whereNull('deleted_at')
            ->orderBy('name')
            ->get(['name', 'phone_e164', 'khata_balance_paise', 'loyalty_points']);

        $stream = fopen('php://temp', 'r+');
        fputcsv($stream, ['name', 'phone', 'khata_balance_paise', 'loyalty_points']);
        foreach ($rows as $row) {
            fputcsv($stream, [
                SpreadsheetSanitizer::cell($row->name),
                SpreadsheetSanitizer::cell($row->phone_e164),
                (int) $row->khata_balance_paise,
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
        $entries = DB::table('khata_entries')
            ->where('customer_id', $row->id)
            ->orderByDesc('created_at')
            ->limit(25)
            ->get([
                'id',
                'direction',
                'amount_paise',
                'payment_method',
                'reference',
                'source',
                'sale_id',
                'balance_after_paise',
                'note',
                'created_at',
            ]);

        $earned = (int) DB::table('loyalty_entries')
            ->leftJoin('sales', 'sales.id', '=', 'loyalty_entries.sale_id')
            ->where('loyalty_entries.customer_id', $row->id)
            ->whereIn('loyalty_entries.direction', ['earn', 'bonus'])
            ->where(function ($query) {
                $query->whereNull('sales.id')->orWhere('sales.status', '!=', 'voided');
            })
            ->sum('loyalty_entries.points');
        $loyalty = DB::table('loyalty_entries')->where('customer_id', $row->id)->orderByDesc('created_at')->limit(20)->get(['id', 'direction', 'points', 'created_at']);

        [, $storeSettings] = $this->resolveStoreContext($request, (string) $row->tenant_id);

        $portalPayments = Schema::hasTable('customer_portal_payments')
            ? DB::table('customer_portal_payments')
                ->where('tenant_id', $row->tenant_id)
                ->where('customer_id', $row->id)
                ->orderByDesc('created_at')
                ->limit(50)
                ->get()
            : collect();

        return ApiResponse::ok([
            'id' => $row->id,
            'name' => $row->name,
            'phone_e164' => $row->phone_e164,
            'email' => $row->email ?? null,
            'gstin' => $row->gstin ?? null,
            'khata_balance_paise' => (int) $row->khata_balance_paise,
            'credit_limit_paise' => isset($row->credit_limit_paise) && $row->credit_limit_paise !== null ? (int) $row->credit_limit_paise : null,
            'effective_credit_limit_paise' => KhataLedger::effectiveLimitPaise($row, $storeSettings),
            'loyalty_points' => (int) $row->loyalty_points,
            'loyalty_enrolled_at' => $row->loyalty_enrolled_at ?? null,
            'loyalty_tier' => null,
            'loyalty_tier_name' => null,
            'addresses' => $addresses,
            'khata' => $entries,
            'portal_payments' => $portalPayments,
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

    public function khata(Request $request, string $customer): JsonResponse
    {
        $row = $this->customer($request, $customer);
        if ($row instanceof JsonResponse) {
            return $row;
        }
        if (! $this->entitlements->allows((string) $row->tenant_id, 'module.khata')) {
            return ApiResponse::error('entitlement.module_disabled', 'Khata is not on this plan.', 403);
        }
        $data = $request->validate([
            'direction' => ['required', 'in:charge,collect'],
            'amount_paise' => ['required', 'integer', 'min:1'],
            'payment_method' => ['nullable', 'in:khata,cash,upi,card,bank_transfer,adjustment'],
            'reference' => ['nullable', 'string', 'max:120'],
            'store_id' => ['nullable', 'uuid'],
            'shift_id' => ['nullable', 'uuid'],
            'note' => ['nullable', 'string', 'max:160'],
        ]);

        if ($data['direction'] === 'collect' && ($data['payment_method'] ?? null) === 'khata') {
            return ApiResponse::error('validation.failed', 'Khata collection must use a settlement payment method (cash, upi, card, bank_transfer, or adjustment).', 422);
        }

        [$storeId, $storeSettings] = $this->resolveStoreContext(
            $request,
            (string) $row->tenant_id,
            $data['store_id'] ?? null,
        );

        $paymentMethod = $data['payment_method'] ?? ($data['direction'] === 'charge' ? 'khata' : 'cash');
        $shiftId = $data['shift_id'] ?? null;
        if ($shiftId !== null) {
            // SEC-41: Validate shift_id strictly belongs to this tenant.
            $validShift = DB::table('shifts')
                ->where('id', $shiftId)
                ->where('tenant_id', $row->tenant_id)
                ->exists();
            if (! $validShift) {
                return ApiResponse::error('validation.failed', 'Selected shift does not belong to this tenant.', 422);
            }
        }
        if (! $shiftId && $storeId && $paymentMethod === 'cash' && $data['direction'] === 'collect') {
            $shiftId = DB::table('shifts')
                ->where('store_id', $storeId)
                ->where('tenant_id', $row->tenant_id)
                ->where('status', 'open')
                ->orderByDesc('opened_at')
                ->value('id');
        }

        try {
            $result = KhataLedger::post(
                (string) $row->tenant_id,
                (string) $row->id,
                $data['direction'],
                (int) $data['amount_paise'],
                [
                    'store_id' => $storeId,
                    'shift_id' => $shiftId,
                    'payment_method' => $paymentMethod,
                    'reference' => $data['reference'] ?? null,
                    'note' => $data['note'] ?? null,
                    'source' => 'console',
                    'recorded_by' => $request->user()?->id,
                    'store_settings' => $storeSettings,
                ]
            );
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'khata.exceeds_due') {
                return ApiResponse::error('validation.failed', 'A collection cannot be more than the amount due.', 422);
            }
            if ($e->getMessage() === 'khata.limit_exceeded') {
                return ApiResponse::error('khata.limit_exceeded', 'Charge exceeds customer Khata credit limit.', 422);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        AuditLog::write((string) $row->tenant_id, $request->user()?->id, 'khata.'.$data['direction'], $result['id']);

        return ApiResponse::ok($result);
    }

    public function approvePortalPayment(Request $request, string $customer, string $payment): JsonResponse
    {
        $row = $this->customer($request, $customer);
        if ($row instanceof JsonResponse) {
            return $row;
        }

        try {
            // SEC-15 / FLOW-39: Atomic DB::transaction + lockForUpdate() on customer_portal_payments prevents double-credit race.
            $result = DB::transaction(function () use ($request, $row, $payment): array {
                $portalPay = DB::table('customer_portal_payments')
                    ->where('id', $payment)
                    ->where('tenant_id', $row->tenant_id)
                    ->where('customer_id', $row->id)
                    ->lockForUpdate()
                    ->first();

                if (! $portalPay) {
                    return ['error' => 'not_found'];
                }
                if ($portalPay->status === 'verified') {
                    $freshBalance = (int) (DB::table('customers')->where('id', $row->id)->value('khata_balance_paise') ?? $row->khata_balance_paise);

                    return ['already_verified' => true, 'khata_balance_paise' => $freshBalance];
                }
                if ($portalPay->status === 'rejected') {
                    return ['error' => 'already_rejected'];
                }

                $posted = KhataLedger::post(
                    (string) $row->tenant_id,
                    (string) $row->id,
                    'collect',
                    (int) $portalPay->amount_paise,
                    [
                        'store_id' => $portalPay->store_id ?: ($request->hasSession() ? ($request->session()->get('active_store_id') ?: null) : null),
                        'payment_method' => $portalPay->payment_method ?: 'upi',
                        'reference' => $portalPay->reference ?: $portalPay->id,
                        'note' => 'Verified customer portal UTR'.($portalPay->reference ? ' ('.$portalPay->reference.')' : ''),
                        'source' => 'customer_portal',
                        'recorded_by' => $request->user()?->id,
                        'cap_to_balance' => true,
                    ]
                );

                DB::table('customer_portal_payments')->where('id', $portalPay->id)->update([
                    'status' => 'verified',
                    'khata_entry_id' => $posted['id'],
                    'verified_at' => now(),
                    'updated_at' => now(),
                ]);

                AuditLog::write((string) $row->tenant_id, $request->user()?->id, 'khata.portal_payment_approved', $portalPay->id);

                return [
                    'payment_id' => $portalPay->id,
                    'status' => 'verified',
                    'khata_balance_paise' => $posted['khata_balance_paise'],
                ];
            });
        } catch (\RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        if (($result['error'] ?? null) === 'not_found') {
            return ApiResponse::error('resource.not_found', 'Portal payment not found.', 404);
        }
        if (($result['error'] ?? null) === 'already_rejected') {
            return ApiResponse::error('conflict.already_rejected', 'Rejected payments cannot be approved.', 409);
        }

        return ApiResponse::ok($result);
    }

    public function rejectPortalPayment(Request $request, string $customer, string $payment): JsonResponse
    {
        $row = $this->customer($request, $customer);
        if ($row instanceof JsonResponse) {
            return $row;
        }

        $data = $request->validate([
            'note' => ['nullable', 'string', 'max:255'],
            'reason' => ['nullable', 'string', 'max:255'],
        ]);
        $noteText = trim((string) ($data['note'] ?? ($data['reason'] ?? '')));
        $note = $noteText !== '' ? $noteText : null;

        $result = DB::transaction(function () use ($request, $row, $payment, $note): array {
            $portalPay = DB::table('customer_portal_payments')
                ->where('id', $payment)
                ->where('tenant_id', $row->tenant_id)
                ->where('customer_id', $row->id)
                ->lockForUpdate()
                ->first();

            if (! $portalPay) {
                return ['error' => 'not_found'];
            }
            if ($portalPay->status === 'verified') {
                return ['error' => 'already_verified'];
            }
            if ($portalPay->status === 'rejected') {
                return [
                    'payment_id' => $portalPay->id,
                    'status' => 'rejected',
                    'note' => $portalPay->note ?? $note,
                    'already_rejected' => true,
                ];
            }

            $payload = is_string($portalPay->gateway_payload ?? null)
                ? (json_decode($portalPay->gateway_payload, true) ?: [])
                : (is_array($portalPay->gateway_payload ?? null) ? $portalPay->gateway_payload : []);
            $payload['rejection_note'] = $note;
            $payload['rejected_by'] = $request->user()?->id ? (string) $request->user()->id : null;
            $payload['rejected_at'] = now()->toIso8601String();

            $updates = [
                'status' => 'rejected',
                'gateway_payload' => json_encode($payload),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('customer_portal_payments', 'note')) {
                $updates['note'] = $note;
            }

            DB::table('customer_portal_payments')->where('id', $portalPay->id)->update($updates);

            AuditLog::write((string) $row->tenant_id, $request->user()?->id, 'khata.portal_payment_rejected', $portalPay->id, [
                'note' => $note,
            ]);

            return [
                'payment_id' => $portalPay->id,
                'status' => 'rejected',
                'note' => $note,
                'khata_balance_paise' => (int) $row->khata_balance_paise,
            ];
        });

        if (($result['error'] ?? null) === 'not_found') {
            return ApiResponse::error('resource.not_found', 'Portal payment not found.', 404);
        }
        if (($result['error'] ?? null) === 'already_verified') {
            return ApiResponse::error('conflict.already_verified', 'Verified payments cannot be rejected.', 409);
        }

        return ApiResponse::ok($result);
    }

    public function khataLedger(Request $request, string $customer): JsonResponse
    {
        $row = $this->customer($request, $customer);
        if ($row instanceof JsonResponse) {
            return $row;
        }

        [, $storeSettings] = $this->resolveStoreContext($request, (string) $row->tenant_id);

        $entries = DB::table('khata_entries as ke')
            ->leftJoin('sales as s', 's.id', '=', 'ke.sale_id')
            ->where('ke.customer_id', $row->id)
            ->orderByDesc('ke.created_at')
            ->limit(200)
            ->get([
                'ke.id',
                'ke.direction',
                'ke.amount_paise',
                'ke.payment_method',
                'ke.reference',
                'ke.source',
                'ke.sale_id',
                's.number as sale_number',
                'ke.store_id',
                'ke.balance_after_paise',
                'ke.note',
                'ke.created_at',
            ]);

        $portalPayments = Schema::hasTable('customer_portal_payments')
            ? DB::table('customer_portal_payments')
                ->where('tenant_id', $row->tenant_id)
                ->where('customer_id', $row->id)
                ->orderByDesc('created_at')
                ->limit(50)
                ->get()
            : collect();

        return ApiResponse::ok([
            'customer_id' => $row->id,
            'khata_balance_paise' => (int) $row->khata_balance_paise,
            'credit_limit_paise' => isset($row->credit_limit_paise) && $row->credit_limit_paise !== null ? (int) $row->credit_limit_paise : null,
            'effective_credit_limit_paise' => KhataLedger::effectiveLimitPaise($row, $storeSettings),
            'entries' => $entries,
            'portal_payments' => $portalPayments,
        ]);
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
