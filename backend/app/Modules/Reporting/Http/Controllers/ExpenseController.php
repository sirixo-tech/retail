<?php

namespace App\Modules\Reporting\Http\Controllers;

use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class ExpenseController
{
    private const DEFAULT_CATEGORIES = [
        ['name' => 'Salaries & Wages', 'code' => 'SAL'],
        ['name' => 'Rent & Lease', 'code' => 'RENT'],
        ['name' => 'Utilities & Electricity', 'code' => 'UTIL'],
        ['name' => 'Marketing & Promotions', 'code' => 'MKT'],
        ['name' => 'Repairs & Maintenance', 'code' => 'REP'],
        ['name' => 'Transport & Delivery', 'code' => 'TRN'],
        ['name' => 'Office & Packaging Supplies', 'code' => 'OFF'],
    ];

    public function categories(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }

        $count = DB::table('expense_categories')->where('tenant_id', $tenantId)->count();
        if ($count === 0) {
            foreach (self::DEFAULT_CATEGORIES as $cat) {
                DB::table('expense_categories')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'name' => $cat['name'],
                    'code' => $cat['code'],
                    'is_active' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        }

        $rows = DB::table('expense_categories')
            ->where('tenant_id', $tenantId)
            ->orderBy('name')
            ->get();

        return ApiResponse::ok($rows);
    }

    public function storeCategory(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['nullable', 'string', 'max:40'],
        ]);

        $id = (string) Str::uuid7();
        $name = trim($data['name']);
        $code = isset($data['code']) ? strtoupper(trim($data['code'])) : null;
        DB::table('expense_categories')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => $name,
            'code' => $code,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'expenses',
            action: 'expense_category.created',
            entityType: 'expense_category',
            entityId: $id,
            entityLabel: $name,
            after: ['name' => $name, 'code' => $code, 'is_active' => true],
            request: $request,
        );

        return ApiResponse::ok(DB::table('expense_categories')->where('id', $id)->first(), 201);
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $q = DB::table('expenses')
            ->leftJoin('expense_categories', 'expense_categories.id', '=', 'expenses.expense_category_id')
            ->leftJoin('stores', 'stores.id', '=', 'expenses.store_id')
            ->leftJoin('users', 'users.id', '=', 'expenses.recorded_by')
            ->where('expenses.tenant_id', $tenantId)
            ->orderByDesc('expenses.expense_date')
            ->orderByDesc('expenses.created_at');

        if ($request->filled('from')) {
            $q->where('expenses.expense_date', '>=', $request->query('from'));
        }
        if ($request->filled('to')) {
            $q->where('expenses.expense_date', '<=', $request->query('to'));
        }
        if ($request->filled('store_id') && strtoupper((string) $request->query('store_id')) !== 'ALL') {
            $q->where('expenses.store_id', $request->query('store_id'));
        }

        $rows = $q->limit(250)->get([
            'expenses.id',
            'expenses.expense_category_id',
            'expense_categories.name as category_name',
            'expenses.store_id',
            'stores.name as store_name',
            'expenses.amount_paise',
            'expenses.payment_mode',
            'expenses.reference',
            'expenses.notes',
            'expenses.expense_date',
            'users.name as recorded_by_name',
            'expenses.created_at',
        ]);

        return ApiResponse::ok($rows);
    }

    public function store(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $data = $request->validate([
            'expense_category_id' => ['required', 'uuid'],
            'store_id' => ['nullable', 'uuid'],
            'amount_paise' => ['required', 'integer', 'min:1'],
            'payment_mode' => ['required', 'string', Rule::in(['cash', 'upi', 'bank_transfer', 'card', 'cheque'])],
            'reference' => ['nullable', 'string', 'max:120'],
            'notes' => ['nullable', 'string', 'max:500'],
            'expense_date' => ['required', 'date'],
        ]);

        $categoryRow = DB::table('expense_categories')
            ->where('id', $data['expense_category_id'])
            ->where('tenant_id', $tenantId)
            ->first(['id', 'name']);
        if (! $categoryRow) {
            return ApiResponse::error('validation.failed', 'Invalid expense category.', 422);
        }

        $id = (string) Str::uuid7();
        DB::table('expenses')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => $data['store_id'] ?? null,
            'expense_category_id' => $data['expense_category_id'],
            'amount_paise' => (int) $data['amount_paise'],
            'payment_mode' => $data['payment_mode'],
            'reference' => $data['reference'] ?? null,
            'notes' => $data['notes'] ?? null,
            'expense_date' => $data['expense_date'],
            'recorded_by' => $request->user()?->id,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'expenses',
            action: 'expense.created',
            entityType: 'expense',
            entityId: $id,
            entityLabel: (string) ($categoryRow->name ?? 'Expense'),
            after: [
                'category_name' => $categoryRow->name ?? null,
                'expense_category_id' => $data['expense_category_id'],
                'store_id' => $data['store_id'] ?? null,
                'amount_paise' => (int) $data['amount_paise'],
                'payment_mode' => $data['payment_mode'],
                'reference' => $data['reference'] ?? null,
                'notes' => $data['notes'] ?? null,
                'expense_date' => $data['expense_date'],
            ],
            storeId: $data['store_id'] ?? null,
            request: $request,
        );

        return ApiResponse::ok(DB::table('expenses')->where('id', $id)->first(), 201);
    }

    public function destroy(Request $request, string $expense): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $existing = DB::table('expenses')
            ->where('id', $expense)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $existing) {
            return ApiResponse::error('resource.not_found', 'Expense not found.', 404);
        }

        DB::table('expenses')
            ->where('id', $expense)
            ->where('tenant_id', $tenantId)
            ->delete();

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'expenses',
            action: 'expense.deleted',
            entityType: 'expense',
            entityId: $expense,
            entityLabel: (string) ($existing->reference ?: $existing->expense_date ?: 'Expense'),
            severity: 'warning',
            before: [
                'expense_category_id' => $existing->expense_category_id,
                'store_id' => $existing->store_id,
                'amount_paise' => (int) $existing->amount_paise,
                'payment_mode' => $existing->payment_mode,
                'reference' => $existing->reference,
                'notes' => $existing->notes,
                'expense_date' => $existing->expense_date,
            ],
            storeId: $existing->store_id ? (string) $existing->store_id : null,
            request: $request,
        );

        return ApiResponse::ok(['deleted' => true]);
    }
}
