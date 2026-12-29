<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Modules\Catalog\Models\Product;
use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionCatalog;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Inventory\Actions\ReceivePurchase;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Inventory\Support\PurchaseLifecycleStateMachine;
use App\Modules\Notifications\Services\InAppNotificationService;
use App\Modules\Notifications\Services\TenantNotificationService;
use App\Modules\Realtime\Services\RealtimeBroker;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class PurchaseController
{
    public function __construct(private ReceivePurchase $purchases) {}

    public function suppliers(Request $request): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $term = trim((string) $request->query('q', ''));

        $query = DB::table('suppliers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->when($term !== '', function ($q) use ($term) {
                $q->where(function ($inner) use ($term) {
                    $inner->where('name', 'like', '%'.$term.'%')
                        ->orWhere('phone', 'like', '%'.$term.'%')
                        ->orWhere('email', 'like', '%'.$term.'%')
                        ->orWhere('gstin', 'like', '%'.$term.'%');
                });
            });

        $rows = $query->orderBy('name')->get();

        // Gather purchase orders aggregate by supplier
        $poStats = DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->groupBy('supplier_id')
            ->selectRaw('supplier_id, count(id) as purchases_count, coalesce(sum(total_paise), 0) as total_amount_paise, coalesce(sum(paid_paise), 0) as paid_paise, coalesce(sum(due_paise), 0) as due_paise')
            ->get()
            ->keyBy('supplier_id');

        $productCounts = DB::table('supplier_products')
            ->where('tenant_id', $tenantId)
            ->groupBy('supplier_id')
            ->selectRaw('supplier_id, count(id) as mapped_products_count')
            ->get()
            ->keyBy('supplier_id');

        $enriched = $rows->map(function ($s) use ($poStats, $productCounts) {
            unset($s->portal_password_hash, $s->portal_token);
            $stats = $poStats->get($s->id);
            $s->purchases_count = (int) ($stats?->purchases_count ?? 0);
            $s->total_amount_paise = (int) ($stats?->total_amount_paise ?? 0);
            $s->paid_paise = (int) ($stats?->paid_paise ?? 0);
            $s->due_paise = (int) ($stats?->due_paise ?? 0);
            $s->balance_paise = $s->due_paise;
            $s->mapped_products_count = (int) ($productCounts->get($s->id)?->mapped_products_count ?? 0);
            $s->supplier_type = $s->supplier_type ?? 'general';
            $s->onboarding_status = $s->onboarding_status ?? 'approved';
            $s->status = $s->status ?? 'active';
            $s->bank_configured = ! empty($s->bank_account_number) && ! empty($s->bank_ifsc);
            $s->payment_methods = ! empty($s->payment_methods_json) ? (json_decode((string) $s->payment_methods_json, true) ?: []) : [];
            $s->has_login = ! empty($s->user_id);

            return $s;
        });

        return ApiResponse::ok($enriched);
    }

    public function showSupplier(Request $request, string $supplier): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $row = DB::table('suppliers')->where('id', $supplier)->where('tenant_id', $tenantId)->whereNull('deleted_at')->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        if (! $row->portal_token) {
            $token = bin2hex(random_bytes(24));
            DB::table('suppliers')->where('id', $row->id)->update(['portal_token' => $token, 'updated_at' => now()]);
            $row->portal_token = $token;
        }
        unset($row->portal_password_hash);
        $row->payment_methods = ! empty($row->payment_methods_json) ? (json_decode((string) $row->payment_methods_json, true) ?: []) : [];
        $row->has_login = ! empty($row->user_id);

        $orders = DB::table('purchase_orders')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->where('purchase_orders.tenant_id', $tenantId)
            ->where('purchase_orders.supplier_id', $supplier)
            ->orderByDesc('purchase_orders.created_at')
            ->get(['purchase_orders.*', 'stores.name as store_name']);

        $poIds = $orders->pluck('id')->all();
        $grns = empty($poIds) ? collect() : DB::table('goods_receipts')
            ->leftJoin('stores', 'stores.id', '=', 'goods_receipts.store_id')
            ->where('goods_receipts.tenant_id', $tenantId)
            ->whereIn('goods_receipts.purchase_order_id', $poIds)
            ->orderByDesc('goods_receipts.created_at')
            ->limit(50)
            ->get(['goods_receipts.*', 'stores.name as store_name']);

        $payments = DB::table('supplier_payments')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier)
            ->orderByDesc('created_at')
            ->limit(50)
            ->get()
            ->map(function ($p) {
                $p->bank_snapshot = ! empty($p->bank_snapshot_json) ? json_decode((string) $p->bank_snapshot_json, true) : null;

                return $p;
            });

        $debitNotes = DB::table('purchase_returns')
            ->leftJoin('store_items', 'store_items.id', '=', 'purchase_returns.store_item_id')
            ->where('purchase_returns.tenant_id', $tenantId)
            ->where('purchase_returns.supplier_id', $supplier)
            ->orderByDesc('purchase_returns.created_at')
            ->limit(50)
            ->get(['purchase_returns.*', 'store_items.sku', 'store_items.name_override as item_name']);

        $ledger = DB::table('supplier_ledger_entries')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier)
            ->orderByDesc('created_at')
            ->limit(50)
            ->get();

        $products = DB::table('supplier_products')
            ->join('store_items', 'store_items.id', '=', 'supplier_products.store_item_id')
            ->where('supplier_products.tenant_id', $tenantId)
            ->where('supplier_products.supplier_id', $supplier)
            ->orderBy('store_items.name_override')
            ->get([
                'supplier_products.*',
                'store_items.sku',
                'store_items.name_override as item_name',
                'store_items.store_id',
            ]);

        $ledgerCredit = (int) DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId)->where('supplier_id', $supplier)->where('direction', 'credit')->sum('amount_paise');
        $ledgerDebit = (int) DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId)->where('supplier_id', $supplier)->where('direction', 'debit')->sum('amount_paise');
        $poDue = (int) $orders->sum('due_paise');
        $payableDue = max(max(0, $ledgerCredit - $ledgerDebit), $poDue);

        // R2-M08: Compute lifetime aggregates via real SQL SUM/COUNT (never from the limit(50) display slices)
        $lifetimeGrnsCount = (int) DB::table('goods_receipts as gr')
            ->join('purchase_orders as po', 'po.id', '=', 'gr.purchase_order_id')
            ->where('gr.tenant_id', $tenantId)
            ->where('po.tenant_id', $tenantId)
            ->where('po.supplier_id', $supplier)
            ->count();

        $returnsAgg = DB::table('purchase_returns')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier)
            ->selectRaw('COUNT(*) as returns_count, COALESCE(SUM(amount_paise), 0) as debit_notes_paise')
            ->first();

        $lifetimePaidPaise = (int) DB::table('supplier_payments')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier)
            ->sum('amount_paise');

        $summary = [
            'pos_count' => $orders->count(),
            'grns_count' => $lifetimeGrnsCount,
            'mapped_products_count' => $products->count(),
            'returns_count' => (int) ($returnsAgg->returns_count ?? 0),
            'total_ordered_paise' => (int) $orders->sum('total_paise'),
            'good_received_paise' => (int) $orders->sum('good_received_paise'),
            'debit_notes_paise' => (int) ($returnsAgg->debit_notes_paise ?? 0),
            'paid_paise' => $lifetimePaidPaise,
            'payable_due_paise' => $payableDue,
            'bank_configured' => ! empty($row->bank_account_number) && ! empty($row->bank_ifsc),
        ];

        return ApiResponse::ok([
            'supplier' => $row,
            'summary' => $summary,
            'purchase_orders' => $orders,
            'goods_receipts' => $grns,
            'payments' => $payments,
            'debit_notes' => $debitNotes,
            'ledger' => $ledger,
            'products' => $products,
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function validateSupplierPayload(Request $request): array
    {
        return $request->validate([
            'name' => ['required', 'string', 'max:160'],
            'legal_name' => ['nullable', 'string', 'max:200'],
            'trade_name' => ['nullable', 'string', 'max:160'],
            'supplier_code' => ['nullable', 'string', 'max:40'],
            'category' => ['nullable', 'string', 'max:100'],
            'status' => ['nullable', 'string', 'in:active,inactive,suspended,blacklisted'],
            'supplier_type' => ['nullable', 'string', 'in:manufacturer,distributor,wholesaler,local_farmer,brand_direct,general'],
            'onboarding_status' => ['nullable', 'string', 'in:pending,approved,suspended'],
            'tax_registration_type' => ['nullable', 'string', 'in:regular,composition,unregistered,sez,overseas'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'pan' => ['nullable', 'string', 'max:20'],
            'msme_number' => ['nullable', 'string', 'max:40'],
            'fssai_number' => ['nullable', 'string', 'max:40'],
            'website' => ['nullable', 'string', 'max:255'],
            'kyc_document_ref' => ['nullable', 'string', 'max:160'],
            'contact_name' => ['nullable', 'string', 'max:140'],
            'contact_designation' => ['nullable', 'string', 'max:100'],
            'phone' => ['nullable', 'string', 'max:25'],
            'alternate_phone' => ['nullable', 'string', 'max:25'],
            'whatsapp_number' => ['nullable', 'string', 'max:25'],
            'email' => ['nullable', 'email', 'max:160'],
            'accounts_email' => ['nullable', 'email', 'max:160'],
            'address' => ['nullable', 'string', 'max:500'],
            'address_line1' => ['nullable', 'string', 'max:255'],
            'address_line2' => ['nullable', 'string', 'max:255'],
            'city' => ['nullable', 'string', 'max:100'],
            'state' => ['nullable', 'string', 'max:100'],
            'postal_code' => ['nullable', 'string', 'max:20'],
            'country' => ['nullable', 'string', 'max:80'],
            'dispatch_address' => ['nullable', 'string', 'max:500'],
            'payment_terms' => ['nullable', 'string', 'max:80'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'min_order_paise' => ['nullable', 'integer', 'min:0'],
            'moq_note' => ['nullable', 'string', 'max:120'],
            'currency' => ['nullable', 'string', 'max:10'],
            'preferred_notify_channel' => ['nullable', 'string', 'in:email,whatsapp,both,portal_only'],
            'bank_account_holder' => ['nullable', 'string', 'max:180'],
            'bank_name' => ['nullable', 'string', 'max:140'],
            'bank_branch' => ['nullable', 'string', 'max:140'],
            'bank_account_number' => ['nullable', 'string', 'max:60'],
            'bank_ifsc' => ['nullable', 'string', 'max:20'],
            'bank_account_type' => ['nullable', 'string', 'in:current,savings,od_cc'],
            'upi_id' => ['nullable', 'string', 'max:120'],
            'swift_code' => ['nullable', 'string', 'max:20'],
            'payment_methods' => ['nullable', 'array'],
            'payment_methods.*' => ['string', 'in:bank_transfer,upi,cheque,cash'],
            'create_portal_login' => ['nullable', 'boolean'],
            'login_email' => ['nullable', 'email', 'max:160'],
            'login_password' => ['nullable', 'string', 'min:6', 'max:120'],
            'login_password_confirmation' => ['nullable', 'string', 'max:120'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function buildSupplierColumns(array $data, ?object $existing = null): array
    {
        $composedAddress = trim((string) ($data['address'] ?? ''));
        if ($composedAddress === '') {
            $parts = array_filter([
                trim((string) ($data['address_line1'] ?? '')),
                trim((string) ($data['address_line2'] ?? '')),
                trim((string) ($data['city'] ?? '')),
                trim((string) ($data['state'] ?? '')),
                trim((string) ($data['postal_code'] ?? '')),
                trim((string) ($data['country'] ?? '')),
            ]);
            $composedAddress = implode(', ', $parts);
        }

        $moqNoteVal = array_key_exists('moq_note', $data)
            ? $data['moq_note']
            : (array_key_exists('notes', $data) ? $data['notes'] : ($existing->moq_note ?? null));

        $row = [
            'name' => $data['name'],
            'phone' => array_key_exists('phone', $data) ? $data['phone'] : ($existing->phone ?? null),
            'email' => array_key_exists('email', $data) ? $data['email'] : ($existing->email ?? null),
            'gstin' => array_key_exists('gstin', $data)
                ? (! empty($data['gstin']) ? strtoupper(trim((string) $data['gstin'])) : null)
                : ($existing->gstin ?? null),
            'address' => $composedAddress !== '' ? $composedAddress : ($existing->address ?? null),
            'supplier_type' => array_key_exists('supplier_type', $data) ? ($data['supplier_type'] ?? 'general') : ($existing->supplier_type ?? 'general'),
            'onboarding_status' => array_key_exists('onboarding_status', $data) ? ($data['onboarding_status'] ?? 'approved') : ($existing->onboarding_status ?? 'approved'),
            'payment_terms' => array_key_exists('payment_terms', $data) ? $data['payment_terms'] : ($existing->payment_terms ?? null),
            'lead_time_days' => array_key_exists('lead_time_days', $data) ? $data['lead_time_days'] : ($existing->lead_time_days ?? null),
            'moq_note' => $moqNoteVal,
            'kyc_document_ref' => array_key_exists('kyc_document_ref', $data) ? $data['kyc_document_ref'] : ($existing->kyc_document_ref ?? null),
        ];

        $extended = [
            'legal_name' => $data['legal_name'] ?? null,
            'trade_name' => $data['trade_name'] ?? null,
            'supplier_code' => ! empty($data['supplier_code']) ? strtoupper(trim((string) $data['supplier_code'])) : ($existing->supplier_code ?? null),
            'category' => $data['category'] ?? null,
            'status' => $data['status'] ?? ($existing->status ?? 'active'),
            'tax_registration_type' => $data['tax_registration_type'] ?? null,
            'pan' => ! empty($data['pan']) ? strtoupper(trim((string) $data['pan'])) : null,
            'msme_number' => $data['msme_number'] ?? null,
            'fssai_number' => $data['fssai_number'] ?? null,
            'website' => $data['website'] ?? null,
            'contact_name' => $data['contact_name'] ?? null,
            'contact_designation' => $data['contact_designation'] ?? null,
            'alternate_phone' => $data['alternate_phone'] ?? null,
            'whatsapp_number' => $data['whatsapp_number'] ?? null,
            'accounts_email' => $data['accounts_email'] ?? null,
            'address_line1' => $data['address_line1'] ?? null,
            'address_line2' => $data['address_line2'] ?? null,
            'city' => $data['city'] ?? null,
            'state' => $data['state'] ?? null,
            'postal_code' => $data['postal_code'] ?? null,
            'country' => $data['country'] ?? ($existing->country ?? 'India'),
            'dispatch_address' => $data['dispatch_address'] ?? null,
            'min_order_paise' => $data['min_order_paise'] ?? null,
            'currency' => $data['currency'] ?? ($existing->currency ?? 'INR'),
            'preferred_notify_channel' => $data['preferred_notify_channel'] ?? ($existing->preferred_notify_channel ?? 'email'),
            'bank_account_holder' => $data['bank_account_holder'] ?? null,
            'bank_name' => $data['bank_name'] ?? null,
            'bank_branch' => $data['bank_branch'] ?? null,
            'bank_account_number' => $data['bank_account_number'] ?? null,
            'bank_ifsc' => ! empty($data['bank_ifsc']) ? strtoupper(trim((string) $data['bank_ifsc'])) : null,
            'bank_account_type' => $data['bank_account_type'] ?? null,
            'upi_id' => $data['upi_id'] ?? null,
            'swift_code' => ! empty($data['swift_code']) ? strtoupper(trim((string) $data['swift_code'])) : null,
        ];

        if (Schema::hasColumn('suppliers', 'bank_account_number')) {
            foreach ($extended as $col => $val) {
                if (array_key_exists($col, $data) || ! $existing) {
                    $row[$col] = $val;
                }
            }
        }

        if (Schema::hasColumn('suppliers', 'payment_methods_json') && array_key_exists('payment_methods', $data)) {
            $row['payment_methods_json'] = json_encode(array_values(array_unique((array) ($data['payment_methods'] ?? []))));
        }

        return $row;
    }

    private function provisionSupplierUserLogin(
        string $tenantId,
        string $name,
        ?string $email,
        ?string $phone,
        ?string $password,
        ?string $existingUserId = null,
    ): ?string {
        $cleanEmail = strtolower(trim((string) $email));
        $cleanPhone = preg_replace('/\D+/', '', (string) $phone) ?? '';
        $phoneE164 = strlen($cleanPhone) >= 10 ? '+91'.substr($cleanPhone, -10) : null;

        if ($cleanEmail === '' && ! $existingUserId) {
            return null;
        }

        $userId = $existingUserId;
        if ($userId) {
            $linkedUser = DB::table('users')->where('id', $userId)->first();
            if (! $linkedUser || (string) ($linkedUser->kind ?? '') === 'platform' || (! empty($linkedUser->tenant_id) && (string) $linkedUser->tenant_id !== $tenantId)) {
                throw new RuntimeException('conflict.email_taken:Cannot modify credentials for a user outside this tenant.');
            }
            if ($cleanEmail !== '' && strtolower((string) $linkedUser->email) !== $cleanEmail) {
                $emailConflict = DB::table('users')
                    ->whereRaw('LOWER(email) = ?', [$cleanEmail])
                    ->where('id', '!=', $userId)
                    ->exists();
                if ($emailConflict) {
                    throw new RuntimeException('conflict.email_taken:That email address is already registered to another user.');
                }
            }
        } elseif ($cleanEmail !== '') {
            // SEC-02 / SUP-01: Never hijack platform users, cross-tenant users, or non-supplier staff accounts by email!
            $existingUser = DB::table('users')->whereRaw('LOWER(email) = ?', [$cleanEmail])->first();
            if ($existingUser) {
                $sameTenant = Schema::hasTable('staff_profiles')
                    && DB::table('staff_profiles')
                        ->where('tenant_id', $tenantId)
                        ->where('user_id', $existingUser->id)
                        ->exists();
                $isPlatform = (string) ($existingUser->kind ?? '') === 'platform';
                $hasSupplierRole = Schema::hasTable('model_has_roles') && Schema::hasTable('roles')
                    && DB::table('model_has_roles as mhr')
                        ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                        ->where('mhr.model_id', $existingUser->id)
                        ->where('r.tenant_id', $tenantId)
                        ->whereRaw('LOWER(r.name) = ?', ['supplier'])
                        ->exists();
                $isSupplierUser = (string) ($existingUser->kind ?? '') === 'supplier' || $hasSupplierRole;
                $linkedOtherSupplier = Schema::hasColumn('suppliers', 'user_id') && DB::table('suppliers')
                    ->where('tenant_id', $tenantId)
                    ->where('user_id', $existingUser->id)
                    ->whereNull('deleted_at')
                    ->exists();

                if ($isPlatform || ! $sameTenant || ! $isSupplierUser || $linkedOtherSupplier) {
                    throw new RuntimeException('conflict.email_taken:That email address is already in use by another account.');
                }
                $userId = (string) $existingUser->id;
            }
        }

        if ($userId) {
            $uUpdate = [
                'name' => $name,
                'updated_at' => now(),
            ];
            if ($cleanEmail !== '') {
                $uUpdate['email'] = $cleanEmail;
            }
            if ($phoneE164 !== null && Schema::hasColumn('users', 'phone_e164')) {
                $uUpdate['phone_e164'] = $phoneE164;
            }
            if (! empty($password)) {
                $uUpdate['password'] = Hash::make($password);
            }
            DB::table('users')->where('id', $userId)->update($uUpdate);
        } else {
            if (empty($password)) {
                return null;
            }
            $userId = (string) Str::uuid7();
            $uInsert = [
                'id' => $userId,
                'name' => $name,
                'email' => $cleanEmail,
                'password' => Hash::make($password),
                'kind' => 'staff',
                'status' => 'active',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('users', 'tenant_id')) {
                $uInsert['tenant_id'] = $tenantId;
            }
            if ($phoneE164 !== null && Schema::hasColumn('users', 'phone_e164')) {
                $uInsert['phone_e164'] = $phoneE164;
            }
            if (Schema::hasColumn('users', 'email_verified_at')) {
                $uInsert['email_verified_at'] = now();
            }
            DB::table('users')->insert($uInsert);
        }

        // Ensure tenant has a 'supplier' role with canonical supplier permissions
        $role = DB::table('roles')
            ->where('tenant_id', $tenantId)
            ->where('name', 'supplier')
            ->first();
        if (! $role) {
            $roleId = (string) Str::uuid7();
            $perms = PermissionCatalog::defaultRolePermissions()['supplier'] ?? [
                'supplier.dashboard', 'supplier.orders', 'supplier.quotations', 'supplier.status_board',
            ];
            $roleInsert = [
                'id' => $roleId,
                'tenant_id' => $tenantId,
                'name' => 'supplier',
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('roles', 'permissions')) {
                $roleInsert['permissions'] = json_encode($perms);
            }
            DB::table('roles')->insert($roleInsert);
        } else {
            $roleId = (string) $role->id;
        }

        // Assign role to user in model_has_roles
        $defaultStoreId = DB::table('stores')->where('tenant_id', $tenantId)->orderBy('created_at')->value('id');
        if (Schema::hasTable('model_has_roles')) {
            $hasRole = DB::table('model_has_roles')
                ->where('role_id', $roleId)
                ->where('model_id', $userId)
                ->exists();
            if (! $hasRole) {
                $mhr = [
                    'role_id' => $roleId,
                    'model_type' => User::class,
                    'model_id' => $userId,
                ];
                if (Schema::hasColumn('model_has_roles', 'id')) {
                    $mhr['id'] = (string) Str::uuid7();
                }
                if (Schema::hasColumn('model_has_roles', 'tenant_id')) {
                    $mhr['tenant_id'] = $tenantId;
                }
                if (Schema::hasColumn('model_has_roles', 'store_id') && $defaultStoreId) {
                    $mhr['store_id'] = $defaultStoreId;
                }
                if (Schema::hasColumn('model_has_roles', 'created_at')) {
                    $mhr['created_at'] = now();
                    $mhr['updated_at'] = now();
                }
                DB::table('model_has_roles')->insert($mhr);
            }
        }

        // Ensure staff_profiles link exists so staffLogin resolves tenant & store cleanly
        if (Schema::hasTable('staff_profiles')) {
            $hasProfile = DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->exists();
            if (! $hasProfile) {
                $sp = [
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'user_id' => $userId,
                    'created_at' => now(),
                    'updated_at' => now(),
                ];
                if (Schema::hasColumn('staff_profiles', 'display_name')) {
                    $sp['display_name'] = $name;
                }
                if (Schema::hasColumn('staff_profiles', 'store_id') && $defaultStoreId) {
                    $sp['store_id'] = $defaultStoreId;
                }
                if (Schema::hasColumn('staff_profiles', 'role')) {
                    $sp['role'] = 'supplier';
                }
                if (Schema::hasColumn('staff_profiles', 'status')) {
                    $sp['status'] = 'active';
                }
                DB::table('staff_profiles')->insert($sp);
            }
        }

        return $userId;
    }

    public function updateSupplier(Request $request, string $supplier): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $row = DB::table('suppliers')->where('id', $supplier)->where('tenant_id', $tenantId)->whereNull('deleted_at')->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        $data = $this->validateSupplierPayload($request);
        $updates = $this->buildSupplierColumns($data, $row);
        $updates['updated_at'] = now();

        $loginEmail = $data['login_email'] ?? $data['email'] ?? $row->email ?? null;
        $loginPassword = $data['login_password'] ?? null;
        if (Schema::hasColumn('suppliers', 'user_id') && ($loginEmail || $loginPassword)) {
            try {
                $provisionedUserId = $this->provisionSupplierUserLogin(
                    (string) $tenantId,
                    (string) ($data['name'] ?? $row->name),
                    $loginEmail ? (string) $loginEmail : null,
                    $data['phone'] ?? ($row->phone ?? null),
                    $loginPassword ? (string) $loginPassword : null,
                    $row->user_id ? (string) $row->user_id : null,
                );
                if ($provisionedUserId) {
                    $updates['user_id'] = $provisionedUserId;
                }
            } catch (RuntimeException $e) {
                if (str_starts_with($e->getMessage(), 'conflict.')) {
                    [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                    return ApiResponse::error($code, $msg, 409);
                }
                throw $e;
            }
        }

        DB::table('suppliers')->where('id', $supplier)->update($updates);

        $updated = DB::table('suppliers')->where('id', $supplier)->first();
        if ($updated) {
            unset($updated->portal_password_hash);
            $updated->payment_methods = ! empty($updated->payment_methods_json) ? (json_decode((string) $updated->payment_methods_json, true) ?: []) : [];
            $updated->has_login = ! empty($updated->user_id);
        }

        return ApiResponse::ok($updated);
    }

    public function recordSupplierBankPayment(Request $request, string $supplier): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $data = $request->validate([
            'amount_paise' => ['required', 'integer', 'min:1'],
            'payment_mode' => ['required', 'string', 'in:bank_transfer,neft,rtgs,imps,upi,cheque,cash'],
            'utr_reference' => ['nullable', 'string', 'max:120'],
            'paid_from_account' => ['nullable', 'string', 'max:160'],
            'paid_at' => ['nullable', 'date'],
            'purchase_order_id' => ['nullable', 'uuid'],
            'goods_receipt_id' => ['nullable', 'uuid'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        try {
            $result = $this->purchases->paySupplierBank($tenantId, $supplier, $data, $request->user()?->id);
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'resource.not_found') {
                return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
            }
            if ($e->getMessage() === 'supplier.bank_details_required') {
                return ApiResponse::error('supplier.bank_details_required', 'Supplier bank account & IFSC (or UPI ID) must be saved before recording a bank/UPI payout.', 422);
            }
            if ($e->getMessage() === 'supplier.overpay') {
                return ApiResponse::error('supplier.overpay', 'Payment exceeds payable balance. Supplier credit balances are not allowed.', 422);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $linkedPo = ! empty($data['purchase_order_id'])
            ? DB::table('purchase_orders')
                ->where('id', $data['purchase_order_id'])
                ->where('tenant_id', $tenantId)
                ->first(['id', 'number', 'store_id', 'paid_paise', 'due_paise', 'payment_status'])
            : null;
        $poStoreId = $linkedPo && ! empty($linkedPo->store_id) ? (string) $linkedPo->store_id : null;
        $poLabel = $linkedPo ? (string) ($linkedPo->number ?: $linkedPo->id) : 'Supplier Account';
        $amountFormatted = number_format(((int) $data['amount_paise']) / 100, 2);
        $modeLabel = strtoupper(str_replace('_', ' ', (string) $data['payment_mode']));
        $payPayload = [
            'supplier_id' => $supplier,
            'purchase_order_id' => $linkedPo ? (string) $linkedPo->id : ($data['purchase_order_id'] ?? null),
            'po_number' => $linkedPo ? (string) ($linkedPo->number ?? '') : null,
            'amount_paise' => (int) $data['amount_paise'],
            'payment_mode' => (string) $data['payment_mode'],
            'utr_reference' => $data['utr_reference'] ?? null,
            'event' => 'payment_recorded',
        ];

        InAppNotificationService::dispatch(
            tenantId: $tenantId,
            category: 'purchase',
            eventKey: 'po.payment_recorded',
            title: "Payment recorded for PO {$poLabel}",
            body: "₹{$amountFormatted} paid via {$modeLabel}".(! empty($data['utr_reference']) ? " (Ref: {$data['utr_reference']})" : '').'.',
            actionUrl: '/suppliers/orders',
            meta: $payPayload,
            storeId: $poStoreId,
            audience: 'supplier',
            recipientSupplierId: $supplier,
        );
        RealtimeBroker::publish(
            tenantId: $tenantId,
            topic: 'po.updated',
            payload: $payPayload,
            storeId: $poStoreId,
            audience: 'supplier',
            supplierId: $supplier,
        );
        RealtimeBroker::publish(
            tenantId: $tenantId,
            topic: 'po.updated',
            payload: $payPayload,
            storeId: $poStoreId,
            audience: 'staff',
        );

        return ApiResponse::ok($result, 201);
    }

    public function destroySupplier(Request $request, string $supplier): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $row = DB::table('suppliers')->where('id', $supplier)->where('tenant_id', $tenantId)->whereNull('deleted_at')->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        // SUP-02: Block deletion if open POs or unpaid payables exist
        $hasOpenPo = DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier)
            ->whereNotIn('status', ['received', 'fully_received', 'closed', 'cancelled', 'rejected'])
            ->exists();
        if ($hasOpenPo) {
            return ApiResponse::error('conflict.in_use', 'Cannot delete supplier with open purchase orders.', 409);
        }

        $unpaidDue = (int) DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier)
            ->sum('due_paise');
        if ($unpaidDue > 0) {
            return ApiResponse::error('conflict.in_use', 'Cannot delete supplier with unpaid balance due.', 409);
        }

        DB::transaction(function () use ($supplier, $row, $tenantId): void {
            DB::table('suppliers')->where('id', $supplier)->update([
                'deleted_at' => now(),
                'updated_at' => now(),
            ]);

            // SUP-02: Deactivate linked portal user and revoke all active sessions & tokens
            if (! empty($row->user_id)) {
                $linkedUserId = (string) $row->user_id;
                $userUpd = ['updated_at' => now()];
                if (Schema::hasColumn('users', 'status')) {
                    $userUpd['status'] = 'suspended';
                }
                if (Schema::hasColumn('users', 'is_active')) {
                    $userUpd['is_active'] = false;
                }
                DB::table('users')->where('id', $linkedUserId)->where('kind', '!=', 'platform')->update($userUpd);

                if (Schema::hasTable('staff_profiles') && Schema::hasColumn('staff_profiles', 'status')) {
                    DB::table('staff_profiles')
                        ->where('tenant_id', $tenantId)
                        ->where('user_id', $linkedUserId)
                        ->update(['status' => 'inactive', 'updated_at' => now()]);
                }
                if (Schema::hasTable('sessions')) {
                    DB::table('sessions')->where('user_id', $linkedUserId)->delete();
                }
                if (Schema::hasTable('api_tokens')) {
                    DB::table('api_tokens')->where('user_id', $linkedUserId)->delete();
                }
                if (Schema::hasTable('personal_access_tokens')) {
                    DB::table('personal_access_tokens')->where('tokenable_id', $linkedUserId)->delete();
                }
            }
        });

        return ApiResponse::ok(['success' => true]);
    }

    public function importSuppliers(Request $request): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $data = $request->validate([
            'csv' => ['required', 'string', 'max:50000'],
        ]);

        $lines = preg_split('/\r\n|\n|\r/', trim($data['csv'])) ?: [];
        $lines = array_values(array_filter($lines, fn ($line) => trim($line) !== ''));
        if (empty($lines)) {
            return ApiResponse::error('validation.failed', 'The list is empty.', 422);
        }

        $start = 0;
        $header = strtolower(str_replace([' ', '_'], '', $lines[0]));
        if (str_contains($header, 'name') || str_contains($header, 'phone') || str_contains($header, 'supplier')) {
            $start = 1;
        }

        $created = 0;
        $skipped = 0;
        for ($i = $start; $i < count($lines); $i++) {
            $parts = str_getcsv($lines[$i]);
            $name = trim((string) ($parts[0] ?? ''));
            $phone = trim((string) ($parts[1] ?? ''));
            $email = trim((string) ($parts[2] ?? ''));
            $gstin = trim((string) ($parts[3] ?? ''));
            $address = trim((string) ($parts[4] ?? ''));

            if ($name === '') {
                continue;
            }

            $exists = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('name', $name)
                ->whereNull('deleted_at')
                ->exists();

            if ($exists) {
                $skipped++;

                continue;
            }

            DB::table('suppliers')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'name' => $name,
                'phone' => $phone ?: null,
                'email' => $email ?: null,
                'gstin' => $gstin ?: null,
                'address' => $address ?: null,
                'supplier_type' => 'general',
                'onboarding_status' => 'approved',
                'portal_token' => bin2hex(random_bytes(24)),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $created++;
        }

        return ApiResponse::ok(['created' => $created, 'skipped' => $skipped]);
    }

    public function exportSuppliers(Request $request): Response
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        $rows = DB::table('suppliers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderBy('name')
            ->get(['name', 'phone', 'email', 'gstin', 'address']);

        $sanitizeCsv = static function (?string $v): string {
            $s = (string) ($v ?? '');
            if ($s !== '' && in_array($s[0], ['=', '+', '-', '@', "\t", "\r"], true)) {
                $s = "'".$s;
            }

            return '"'.str_replace('"', '""', $s).'"';
        };

        $csv = "name,phone,email,gstin,address\n";
        foreach ($rows as $row) {
            $csv .= $sanitizeCsv($row->name).','
                .$sanitizeCsv($row->phone ?? '').','
                .$sanitizeCsv($row->email ?? '').','
                .$sanitizeCsv($row->gstin ?? '').','
                .$sanitizeCsv($row->address ?? '')."\n";
        }

        return response($csv, 200, ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    public function portalData(Request $request): JsonResponse
    {
        $supplierId = $request->query('supplier_id');
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;

        $query = DB::table('suppliers')->whereNull('deleted_at');
        if ($supplierId) {
            $query->where('id', $supplierId);
            if ($tenantId) {
                $query->where('tenant_id', $tenantId);
            }
        } elseif ($tenantId) {
            $query->where('tenant_id', $tenantId);
        } else {
            return ApiResponse::error('auth.unauthorized', 'Supplier identifier required.', 401);
        }

        $supplier = $query->first();
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        return ApiResponse::ok($this->buildSupplierPortalPayload($supplier));
    }

    public function portalUpdatePo(Request $request): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        $data = $request->validate([
            'purchase_order_id' => ['required', 'uuid'],
            'action' => ['required', 'string', 'in:acknowledge,dispatch,note'],
            'notes' => ['nullable', 'string', 'max:500'],
            'dispatch_date' => ['nullable', 'date'],
        ]);

        $query = DB::table('purchase_orders')->where('id', $data['purchase_order_id']);
        if ($tenantId) {
            $query->where('tenant_id', $tenantId);
        }
        $po = $query->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        return ApiResponse::ok($this->applySupplierPoUpdate($po, $data));
    }

    public function storeSupplier(Request $request): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $data = $this->validateSupplierPayload($request);
        $insert = $this->buildSupplierColumns($data);

        $id = (string) Str::uuid7();
        $insert['id'] = $id;
        $insert['tenant_id'] = $tenantId;
        $insert['portal_token'] = bin2hex(random_bytes(24));
        $insert['created_at'] = now();
        $insert['updated_at'] = now();

        if (Schema::hasColumn('suppliers', 'supplier_code') && empty($insert['supplier_code'])) {
            $seq = DB::table('suppliers')->where('tenant_id', $tenantId)->count() + 1;
            $insert['supplier_code'] = 'SUP-'.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
        }

        $createLogin = array_key_exists('create_portal_login', $data) ? (bool) $data['create_portal_login'] : (! empty($data['login_password']));
        $loginEmail = trim((string) ($data['login_email'] ?? $data['email'] ?? ''));
        $loginPhone = trim((string) ($data['phone'] ?? ''));
        $loginPassword = (string) ($data['login_password'] ?? '');
        $loginConfirm = array_key_exists('login_password_confirmation', $data) ? (string) ($data['login_password_confirmation'] ?? '') : null;

        if ($createLogin) {
            if ($loginEmail === '' && $loginPhone === '') {
                return ApiResponse::error('validation.failed', 'Email or phone number is required to create a Supplier Portal login.', 422);
            }
            if (strlen($loginPassword) < 6) {
                return ApiResponse::error('validation.failed', 'Portal login password must be at least 6 characters.', 422);
            }
            if ($loginConfirm !== null && $loginConfirm !== $loginPassword) {
                return ApiResponse::error('validation.failed', 'Password confirmation does not match.', 422);
            }
        }

        if (Schema::hasColumn('suppliers', 'user_id') && $createLogin && $loginPassword !== '') {
            $effectiveEmail = $loginEmail !== ''
                ? $loginEmail
                : ('supplier-'.preg_replace('/\D+/', '', $loginPhone).'@suppliers.selfx.local');
            try {
                $provisionedUserId = $this->provisionSupplierUserLogin(
                    (string) $tenantId,
                    (string) $data['name'],
                    $effectiveEmail,
                    $loginPhone !== '' ? $loginPhone : null,
                    $loginPassword,
                    null,
                );
                if ($provisionedUserId) {
                    $insert['user_id'] = $provisionedUserId;
                }
            } catch (RuntimeException $e) {
                if (str_starts_with($e->getMessage(), 'conflict.')) {
                    [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                    return ApiResponse::error($code, $msg, 409);
                }
                throw $e;
            }
        }

        DB::table('suppliers')->insert($insert);

        $created = DB::table('suppliers')->where('id', $id)->first();
        if ($created) {
            unset($created->portal_password_hash);
            $created->payment_methods = ! empty($created->payment_methods_json) ? (json_decode((string) $created->payment_methods_json, true) ?: []) : [];
            $created->has_login = ! empty($created->user_id);
        }

        return ApiResponse::ok($created, 201);
    }

    public function index(Request $request): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, (string) $tenantId);

        $filters = [
            'store_id' => $request->query('store_id'),
            'supplier_id' => $request->query('supplier_id'),
            'status' => $request->query('status'),
            'payment_status' => $request->query('payment_status'),
            'search' => $request->query('search'),
            'date_from' => $request->query('date_from'),
            'date_to' => $request->query('date_to'),
        ];

        if ($assignedStoreIds !== null) {
            if (! empty($filters['store_id'])) {
                if ($denied = $resolver->assertStoreAllowed($request, (string) $filters['store_id'], (string) $tenantId)) {
                    return $denied;
                }
            } elseif (count($assignedStoreIds) === 1) {
                $filters['store_id'] = $assignedStoreIds[0];
            }
        }

        $data = $this->purchases->listPurchases((string) $tenantId, $filters);

        if ($assignedStoreIds !== null && empty($filters['store_id'])) {
            $filteredPurchases = collect($data['purchases'] ?? [])
                ->filter(static fn ($p): bool => in_array((string) ($p->store_id ?? ''), $assignedStoreIds, true))
                ->values();
            $kpiQuery = DB::table('purchase_orders')
                ->where('tenant_id', (string) $tenantId)
                ->whereIn('store_id', $assignedStoreIds);
            $data['purchases'] = $filteredPurchases;
            $data['kpis'] = [
                'total_count' => (int) $kpiQuery->count(),
                'total_amount_paise' => (int) $kpiQuery->sum('total_paise'),
                'total_paid_paise' => (int) $kpiQuery->sum('paid_paise'),
                'total_due_paise' => (int) $kpiQuery->sum('due_paise'),
            ];
        }

        return ApiResponse::ok($data);
    }

    public function storePurchase(Request $request): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
            'supplier_id' => ['required', 'uuid'],
            'status' => ['required', 'string', 'in:quotation_requested,received,pending,ordered,draft,submitted,approved,sent,partially_received,fully_received,closed,cancelled'],
            'date' => ['nullable', 'date'],
            'order_reference' => ['nullable', 'string', 'max:120'],
            'order_tax_rate' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'order_tax_paise' => ['nullable', 'integer', 'min:0'],
            'discount_paise' => ['nullable', 'integer', 'min:0'],
            'shipping_paise' => ['nullable', 'integer', 'min:0'],
            'paid_paise' => ['nullable', 'integer', 'min:0'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'update_item_costs' => ['nullable', 'boolean'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.cost_paise' => ['required_without:lines.*.unit_cost_paise', 'nullable', 'integer', 'min:0'],
            'lines.*.unit_cost_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.discount_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.tax_bps' => ['nullable', 'integer', 'min:0'],
            'lines.*.batch_number' => ['nullable', 'string', 'max:50'],
            'lines.*.expires_on' => ['nullable', 'date'],
        ]);

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $data['store_id'], (string) $tenantId)) {
            return $denied;
        }

        $store = Store::query()->where('id', $data['store_id'])->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $requestedQuotation = $data['status'] === 'quotation_requested';
        if ($requestedQuotation) {
            $data['status'] = 'pending';
        }

        try {
            $result = $this->purchases->createPurchase($store, $data);
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $poId = is_array($result) ? ($result['id'] ?? $result['purchase_order']['id'] ?? null) : ($result->id ?? null);
        if ($poId && Schema::hasColumn('purchase_orders', 'quotation_status')) {
            $extra = [
                'order_reference' => $data['order_reference'] ?? null,
                'quotation_status' => $requestedQuotation ? 'requested' : 'none',
                'supplier_stage' => $requestedQuotation ? 'new' : ($data['status'] === 'received' ? 'delivered' : 'accepted'),
                'tax_bps' => isset($data['order_tax_rate']) ? (int) round(((float) $data['order_tax_rate']) * 100) : 0,
                'discount_paise' => (int) ($data['discount_paise'] ?? 0),
                'shipping_paise' => (int) ($data['shipping_paise'] ?? 0),
                'updated_at' => now(),
            ];
            DB::table('purchase_orders')->where('id', $poId)->update($extra);
        }

        if ($poId) {
            $poRow = DB::table('purchase_orders')->where('id', $poId)->first();
            if ($poRow) {
                PurchaseLifecycleStateMachine::recordCreated(
                    $poRow,
                    $request->user()?->id ? (string) $request->user()->id : null
                );
                ActivityLogger::record(
                    tenantId: (string) $tenantId,
                    actorId: $request->user()?->id ? (string) $request->user()->id : null,
                    module: 'purchases',
                    action: 'purchase.created',
                    entityType: 'purchase_order',
                    entityId: (string) $poRow->id,
                    entityLabel: (string) ($poRow->number ?? $poRow->id),
                    after: [
                        'number' => $poRow->number ?? null,
                        'status' => $poRow->status ?? $data['status'],
                        'supplier_id' => $poRow->supplier_id ?? $data['supplier_id'],
                        'total_paise' => (int) ($poRow->total_paise ?? 0),
                        'lines_count' => count($data['lines']),
                    ],
                    request: $request,
                    storeId: (string) $store->id,
                );
            }
        }

        return ApiResponse::ok($result, 201);
    }

    public function updateStatus(Request $request, string $purchase): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? '');
        $data = $request->validate([
            'status' => ['required', 'string', 'in:draft,submitted,approved,sent,partially_received,fully_received,closed,cancelled'],
            'reason' => ['nullable', 'string', 'max:500'],
        ]);
        if ($data['status'] === 'cancelled' && trim((string) ($data['reason'] ?? '')) === '') {
            return ApiResponse::error('validation.failed', 'Reason is required.', 422);
        }
        $po = DB::table('purchase_orders')->where('id', $purchase)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        // SUP-04: Lock down raw status overwrites; route lifecycle transitions through FSM and block terminal resurrection or fake GRN statuses
        $currentStatus = (string) $po->status;
        $targetStatus = (string) $data['status'];
        if (in_array($currentStatus, ['cancelled', 'closed', 'fully_received', 'received'], true)) {
            return ApiResponse::error('conflict.invalid_transition', "Purchase order in terminal status '{$currentStatus}' cannot be changed.", 409);
        }
        if (in_array($targetStatus, ['partially_received', 'fully_received'], true)) {
            return ApiResponse::error('conflict.invalid_transition', 'Goods receipt statuses can only be set by posting a verified GRN.', 409);
        }

        if ($targetStatus === 'cancelled') {
            $hasGrn = DB::table('goods_receipts')->where('purchase_order_id', $purchase)->exists();
            if ($hasGrn || (int) ($po->paid_paise ?? 0) > 0) {
                return ApiResponse::error('conflict.invalid_transition', 'Cannot cancel a purchase order with posted GRNs or payments.', 409);
            }
            try {
                $updated = PurchaseLifecycleStateMachine::transition(
                    $po,
                    'cancelled',
                    'retailer',
                    $request->user()?->id ? (string) $request->user()->id : null,
                    trim((string) $data['reason']),
                    ['cancel_reason' => trim((string) $data['reason'])]
                );

                ActivityLogger::record(
                    tenantId: $tenantId,
                    actorId: $request->user()?->id ? (string) $request->user()->id : null,
                    module: 'purchases',
                    action: 'purchase.cancelled',
                    entityType: 'purchase_order',
                    entityId: (string) $po->id,
                    entityLabel: (string) ($po->number ?? $po->id),
                    before: ['status' => $currentStatus],
                    after: ['status' => 'cancelled', 'reason' => trim((string) $data['reason'])],
                    severity: 'warning',
                    request: $request,
                    storeId: ! empty($po->store_id) ? (string) $po->store_id : null,
                );

                return ApiResponse::ok($updated);
            } catch (RuntimeException $e) {
                return ApiResponse::error('conflict.invalid_transition', $e->getMessage(), 409);
            }
        }

        $allowedForward = [
            'draft' => ['submitted', 'approved', 'sent'],
            'submitted' => ['approved', 'sent'],
            'approved' => ['sent'],
            'sent' => ['closed'],
            'partially_received' => ['sent', 'closed'],
        ];
        if (! in_array($targetStatus, $allowedForward[$currentStatus] ?? [], true)) {
            return ApiResponse::error('conflict.invalid_transition', "Invalid status transition from '{$currentStatus}' to '{$targetStatus}'.", 409);
        }

        $updatedPo = DB::transaction(function () use ($purchase, $tenantId, $targetStatus, $allowedForward) {
            $locked = DB::table('purchase_orders')
                ->where('id', $purchase)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();
            if (! $locked || ! in_array($targetStatus, $allowedForward[(string) $locked->status] ?? [], true)) {
                return null;
            }
            DB::table('purchase_orders')->where('id', $purchase)->update([
                'status' => $targetStatus,
                'updated_at' => now(),
            ]);

            return DB::table('purchase_orders')->where('id', $purchase)->first();
        });

        if (! $updatedPo) {
            return ApiResponse::error('conflict.invalid_transition', "Invalid status transition to '{$targetStatus}'.", 409);
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'purchases',
            action: 'purchase.status_updated',
            entityType: 'purchase_order',
            entityId: (string) $po->id,
            entityLabel: (string) ($po->number ?? $po->id),
            before: ['status' => $currentStatus],
            after: ['status' => $targetStatus],
            request: $request,
            storeId: ! empty($po->store_id) ? (string) $po->store_id : null,
        );

        return ApiResponse::ok($updatedPo);
    }

    public function postGoodsReceipt(Request $request, string $purchase): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? '');
        $data = $request->validate([
            'client_uuid' => ['required', 'uuid'],
            'update_item_costs' => ['nullable', 'boolean'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['nullable', 'uuid'],
            'lines.*.line_id' => ['nullable', 'uuid'],
            'lines.*.received_qty' => ['required', 'numeric', 'min:0'],
            'lines.*.exception' => ['nullable', 'string', 'in:short,excess,damaged,rejected,substituted'],
            'lines.*.exception_qty' => ['nullable', 'numeric', 'min:0'],
            'lines.*.batch_number' => ['nullable', 'string', 'max:80'],
            'lines.*.manufacturing_date' => ['nullable', 'date'],
            'lines.*.expires_on' => ['nullable', 'date'],
            'lines.*.expiry_date' => ['nullable', 'date'],
            'lines.*.notes' => ['nullable', 'string', 'max:255'],
        ]);
        $po = DB::table('purchase_orders')->where('id', $purchase)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }
        $store = Store::query()->where('id', $po->store_id)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        try {
            $updateItemCosts = ! array_key_exists('update_item_costs', $data) || (bool) $data['update_item_costs'];
            $result = $this->purchases->postGoodsReceipt($store, $purchase, $data['client_uuid'], $data['lines'], $updateItemCosts);
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }
            $code = $e->getMessage() === 'purchase.warehouse_required' ? 'purchase.warehouse_required' : 'validation.failed';
            $message = $e->getMessage() === 'purchase.warehouse_required'
                ? 'Turn on Allow direct store purchasing, or receive this order at a warehouse.'
                : $e->getMessage();

            return ApiResponse::error($code, $message, $e->getMessage() === 'resource.not_found' ? 404 : 422);
        }

        if (! ($result['repeated'] ?? false)) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'purchases',
                action: 'purchase.grn_posted',
                entityType: 'purchase_order',
                entityId: (string) $po->id,
                entityLabel: (string) ($po->number ?? $po->id),
                after: [
                    'grn_id' => $result['grn_id'] ?? ($result['id'] ?? null),
                    'status' => $result['status'] ?? null,
                    'lines_count' => count($data['lines']),
                ],
                request: $request,
                storeId: (string) $store->id,
            );
        }

        return ApiResponse::ok($result, ($result['repeated'] ?? false) ? 200 : 201);
    }

    public function showPurchase(Request $request, string $purchase): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $poStoreId = DB::table('purchase_orders')
            ->where('id', $purchase)
            ->where('tenant_id', $tenantId)
            ->value('store_id');
        if ($poStoreId !== null) {
            if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $poStoreId, (string) $tenantId)) {
                return $denied;
            }
        }

        $details = $this->purchases->getPurchaseDetails($tenantId, $purchase);
        if (! $details) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        return ApiResponse::ok($details);
    }

    /**
     * GET /api/v1/purchases/{purchase}/delivered-lines
     * Returns GRN-received PO lines joined with batch metadata and claimable quantities for damage/return claims.
     */
    public function deliveredLines(Request $request, string $purchase): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $po = DB::table('purchase_orders as po')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'po.supplier_id')
            ->leftJoin('stores as st', 'st.id', '=', 'po.store_id')
            ->where('po.id', $purchase)
            ->where('po.tenant_id', $tenantId)
            ->first([
                'po.id',
                'po.number',
                'po.supplier_id',
                'po.store_id',
                'po.status',
                'sup.name as supplier_name',
                'st.name as store_name',
            ]);

        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        if (! empty($po->store_id)) {
            if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $po->store_id, $tenantId)) {
                return $denied;
            }
        }

        $grnQuery = DB::table('goods_receipts')
            ->where('purchase_order_id', $po->id)
            ->orderBy('created_at');
        if (Schema::hasColumn('goods_receipts', 'tenant_id')) {
            $grnQuery->where('tenant_id', $tenantId);
        }
        $grnsRaw = $grnQuery->get();
        $grnById = $grnsRaw->keyBy('id');
        $grnIds = $grnsRaw->pluck('id')->filter()->values()->all();

        $rawGrnLines = empty($grnIds)
            ? collect()
            : DB::table('goods_receipt_lines as grl')
                ->leftJoin('store_items as si', 'si.id', '=', 'grl.store_item_id')
                ->whereIn('grl.goods_receipt_id', $grnIds)
                ->where('grl.qty', '>', 0)
                ->orderBy('grl.created_at')
                ->get([
                    'grl.*',
                    'si.sku',
                    'si.name_override',
                    'si.master_product_id',
                    'si.cost_paise as item_cost_paise',
                ]);

        $sourceRows = [];
        if ($rawGrnLines->isNotEmpty()) {
            foreach ($rawGrnLines as $gl) {
                $grn = $grnById->get($gl->goods_receipt_id);
                $sourceRows[] = [
                    'store_item_id' => (string) $gl->store_item_id,
                    'sku' => (string) ($gl->sku ?? ''),
                    'name_override' => $gl->name_override ?? null,
                    'master_product_id' => $gl->master_product_id ?? null,
                    'goods_receipt_id' => (string) $gl->goods_receipt_id,
                    'grn_number' => $grn && ! empty($grn->grn_number)
                        ? (string) $grn->grn_number
                        : ('GRN-'.strtoupper(substr((string) $gl->goods_receipt_id, 0, 8))),
                    'received_qty' => (float) $gl->qty,
                    'unit_cost_paise' => (int) ($gl->cost_paise ?? $gl->item_cost_paise ?? 0),
                    'batch_number' => ! empty($gl->batch_number) ? (string) $gl->batch_number : null,
                    'expires_on' => ! empty($gl->expires_on) ? (string) $gl->expires_on : null,
                ];
            }
        } else {
            // Fallback cleanly to purchase_order_lines where received_qty > 0 (or legacy received POs)
            $hasPoLineReceivedQty = Schema::hasColumn('purchase_order_lines', 'received_qty');
            $poLinesQuery = DB::table('purchase_order_lines as pol')
                ->leftJoin('store_items as si', 'si.id', '=', 'pol.store_item_id')
                ->where('pol.purchase_order_id', $po->id)
                ->orderBy('pol.created_at');

            if ($hasPoLineReceivedQty) {
                $poLinesQuery->where('pol.received_qty', '>', 0);
                $fallbackLines = $poLinesQuery->get([
                    'pol.*',
                    'si.sku',
                    'si.name_override',
                    'si.master_product_id',
                    'si.cost_paise as item_cost_paise',
                ]);
            } elseif (in_array((string) ($po->status ?? ''), ['received', 'fully_received', 'partially_received'], true)) {
                $fallbackLines = $poLinesQuery->where('pol.qty', '>', 0)->get([
                    'pol.*',
                    'si.sku',
                    'si.name_override',
                    'si.master_product_id',
                    'si.cost_paise as item_cost_paise',
                ]);
            } else {
                $fallbackLines = collect();
            }

            foreach ($fallbackLines as $pl) {
                $recQty = $hasPoLineReceivedQty ? (float) ($pl->received_qty ?? 0) : (float) ($pl->qty ?? 0);
                if ($recQty <= 0.0001) {
                    continue;
                }
                $sourceRows[] = [
                    'store_item_id' => (string) $pl->store_item_id,
                    'sku' => (string) ($pl->sku ?? ''),
                    'name_override' => $pl->name_override ?? null,
                    'master_product_id' => $pl->master_product_id ?? null,
                    'goods_receipt_id' => null,
                    'grn_number' => null,
                    'received_qty' => $recQty,
                    'unit_cost_paise' => (int) ($pl->cost_paise ?? $pl->item_cost_paise ?? 0),
                    'batch_number' => ! empty($pl->batch_number) ? (string) $pl->batch_number : null,
                    'expires_on' => ! empty($pl->expires_on) ? (string) $pl->expires_on : null,
                ];
            }
        }

        $masterIds = array_values(array_unique(array_filter(array_column($sourceRows, 'master_product_id'))));
        $masterNames = $masterIds !== []
            ? Product::query()->whereIn('id', $masterIds)->pluck('name', 'id')
            : collect();

        $itemIds = array_values(array_unique(array_filter(array_column($sourceRows, 'store_item_id'))));
        $batchesByItem = ($itemIds !== [] && Schema::hasTable('stock_batches'))
            ? DB::table('stock_batches')
                ->where('tenant_id', $tenantId)
                ->whereIn('store_item_id', $itemIds)
                ->orderByDesc('created_at')
                ->get(['id', 'store_item_id', 'purchase_id', 'batch_number', 'expiry_date'])
                ->groupBy('store_item_id')
            : collect();

        // Aggregate prior non-rejected supplier_return_replacements for this PO
        $claimedByGrnItem = [];
        $claimedUnboundByItem = [];
        if ($itemIds !== [] && Schema::hasTable('supplier_return_replacements')) {
            $priorClaims = DB::table('supplier_return_replacements')
                ->where('tenant_id', $tenantId)
                ->where('purchase_order_id', $po->id)
                ->whereIn('store_item_id', $itemIds)
                ->where('status', '!=', 'rejected')
                ->get(['store_item_id', 'goods_receipt_id', 'qty']);

            foreach ($priorClaims as $claim) {
                $iid = (string) $claim->store_item_id;
                $cQty = (float) $claim->qty;
                if ($cQty <= 0) {
                    continue;
                }
                if (! empty($claim->goods_receipt_id)) {
                    $key = ((string) $claim->goods_receipt_id).'|'.$iid;
                    $claimedByGrnItem[$key] = ($claimedByGrnItem[$key] ?? 0.0) + $cQty;
                } else {
                    $claimedUnboundByItem[$iid] = ($claimedUnboundByItem[$iid] ?? 0.0) + $cQty;
                }
            }
        }

        $deliveredLines = [];
        foreach ($sourceRows as $row) {
            $iid = $row['store_item_id'];
            $grnId = $row['goods_receipt_id'];
            $receivedQty = round((float) $row['received_qty'], 4);

            $claimedForLine = 0.0;
            if ($grnId !== null) {
                $grnItemKey = $grnId.'|'.$iid;
                if (($claimedByGrnItem[$grnItemKey] ?? 0.0) > 0.0001) {
                    $take = min($receivedQty, $claimedByGrnItem[$grnItemKey]);
                    $claimedForLine += $take;
                    $claimedByGrnItem[$grnItemKey] = max(0.0, $claimedByGrnItem[$grnItemKey] - $take);
                }
            }
            $remainingLineRoom = max(0.0, $receivedQty - $claimedForLine);
            if ($remainingLineRoom > 0.0001 && ($claimedUnboundByItem[$iid] ?? 0.0) > 0.0001) {
                $take = min($remainingLineRoom, $claimedUnboundByItem[$iid]);
                $claimedForLine += $take;
                $claimedUnboundByItem[$iid] = max(0.0, $claimedUnboundByItem[$iid] - $take);
            }

            $claimedForLine = round($claimedForLine, 4);
            $claimableQty = max(0.0, round($receivedQty - $claimedForLine, 4));

            $itemBatches = $batchesByItem->get($iid, collect());
            $matchedBatch = null;
            if ($row['batch_number'] !== null) {
                $matchedBatch = $itemBatches->first(
                    static fn (object $b): bool => (string) $b->batch_number === $row['batch_number']
                );
            }
            if (! $matchedBatch) {
                $matchedBatch = $itemBatches->first(
                    static fn (object $b): bool => (string) ($b->purchase_id ?? '') === (string) $po->id
                );
            }

            $masterName = $row['master_product_id'] ? ($masterNames[$row['master_product_id']] ?? null) : null;
            $productName = (string) ($row['name_override'] ?: ($masterName ?: ($row['sku'] ?: 'Item')));

            $deliveredLines[] = [
                'store_item_id' => $iid,
                'product_name' => $productName,
                'sku' => $row['sku'],
                'batch_id' => $matchedBatch ? (string) $matchedBatch->id : null,
                'batch_number' => $row['batch_number'] ?: ($matchedBatch ? (string) $matchedBatch->batch_number : null),
                'expiry_date' => $matchedBatch && ! empty($matchedBatch->expiry_date)
                    ? (string) $matchedBatch->expiry_date
                    : $row['expires_on'],
                'goods_receipt_id' => $grnId,
                'grn_number' => $row['grn_number'],
                'received_qty' => $receivedQty,
                'already_claimed_qty' => $claimedForLine,
                'claimable_qty' => $claimableQty,
                'unit_cost_paise' => $row['unit_cost_paise'],
            ];
        }

        $goodsReceipts = $grnsRaw->map(static fn (object $gr): array => [
            'id' => (string) $gr->id,
            'grn_number' => ! empty($gr->grn_number)
                ? (string) $gr->grn_number
                : ('GRN-'.strtoupper(substr((string) $gr->id, 0, 8))),
            'status' => (string) ($gr->status ?? 'posted'),
            'good_total_paise' => isset($gr->good_total_paise) ? (int) $gr->good_total_paise : null,
            'damaged_total_paise' => isset($gr->damaged_total_paise) ? (int) $gr->damaged_total_paise : null,
            'created_at' => $gr->created_at ? (string) $gr->created_at : null,
        ])->values()->all();

        return ApiResponse::ok([
            'purchase_order' => [
                'id' => (string) $po->id,
                'number' => (string) ($po->number ?? ''),
                'supplier_id' => $po->supplier_id ? (string) $po->supplier_id : null,
                'supplier_name' => $po->supplier_name ? (string) $po->supplier_name : null,
                'store_id' => $po->store_id ? (string) $po->store_id : null,
                'store_name' => $po->store_name ? (string) $po->store_name : null,
                'status' => (string) ($po->status ?? ''),
            ],
            'goods_receipts' => $goodsReceipts,
            'lines' => $deliveredLines,
        ]);
    }

    public function recordPayment(Request $request, string $purchase): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $poStoreId = DB::table('purchase_orders')
            ->where('id', $purchase)
            ->where('tenant_id', $tenantId)
            ->value('store_id');
        if ($poStoreId !== null) {
            if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $poStoreId, (string) $tenantId)) {
                return $denied;
            }
        }

        $data = $request->validate([
            'amount_paise' => ['required', 'integer', 'min:1'],
            'payment_method' => ['nullable', 'string', 'in:cash,upi,card,bank_transfer,cheque'],
            'payment_mode' => ['nullable', 'string', 'in:cash,upi,card,bank_transfer,cheque'],
            'note' => ['nullable', 'string', 'max:255'],
            'reference' => ['nullable', 'string', 'max:255'],
        ]);

        try {
            $method = $data['payment_method'] ?? ($data['payment_mode'] ?? 'cash');
            $result = $this->purchases->recordPurchasePayment(
                $tenantId,
                $purchase,
                (int) $data['amount_paise'],
                $method,
                $data['note'] ?? ($data['reference'] ?? null)
            );
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        $poRow = DB::table('purchase_orders')
            ->where('id', $purchase)
            ->where('tenant_id', $tenantId)
            ->first(['id', 'number', 'supplier_id', 'store_id']);
        $poStoreId = $poRow && ! empty($poRow->store_id) ? (string) $poRow->store_id : null;
        $poSupplierId = $poRow && ! empty($poRow->supplier_id) ? (string) $poRow->supplier_id : null;
        $poNumber = $poRow && ! empty($poRow->number) ? (string) $poRow->number : $purchase;
        $amountFormatted = number_format(((int) $data['amount_paise']) / 100, 2);
        $dueFormatted = number_format(((int) ($result['due_paise'] ?? 0)) / 100, 2);
        $payPayload = [
            'purchase_order_id' => $purchase,
            'po_number' => $poNumber,
            'supplier_id' => $poSupplierId,
            'store_id' => $poStoreId,
            'amount_paise' => (int) $data['amount_paise'],
            'paid_paise' => (int) ($result['paid_paise'] ?? 0),
            'due_paise' => (int) ($result['due_paise'] ?? 0),
            'payment_status' => (string) ($result['payment_status'] ?? ''),
            'event' => 'payment_recorded',
        ];

        if ($poSupplierId !== null) {
            InAppNotificationService::dispatch(
                tenantId: (string) $tenantId,
                category: 'purchase',
                eventKey: 'po.payment_recorded',
                title: "Payment recorded for PO {$poNumber}",
                body: "Payment of ₹{$amountFormatted} recorded via ".ucfirst(str_replace('_', ' ', (string) $method)).". Remaining due: ₹{$dueFormatted}.",
                actionUrl: '/suppliers/orders',
                meta: $payPayload,
                storeId: $poStoreId,
                audience: 'supplier',
                recipientSupplierId: $poSupplierId,
            );
            RealtimeBroker::publish(
                tenantId: (string) $tenantId,
                topic: 'po.updated',
                payload: $payPayload,
                storeId: $poStoreId,
                audience: 'supplier',
                supplierId: $poSupplierId,
            );
        }

        RealtimeBroker::publish(
            tenantId: (string) $tenantId,
            topic: 'po.updated',
            payload: $payPayload,
            storeId: $poStoreId,
            audience: 'staff',
        );

        return ApiResponse::ok($result);
    }

    public function destroyPurchase(Request $request, string $purchase): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $poMeta = DB::table('purchase_orders')
            ->where('id', $purchase)
            ->where('tenant_id', $tenantId)
            ->first(['id', 'store_id', 'number', 'status', 'total_paise']);
        $poStoreId = $poMeta?->store_id;
        if ($poStoreId !== null) {
            if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $poStoreId, (string) $tenantId)) {
                return $denied;
            }
        }

        try {
            $this->purchases->deletePurchase($tenantId, $purchase);
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'conflict.')) {
                [$code, $msg] = array_pad(explode(':', $e->getMessage(), 2), 2, $e->getMessage());

                return ApiResponse::error($code, $msg, 409);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        ActivityLogger::record(
            tenantId: (string) $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'purchases',
            action: 'purchase.deleted',
            entityType: 'purchase_order',
            entityId: $purchase,
            entityLabel: (string) ($poMeta?->number ?? $purchase),
            before: [
                'number' => $poMeta?->number ?? null,
                'status' => $poMeta?->status ?? null,
                'total_paise' => (int) ($poMeta?->total_paise ?? 0),
            ],
            severity: 'warning',
            request: $request,
            storeId: $poStoreId ? (string) $poStoreId : null,
        );

        return ApiResponse::ok(['success' => true]);
    }

    public function importPurchases(Request $request): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $data = $request->validate([
            'store_id' => ['required', 'uuid'],
            'supplier_id' => ['required', 'uuid'],
            'status' => ['required', 'string', 'in:received,pending,ordered,draft,submitted,approved,sent,partially_received,fully_received,closed,cancelled'],
            'notes' => ['nullable', 'string', 'max:500'],
            'rows' => ['required', 'array', 'min:1'],
            'rows.*.product_identifier' => ['required', 'string'],
            'rows.*.cost_paise' => ['required', 'integer', 'min:0'],
            'rows.*.qty' => ['required', 'numeric', 'gt:0'],
            'rows.*.discount_paise' => ['nullable', 'integer', 'min:0'],
            'rows.*.tax_bps' => ['nullable', 'integer', 'min:0'],
            'rows.*.batch_number' => ['nullable', 'string', 'max:50'],
            'rows.*.expires_on' => ['nullable', 'date'],
        ]);

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $data['store_id'], (string) $tenantId)) {
            return $denied;
        }

        $store = Store::query()->where('id', $data['store_id'])->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $storeItems = StoreItem::query()->where('store_id', $store->id)->get();
        $masterIds = $storeItems->pluck('master_product_id')->filter()->unique();
        $products = ! $masterIds->isEmpty()
            ? Product::query()->whereIn('id', $masterIds)->get()->keyBy('id')
            : collect();

        $lines = [];
        $unmatched = [];

        foreach ($data['rows'] as $index => $row) {
            $term = trim(strtolower($row['product_identifier']));
            $match = $storeItems->first(function ($item) use ($term, $products) {
                if (strtolower($item->sku) === $term) {
                    return true;
                }
                if ($item->name_override && strtolower($item->name_override) === $term) {
                    return true;
                }
                $prod = $products->get($item->master_product_id);
                if ($prod && strtolower($prod->name) === $term) {
                    return true;
                }

                return false;
            });

            if (! $match) {
                $match = $storeItems->first(function ($item) use ($term, $products) {
                    if (str_contains(strtolower($item->sku), $term)) {
                        return true;
                    }
                    if ($item->name_override && str_contains(strtolower($item->name_override), $term)) {
                        return true;
                    }
                    $prod = $products->get($item->master_product_id);
                    if ($prod && str_contains(strtolower($prod->name), $term)) {
                        return true;
                    }

                    return false;
                });
            }

            if (! $match) {
                $unmatched[] = 'Row #'.($index + 1).': "'.$row['product_identifier'].'" could not be matched to an existing catalog item.';

                continue;
            }

            $lines[] = [
                'store_item_id' => $match->id,
                'qty' => $row['qty'],
                'cost_paise' => $row['cost_paise'],
                'discount_paise' => $row['discount_paise'] ?? 0,
                'tax_bps' => $row['tax_bps'] ?? 0,
                'batch_number' => $row['batch_number'] ?? null,
                'expires_on' => $row['expires_on'] ?? null,
            ];
        }

        if (! empty($unmatched)) {
            return ApiResponse::error('validation.failed', implode('; ', array_slice($unmatched, 0, 5)), 422);
        }

        if (empty($lines)) {
            return ApiResponse::error('validation.failed', 'No valid line items found to import.', 422);
        }

        $purchaseData = [
            'store_id' => $store->id,
            'supplier_id' => $data['supplier_id'],
            'status' => $data['status'],
            'notes' => $data['notes'] ?? 'Imported via CSV batch',
            'lines' => $lines,
        ];

        try {
            $result = $this->purchases->createPurchase($store, $purchaseData);
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($result, 201);
    }

    public function receive(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'supplier_name' => ['required', 'string', 'max:160'],
            'update_item_costs' => ['nullable', 'boolean'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.cost_paise' => ['required', 'integer', 'min:0'],
            'lines.*.expires_on' => ['nullable', 'date'],
        ]);

        try {
            $updateItemCosts = ! array_key_exists('update_item_costs', $data) || (bool) $data['update_item_costs'];
            $result = $this->purchases->createAndReceive($model, $data['supplier_name'], $data['lines'], $updateItemCosts);
        } catch (RuntimeException $e) {
            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($result, 201);
    }

    public function transfers(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $transfers = DB::table('stock_transfers')
            ->where('tenant_id', $model->tenant_id)
            ->where(function ($q) use ($model) {
                $q->where('from_store_id', $model->id)
                    ->orWhere('to_store_id', $model->id);
            })
            ->orderByDesc('created_at')
            ->limit(50)
            ->get();

        $storeMap = DB::table('stores')
            ->where('tenant_id', $model->tenant_id)
            ->pluck('name', 'id');

        $transferIds = $transfers->pluck('id');
        $lines = DB::table('stock_transfer_lines')
            ->whereIn('transfer_id', $transferIds)
            ->get();

        $storeItems = DB::table('store_items')
            ->whereIn('id', $lines->pluck('store_item_id'))
            ->get()
            ->keyBy('id');

        $result = $transfers->map(function ($tr) use ($lines, $storeItems, $storeMap, $model) {
            $trLines = $lines->where('transfer_id', $tr->id)->values()->map(function ($l) use ($storeItems) {
                $item = $storeItems->get($l->store_item_id);

                return [
                    'id' => $l->id,
                    'store_item_id' => $l->store_item_id,
                    'item_name' => $item?->name_override ?: ($item?->sku ?? 'Item'),
                    'sku' => $item?->sku ?? '',
                    'requested_qty' => $l->requested_qty !== null ? (float) $l->requested_qty : (float) $l->qty,
                    'approved_qty' => $l->approved_qty !== null ? (float) $l->approved_qty : null,
                    'dispatched_qty' => $l->dispatched_qty !== null ? (float) $l->dispatched_qty : (in_array($tr->status, ['in_transit', 'received', 'partially_received', 'discrepancy_open', 'closed'], true) ? (float) $l->qty : null),
                    'received_qty' => $l->received_qty !== null ? (float) $l->received_qty : null,
                    'short_qty' => (float) ($l->short_qty ?? 0),
                    'excess_qty' => (float) ($l->excess_qty ?? 0),
                    'damaged_qty' => (float) ($l->damaged_qty ?? 0),
                    'discrepancy_reason' => $l->discrepancy_reason ?? null,
                    'variance_qty' => (float) ($l->variance_qty ?? 0),
                ];
            });

            return [
                'id' => $tr->id,
                'transfer_number' => $tr->transfer_number ?: ('TR-'.substr($tr->id, 0, 8)),
                'from_store_id' => $tr->from_store_id,
                'from_store_name' => $storeMap[$tr->from_store_id] ?? 'Source Branch',
                'to_store_id' => $tr->to_store_id,
                'to_store_name' => $storeMap[$tr->to_store_id] ?? 'Destination Branch',
                'is_incoming' => $tr->to_store_id === $model->id,
                'status' => $tr->status,
                'transfer_type' => $tr->transfer_type ?? 'replenishment',
                'return_reason' => $tr->return_reason ?? null,
                'discrepancy_status' => $tr->discrepancy_status ?? 'none',
                'discrepancy_notes' => $tr->discrepancy_notes ?? null,
                'vehicle_number' => $tr->vehicle_number ?? null,
                'route_name' => $tr->route_name ?? null,
                'driver_name' => $tr->driver_name ?? null,
                'driver_phone' => $tr->driver_phone ?? null,
                'carrier_name' => $tr->carrier_name ?? null,
                'dispatched_at' => $tr->dispatched_at ?: $tr->created_at,
                'received_at' => $tr->received_at,
                'variance_notes' => $tr->variance_notes,
                'lines' => $trLines,
                'created_at' => $tr->created_at,
            ];
        });

        return ApiResponse::ok($result);
    }

    public function transfer(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'to_store_id' => ['required', 'uuid'],
            'store_item_id' => ['nullable', 'uuid'],
            'qty' => ['nullable', 'numeric', 'gt:0'],
            'lines' => ['nullable', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required_with:lines', 'uuid'],
            'lines.*.qty' => ['required_with:lines', 'numeric', 'gt:0'],
            'auto_receive' => ['nullable', 'boolean'],
        ]);

        $lines = $data['lines'] ?? null;
        $singleItemId = $data['store_item_id'] ?? ($lines[0]['store_item_id'] ?? null);
        $singleQty = (float) ($data['qty'] ?? ($lines[0]['qty'] ?? 1));

        if (! $singleItemId && empty($lines)) {
            return ApiResponse::error('validation.failed', 'At least one item is required for transfer.', 422);
        }
        if (($data['auto_receive'] ?? false) === true) {
            return ApiResponse::error(
                'transfer.receipt_required',
                'Destination stock increases only when that location confirms receipt.',
                422,
            );
        }

        try {
            $result = $this->purchases->transfer(
                $model,
                $data['to_store_id'],
                $singleItemId,
                $singleQty,
                false,
                $lines
            );
        } catch (RuntimeException $e) {
            $status = $e->getMessage() === 'resource.not_found' ? 404 : 422;

            return ApiResponse::error('validation.failed', $e->getMessage(), $status);
        }

        return ApiResponse::ok($result, 201);
    }

    public function receiveTransfer(Request $request, string $store, string $transfer): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'client_uuid' => ['required', 'uuid'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.line_id' => ['required', 'uuid'],
            'lines.*.received_qty' => ['required', 'numeric', 'min:0'],
            'lines.*.short_qty' => ['nullable', 'numeric', 'min:0'],
            'lines.*.excess_qty' => ['nullable', 'numeric', 'min:0'],
            'lines.*.damaged_qty' => ['nullable', 'numeric', 'min:0'],
            'lines.*.discrepancy_reason' => ['nullable', 'string', 'max:255'],
            'variance_notes' => ['nullable', 'string', 'max:500'],
        ]);
        $existing = DB::table('stock_transfers')
            ->where('id', $transfer)
            ->where('tenant_id', $model->tenant_id)
            ->where('client_uuid', $data['client_uuid'])
            ->first();
        if ($existing && in_array($existing->status, ['received', 'partially_received', 'discrepancy_open', 'closed'], true)) {
            return ApiResponse::ok($existing);
        }

        try {
            $result = $this->purchases->receiveTransfer(
                $model,
                $transfer,
                $data['lines'],
                $data['variance_notes'] ?? null,
                $data['client_uuid'],
            );
        } catch (RuntimeException $e) {
            $status = $e->getMessage() === 'resource.not_found' ? 404 : 422;

            return ApiResponse::error('validation.failed', $e->getMessage(), $status);
        }

        $trRow = DB::table('stock_transfers')->where('id', $transfer)->where('tenant_id', $model->tenant_id)->first();
        if ($trRow) {
            $trStatus = (string) ($trRow->status ?? 'received');
            $trNumber = (string) ($trRow->transfer_number ?: ('TR-'.substr((string) $trRow->id, 0, 8)));
            $statusLabel = match ($trStatus) {
                'partially_received' => 'Partially Received',
                'discrepancy_open' => 'Received with Discrepancy',
                default => 'Received',
            };
            $transferPayload = [
                'transfer_id' => (string) $trRow->id,
                'transfer_number' => $trNumber,
                'status' => $trStatus,
                'from_store_id' => (string) $trRow->from_store_id,
                'to_store_id' => (string) $trRow->to_store_id,
                'fleet_trip_id' => $trRow->fleet_trip_id ?? null,
            ];
            InAppNotificationService::dispatch(
                tenantId: (string) $model->tenant_id,
                category: 'transfer',
                eventKey: "transfer.{$trStatus}",
                title: "Transfer {$trNumber} {$statusLabel}",
                body: "{$model->name} recorded receipt for {$trNumber}.",
                actionUrl: "/warehouse/transfers/{$trRow->id}",
                meta: $transferPayload,
                storeId: null,
                audience: 'staff',
            );
            RealtimeBroker::publish(
                tenantId: (string) $model->tenant_id,
                topic: 'transfer.updated',
                payload: $transferPayload,
                storeId: null,
                audience: 'staff',
            );

            // Sync linked Fleet Trip stop completion if transfer is linked to a fleet trip
            if (! empty($trRow->fleet_trip_id) && in_array($trStatus, ['received', 'closed', 'discrepancy_open'], true) && Schema::hasTable('fleet_trips') && Schema::hasTable('fleet_trip_stops')) {
                try {
                    $tripId = (string) $trRow->fleet_trip_id;
                    DB::table('fleet_trip_stops')
                        ->where('trip_id', $tripId)
                        ->where('stock_transfer_id', $trRow->id)
                        ->where('stop_type', 'branch_transfer')
                        ->whereNotIn('status', ['completed', 'skipped'])
                        ->update([
                            'status' => 'completed',
                            'arrived_at' => now(),
                            'completed_at' => now(),
                            'updated_at' => now(),
                        ]);
                    $hasRemaining = DB::table('fleet_trip_stops')
                        ->where('trip_id', $tripId)
                        ->whereNotIn('status', ['completed', 'skipped'])
                        ->exists();
                    if (! $hasRemaining) {
                        $tripRow = DB::table('fleet_trips')->where('id', $tripId)->first(['id', 'vehicle_id', 'status']);
                        if ($tripRow && ! in_array((string) $tripRow->status, ['completed', 'cancelled'], true)) {
                            DB::table('fleet_trips')->where('id', $tripId)->update([
                                'status' => 'completed',
                                'completed_at' => now(),
                                'remaining_distance_km' => 0,
                                'updated_at' => now(),
                            ]);
                            if (! empty($tripRow->vehicle_id) && Schema::hasTable('fleet_vehicles')) {
                                DB::table('fleet_vehicles')->where('id', $tripRow->vehicle_id)->update([
                                    'status' => 'idle',
                                    'updated_at' => now(),
                                ]);
                            }
                        }
                    }
                } catch (\Throwable) {
                }
            }
        }

        return ApiResponse::ok($result);
    }

    public function cancelTransfer(Request $request, string $store, string $transfer): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'reason' => ['required', 'string', 'max:300'],
        ]);

        try {
            $result = $this->purchases->cancelTransferInTransit(
                $model,
                $transfer,
                (string) $data['reason'],
                $request->user()?->id ? (string) $request->user()->id : null
            );
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'resource.not_found') {
                return ApiResponse::error('resource.not_found', 'Stock transfer not found.', 404);
            }
            if ($e->getMessage() === 'transfer.cannot_cancel') {
                return ApiResponse::error('transfer.cannot_cancel', 'This transfer has already been received or cancelled.', 409);
            }
            throw $e;
        }

        $trRow = DB::table('stock_transfers')->where('id', $transfer)->where('tenant_id', $model->tenant_id)->first();
        if ($trRow) {
            $trNumber = (string) ($trRow->transfer_number ?: ('TR-'.substr((string) $trRow->id, 0, 8)));
            $transferPayload = [
                'transfer_id' => (string) $trRow->id,
                'transfer_number' => $trNumber,
                'status' => 'cancelled',
                'from_store_id' => (string) $trRow->from_store_id,
                'to_store_id' => (string) $trRow->to_store_id,
                'fleet_trip_id' => $trRow->fleet_trip_id ?? null,
                'reason' => (string) $data['reason'],
            ];
            InAppNotificationService::dispatch(
                tenantId: (string) $model->tenant_id,
                category: 'transfer',
                eventKey: 'transfer.cancelled',
                title: "Transfer {$trNumber} Cancelled",
                body: 'Cancelled: '.trim((string) $data['reason']),
                actionUrl: "/warehouse/transfers/{$trRow->id}",
                meta: $transferPayload,
                storeId: null,
                audience: 'staff',
            );
            RealtimeBroker::publish(
                tenantId: (string) $model->tenant_id,
                topic: 'transfer.updated',
                payload: $transferPayload,
                storeId: null,
                audience: 'staff',
            );

            if (! empty($trRow->fleet_trip_id) && Schema::hasTable('fleet_trips')) {
                try {
                    $tripId = (string) $trRow->fleet_trip_id;
                    $tripRow = DB::table('fleet_trips')->where('id', $tripId)->first(['id', 'vehicle_id', 'status']);
                    if ($tripRow && ! in_array((string) $tripRow->status, ['completed', 'cancelled'], true)) {
                        DB::table('fleet_trips')->where('id', $tripId)->update([
                            'status' => 'cancelled',
                            'updated_at' => now(),
                        ]);
                        if (! empty($tripRow->vehicle_id) && Schema::hasTable('fleet_vehicles')) {
                            DB::table('fleet_vehicles')->where('id', $tripRow->vehicle_id)->update([
                                'status' => 'idle',
                                'updated_at' => now(),
                            ]);
                        }
                    }
                } catch (\Throwable) {
                }
            }
        }

        return ApiResponse::ok($result);
    }

    public function autoPo(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $proposal = $this->purchases->generateAutoPo($model);

        return ApiResponse::ok($proposal);
    }

    public function count(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'notes' => ['nullable', 'string', 'max:500'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.counted_qty' => ['required', 'numeric', 'min:0'],
        ]);
        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        try {
            $result = $this->purchases->count(
                store: $model,
                lines: $data['lines'],
                actorId: $actorId,
                notes: $data['notes'] ?? null,
            );
        } catch (RuntimeException $e) {
            if (str_starts_with($e->getMessage(), 'permission.denied:')) {
                $needed = substr($e->getMessage(), strlen('permission.denied:'));
                $msg = $needed === 'inventory.manual_receive'
                    ? 'Positive stock count increases require Owner/Manager approval (inventory.manual_receive).'
                    : 'Stock count adjustments require inventory.adjust permission.';

                return ApiResponse::error('permission.denied', $msg, 403);
            }
            $status = $e->getMessage() === 'conflict.insufficient_stock' ? 409 : 422;
            $message = $e->getMessage() === 'conflict.insufficient_stock'
                ? 'The count is below stock already reserved for orders.'
                : $e->getMessage();

            return ApiResponse::error($e->getMessage() === 'conflict.insufficient_stock' ? 'conflict.insufficient_stock' : 'validation.failed', $message, $status);
        }

        return ApiResponse::ok($result, 201);
    }

    public function purchaseReturn(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'supplier_id' => ['required', 'uuid'],
            'store_item_id' => ['required', 'uuid'],
            'qty' => ['required', 'numeric', 'gt:0'],
            'cost_paise' => ['required', 'integer', 'min:0'],
            'purchase_order_id' => ['nullable', 'uuid'],
            'reason' => ['nullable', 'string', 'max:120'],
            'notes' => ['nullable', 'string', 'max:500'],
            'tax_paise' => ['nullable', 'integer', 'min:0'],
            'batch_number' => ['nullable', 'string', 'max:60'],
            'source_condition' => ['nullable', 'string', 'in:saleable,damaged,expired,quarantined'],
        ]);
        try {
            $result = $this->purchases->returnToSupplier(
                $model,
                $data['supplier_id'],
                $data['store_item_id'],
                (float) $data['qty'],
                (int) $data['cost_paise'],
                [
                    'purchase_order_id' => $data['purchase_order_id'] ?? null,
                    'reason' => $data['reason'] ?? null,
                    'notes' => $data['notes'] ?? null,
                    'tax_paise' => $data['tax_paise'] ?? 0,
                    'batch_number' => $data['batch_number'] ?? null,
                    'source_condition' => $data['source_condition'] ?? 'saleable',
                    'created_by' => $request->user()?->id,
                ]
            );
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'resource.not_found') {
                return ApiResponse::error('resource.not_found', 'Supplier or item not found.', 404);
            }
            if ($e->getMessage() === 'conflict.insufficient_stock') {
                return ApiResponse::error('conflict.insufficient_stock', 'Not enough free stock to return.', 409);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($result, 201);
    }

    public function paySupplier(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'supplier_id' => ['required', 'uuid'],
            'amount_paise' => ['required', 'integer', 'min:1'],
            'payment_method' => ['nullable', 'string', 'in:cash,upi,card,bank_transfer,cheque'],
            'note' => ['nullable', 'string', 'max:160'],
        ]);
        try {
            $result = $this->purchases->paySupplier(
                $model,
                $data['supplier_id'],
                (int) $data['amount_paise'],
                $data['note'] ?? null,
                $data['payment_method'] ?? 'bank_transfer'
            );
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'resource.not_found') {
                return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
            }
            if ($e->getMessage() === 'supplier.overpay') {
                return ApiResponse::error('supplier.overpay', 'That payment is more than the amount due.', 422);
            }

            return ApiResponse::error('validation.failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok($result, 201);
    }

    public function alerts(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $rows = DB::table('stock_balances')
            ->join('store_items', 'store_items.id', '=', 'stock_balances.store_item_id')
            ->where('stock_balances.store_id', $model->id)
            ->whereNull('store_items.deleted_at')
            ->whereRaw('(stock_balances.on_hand - stock_balances.reserved) <= store_items.reorder_point')
            ->get(['store_items.id', 'store_items.sku', 'store_items.name_override', 'stock_balances.on_hand', 'store_items.reorder_point']);

        return ApiResponse::ok($rows);
    }

    public function expiry(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $days = max(1, (int) $request->query('within_days', 30));
        $cutoff = now()->addDays($days)->toDateString();

        $batchCols = [
            'si.id',
            'sb.id as batch_id',
            'si.sku',
            'si.name_override',
            'sb.batch_number',
            'sb.manufacturing_date',
            'sb.expiry_date as expires_on',
            'sb.qty_remaining as qty',
            'sb.status',
        ];
        if (Schema::hasTable('stock_batches') && Schema::hasColumn('stock_batches', 'markdown_price_paise')) {
            $batchCols[] = 'sb.markdown_price_paise';
            $batchCols[] = 'sb.markdown_pct';
            $batchCols[] = 'sb.markdown_applied_at';
        }
        $batchRows = Schema::hasTable('stock_batches')
            ? DB::table('stock_batches as sb')
                ->join('store_items as si', 'si.id', '=', 'sb.store_item_id')
                ->where('si.store_id', $model->id)
                ->whereIn('sb.status', ['active', 'expired', 'recalled'])
                ->where(function ($q) use ($cutoff): void {
                    $q->where(function ($exp) use ($cutoff): void {
                        $exp->where('sb.qty_remaining', '>', 0)
                            ->whereNotNull('sb.expiry_date')
                            ->where('sb.expiry_date', '<=', $cutoff);
                    })->orWhere('sb.status', 'recalled');
                })
                ->orderByRaw('sb.expiry_date ASC NULLS LAST')
                ->get($batchCols)
            : collect();

        $grnRows = DB::table('goods_receipt_lines')
            ->join('goods_receipts', 'goods_receipts.id', '=', 'goods_receipt_lines.goods_receipt_id')
            ->join('store_items', 'store_items.id', '=', 'goods_receipt_lines.store_item_id')
            ->where('goods_receipts.store_id', $model->id)
            ->whereNotNull('goods_receipt_lines.expires_on')
            ->where('goods_receipt_lines.expires_on', '<=', $cutoff)
            ->orderBy('goods_receipt_lines.expires_on')
            ->get([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                DB::raw("COALESCE(goods_receipt_lines.batch_number, '') as batch_number"),
                'goods_receipt_lines.expires_on',
                'goods_receipt_lines.qty',
            ]);

        $merged = $batchRows->isNotEmpty() ? $batchRows : $grnRows;

        return ApiResponse::ok($merged);
    }

    public function supplierProducts(Request $request, string $supplier): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $sup = DB::table('suppliers')->where('id', $supplier)->where('tenant_id', $tenantId)->whereNull('deleted_at')->first();
        if (! $sup) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        $rows = DB::table('supplier_products')
            ->join('store_items', 'store_items.id', '=', 'supplier_products.store_item_id')
            ->where('supplier_products.tenant_id', $tenantId)
            ->where('supplier_products.supplier_id', $supplier)
            ->orderBy('store_items.name_override')
            ->get([
                'supplier_products.*',
                'store_items.sku',
                'store_items.name_override as item_name',
                'store_items.store_id',
            ]);

        return ApiResponse::ok($rows);
    }

    public function upsertSupplierProduct(Request $request, string $supplier): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $sup = DB::table('suppliers')->where('id', $supplier)->where('tenant_id', $tenantId)->whereNull('deleted_at')->first();
        if (! $sup) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        $data = $request->validate([
            'store_item_id' => ['required', 'uuid'],
            'supplier_sku' => ['nullable', 'string', 'max:80'],
            'purchase_price_paise' => ['nullable', 'integer', 'min:0'],
            'lead_time_days' => ['nullable', 'integer', 'min:0'],
            'moq' => ['nullable', 'integer', 'min:1'],
            'is_preferred' => ['nullable', 'boolean'],
        ]);

        $item = StoreItem::query()->where('id', $data['store_item_id'])->where('tenant_id', $tenantId)->first();
        if (! $item) {
            return ApiResponse::error('resource.not_found', 'Catalog item not found.', 404);
        }

        $existing = DB::table('supplier_products')
            ->where('tenant_id', $tenantId)
            ->where('supplier_id', $supplier)
            ->where('store_item_id', $item->id)
            ->first();

        if ($existing) {
            DB::table('supplier_products')->where('id', $existing->id)->update([
                'supplier_sku' => $data['supplier_sku'] ?? null,
                'purchase_price_paise' => $data['purchase_price_paise'] ?? null,
                'lead_time_days' => $data['lead_time_days'] ?? null,
                'moq' => $data['moq'] ?? 1,
                'is_preferred' => (bool) ($data['is_preferred'] ?? false),
                'updated_at' => now(),
            ]);
            $id = $existing->id;
        } else {
            $id = (string) Str::uuid7();
            DB::table('supplier_products')->insert([
                'id' => $id,
                'tenant_id' => $tenantId,
                'supplier_id' => $supplier,
                'store_item_id' => $item->id,
                'supplier_sku' => $data['supplier_sku'] ?? null,
                'purchase_price_paise' => $data['purchase_price_paise'] ?? null,
                'lead_time_days' => $data['lead_time_days'] ?? null,
                'moq' => $data['moq'] ?? 1,
                'is_preferred' => (bool) ($data['is_preferred'] ?? false),
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $saved = DB::table('supplier_products')
            ->join('store_items', 'store_items.id', '=', 'supplier_products.store_item_id')
            ->where('supplier_products.id', $id)
            ->first(['supplier_products.*', 'store_items.sku', 'store_items.name_override as item_name', 'store_items.store_id']);

        return ApiResponse::ok($saved, $existing ? 200 : 201);
    }

    public function deleteSupplierProduct(Request $request, string $supplier, string $productId): JsonResponse
    {
        $tenantId = $request->session()->get('tenant_id') ?? $request->user()?->tenant_id;
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $deleted = DB::table('supplier_products')
            ->where('id', $productId)
            ->where('supplier_id', $supplier)
            ->where('tenant_id', $tenantId)
            ->delete();

        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Supplier product mapping not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    public function allPurchaseReturns(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id ?? '');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant not found.', 401);
        }

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);

        $query = DB::table('purchase_returns as pr')
            ->join('store_items as si', 'si.id', '=', 'pr.store_item_id')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'pr.supplier_id')
            ->leftJoin('stores as st', 'st.id', '=', 'pr.store_id')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'pr.purchase_order_id')
            ->where('pr.tenant_id', $tenantId);

        if ($request->filled('store_id')) {
            $reqStore = (string) $request->query('store_id');
            if ($denied = $resolver->assertStoreAllowed($request, $reqStore, $tenantId)) {
                return $denied;
            }
            $query->where('pr.store_id', $reqStore);
        } elseif ($assignedStoreIds !== null) {
            $query->whereIn('pr.store_id', $assignedStoreIds);
        }
        if ($request->filled('supplier_id')) {
            $query->where('pr.supplier_id', (string) $request->query('supplier_id'));
        }
        if ($request->filled('purchase_order_id')) {
            $query->where('pr.purchase_order_id', (string) $request->query('purchase_order_id'));
        }

        $rows = $query
            ->orderByDesc('pr.created_at')
            ->limit(150)
            ->get([
                'pr.id',
                'pr.store_id',
                'st.name as store_name',
                'pr.store_item_id',
                'pr.supplier_id',
                'sup.name as supplier_name',
                'sup.gstin as supplier_gstin',
                'sup.phone as supplier_phone',
                'pr.purchase_order_id',
                'po.number as po_number',
                'pr.debit_note_number',
                'pr.reason',
                'pr.notes',
                'pr.tax_paise',
                'pr.batch_number',
                'pr.source_condition',
                'pr.qty as qty_delta',
                'pr.cost_paise as unit_cost_paise',
                'pr.amount_paise',
                'pr.created_at',
                'si.sku',
                'si.name_override as item_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function purchaseReturns(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $rows = DB::table('purchase_returns as pr')
            ->join('store_items as si', 'si.id', '=', 'pr.store_item_id')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'pr.supplier_id')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'pr.purchase_order_id')
            ->where('pr.tenant_id', $model->tenant_id)
            ->where('pr.store_id', $model->id)
            ->when($request->filled('supplier_id'), fn ($q) => $q->where('pr.supplier_id', (string) $request->query('supplier_id')))
            ->when($request->filled('purchase_order_id'), fn ($q) => $q->where('pr.purchase_order_id', (string) $request->query('purchase_order_id')))
            ->orderByDesc('pr.created_at')
            ->limit(100)
            ->get([
                'pr.id',
                'pr.store_id',
                'pr.store_item_id',
                'pr.supplier_id',
                'pr.purchase_order_id',
                'po.number as po_number',
                'pr.debit_note_number',
                'pr.reason',
                'pr.notes',
                'pr.tax_paise',
                'pr.batch_number',
                'pr.source_condition',
                'pr.qty as qty_delta',
                'pr.cost_paise as unit_cost_paise',
                'pr.amount_paise',
                'pr.created_at',
                'si.sku',
                'si.name_override as item_name',
                'sup.name as supplier_name',
            ]);

        return ApiResponse::ok($rows);
    }

    public function publicPortalData(Request $request, string $token): JsonResponse
    {
        $supplier = DB::table('suppliers')
            ->where('portal_token', $token)
            ->whereNull('deleted_at')
            ->first();
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Invalid or expired supplier portal link.', 404);
        }

        return ApiResponse::ok($this->buildSupplierPortalPayload($supplier));
    }

    public function publicPortalUpdatePo(Request $request, string $token, string $po): JsonResponse
    {
        $supplier = DB::table('suppliers')
            ->where('portal_token', $token)
            ->whereNull('deleted_at')
            ->first();
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Invalid or expired supplier portal link.', 404);
        }

        $data = $request->validate([
            'action' => ['required', 'string', 'in:acknowledge,dispatch,note'],
            'notes' => ['nullable', 'string', 'max:500'],
            'dispatch_date' => ['nullable', 'date'],
        ]);

        $order = DB::table('purchase_orders')
            ->where('id', $po)
            ->where('tenant_id', $supplier->tenant_id)
            ->where('supplier_id', $supplier->id)
            ->first();
        if (! $order) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found for this supplier.', 404);
        }

        return ApiResponse::ok($this->applySupplierPoUpdate($order, $data));
    }

    /**
     * Build shared Supplier Portal payload with item-named PO lines, enriched ledger notes, payments & debit-note returns.
     *
     * @return array<string, mixed>
     */
    private function buildSupplierPortalPayload(object $supplier): array
    {
        $orders = DB::table('purchase_orders')
            ->leftJoin('stores', 'stores.id', '=', 'purchase_orders.store_id')
            ->where('purchase_orders.tenant_id', $supplier->tenant_id)
            ->where('purchase_orders.supplier_id', $supplier->id)
            ->orderByDesc('purchase_orders.created_at')
            ->get([
                'purchase_orders.*',
                'stores.name as store_name',
            ]);

        $orderIds = $orders->pluck('id')->all();
        $rawLines = empty($orderIds)
            ? collect()
            : DB::table('purchase_order_lines as pol')
                ->leftJoin('store_items as si', 'si.id', '=', 'pol.store_item_id')
                ->whereIn('pol.purchase_order_id', $orderIds)
                ->get([
                    'pol.*',
                    'si.sku',
                    'si.name_override',
                    'si.master_product_id',
                ]);

        $masterIds = $rawLines->pluck('master_product_id')->filter()->unique();
        $masterNames = $masterIds->isNotEmpty()
            ? Product::query()->whereIn('id', $masterIds)->pluck('name', 'id')
            : collect();

        $lines = $rawLines->map(function ($l) use ($masterNames) {
            $masterName = $l->master_product_id ? ($masterNames[$l->master_product_id] ?? null) : null;
            $l->item_name = $l->name_override ?: ($masterName ?: ($l->sku ?: 'Item'));
            $l->name = $l->item_name;

            return $l;
        })->groupBy('purchase_order_id');

        $enrichedOrders = $orders->map(function ($po) use ($lines) {
            $po->lines = $lines->get($po->id, collect())->values();

            return $po;
        });

        $tenant = DB::table('tenants')->where('id', $supplier->tenant_id)->first(['id', 'name']);

        $payments = DB::table('supplier_payments')
            ->where('tenant_id', $supplier->tenant_id)
            ->where('supplier_id', $supplier->id)
            ->orderByDesc('created_at')
            ->limit(100)
            ->get()
            ->keyBy('id');

        $returnsQuery = DB::table('purchase_returns as pr')
            ->join('store_items as si', 'si.id', '=', 'pr.store_item_id')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'pr.purchase_order_id')
            ->where('pr.tenant_id', $supplier->tenant_id)
            ->where('pr.supplier_id', $supplier->id)
            ->orderByDesc('pr.created_at')
            ->limit(50)
            ->get([
                'pr.id',
                'pr.debit_note_number',
                'pr.purchase_order_id',
                'po.number as po_number',
                'pr.reason',
                'pr.source_condition',
                'pr.qty as qty_delta',
                'pr.cost_paise as unit_cost_paise',
                'pr.amount_paise',
                'pr.created_at',
                'si.sku',
                'si.name_override as item_name',
            ]);

        $returnsById = $returnsQuery->keyBy('id');
        $rawLedger = DB::table('supplier_ledger_entries')
            ->where('tenant_id', $supplier->tenant_id)
            ->where('supplier_id', $supplier->id)
            ->orderBy('created_at')
            ->limit(120)
            ->get();

        $receiptsById = DB::table('goods_receipts as gr')
            ->leftJoin('purchase_orders as po', 'po.id', '=', 'gr.purchase_order_id')
            ->where('gr.tenant_id', $supplier->tenant_id)
            ->whereIn('gr.id', $rawLedger->where('reference_type', 'goods_receipt')->pluck('reference_id')->filter())
            ->get(['gr.id', 'po.number as po_number'])
            ->keyBy('id');

        $running = 0;
        $ledger = $rawLedger->map(function ($entry) use (&$running, $payments, $returnsById, $receiptsById) {
            $amt = (int) $entry->amount_paise;
            $running += ($entry->direction === 'credit' ? $amt : -$amt);
            $note = null;
            if ($entry->reference_type === 'supplier_payment') {
                $note = $payments->get($entry->reference_id)?->note ?: 'Supplier payment settled';
            } elseif ($entry->reference_type === 'purchase_return') {
                $ret = $returnsById->get($entry->reference_id);
                $note = trim(($ret?->debit_note_number ?: 'Debit Note').($ret?->reason ? ' · '.$ret->reason : ''));
            } elseif ($entry->reference_type === 'goods_receipt') {
                $gr = $receiptsById->get($entry->reference_id);
                $note = 'Goods received'.($gr?->po_number ? ' against '.$gr->po_number : '');
            }
            $entry->note = $note ?: ucfirst(str_replace('_', ' ', (string) $entry->reference_type));
            $entry->balance_after_paise = $running;

            return $entry;
        })->sortByDesc('created_at')->values();

        $totalAmount = (int) $orders->sum('total_paise');
        $totalPaid = (int) $orders->sum('paid_paise');
        $totalDue = (int) $orders->sum('due_paise');

        $rfqs = Schema::hasTable('purchase_rfq_suppliers')
            ? DB::table('purchase_rfq_suppliers')
                ->join('purchase_rfqs', 'purchase_rfqs.id', '=', 'purchase_rfq_suppliers.rfq_id')
                ->leftJoin('stores', 'stores.id', '=', 'purchase_rfqs.store_id')
                ->where('purchase_rfq_suppliers.supplier_id', $supplier->id)
                ->orderByDesc('purchase_rfqs.created_at')
                ->get([
                    'purchase_rfqs.*',
                    'purchase_rfq_suppliers.status as supplier_rfq_status',
                    'purchase_rfq_suppliers.quotation_id',
                    'stores.name as delivery_location_name',
                ])
                ->map(function ($r) {
                    $r->lines = $r->lines_json ? json_decode((string) $r->lines_json, true) : [];

                    return $r;
                })
            : collect();

        $returnReplacements = Schema::hasTable('supplier_return_replacements')
            ? DB::table('supplier_return_replacements as r')
                ->leftJoin('store_items as si', 'si.id', '=', 'r.store_item_id')
                ->leftJoin('purchase_orders as po', 'po.id', '=', 'r.purchase_order_id')
                ->where('r.supplier_id', $supplier->id)
                ->orderByDesc('r.created_at')
                ->get([
                    'r.*',
                    'si.sku',
                    'si.name_override as item_name',
                    'po.number as po_number',
                ])
                ->map(function ($rr) {
                    $rr->timeline = $rr->timeline_json ? json_decode((string) $rr->timeline_json, true) : [];

                    return $rr;
                })
            : collect();

        unset($supplier->portal_password_hash);

        return [
            'supplier' => $supplier,
            'tenant' => $tenant,
            'summary' => [
                'pos_count' => $orders->count(),
                'rfqs_count' => $rfqs->count(),
                'returns_count' => $returnReplacements->count(),
                'total_amount_paise' => $totalAmount,
                'paid_paise' => $totalPaid,
                'due_paise' => $totalDue,
            ],
            'rfqs' => $rfqs,
            'purchase_orders' => $enrichedOrders,
            'return_replacements' => $returnReplacements,
            'ledger' => $ledger,
            'payments' => $payments->values(),
            'returns' => $returnsQuery,
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private function applySupplierPoUpdate(object $order, array $data): array
    {
        $updates = ['updated_at' => now()];
        if ($data['action'] === 'acknowledge' && in_array($order->status, ['draft', 'submitted', 'sent', 'ordered', 'pending'], true)) {
            $updates['status'] = 'approved';
        }
        $noteText = trim((string) ($data['notes'] ?? ''));
        if ($data['action'] === 'acknowledge' && $noteText === '') {
            $noteText = 'Order acknowledged by supplier';
        }
        if ($data['action'] === 'dispatch') {
            $dispatchSuffix = 'Dispatched'.(! empty($data['dispatch_date']) ? ' on '.$data['dispatch_date'] : '');
            $noteText = $noteText !== '' ? "{$dispatchSuffix}: {$noteText}" : $dispatchSuffix;
            if (in_array($order->status, ['draft', 'submitted', 'approved', 'ordered', 'pending'], true)) {
                $updates['status'] = 'sent';
            }
        }
        if ($noteText !== '') {
            $existingNotes = $order->notes ? $order->notes.' | ' : '';
            $updates['notes'] = $existingNotes.'Supplier ('.now()->format('Y-m-d').'): '.$noteText;
        }

        DB::table('purchase_orders')->where('id', $order->id)->update($updates);

        return ['success' => true, 'purchase_order' => DB::table('purchase_orders')->where('id', $order->id)->first()];
    }

    /**
     * GET /api/v1/purchases/catalog
     * Returns ALL retailer products across stores for Create/Edit Purchase product search & barcode scan.
     */
    public function purchaseCatalog(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id);
        $q = trim((string) $request->query('q', ''));
        $barcode = trim((string) $request->query('barcode', ''));
        $storeId = trim((string) $request->query('store_id', ''));
        $limit = max(1, min(100, (int) $request->query('per_page', 100)));

        $query = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($join): void {
                $join->on('sb.store_item_id', '=', 'si.id')
                    ->on('sb.store_id', '=', 'si.store_id');
            })
            ->where('si.tenant_id', $tenantId)
            ->where('si.status', 'active')
            ->whereNull('si.deleted_at');

        $resolver = app(PermissionResolver::class);
        $assignedStoreIds = $resolver->assignedStoreIdsForRequest($request, $tenantId);

        if ($storeId !== '') {
            if ($denied = $resolver->assertStoreAllowed($request, $storeId, $tenantId)) {
                return $denied;
            }
            $query->where('si.store_id', $storeId);
        } elseif ($assignedStoreIds !== null) {
            $query->whereIn('si.store_id', $assignedStoreIds);
        }

        if ($barcode !== '') {
            $query->where(function ($sub) use ($barcode): void {
                $sub->where('si.sku', $barcode);
                if (Schema::hasColumn('store_items', 'barcode')) {
                    $sub->orWhere('si.barcode', $barcode);
                }
            });
        } elseif ($q !== '') {
            $like = '%'.strtolower($q).'%';
            $query->where(function ($sub) use ($like): void {
                $sub->whereRaw('LOWER(COALESCE(si.name_override, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(si.sku) LIKE ?', [$like]);
                if (Schema::hasColumn('store_items', 'barcode')) {
                    $sub->orWhereRaw('LOWER(COALESCE(si.barcode, \'\')) LIKE ?', [$like]);
                }
            });
        }

        $select = [
            'si.id',
            'si.store_id',
            'si.sku',
            DB::raw('COALESCE(si.name_override, si.sku) as name'),
            'si.cost_paise',
            DB::raw('COALESCE(sb.on_hand, 0) as stock'),
        ];
        if (Schema::hasColumn('store_items', 'barcode')) {
            $select[] = 'si.barcode';
        }
        if (Schema::hasColumn('store_items', 'gst_bps')) {
            $select[] = 'si.gst_bps';
        }

        $rows = $query->orderBy('name')->limit($limit)->get($select);

        return ApiResponse::ok(['items' => $rows]);
    }

    /**
     * PUT /api/v1/purchases/{purchase}
     * Edit Purchase (retailer only, allowed prior to order confirmation).
     * Net Unit Cost remains read-only from All Products; only Quantity, Tax, Discount, Shipping, Reference, Note are editable.
     */
    public function updatePurchase(Request $request, string $purchase): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id);
        $po = DB::table('purchase_orders')->where('id', $purchase)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        $stage = (string) ($po->lifecycle_stage ?? 'po_created');
        $poStatus = (string) ($po->status ?? 'draft');
        if (
            ! in_array($stage, ['po_created', 'quotation_sent'], true)
            || in_array($poStatus, ['approved', 'sent', 'dispatched', 'delivered', 'partially_received', 'fully_received', 'received', 'closed', 'cancelled'], true)
        ) {
            return ApiResponse::error(
                'validation.locked',
                "Purchase order cannot be edited once it has reached stage '{$stage}' / status '{$poStatus}'.",
                422
            );
        }

        $data = $request->validate([
            'supplier_id' => ['nullable', 'uuid'],
            'store_id' => ['nullable', 'uuid'],
            'date' => ['nullable', 'date'],
            'order_reference' => ['nullable', 'string', 'max:120'],
            'order_tax_rate' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'discount_paise' => ['nullable', 'integer', 'min:0'],
            'shipping_paise' => ['nullable', 'integer', 'min:0'],
            'notes' => ['nullable', 'string', 'max:1000'],
            'update_item_costs' => ['nullable', 'boolean'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.store_item_id' => ['required', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
            'lines.*.cost_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.unit_cost_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.discount_paise' => ['nullable', 'integer', 'min:0'],
            'lines.*.tax_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
        ]);

        // SUP-09: Validate cross-tenant ownership of supplier_id and store_id
        if (! empty($data['supplier_id'])) {
            $supExists = DB::table('suppliers')
                ->where('id', $data['supplier_id'])
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $supExists) {
                return ApiResponse::error('resource.not_found', 'Supplier not found for this business.', 404);
            }
        }
        if (! empty($data['store_id'])) {
            $storeExists = Store::query()->where('id', $data['store_id'])->where('tenant_id', $tenantId)->exists();
            if (! $storeExists) {
                return ApiResponse::error('resource.not_found', 'Store not found for this business.', 404);
            }
            if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $data['store_id'], $tenantId)) {
                return $denied;
            }
        }

        $beforePo = [
            'supplier_id' => $po->supplier_id,
            'store_id' => $po->store_id,
            'order_reference' => $po->order_reference ?? null,
            'order_tax_rate' => (float) ($po->order_tax_rate ?? 0),
            'discount_paise' => (int) ($po->discount_paise ?? 0),
            'shipping_paise' => (int) ($po->shipping_paise ?? 0),
            'total_paise' => (int) ($po->total_paise ?? 0),
            'notes' => $po->notes ?? null,
        ];
        $effectiveSupplierId = ! empty($data['supplier_id']) ? (string) $data['supplier_id'] : (string) $po->supplier_id;

        $updated = DB::transaction(function () use ($po, $poStatus, $tenantId, $data, $effectiveSupplierId) {
            DB::table('purchase_order_lines')->where('purchase_order_id', $po->id)->delete();

            $linesBaseSubtotal = 0;
            $linesTaxTotal = 0;
            foreach ($data['lines'] as $line) {
                $item = DB::table('store_items')
                    ->where('id', $line['store_item_id'])
                    ->where('tenant_id', $tenantId)
                    ->first();
                if (! $item) {
                    throw new RuntimeException('Item not found: '.$line['store_item_id']);
                }
                $negotiatedCost = (int) ($line['unit_cost_paise'] ?? 0);
                $submittedCost = (int) ($line['cost_paise'] ?? 0);
                if ($negotiatedCost > 0) {
                    $costPaise = $negotiatedCost;
                } elseif ($poStatus === 'draft' && $submittedCost > 0) {
                    $costPaise = $submittedCost;
                } else {
                    // Cost hierarchy using effective (new) supplier_id: supplier_products > catalog cost_paise > 0
                    $supplierMappedCost = 0;
                    if ($effectiveSupplierId !== '' && Schema::hasTable('supplier_products')) {
                        $supplierMappedCost = (int) (DB::table('supplier_products')
                            ->where('tenant_id', $tenantId)
                            ->where('supplier_id', $effectiveSupplierId)
                            ->where('store_item_id', $item->id)
                            ->value('purchase_price_paise') ?? 0);
                    }
                    $costPaise = $supplierMappedCost > 0
                        ? $supplierMappedCost
                        : ((int) ($item->cost_paise ?? 0) ?: $submittedCost);
                }
                $qty = (float) $line['qty'];
                $lineDiscount = (int) ($line['discount_paise'] ?? 0);
                $taxBps = (int) ($line['tax_bps'] ?? 0);
                $base = max(0, (int) round($qty * $costPaise) - $lineDiscount);
                $lineTax = (int) round($base * ($taxBps / 10000));
                $subtotal = $base + $lineTax;
                $linesBaseSubtotal += $base;
                $linesTaxTotal += $lineTax;

                DB::table('purchase_order_lines')->insert([
                    'id' => (string) Str::uuid7(),
                    'purchase_order_id' => $po->id,
                    'store_item_id' => $item->id,
                    'qty' => $qty,
                    'cost_paise' => $costPaise,
                    'discount_paise' => $lineDiscount,
                    'tax_bps' => $taxBps,
                    'subtotal_paise' => $subtotal,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            // SUP-08: Eliminate tax-on-tax compounding (apply order_tax_rate only on pre-tax base when no line tax)
            $orderDiscount = (int) ($data['discount_paise'] ?? $po->discount_paise ?? 0);
            $shipping = (int) ($data['shipping_paise'] ?? $po->shipping_paise ?? 0);
            $orderTaxRate = (float) ($data['order_tax_rate'] ?? $po->order_tax_rate ?? 0);
            $taxableBase = max(0, $linesBaseSubtotal - $orderDiscount);
            $orderTaxPaise = ($orderTaxRate > 0 && $linesTaxTotal === 0) ? (int) round($taxableBase * ($orderTaxRate / 100)) : 0;
            $totalPaise = $taxableBase + $linesTaxTotal + $orderTaxPaise + $shipping;

            $updates = [
                'supplier_id' => $data['supplier_id'] ?? $po->supplier_id,
                'store_id' => $data['store_id'] ?? $po->store_id,
                'order_reference' => $data['order_reference'] ?? $po->order_reference,
                'order_tax_rate' => $orderTaxRate,
                'order_tax_paise' => $orderTaxPaise,
                'discount_paise' => $orderDiscount,
                'shipping_paise' => $shipping,
                'total_paise' => $totalPaise,
                'notes' => array_key_exists('notes', $data) ? $data['notes'] : $po->notes,
                'updated_at' => now(),
            ];
            if (! empty($data['date'])) {
                $updates['created_at'] = $data['date'].' '.now()->toTimeString();
            }

            DB::table('purchase_orders')->where('id', $po->id)->update($updates);

            return DB::table('purchase_orders')->where('id', $po->id)->first();
        });

        $afterPo = [
            'supplier_id' => $updated->supplier_id,
            'store_id' => $updated->store_id,
            'order_reference' => $updated->order_reference ?? null,
            'order_tax_rate' => (float) ($updated->order_tax_rate ?? 0),
            'discount_paise' => (int) ($updated->discount_paise ?? 0),
            'shipping_paise' => (int) ($updated->shipping_paise ?? 0),
            'total_paise' => (int) ($updated->total_paise ?? 0),
            'notes' => $updated->notes ?? null,
        ];
        $poDiff = SettingsDiffHelper::diff($beforePo, $afterPo);
        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'purchases',
            action: 'purchase.updated',
            entityType: 'purchase_order',
            entityId: (string) $po->id,
            entityLabel: (string) ($po->number ?? $po->id),
            before: $poDiff['before'],
            after: $poDiff['after'],
            metadata: ['lines_count' => count($data['lines'])],
            request: $request,
            storeId: ! empty($updated->store_id) ? (string) $updated->store_id : null,
        );

        return ApiResponse::ok($updated);
    }

    /**
     * GET /api/v1/purchases/grn-by-qr/{token}
     * Strictly read-only lookup for Supplier Delivery QR -> opens GRN pop-up with line verification & remaining qty.
     */
    public function grnByQr(Request $request, string $token): JsonResponse
    {
        return $this->buildGrnByQrResponse($request, $token, false);
    }

    /**
     * POST /api/v1/purchases/grn-by-qr/{token}/confirm
     * Records explicit delivery QR scan acknowledgement inside a row-locked transaction.
     */
    public function confirmGrnByQr(Request $request, string $token): JsonResponse
    {
        return $this->buildGrnByQrResponse($request, $token, true);
    }

    private function buildGrnByQrResponse(Request $request, string $token, bool $recordScan): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id);
        $cleanToken = trim($token);
        if ($cleanToken === '') {
            return ApiResponse::error('resource.not_found', 'Invalid or expired delivery QR code.', 404);
        }

        $po = DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->where('delivery_qr_token', $cleanToken)
            ->first();

        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Invalid or expired delivery QR code.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }
        if (in_array((string) ($po->status ?? ''), ['fully_received', 'received', 'closed', 'cancelled'], true)) {
            return ApiResponse::error(
                'conflict.po_already_received',
                "This purchase order is already '{$po->status}' and its delivery QR is no longer valid.",
                409
            );
        }

        if ($recordScan) {
            $po = DB::transaction(function () use ($po, $tenantId, $request) {
                $locked = DB::table('purchase_orders')
                    ->where('id', $po->id)
                    ->where('tenant_id', $tenantId)
                    ->lockForUpdate()
                    ->first();
                if (! $locked || in_array((string) ($locked->status ?? ''), ['fully_received', 'received', 'closed', 'cancelled'], true)) {
                    return null;
                }
                DB::table('purchase_orders')->where('id', $locked->id)->update([
                    'delivery_qr_scanned_at' => now(),
                    'delivery_qr_scanned_by' => $request->user()?->id,
                    'updated_at' => now(),
                ]);

                return DB::table('purchase_orders')->where('id', $locked->id)->first();
            });
            if (! $po) {
                return ApiResponse::error('conflict.po_already_received', 'This purchase order is no longer open for GRN receipt.', 409);
            }
        }

        $supplier = DB::table('suppliers')->where('id', $po->supplier_id)->first();
        if ($supplier) {
            unset($supplier->portal_password_hash, $supplier->portal_token);
        }
        $store = DB::table('stores')->where('id', $po->store_id)->first();

        $receivedByItem = Schema::hasTable('goods_receipt_lines') && Schema::hasTable('goods_receipts')
            ? DB::table('goods_receipt_lines as grl')
                ->join('goods_receipts as gr', 'gr.id', '=', 'grl.goods_receipt_id')
                ->where('gr.purchase_order_id', $po->id)
                ->groupBy('grl.store_item_id')
                ->selectRaw('grl.store_item_id, COALESCE(SUM(grl.qty), 0) as qty_sum')
                ->pluck('qty_sum', 'store_item_id')
                ->map(static fn ($v): float => (float) $v)
                ->all()
            : [];

        $lines = DB::table('purchase_order_lines as l')
            ->leftJoin('store_items as si', 'si.id', '=', 'l.store_item_id')
            ->where('l.purchase_order_id', $po->id)
            ->get([
                'l.id',
                'l.store_item_id',
                DB::raw('COALESCE(si.name_override, si.sku) as product_name'),
                'si.sku',
                'l.qty',
                'l.cost_paise',
                'l.subtotal_paise',
            ])
            ->map(static function (object $line) use ($receivedByItem): object {
                $ordered = (float) ($line->qty ?? 0);
                $received = (float) ($receivedByItem[(string) ($line->store_item_id ?? '')] ?? 0.0);
                $line->received_qty = $received;
                $line->remaining_qty = max(0.0, round($ordered - $received, 4));

                return $line;
            })
            ->values();

        return ApiResponse::ok([
            'purchase_order' => $po,
            'supplier' => $supplier,
            'store' => $store,
            'lines' => $lines,
            'grn_pdf_url' => UrlResolver::apiUrl("/api/v1/purchases/{$po->id}/grn/pdf"),
        ]);
    }

    /**
     * GET /api/v1/purchases/{purchase}/pdf  &  /grn/pdf
     */
    public function downloadPurchasePdf(Request $request, string $purchase)
    {
        return $this->renderPoDocumentPdf($request, $purchase, 'Purchase Order');
    }

    public function downloadGrnPdf(Request $request, string $purchase)
    {
        return $this->renderPoDocumentPdf($request, $purchase, 'Goods Received Note (GRN)', true);
    }

    private function renderPoDocumentPdf(Request $request, string $purchase, string $docType, bool $useGrnLines = false)
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id);
        $po = DB::table('purchase_orders')->where('id', $purchase)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }

        // SUP-07: Enforce locked-supplier ownership so Supplier A can NEVER download Supplier B's PO/GRN PDF
        $userId = $request->user()?->id ? (string) $request->user()->id : null;
        if ($userId && Schema::hasColumn('suppliers', 'user_id')) {
            $activeSupplier = DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->whereNull('deleted_at')
                ->first(['id']);
            $hasDeletedSupplier = ! $activeSupplier && DB::table('suppliers')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $userId)
                ->whereNotNull('deleted_at')
                ->exists();
            $hasSupplierRole = Schema::hasTable('model_has_roles') && Schema::hasTable('roles')
                && DB::table('model_has_roles as mhr')
                    ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                    ->where('mhr.model_id', $userId)
                    ->where('r.tenant_id', $tenantId)
                    ->whereRaw('LOWER(r.name) = ?', ['supplier'])
                    ->exists();
            $isSupplierActor = $activeSupplier !== null || $hasDeletedSupplier || $hasSupplierRole || (string) ($request->user()?->kind ?? '') === 'supplier';

            if ($isSupplierActor) {
                if (! $activeSupplier || (string) $po->supplier_id !== (string) $activeSupplier->id) {
                    return ApiResponse::error('auth.forbidden', 'You do not have permission to access this supplier document.', 403);
                }
            } elseif ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
                return $denied;
            }
        } elseif ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }

        $supplier = DB::table('suppliers')->where('id', $po->supplier_id)->first();
        $store = DB::table('stores')->where('id', $po->store_id)->first();

        $docNumber = (string) $po->number;
        $docDate = date('d M Y', strtotime((string) $po->created_at));
        $docTotalPaise = (int) ($po->total_paise ?? 0);
        $lines = [];

        if ($useGrnLines && Schema::hasTable('goods_receipts') && Schema::hasTable('goods_receipt_lines')) {
            $grnId = trim((string) $request->query('grn_id', ''));
            $grnQuery = DB::table('goods_receipts')
                ->where('purchase_order_id', $po->id)
                ->where('tenant_id', $tenantId);
            if ($grnId !== '') {
                $grnQuery->where('id', $grnId);
            }
            $grn = $grnQuery->orderByDesc('created_at')->first();
            if ($grn) {
                $docNumber = ! empty($grn->grn_number) ? (string) $grn->grn_number : ("GRN-{$po->number}");
                $docDate = date('d M Y', strtotime((string) $grn->created_at));
                $grnLines = DB::table('goods_receipt_lines as gl')
                    ->leftJoin('store_items as si', 'si.id', '=', 'gl.store_item_id')
                    ->where('gl.goods_receipt_id', $grn->id)
                    ->get([
                        DB::raw('COALESCE(si.name_override, si.sku) as name'),
                        'si.sku',
                        'gl.qty',
                        'gl.cost_paise as unit_cost_paise',
                        'gl.expires_on',
                        'gl.exception',
                        'gl.exception_qty',
                    ]);
                $poTaxByItem = DB::table('purchase_order_lines')
                    ->where('purchase_order_id', $po->id)
                    ->pluck('tax_bps', 'store_item_id');

                $grnLineTotal = 0;
                foreach ($grnLines as $gl) {
                    $qty = (float) $gl->qty;
                    $unitCost = (int) ($gl->unit_cost_paise ?? 0);
                    $sub = (int) round($qty * $unitCost);
                    $grnLineTotal += $sub;
                    $metaSuffix = [];
                    if (! empty($gl->expires_on)) {
                        $metaSuffix[] = 'Exp: '.$gl->expires_on;
                    }
                    if (! empty($gl->exception)) {
                        $metaSuffix[] = strtoupper((string) $gl->exception).($gl->exception_qty ? ' x'.$gl->exception_qty : '');
                    }
                    $lines[] = [
                        'name' => trim((string) $gl->name.($metaSuffix !== [] ? ' ('.implode(', ', $metaSuffix).')' : '')),
                        'sku' => (string) ($gl->sku ?? ''),
                        'qty' => $qty,
                        'unit_cost_paise' => $unitCost,
                        'tax_bps' => 0,
                        'subtotal_paise' => $sub,
                    ];
                }
                $docTotalPaise = (isset($grn->good_total_paise) && (int) $grn->good_total_paise > 0)
                    ? (int) $grn->good_total_paise
                    : $grnLineTotal;
            }
        }

        if ($lines === []) {
            $lines = DB::table('purchase_order_lines as l')
                ->leftJoin('store_items as si', 'si.id', '=', 'l.store_item_id')
                ->where('l.purchase_order_id', $po->id)
                ->get([
                    DB::raw('COALESCE(si.name_override, si.sku) as name'),
                    'si.sku',
                    'l.qty',
                    'l.cost_paise as unit_cost_paise',
                    'l.tax_bps',
                    'l.subtotal_paise',
                ])
                ->map(fn ($r) => (array) $r)
                ->all();
        }

        $bytes = app(DocumentPdfService::class)->renderProcurementDocPdf($docType, [
            'number' => $docNumber,
            'date' => $docDate,
            'status' => PurchaseLifecycleStateMachine::retailerLabel((string) ($po->lifecycle_stage ?? 'po_created')),
            'buyer_name' => $store->name ?? 'Retailer',
            'buyer_address' => $store->address_line ?? '',
            'buyer_gstin' => $store->gstin ?? '',
            'supplier_name' => $supplier->name ?? 'Supplier',
            'supplier_phone' => $supplier->phone ?? '',
            'supplier_email' => $supplier->email ?? '',
            'supplier_gstin' => $supplier->gstin ?? '',
            'delivery_date' => $po->supplier_delivery_date ?? $po->expected_delivery_date ?? '',
            'notes' => $po->notes ?? '',
            'lines' => $lines,
            'tax_paise' => (int) ($po->order_tax_paise ?? 0),
            'discount_paise' => (int) ($po->discount_paise ?? 0),
            'shipping_paise' => (int) ($po->shipping_paise ?? 0),
            'total_paise' => $docTotalPaise,
        ]);

        $safe = preg_replace('/[^A-Za-z0-9\-_]/', '_', $docNumber);

        return response($bytes, 200, [
            'Content-Type' => 'application/pdf',
            'Content-Disposition' => "attachment; filename=\"{$safe}.pdf\"",
        ]);
    }

    /**
     * POST /api/v1/purchases/{purchase}/notify
     * Real WhatsApp / Email / SMS notification for a Purchase Order via TenantNotificationService.
     */
    public function notifyPurchase(Request $request, string $purchase): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id);
        $data = $request->validate([
            'channel' => ['required', 'in:whatsapp,email,sms'],
        ]);

        $po = DB::table('purchase_orders')->where('id', $purchase)->where('tenant_id', $tenantId)->first();
        if (! $po) {
            return ApiResponse::error('resource.not_found', 'Purchase order not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) ($po->store_id ?? ''), $tenantId)) {
            return $denied;
        }
        $supplier = DB::table('suppliers')->where('id', $po->supplier_id)->first();
        if (! $supplier) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        $notifier = app(TenantNotificationService::class);
        $totalFmt = 'Rs. '.number_format(((int) $po->total_paise) / 100, 2);
        $msg = "Purchase Order {$po->number} ({$totalFmt}). Please review and respond in your Supplier Portal.";
        $opts = ['store_id' => (string) $po->store_id, 'event_key' => 'po.manual_notify', 'reference_id' => (string) $po->id];

        if ($data['channel'] === 'whatsapp') {
            $phone = trim((string) ($supplier->whatsapp_number ?: $supplier->phone ?? ''));
            $res = $notifier->sendWhatsAppText($tenantId, $phone, $msg, $opts);
        } elseif ($data['channel'] === 'email') {
            $email = trim((string) ($supplier->email ?? ''));
            $htmlMsg = '<p>'.htmlspecialchars($msg, ENT_QUOTES, 'UTF-8').'</p>';
            $res = $notifier->sendEmail($tenantId, $email, "Purchase Order {$po->number}", $htmlMsg, $opts);
        } else {
            $phone = trim((string) ($supplier->phone ?: ($supplier->whatsapp_number ?? '')));
            $res = $notifier->sendTenantSmsOrFallback($tenantId, $phone, $msg, $opts);
        }

        $sent = (bool) ($res['sent'] ?? in_array($res['status'] ?? '', ['sent', 'logged'], true));
        if (! $sent) {
            return ApiResponse::error('notification.failed', (string) ($res['detail'] ?? 'Notification not sent.'), 422);
        }

        return ApiResponse::ok($res);
    }

    /**
     * GET /api/v1/suppliers/{supplier}/permissions
     * Manage role-based permissions for a supplier (editable only from All Suppliers page).
     */
    public function supplierPermissions(Request $request, string $supplier): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id);
        $row = DB::table('suppliers')->where('id', $supplier)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        $catalog = [
            ['code' => 'supplier.dashboard', 'label' => 'Supplier Dashboard', 'description' => 'View supplier KPIs, active POs, and pending actions.'],
            ['code' => 'supplier.orders', 'label' => 'Supplier Purchase Orders', 'description' => 'View POs, confirm orders, set delivery dates, and mark delivered.'],
            ['code' => 'supplier.quotations', 'label' => 'Create & Manage Quotations', 'description' => 'Submit and update quotations against retailer purchase orders.'],
            ['code' => 'supplier.status_board', 'label' => 'Order Status Board', 'description' => 'View delivery pipeline and order status timeline.'],
        ];

        $assigned = array_column($catalog, 'code');
        $roleName = 'supplier_'.$row->id;
        $defaultStore = Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        $storeSettings = is_array($defaultStore?->settings) ? $defaultStore->settings : [];
        $rolePermsMap = is_array($storeSettings['role_permissions'] ?? null) ? $storeSettings['role_permissions'] : [];
        if (isset($rolePermsMap[$roleName]) && is_array($rolePermsMap[$roleName])) {
            $assigned = $rolePermsMap[$roleName];
        } elseif (isset($rolePermsMap['supplier']) && is_array($rolePermsMap['supplier'])) {
            $assigned = $rolePermsMap['supplier'];
        }

        return ApiResponse::ok([
            'supplier_id' => $row->id,
            'supplier_name' => $row->name,
            'has_login' => ! empty($row->user_id),
            'catalog' => $catalog,
            'permissions' => array_values($assigned),
        ]);
    }

    /**
     * PUT /api/v1/suppliers/{supplier}/permissions
     */
    public function updateSupplierPermissions(Request $request, string $supplier): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?? $request->user()?->tenant_id);
        $row = DB::table('suppliers')->where('id', $supplier)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Supplier not found.', 404);
        }

        $allowed = ['supplier.dashboard', 'supplier.orders', 'supplier.quotations', 'supplier.status_board'];
        $data = $request->validate([
            'permissions' => ['present', 'array'],
            'permissions.*' => ['string', 'in:'.implode(',', $allowed)],
        ]);

        $selected = array_values(array_unique($data['permissions']));
        $roleName = 'supplier_'.$row->id;

        // Persist in default store's settings.role_permissions (canonical source read by PermissionResolver)
        $defaultStore = Store::query()->where('tenant_id', $tenantId)->orderByDesc('is_default')->first();
        if ($defaultStore) {
            $settings = is_array($defaultStore->settings) ? $defaultStore->settings : [];
            if (! isset($settings['role_permissions']) || ! is_array($settings['role_permissions'])) {
                $settings['role_permissions'] = [];
            }
            $settings['role_permissions'][$roleName] = $selected;
            $defaultStore->settings = $settings;
            $defaultStore->save();
        }

        $role = DB::table('roles')->where('tenant_id', $tenantId)->where('name', $roleName)->first();
        if (! $role) {
            $roleId = (string) Str::uuid7();
            DB::table('roles')->insert([
                'id' => $roleId,
                'tenant_id' => $tenantId,
                'name' => $roleName,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        } else {
            $roleId = (string) $role->id;
        }

        if (! empty($row->user_id) && Schema::hasTable('model_has_roles')) {
            DB::table('model_has_roles')
                ->where('model_id', $row->user_id)
                ->where('tenant_id', $tenantId)
                ->delete();
            DB::table('model_has_roles')->insert([
                'id' => (string) Str::uuid7(),
                'role_id' => $roleId,
                'model_type' => 'App\\Modules\\Identity\\Models\\User',
                'model_id' => $row->user_id,
                'tenant_id' => $tenantId,
                'store_id' => null,
            ]);
        }

        return ApiResponse::ok([
            'supplier_id' => $row->id,
            'permissions' => $selected,
        ]);
    }

    private function store(Request $request, string $storeId): Store|JsonResponse
    {
        $store = Store::query()->find($storeId);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($request->user()?->kind === 'platform') {
            if ($request->hasSession() && $request->session()->get('tenant_id') !== $store->tenant_id) {
                $request->session()->put('tenant_id', $store->tenant_id);
            }

            return $store;
        }

        if ($store->tenant_id !== $request->session()->get('tenant_id')) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, (string) $store->id, (string) $store->tenant_id)) {
            return $denied;
        }

        return $store;
    }
}
