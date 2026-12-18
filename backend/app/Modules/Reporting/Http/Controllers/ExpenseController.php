<?php

namespace App\Modules\Reporting\Http\Controllers;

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
        DB::table('expense_categories')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'code' => isset($data['code']) ? strtoupper(trim($data['code'])) : null,
            'is_active' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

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

        $catExists = DB::table('expense_categories')
            ->where('id', $data['expense_category_id'])
            ->where('tenant_id', $tenantId)
            ->exists();
        if (! $catExists) {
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

        return ApiResponse::ok(DB::table('expenses')->where('id', $id)->first(), 201);
    }

    public function destroy(Request $request, string $expense): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        $deleted = DB::table('expenses')
            ->where('id', $expense)
            ->where('tenant_id', $tenantId)
            ->delete();

        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Expense not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }
}
