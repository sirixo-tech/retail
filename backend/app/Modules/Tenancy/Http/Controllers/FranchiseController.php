<?php

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Http\Controllers\PortalAuthController;
use App\Modules\Identity\Models\User;
use App\Modules\Inventory\Actions\PostStock;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Modules\Tenancy\Support\FranchiseAccess;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessModules;
use App\Support\PortalTokenRevocation;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class FranchiseController
{
    public function __construct(
        private LoginUser $login,
        private PaymentGatewayService $gateways,
    ) {}

    public function overview(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $tenant = Tenant::query()->find($tenantId);
        if (! $tenant) {
            return ApiResponse::error('resource.not_found', 'Store account not found.', 404);
        }

        $this->ensureDefaultPlans($tenantId);

        $plans = $this->formattedPlans($tenantId);
        $franchises = DB::table('franchises')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->get();

        $storesById = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get()
            ->keyBy('id');

        $pendingByFranchise = DB::table('franchise_payments')
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['pending', 'overdue'])
            ->selectRaw('franchise_id, coalesce(sum(total_paise), 0) as total_due')
            ->groupBy('franchise_id')
            ->pluck('total_due', 'franchise_id');

        $paidByFranchise = DB::table('franchise_payments')
            ->where('tenant_id', $tenantId)
            ->where('status', 'paid')
            ->selectRaw('franchise_id, coalesce(sum(total_paise), 0) as total_paid')
            ->groupBy('franchise_id')
            ->pluck('total_paid', 'franchise_id');

        $openMaintByFranchise = DB::table('franchise_maintenance_logs')
            ->where('tenant_id', $tenantId)
            ->whereIn('status', ['open', 'in_progress', 'scheduled'])
            ->selectRaw('franchise_id, count(*) as cnt')
            ->groupBy('franchise_id')
            ->pluck('cnt', 'franchise_id');

        $planNames = collect($plans)->pluck('name', 'id');

        $items = $franchises->map(function ($f) use ($storesById, $planNames, $pendingByFranchise, $paidByFranchise, $openMaintByFranchise) {
            $store = $storesById->get($f->store_id);
            $monthStart = now()->startOfMonth();
            $monthSalesPaise = (int) DB::table('sales')
                ->where('store_id', $f->store_id)
                ->where('status', '!=', 'voided')
                ->where('created_at', '>=', $monthStart)
                ->sum('total_paise')
                + (int) DB::table('orders')
                    ->where('store_id', $f->store_id)
                    ->whereNotIn('status', ['rejected', 'cancelled'])
                    ->whereNull('sale_id')
                    ->where('created_at', '>=', $monthStart)
                    ->sum('total_paise');
            $proofs = $this->decodeJsonArray($f->proofs);

            return [
                'id' => $f->id,
                'store_id' => $f->store_id,
                'franchise_code' => $f->franchise_code,
                'status' => $f->status,
                'branch_name' => $store?->name ?? 'Franchise Outlet',
                'branch_code' => $store?->code ?? '',
                'public_slug' => $store?->public_slug ?? '',
                'city' => $store?->city ?? '',
                'address_line' => $store?->address_line ?? '',
                'owner_name' => $f->owner_name,
                'owner_email' => $f->owner_email,
                'owner_phone' => $f->owner_phone,
                'legal_entity_name' => $f->legal_entity_name,
                'gstin' => $f->gstin ?: ($store?->gstin ?? null),
                'pan_number' => $f->pan_number,
                'aadhaar_or_gov_id' => $f->aadhaar_or_gov_id,
                'trade_license_number' => $f->trade_license_number,
                'franchise_plan_id' => $f->franchise_plan_id,
                'plan_name' => $f->franchise_plan_id ? ($planNames[$f->franchise_plan_id] ?? 'Custom Plan') : 'Custom Plan',
                'billing_cycle' => $f->billing_cycle,
                'plan_fee_paise' => (int) $f->plan_fee_paise,
                'setup_fee_paise' => (int) $f->setup_fee_paise,
                'security_deposit_paise' => (int) $f->security_deposit_paise,
                'royalty_bps' => (int) $f->royalty_bps,
                'latitude' => $f->latitude !== null ? (float) $f->latitude : null,
                'longitude' => $f->longitude !== null ? (float) $f->longitude : null,
                'map_url' => $f->map_url,
                'territory_name' => $f->territory_name,
                'territory_radius_km' => (float) ($f->territory_radius_km ?? 5),
                'agreement_start_date' => $f->agreement_start_date,
                'agreement_end_date' => $f->agreement_end_date,
                'next_billing_date' => $f->next_billing_date,
                'month_sales_paise' => $monthSalesPaise,
                'estimated_royalty_paise' => (int) round($monthSalesPaise * ((int) $f->royalty_bps) / 10000),
                'pending_payments_paise' => (int) ($pendingByFranchise[$f->id] ?? 0),
                'collected_payments_paise' => (int) ($paidByFranchise[$f->id] ?? 0),
                'open_maintenance_count' => (int) ($openMaintByFranchise[$f->id] ?? 0),
                'proofs_count' => count($proofs),
                'verified_proofs_count' => collect($proofs)->filter(fn ($p) => ! empty($p['verified']))->count(),
                'proofs' => $proofs,
                'notes' => $f->notes,
                'created_at' => $f->created_at,
            ];
        })->values();

        return ApiResponse::ok([
            'franchises' => $items,
            'plans' => $plans,
            'access_policy' => $this->login->resolveFranchiseAccessPolicy($tenant),
            'owner_gateways' => $this->activeOwnerGateways($tenantId),
            'stats' => [
                'total_franchises' => $items->count(),
                'active_franchises' => $items->where('status', 'active')->count(),
                'pending_payments_paise' => (int) $items->sum('pending_payments_paise'),
                'collected_payments_paise' => (int) $items->sum('collected_payments_paise'),
                'open_maintenance_count' => (int) $items->sum('open_maintenance_count'),
                'total_month_sales_paise' => (int) $items->sum('month_sales_paise'),
            ],
        ]);
    }

    public function plans(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $this->ensureDefaultPlans($tenantId);

        return ApiResponse::ok($this->formattedPlans($tenantId));
    }

    public function storePlan(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'code' => ['nullable', 'string', 'max:60'],
            'description' => ['nullable', 'string', 'max:1000'],
            'billing_cycle' => ['required', Rule::in(['monthly', 'yearly', 'quarterly'])],
            'price_rupees' => ['nullable', 'numeric', 'min:0'],
            'price_paise' => ['nullable', 'integer', 'min:0'],
            'setup_fee_rupees' => ['nullable', 'numeric', 'min:0'],
            'setup_fee_paise' => ['nullable', 'integer', 'min:0'],
            'security_deposit_rupees' => ['nullable', 'numeric', 'min:0'],
            'security_deposit_paise' => ['nullable', 'integer', 'min:0'],
            'royalty_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'royalty_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'marketing_fee_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'territory_radius_km' => ['nullable', 'numeric', 'min:0.5', 'max:500'],
            'features' => ['nullable', 'array'],
            'is_active' => ['nullable', 'boolean'],
        ]);

        $code = strtoupper(trim((string) ($data['code'] ?? '')));
        if ($code === '') {
            $base = strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $data['name']) ?: 'PLAN', 0, 8));
            $code = $base.'-'.strtoupper(Str::random(3));
        }

        if (DB::table('franchise_plans')->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
            $code .= '-'.rand(10, 99);
        }

        $pricePaise = isset($data['price_paise'])
            ? (int) $data['price_paise']
            : (int) round(((float) ($data['price_rupees'] ?? 0)) * 100);
        $setupPaise = isset($data['setup_fee_paise'])
            ? (int) $data['setup_fee_paise']
            : (int) round(((float) ($data['setup_fee_rupees'] ?? 0)) * 100);
        $depositPaise = isset($data['security_deposit_paise'])
            ? (int) $data['security_deposit_paise']
            : (int) round(((float) ($data['security_deposit_rupees'] ?? 0)) * 100);
        $royaltyBps = isset($data['royalty_bps'])
            ? (int) $data['royalty_bps']
            : (int) round(((float) ($data['royalty_percent'] ?? 0)) * 100);
        $marketingBps = (int) round(((float) ($data['marketing_fee_percent'] ?? 0)) * 100);

        $id = (string) Str::uuid7();
        DB::table('franchise_plans')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim($data['name']),
            'code' => $code,
            'description' => $data['description'] ?? null,
            'billing_cycle' => $data['billing_cycle'],
            'price_paise' => $pricePaise,
            'setup_fee_paise' => $setupPaise,
            'security_deposit_paise' => $depositPaise,
            'royalty_bps' => $royaltyBps,
            'marketing_fee_bps' => $marketingBps,
            'territory_radius_km' => (float) ($data['territory_radius_km'] ?? 5.0),
            'features' => json_encode(array_values(array_filter(array_map('strval', (array) ($data['features'] ?? []))))),
            'is_active' => (bool) ($data['is_active'] ?? true),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok($this->formatPlan(DB::table('franchise_plans')->where('id', $id)->first()), 201);
    }

    public function updatePlan(Request $request, string $planId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $plan = DB::table('franchise_plans')->where('tenant_id', $tenantId)->where('id', $planId)->first();
        if (! $plan) {
            return ApiResponse::error('resource.not_found', 'Franchise plan not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:120'],
            'description' => ['nullable', 'string', 'max:1000'],
            'billing_cycle' => ['sometimes', Rule::in(['monthly', 'yearly', 'quarterly'])],
            'price_rupees' => ['nullable', 'numeric', 'min:0'],
            'price_paise' => ['nullable', 'integer', 'min:0'],
            'setup_fee_rupees' => ['nullable', 'numeric', 'min:0'],
            'setup_fee_paise' => ['nullable', 'integer', 'min:0'],
            'security_deposit_rupees' => ['nullable', 'numeric', 'min:0'],
            'security_deposit_paise' => ['nullable', 'integer', 'min:0'],
            'royalty_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'royalty_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'marketing_fee_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'territory_radius_km' => ['nullable', 'numeric', 'min:0.5', 'max:500'],
            'features' => ['nullable', 'array'],
            'is_active' => ['nullable', 'boolean'],
        ]);

        $updates = ['updated_at' => now()];
        if (isset($data['name'])) {
            $updates['name'] = trim($data['name']);
        }
        if (array_key_exists('description', $data)) {
            $updates['description'] = $data['description'];
        }
        if (isset($data['billing_cycle'])) {
            $updates['billing_cycle'] = $data['billing_cycle'];
        }
        if (isset($data['price_paise']) || isset($data['price_rupees'])) {
            $updates['price_paise'] = isset($data['price_paise'])
                ? (int) $data['price_paise']
                : (int) round(((float) ($data['price_rupees'] ?? 0)) * 100);
        }
        if (isset($data['setup_fee_paise']) || isset($data['setup_fee_rupees'])) {
            $updates['setup_fee_paise'] = isset($data['setup_fee_paise'])
                ? (int) $data['setup_fee_paise']
                : (int) round(((float) ($data['setup_fee_rupees'] ?? 0)) * 100);
        }
        if (isset($data['security_deposit_paise']) || isset($data['security_deposit_rupees'])) {
            $updates['security_deposit_paise'] = isset($data['security_deposit_paise'])
                ? (int) $data['security_deposit_paise']
                : (int) round(((float) ($data['security_deposit_rupees'] ?? 0)) * 100);
        }
        if (isset($data['royalty_bps']) || isset($data['royalty_percent'])) {
            $updates['royalty_bps'] = isset($data['royalty_bps'])
                ? (int) $data['royalty_bps']
                : (int) round(((float) ($data['royalty_percent'] ?? 0)) * 100);
        }
        if (isset($data['marketing_fee_percent'])) {
            $updates['marketing_fee_bps'] = (int) round(((float) $data['marketing_fee_percent']) * 100);
        }
        if (isset($data['territory_radius_km'])) {
            $updates['territory_radius_km'] = (float) $data['territory_radius_km'];
        }
        if (array_key_exists('features', $data)) {
            $updates['features'] = json_encode(array_values(array_filter(array_map('strval', (array) ($data['features'] ?? [])))));
        }
        if (array_key_exists('is_active', $data)) {
            $updates['is_active'] = (bool) $data['is_active'];
        }

        DB::table('franchise_plans')->where('id', $planId)->update($updates);

        return ApiResponse::ok($this->formatPlan(DB::table('franchise_plans')->where('id', $planId)->first()));
    }

    public function destroyPlan(Request $request, string $planId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $plan = DB::table('franchise_plans')->where('tenant_id', $tenantId)->where('id', $planId)->first();
        if (! $plan) {
            return ApiResponse::error('resource.not_found', 'Franchise plan not found.', 404);
        }
        if (DB::table('franchises')->where('tenant_id', $tenantId)->where('franchise_plan_id', $planId)->exists()) {
            DB::table('franchise_plans')->where('id', $planId)->update(['is_active' => false, 'updated_at' => now()]);

            return ApiResponse::ok(['deactivated' => true, 'message' => 'Plan has active franchises so it was marked inactive.']);
        }

        DB::table('franchise_plans')->where('id', $planId)->delete();

        return ApiResponse::ok(['deleted' => true]);
    }

    /**
     * Create a new branch in Franchise Mode OR convert an existing branch into a franchise.
     */
    public function enroll(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $tenant = Tenant::query()->find($tenantId);
        if (! $tenant) {
            return ApiResponse::error('resource.not_found', 'Tenant not found.', 404);
        }

        $data = $request->validate([
            // Optional existing branch ID to convert
            'store_id' => ['nullable', 'uuid'],
            // Location fields
            'name' => ['required_without:store_id', 'nullable', 'string', 'max:120'],
            'code' => ['nullable', 'string', 'max:20'],
            'public_slug' => ['nullable', 'string', 'max:60'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'address_line' => ['nullable', 'string', 'max:255'],
            'city' => ['nullable', 'string', 'max:80'],
            'state_code' => ['nullable', 'string', 'max:20'],
            'pincode' => ['nullable', 'string', 'max:12'],
            'timezone' => ['nullable', 'string', 'max:60'],
            'contact_phone' => ['nullable', 'string', 'max:24'],
            'contact_email' => ['nullable', 'email', 'max:160'],
            // Franchise partner credentials & KYC
            'owner_name' => ['required', 'string', 'max:140'],
            'owner_email' => ['required', 'email', 'max:180'],
            'owner_password' => ['required', 'string', 'min:6', 'max:120'],
            'owner_phone' => ['nullable', 'string', 'max:32'],
            'legal_entity_name' => ['nullable', 'string', 'max:180'],
            'franchise_gstin' => ['nullable', 'string', 'max:24'],
            'pan_number' => ['nullable', 'string', 'max:24'],
            'aadhaar_or_gov_id' => ['nullable', 'string', 'max:60'],
            'trade_license_number' => ['nullable', 'string', 'max:80'],
            // Franchise plan & commercial terms
            'franchise_plan_id' => ['nullable', 'uuid'],
            'billing_cycle' => ['nullable', Rule::in(['monthly', 'yearly', 'quarterly'])],
            'plan_fee_rupees' => ['nullable', 'numeric', 'min:0'],
            'setup_fee_rupees' => ['nullable', 'numeric', 'min:0'],
            'security_deposit_rupees' => ['nullable', 'numeric', 'min:0'],
            'royalty_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            // Map & territory
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'map_url' => ['nullable', 'string', 'max:500'],
            'territory_name' => ['nullable', 'string', 'max:140'],
            'territory_radius_km' => ['nullable', 'numeric', 'min:0.5', 'max:500'],
            // Agreement dates & proofs
            'agreement_start_date' => ['nullable', 'date'],
            'agreement_end_date' => ['nullable', 'date'],
            'logo_url' => ['nullable', 'string', 'max:500'],
            'proofs' => ['nullable', 'array'],
            'notes' => ['nullable', 'string', 'max:2000'],
            'copy_catalog' => ['nullable', 'boolean'],
            'generate_initial_invoice' => ['nullable', 'boolean'],
        ]);

        $ownerEmail = strtolower(trim($data['owner_email']));

        // Ensure store_id belongs to tenant and isn't already a franchise
        $existingStore = null;
        if (! empty($data['store_id'])) {
            $existingStore = Store::query()->where('tenant_id', $tenantId)->where('id', $data['store_id'])->first();
            if (! $existingStore) {
                return ApiResponse::error('resource.not_found', 'Selected branch was not found in your store.', 404);
            }
            if (DB::table('franchises')->where('store_id', $existingStore->id)->exists()) {
                return ApiResponse::error('conflict.already_franchise', 'This branch is already configured as a franchise.', 422);
            }
        } else {
            // Plan limit check for new branch creation
            $count = Store::query()->where('tenant_id', $tenantId)->count();
            $storeLimit = app(Entitlement::class)->value($tenantId, 'limit.stores');
            if ($storeLimit > 0 && $count >= $storeLimit) {
                return ApiResponse::error(
                    'plan.limit_reached',
                    "Your plan limit of {$storeLimit} location(s) has been reached. Upgrade your plan to add more franchise branches.",
                    422
                );
            }
        }

        // Check email conflict if user is platform admin, already a franchisee, or already an owner/staff member
        $existingUser = User::query()->where('email', $ownerEmail)->first();
        if ($existingUser) {
            if ($existingUser->kind === 'platform') {
                return ApiResponse::error('conflict.email_reserved', 'This email belongs to a platform administrator and cannot be used for a franchise partner.', 422);
            }
            $alreadyOtherFranchise = DB::table('franchises')
                ->where('franchise_user_id', $existingUser->id)
                ->exists();
            if ($alreadyOtherFranchise) {
                return ApiResponse::error('conflict.duplicate_email', 'A franchise account with this login email already exists. Use a unique email for each franchise partner.', 422);
            }
            $belongsToSameTenant = DB::table('staff_profiles')
                ->where('user_id', $existingUser->id)
                ->where('tenant_id', $tenantId)
                ->exists()
                || DB::table('model_has_roles')
                    ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                    ->where('model_has_roles.model_id', $existingUser->id)
                    ->where('model_has_roles.tenant_id', $tenantId)
                    ->where('roles.name', 'owner')
                    ->exists();
            if ($belongsToSameTenant) {
                return ApiResponse::error(
                    'conflict.owner_email',
                    'This email belongs to an existing store owner or staff member of your workspace. Enter a separate login email for the franchise partner.',
                    422
                );
            }
            $belongsToOtherTenant = DB::table('staff_profiles')
                ->where('user_id', $existingUser->id)
                ->where('tenant_id', '!=', $tenantId)
                ->exists();
            if ($belongsToOtherTenant) {
                return ApiResponse::error('conflict.duplicate_email', 'This email is already registered under another store workspace. Use a distinct email for the franchise partner.', 422);
            }
        }

        $plan = null;
        if (! empty($data['franchise_plan_id'])) {
            $plan = DB::table('franchise_plans')
                ->where('tenant_id', $tenantId)
                ->where('id', $data['franchise_plan_id'])
                ->first();
        }

        $billingCycle = $data['billing_cycle'] ?? ($plan?->billing_cycle ?? 'monthly');
        $planFeePaise = isset($data['plan_fee_rupees'])
            ? (int) round((float) $data['plan_fee_rupees'] * 100)
            : (int) ($plan?->price_paise ?? 0);
        $setupFeePaise = isset($data['setup_fee_rupees'])
            ? (int) round((float) $data['setup_fee_rupees'] * 100)
            : (int) ($plan?->setup_fee_paise ?? 0);
        $depositPaise = isset($data['security_deposit_rupees'])
            ? (int) round((float) $data['security_deposit_rupees'] * 100)
            : (int) ($plan?->security_deposit_paise ?? 0);
        $royaltyBps = isset($data['royalty_percent'])
            ? (int) round((float) $data['royalty_percent'] * 100)
            : (int) ($plan?->royalty_bps ?? 500);
        $radiusKm = isset($data['territory_radius_km'])
            ? (float) $data['territory_radius_km']
            : (float) ($plan?->territory_radius_km ?? 5.0);

        $startDate = $data['agreement_start_date'] ?? now()->toDateString();
        $endDate = $data['agreement_end_date'] ?? now()->addYear()->toDateString();
        $nextBillingDate = match ($billingCycle) {
            'yearly' => now()->addYear()->toDateString(),
            'quarterly' => now()->addMonths(3)->toDateString(),
            default => now()->addMonth()->toDateString(),
        };

        if (! empty($data['map_url']) && ! $this->isSafeUrlOrDataUri((string) $data['map_url'], false)) {
            return ApiResponse::error('validation.invalid_url', 'Invalid map URL scheme. Only http(s) or relative paths are allowed.', 422);
        }
        if (! empty($data['logo_url']) && ! $this->isSafeUrlOrDataUri((string) $data['logo_url'], false)) {
            return ApiResponse::error('validation.invalid_url', 'Invalid logo URL scheme. Only http(s) or relative paths are allowed.', 422);
        }
        if ($proofUrlError = $this->validateProofUrls($data['proofs'] ?? [])) {
            return $proofUrlError;
        }

        $normalizedProofs = $this->normalizeProofs($data['proofs'] ?? [], [
            'pan_number' => $data['pan_number'] ?? null,
            'aadhaar_or_gov_id' => $data['aadhaar_or_gov_id'] ?? null,
            'trade_license_number' => $data['trade_license_number'] ?? null,
            'gstin' => $data['franchise_gstin'] ?? ($data['gstin'] ?? null),
        ], true);

        $result = DB::transaction(function () use (
            $tenantId,
            $tenant,
            $data,
            $existingStore,
            $existingUser,
            $ownerEmail,
            $plan,
            $billingCycle,
            $planFeePaise,
            $setupFeePaise,
            $depositPaise,
            $royaltyBps,
            $radiusKm,
            $startDate,
            $endDate,
            $nextBillingDate,
            $normalizedProofs
        ) {
            // 1. Create or update branch (Store)
            if ($existingStore) {
                $store = $existingStore;
                if (! empty($data['name'])) {
                    $store->name = trim($data['name']);
                }
                if (! empty($data['address_line'])) {
                    $store->address_line = $data['address_line'];
                }
                if (! empty($data['city'])) {
                    $store->city = $data['city'];
                }
                if (! empty($data['state_code'])) {
                    $store->state_code = $data['state_code'];
                }
                if (! empty($data['pincode'])) {
                    $store->pincode = $data['pincode'];
                }
                if (! empty($data['timezone'])) {
                    $store->timezone = $data['timezone'];
                }
                if (isset($data['latitude'])) {
                    $store->lat = (float) $data['latitude'];
                }
                if (isset($data['longitude'])) {
                    $store->lng = (float) $data['longitude'];
                }
                if (! empty($data['franchise_gstin']) || ! empty($data['gstin'])) {
                    $store->gstin = strtoupper(trim((string) ($data['franchise_gstin'] ?: $data['gstin'])));
                }
                $settings = is_array($store->settings) ? $store->settings : [];
                if (! empty($data['contact_phone']) || ! empty($data['owner_phone'])) {
                    $settings['contact_phone'] = $data['contact_phone'] ?? $data['owner_phone'];
                }
                if (! empty($data['contact_email']) || $ownerEmail) {
                    $settings['contact_email'] = $data['contact_email'] ?? $ownerEmail;
                }
                $store->settings = $settings;
                $store->save();
            } else {
                $branchName = trim((string) $data['name']);
                $code = strtoupper(trim((string) ($data['code'] ?? '')));
                if ($code === '') {
                    $code = strtoupper(substr(preg_replace('/[^A-Za-z0-9]/', '', $branchName), 0, 5)) ?: 'FR';
                }
                $baseCode = substr($code, 0, 14);
                $suffix = 1;
                while (Store::withTrashed()->where('tenant_id', $tenantId)->where('code', $code)->exists()) {
                    $code = substr($baseCode, 0, 12).$suffix;
                    $suffix++;
                }

                $slug = strtolower(trim((string) ($data['public_slug'] ?? '')));
                if ($slug === '') {
                    $slug = Str::slug($branchName) ?: 'franchise';
                }
                $baseSlug = $slug;
                $slugSuffix = 1;
                while (Store::withTrashed()->where('public_slug', $slug)->exists()) {
                    $slug = $baseSlug.'-'.$slugSuffix;
                    $slugSuffix++;
                }

                $store = Store::query()->create([
                    'tenant_id' => $tenantId,
                    'name' => $branchName,
                    'code' => $code,
                    'public_slug' => $slug,
                    'gstin' => strtoupper(trim((string) ($data['franchise_gstin'] ?? ($data['gstin'] ?? ($tenant->gstin ?? ''))))) ?: null,
                    'address_line' => $data['address_line'] ?? null,
                    'city' => $data['city'] ?? config('brand.default_city'),
                    'state_code' => $data['state_code'] ?? 'KA',
                    'pincode' => $data['pincode'] ?? null,
                    'lat' => isset($data['latitude']) ? (float) $data['latitude'] : null,
                    'lng' => isset($data['longitude']) ? (float) $data['longitude'] : null,
                    'timezone' => $data['timezone'] ?? 'Asia/Kolkata',
                    'gst_pricing_mode' => 'inclusive',
                    'round_to_rupee' => true,
                    'status' => 'active',
                    'is_default' => false,
                    'settings' => [
                        'contact_phone' => $data['contact_phone'] ?? ($data['owner_phone'] ?? null),
                        'contact_email' => $data['contact_email'] ?? $ownerEmail,
                        'global_marketplace' => ['listed' => true],
                    ],
                ]);

                // Provision counter, invoice series, and warehouse department
                $counterId = (string) Str::uuid7();
                DB::table('counters')->insert([
                    'id' => $counterId,
                    'store_id' => $store->id,
                    'tenant_id' => $tenantId,
                    'name' => 'Franchise POS 01',
                    'code' => 'T1',
                    'status' => 'active',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('invoice_series')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'counter_id' => $counterId,
                    'fiscal_year' => '2026-27',
                    'prefix' => $code.'-',
                    'next_number' => 1,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('warehouse_departments')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'name' => 'Main Warehouse',
                    'counter_name' => 'Franchise Dispatch',
                    'code' => 'WH1',
                    'sort_order' => 0,
                    'is_active' => true,
                    'is_default' => true,
                    'accepts_pos' => true,
                    'accepts_online' => true,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                // Clone brand catalog into the new franchise store when requested
                if (($data['copy_catalog'] ?? true) !== false) {
                    $this->cloneDefaultCatalogToStore($tenantId, $store->id);
                }
            }

            // 2. Create or update Franchise Taker User + Staff Profile + Role
            if ($existingUser) {
                $existingUser->update([
                    'name' => trim($data['owner_name']),
                    'phone_e164' => $data['owner_phone'] ?? $existingUser->phone_e164,
                    'password' => Hash::make($data['owner_password']),
                    'status' => 'active',
                    'must_change_password' => false,
                ]);
                $franchiseUser = $existingUser;
            } else {
                $franchiseUser = User::query()->create([
                    'name' => trim($data['owner_name']),
                    'email' => $ownerEmail,
                    'phone_e164' => $data['owner_phone'] ?? null,
                    'kind' => 'staff',
                    'password' => Hash::make($data['owner_password']),
                    'status' => 'active',
                    'must_change_password' => false,
                ]);
            }

            $existingStaffProfile = DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->where('user_id', $franchiseUser->id)
                ->first();
            if ($existingStaffProfile) {
                DB::table('staff_profiles')->where('id', $existingStaffProfile->id)->update([
                    'display_name' => 'Franchise Partner · '.$store->code,
                    'status' => 'active',
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('staff_profiles')->insert([
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'user_id' => $franchiseUser->id,
                    'display_name' => 'Franchise Partner · '.$store->code,
                    'status' => 'active',
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            $roleId = DB::table('roles')->where('tenant_id', $tenantId)->where('name', 'manager')->value('id')
                ?? DB::table('roles')->where('tenant_id', $tenantId)->orderBy('name')->value('id');
            if ($roleId && ! DB::table('model_has_roles')->where('tenant_id', $tenantId)->where('model_id', $franchiseUser->id)->exists()) {
                DB::table('model_has_roles')->insert([
                    'id' => (string) Str::uuid7(),
                    'role_id' => $roleId,
                    'model_type' => User::class,
                    'model_id' => $franchiseUser->id,
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            // 3. Create Franchise Record
            $nextNumber = DB::table('franchises')->where('tenant_id', $tenantId)->count() + 1;
            $franchiseCode = 'FR-'.str_pad((string) $nextNumber, 3, '0', STR_PAD_LEFT);
            while (DB::table('franchises')->where('tenant_id', $tenantId)->where('franchise_code', $franchiseCode)->exists()) {
                $nextNumber++;
                $franchiseCode = 'FR-'.str_pad((string) $nextNumber, 3, '0', STR_PAD_LEFT);
            }

            $franchiseId = (string) Str::uuid7();
            $lat = isset($data['latitude']) ? (float) $data['latitude'] : null;
            $lng = isset($data['longitude']) ? (float) $data['longitude'] : null;
            $mapUrl = $data['map_url'] ?? ($lat !== null && $lng !== null ? "https://www.google.com/maps?q={$lat},{$lng}" : null);

            DB::table('franchises')->insert([
                'id' => $franchiseId,
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'franchise_user_id' => $franchiseUser->id,
                'franchise_plan_id' => $plan?->id,
                'franchise_code' => $franchiseCode,
                'status' => 'active',
                'owner_name' => trim($data['owner_name']),
                'owner_email' => $ownerEmail,
                'owner_phone' => $data['owner_phone'] ?? null,
                'legal_entity_name' => $data['legal_entity_name'] ?? trim($data['owner_name']),
                'gstin' => strtoupper(trim((string) ($data['franchise_gstin'] ?? ($store->gstin ?? '')))) ?: null,
                'pan_number' => strtoupper(trim((string) ($data['pan_number'] ?? ''))) ?: null,
                'aadhaar_or_gov_id' => trim((string) ($data['aadhaar_or_gov_id'] ?? '')) ?: null,
                'trade_license_number' => trim((string) ($data['trade_license_number'] ?? '')) ?: null,
                'latitude' => $lat,
                'longitude' => $lng,
                'map_url' => $mapUrl,
                'territory_name' => $data['territory_name'] ?? ($store->city ? "{$store->city} Zone" : $store->name),
                'territory_radius_km' => $radiusKm,
                'billing_cycle' => $billingCycle,
                'plan_fee_paise' => $planFeePaise,
                'setup_fee_paise' => $setupFeePaise,
                'security_deposit_paise' => $depositPaise,
                'royalty_bps' => $royaltyBps,
                'agreement_start_date' => $startDate,
                'agreement_end_date' => $endDate,
                'next_billing_date' => $nextBillingDate,
                'proofs' => json_encode($normalizedProofs),
                'notes' => $data['notes'] ?? null,
                'metadata' => json_encode(['converted_from_existing_branch' => $existingStore !== null]),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $storeSettings = is_array($store->settings) ? $store->settings : [];
            $storeSettings['franchise'] = [
                'id' => $franchiseId,
                'franchise_code' => $franchiseCode,
                'owner_name' => trim($data['owner_name']),
                'owner_email' => $ownerEmail,
                'plan_id' => $plan?->id,
            ];
            $store->settings = $storeSettings;
            $store->save();

            // 4. Generate initial onboarding & first-cycle invoices when requested
            if (($data['generate_initial_invoice'] ?? true) !== false) {
                if ($setupFeePaise > 0) {
                    $this->createInvoiceRecord(
                        $tenantId,
                        $franchiseId,
                        $store->id,
                        'setup_fee',
                        'Franchise Onboarding & Brand License Fee',
                        'One-time franchise onboarding, brand launch & setup fee',
                        $setupFeePaise,
                        now()->toDateString()
                    );
                }
                if ($planFeePaise > 0) {
                    $cycleLabel = $billingCycle === 'yearly' ? 'Annual Plan' : ($billingCycle === 'quarterly' ? 'Quarterly Plan' : 'Monthly Plan');
                    $this->createInvoiceRecord(
                        $tenantId,
                        $franchiseId,
                        $store->id,
                        'plan_subscription',
                        ($plan?->name ?? 'Franchise Plan')." ({$cycleLabel})",
                        'Recurring franchise subscription fee',
                        $planFeePaise,
                        now()->addDays(7)->toDateString(),
                        now()->format('M Y')
                    );
                }
            }

            return [
                'franchise_id' => $franchiseId,
                'franchise_code' => $franchiseCode,
                'store' => $store,
                'portal_login_email' => $ownerEmail,
            ];
        });

        AuditLog::write($tenantId, $request->user()?->id, 'franchise.enrolled', $result['franchise_id']);

        return ApiResponse::ok($result, 201);
    }

    public function show(Request $request, string $franchiseId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $franchise = DB::table('franchises')->where('tenant_id', $tenantId)->where('id', $franchiseId)->first();
        if (! $franchise) {
            return ApiResponse::error('resource.not_found', 'Franchise not found.', 404);
        }

        return ApiResponse::ok($this->buildFranchisePayload($tenantId, $franchise, $request->session()->get('impersonating_franchise_id') === $franchise->id));
    }

    public function update(Request $request, string $franchiseId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $franchise = DB::table('franchises')->where('tenant_id', $tenantId)->where('id', $franchiseId)->first();
        if (! $franchise) {
            return ApiResponse::error('resource.not_found', 'Franchise not found.', 404);
        }

        $data = $request->validate([
            'status' => ['sometimes', Rule::in(['active', 'pending_verification', 'suspended'])],
            'owner_name' => ['sometimes', 'string', 'max:140'],
            'owner_phone' => ['nullable', 'string', 'max:32'],
            'owner_password' => ['nullable', 'string', 'min:6', 'max:120'],
            'legal_entity_name' => ['nullable', 'string', 'max:180'],
            'gstin' => ['nullable', 'string', 'max:24'],
            'pan_number' => ['nullable', 'string', 'max:24'],
            'aadhaar_or_gov_id' => ['nullable', 'string', 'max:60'],
            'trade_license_number' => ['nullable', 'string', 'max:80'],
            'franchise_plan_id' => ['nullable', 'uuid'],
            'billing_cycle' => ['nullable', Rule::in(['monthly', 'yearly', 'quarterly'])],
            'plan_fee_rupees' => ['nullable', 'numeric', 'min:0'],
            'setup_fee_rupees' => ['nullable', 'numeric', 'min:0'],
            'security_deposit_rupees' => ['nullable', 'numeric', 'min:0'],
            'royalty_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'map_url' => ['nullable', 'string', 'max:500'],
            'logo_url' => ['nullable', 'string', 'max:500'],
            'territory_name' => ['nullable', 'string', 'max:140'],
            'territory_radius_km' => ['nullable', 'numeric', 'min:0.5', 'max:500'],
            'agreement_start_date' => ['nullable', 'date'],
            'agreement_end_date' => ['nullable', 'date'],
            'proofs' => ['nullable', 'array'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);

        if (! empty($data['map_url']) && ! $this->isSafeUrlOrDataUri((string) $data['map_url'], false)) {
            return ApiResponse::error('validation.invalid_url', 'Invalid map URL scheme. Only http(s) or relative paths are allowed.', 422);
        }
        if (! empty($data['logo_url']) && ! $this->isSafeUrlOrDataUri((string) $data['logo_url'], false)) {
            return ApiResponse::error('validation.invalid_url', 'Invalid logo URL scheme. Only http(s) or relative paths are allowed.', 422);
        }
        if (array_key_exists('proofs', $data) && ($proofUrlError = $this->validateProofUrls($data['proofs'] ?? []))) {
            return $proofUrlError;
        }

        $updates = ['updated_at' => now()];
        if (isset($data['status'])) {
            $updates['status'] = $data['status'];
        }
        if (isset($data['owner_name'])) {
            $updates['owner_name'] = trim($data['owner_name']);
        }
        if (array_key_exists('owner_phone', $data)) {
            $updates['owner_phone'] = $data['owner_phone'];
        }
        if (array_key_exists('legal_entity_name', $data)) {
            $updates['legal_entity_name'] = $data['legal_entity_name'];
        }
        if (array_key_exists('gstin', $data)) {
            $updates['gstin'] = $data['gstin'] ? strtoupper(trim($data['gstin'])) : null;
        }
        if (array_key_exists('pan_number', $data)) {
            $updates['pan_number'] = $data['pan_number'] ? strtoupper(trim($data['pan_number'])) : null;
        }
        if (array_key_exists('aadhaar_or_gov_id', $data)) {
            $updates['aadhaar_or_gov_id'] = $data['aadhaar_or_gov_id'];
        }
        if (array_key_exists('trade_license_number', $data)) {
            $updates['trade_license_number'] = $data['trade_license_number'];
        }
        if (array_key_exists('franchise_plan_id', $data)) {
            $updates['franchise_plan_id'] = $data['franchise_plan_id'];
        }
        if (isset($data['billing_cycle'])) {
            $updates['billing_cycle'] = $data['billing_cycle'];
        }
        if (isset($data['plan_fee_rupees'])) {
            $updates['plan_fee_paise'] = (int) round((float) $data['plan_fee_rupees'] * 100);
        }
        if (isset($data['setup_fee_rupees'])) {
            $updates['setup_fee_paise'] = (int) round((float) $data['setup_fee_rupees'] * 100);
        }
        if (isset($data['security_deposit_rupees'])) {
            $updates['security_deposit_paise'] = (int) round((float) $data['security_deposit_rupees'] * 100);
        }
        if (isset($data['royalty_percent'])) {
            $updates['royalty_bps'] = (int) round((float) $data['royalty_percent'] * 100);
        }
        if (array_key_exists('latitude', $data)) {
            $updates['latitude'] = $data['latitude'];
        }
        if (array_key_exists('longitude', $data)) {
            $updates['longitude'] = $data['longitude'];
        }
        if (array_key_exists('map_url', $data)) {
            $updates['map_url'] = $data['map_url'];
        }
        if (array_key_exists('territory_name', $data)) {
            $updates['territory_name'] = $data['territory_name'];
        }
        if (isset($data['territory_radius_km'])) {
            $updates['territory_radius_km'] = (float) $data['territory_radius_km'];
        }
        if (array_key_exists('agreement_start_date', $data)) {
            $updates['agreement_start_date'] = $data['agreement_start_date'];
        }
        if (array_key_exists('agreement_end_date', $data)) {
            $updates['agreement_end_date'] = $data['agreement_end_date'];
        }
        if (array_key_exists('notes', $data)) {
            $updates['notes'] = $data['notes'];
        }
        if (array_key_exists('proofs', $data)) {
            $updates['proofs'] = json_encode($this->normalizeProofs($data['proofs'] ?? []));
        }

        DB::table('franchises')->where('id', $franchiseId)->update($updates);

        $isTenantOwner = $franchise->franchise_user_id
            && DB::table('model_has_roles')
                ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                ->where('model_has_roles.model_id', $franchise->franchise_user_id)
                ->where('model_has_roles.tenant_id', $tenantId)
                ->where('roles.name', 'owner')
                ->exists();

        if ($franchise->franchise_user_id && ! $isTenantOwner && (! empty($data['owner_password']) || ! empty($data['owner_name']) || ! empty($data['status']))) {
            $userUpdates = [];
            if (! empty($data['owner_password'])) {
                $userUpdates['password'] = Hash::make($data['owner_password']);
            }
            if (! empty($data['owner_name'])) {
                $userUpdates['name'] = trim($data['owner_name']);
            }
            if (! empty($data['status'])) {
                $userUpdates['status'] = $data['status'] === 'suspended' ? 'suspended' : 'active';
            }
            if ($userUpdates !== []) {
                User::query()->where('id', $franchise->franchise_user_id)->update($userUpdates);
            }
        }

        $fresh = DB::table('franchises')->where('id', $franchiseId)->first();

        return ApiResponse::ok($this->buildFranchisePayload($tenantId, $fresh));
    }

    public function createPayment(Request $request, string $franchiseId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $franchise = DB::table('franchises')->where('tenant_id', $tenantId)->where('id', $franchiseId)->first();
        if (! $franchise) {
            return ApiResponse::error('resource.not_found', 'Franchise not found.', 404);
        }

        $data = $request->validate([
            'type' => ['required', Rule::in(['plan_subscription', 'setup_fee', 'security_deposit', 'royalty', 'maintenance', 'stock_supply', 'custom'])],
            'title' => ['required', 'string', 'max:180'],
            'description' => ['nullable', 'string', 'max:1000'],
            'period_label' => ['nullable', 'string', 'max:80'],
            'amount_rupees' => ['required', 'numeric', 'gt:0'],
            'due_date' => ['nullable', 'date'],
        ]);

        $amountPaise = (int) round((float) $data['amount_rupees'] * 100);
        $paymentId = $this->createInvoiceRecord(
            $tenantId,
            $franchise->id,
            $franchise->store_id,
            $data['type'],
            trim($data['title']),
            $data['description'] ?? null,
            $amountPaise,
            $data['due_date'] ?? now()->addDays(7)->toDateString(),
            $data['period_label'] ?? now()->format('M Y')
        );

        return ApiResponse::ok(DB::table('franchise_payments')->where('id', $paymentId)->first(), 201);
    }

    public function markPaymentPaid(Request $request, string $franchiseId, string $paymentId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $payment = DB::table('franchise_payments')
            ->where('tenant_id', $tenantId)
            ->where('franchise_id', $franchiseId)
            ->where('id', $paymentId)
            ->first();
        if (! $payment) {
            return ApiResponse::error('resource.not_found', 'Franchise payment not found.', 404);
        }

        $data = $request->validate([
            'payment_method' => ['nullable', 'string', 'max:40'],
            'gateway_provider' => ['nullable', 'string', 'max:40'],
            'gateway_reference' => ['nullable', 'string', 'max:160'],
        ]);

        DB::table('franchise_payments')->where('id', $paymentId)->update([
            'status' => 'paid',
            'payment_method' => $data['payment_method'] ?? 'bank_transfer',
            'gateway_provider' => $data['gateway_provider'] ?? 'manual',
            'gateway_reference' => $data['gateway_reference'] ?? ('SETTLED-'.strtoupper(Str::random(6))),
            'paid_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('franchise_payments')->where('id', $paymentId)->first());
    }

    public function createMaintenance(Request $request, string $franchiseId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $franchise = DB::table('franchises')->where('tenant_id', $tenantId)->where('id', $franchiseId)->first();
        if (! $franchise) {
            return ApiResponse::error('resource.not_found', 'Franchise not found.', 404);
        }

        return $this->insertMaintenanceTicket($request, $tenantId, $franchise, 'franchisor');
    }

    public function updateMaintenance(Request $request, string $franchiseId, string $ticketId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $ticket = DB::table('franchise_maintenance_logs')
            ->where('tenant_id', $tenantId)
            ->where('franchise_id', $franchiseId)
            ->where('id', $ticketId)
            ->first();
        if (! $ticket) {
            return ApiResponse::error('resource.not_found', 'Maintenance ticket not found.', 404);
        }

        $data = $request->validate([
            'status' => ['sometimes', Rule::in(['open', 'in_progress', 'scheduled', 'resolved', 'closed'])],
            'priority' => ['sometimes', Rule::in(['low', 'medium', 'high', 'critical'])],
            'assigned_to' => ['nullable', 'string', 'max:120'],
            'actual_cost_rupees' => ['nullable', 'numeric', 'min:0'],
            'scheduled_date' => ['nullable', 'date'],
            'resolution_notes' => ['nullable', 'string', 'max:2000'],
        ]);

        $updates = ['updated_at' => now()];
        if (isset($data['status'])) {
            $updates['status'] = $data['status'];
            if (in_array($data['status'], ['resolved', 'closed'], true) && ! $ticket->resolved_at) {
                $updates['resolved_at'] = now();
            }
        }
        if (isset($data['priority'])) {
            $updates['priority'] = $data['priority'];
        }
        if (array_key_exists('assigned_to', $data)) {
            $updates['assigned_to'] = $data['assigned_to'];
        }
        if (isset($data['actual_cost_rupees'])) {
            $updates['actual_cost_paise'] = (int) round((float) $data['actual_cost_rupees'] * 100);
        }
        if (array_key_exists('scheduled_date', $data)) {
            $updates['scheduled_date'] = $data['scheduled_date'];
        }
        if (array_key_exists('resolution_notes', $data)) {
            $updates['resolution_notes'] = $data['resolution_notes'];
        }

        DB::table('franchise_maintenance_logs')->where('id', $ticketId)->update($updates);

        return ApiResponse::ok(DB::table('franchise_maintenance_logs')->where('id', $ticketId)->first());
    }

    public function impersonate(Request $request, string $franchiseId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $franchise = DB::table('franchises')->where('tenant_id', $tenantId)->where('id', $franchiseId)->first();
        if (! $franchise) {
            return ApiResponse::error('resource.not_found', 'Franchise not found.', 404);
        }

        $actorId = (string) ($request->user()?->id ?? '');
        $token = $this->issueFranchiseToken((string) $franchise->id, $actorId, $tenantId, true);

        AuditLog::write($tenantId, $request->user()?->id, 'franchise.impersonated', $franchise->id);

        return ApiResponse::ok([
            'franchise_id' => $franchise->id,
            'store_id' => $franchise->store_id,
            'portal_token' => $token,
            'portal_url' => "/franchise-portal?franchise_id={$franchise->id}&impersonate=1",
        ]);
    }

    public function stopImpersonation(Request $request): JsonResponse
    {
        $rawToken = $this->extractPortalToken($request);
        if ($rawToken !== '') {
            PortalTokenRevocation::revoke('franchise', $rawToken, now()->addDays(30));
        }
        if ($request->hasSession()) {
            $request->session()->forget('impersonating_franchise_id');
        }

        return ApiResponse::ok([
            'stopped' => true,
            'redirect_to' => '/branches',
        ]);
    }

    /*
    |--------------------------------------------------------------------------
    | Franchise Taker Portal Endpoints (Dedicated Isolated Token Auth)
    |--------------------------------------------------------------------------
    */

    public function portalLogin(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $email = strtolower(trim($data['email']));
        $user = User::query()->where('email', $email)->where('kind', 'staff')->first();
        if (! $user || ! $user->password || ! Hash::check($data['password'], $user->password)) {
            return ApiResponse::error('auth.invalid_credentials', 'Invalid franchise partner email or password.', 401);
        }
        if ($user->status !== 'active') {
            return ApiResponse::error('auth.disabled', 'This franchise account is currently inactive.', 403);
        }

        $franchise = app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('franchises')->where('franchise_user_id', $user->id)->first()
        );
        if (! $franchise) {
            return ApiResponse::error('auth.not_franchisee', 'No franchise outlet is linked to these credentials.', 403);
        }
        if (! BusinessModules::isEnabledForTenant((string) $franchise->tenant_id, 'franchise')) {
            return ApiResponse::error('module.disabled', 'Franchise Partner Portal is disabled for this store.', 403);
        }
        if ($franchise->status === 'suspended') {
            return ApiResponse::error('franchise.suspended', 'This franchise license has been temporarily suspended by the brand owner.', 403);
        }
        if (! PortalAuthController::isMethodEnabled((string) $franchise->tenant_id, 'franchise', 'email_password')) {
            return ApiResponse::error('auth.method_disabled', 'Email & Password login is disabled for the Franchise Portal.', 403);
        }

        app(TenantContext::class)->setTenantId((string) $franchise->tenant_id);
        $token = $this->issueFranchiseToken((string) $franchise->id, (string) $user->id, (string) $franchise->tenant_id, false);
        $payload = $this->buildFranchisePayload((string) $franchise->tenant_id, $franchise, false);
        $payload['portal_token'] = $token;

        return ApiResponse::ok($payload);
    }

    public function portalLogout(Request $request): JsonResponse
    {
        $rawToken = $this->extractPortalToken($request);
        if ($rawToken !== '') {
            PortalTokenRevocation::revoke('franchise', $rawToken, now()->addDays(30));
        }

        return ApiResponse::ok(['logged_out' => true]);
    }

    public function portalDashboard(Request $request): JsonResponse
    {
        $resolved = $this->resolvePortalContext($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [$tenantId, $franchise, $isImpersonating] = $resolved;

        return ApiResponse::ok($this->buildFranchisePayload($tenantId, $franchise, $isImpersonating));
    }

    public function initiatePortalPayment(Request $request, string $paymentId): JsonResponse
    {
        $resolved = $this->resolvePortalContext($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [$tenantId, $franchise] = $resolved;

        $payment = DB::table('franchise_payments')
            ->where('tenant_id', $tenantId)
            ->where('franchise_id', $franchise->id)
            ->where('id', $paymentId)
            ->first();
        if (! $payment) {
            return ApiResponse::error('resource.not_found', 'Invoice not found for this franchise.', 404);
        }
        if ($payment->status === 'paid') {
            return ApiResponse::error('conflict.already_paid', 'This invoice is already paid.', 422);
        }

        $ownerStore = Store::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
        if (! $ownerStore) {
            return ApiResponse::error('resource.not_found', 'Parent store configuration not found.', 404);
        }

        $amountPaise = max(100, (int) $payment->total_paise);
        $orderRef = 'FRPAY-'.preg_replace('/[^A-Za-z0-9]/', '', (string) $payment->invoice_number);

        $gwResult = $this->gateways->generatePosQr($ownerStore, $amountPaise, $orderRef);

        if (! empty($gwResult['success'])) {
            return ApiResponse::ok([
                'payment_id' => $payment->id,
                'invoice_number' => $payment->invoice_number,
                'amount_paise' => $amountPaise,
                'gateway_configured' => true,
                'provider' => $gwResult['provider'] ?? 'upi',
                'transaction_id' => $gwResult['transaction_id'] ?? ('TXN-'.strtoupper(Str::random(10))),
                'qr_string' => $gwResult['qr_string'] ?? null,
                'vpa' => $gwResult['vpa'] ?? null,
                'payee_name' => $gwResult['payee_name'] ?? $ownerStore->name,
                'owner_gateways' => $this->activeOwnerGateways($tenantId),
            ]);
        }

        // If store owner has UPI/bank details or sandbox gateways without external response, still return active gateways summary
        $activeGateways = $this->activeOwnerGateways($tenantId);
        $fallbackTxn = 'FRTXN-'.strtoupper(Str::random(10));

        return ApiResponse::ok([
            'payment_id' => $payment->id,
            'invoice_number' => $payment->invoice_number,
            'amount_paise' => $amountPaise,
            'gateway_configured' => count($activeGateways) > 0,
            'provider' => $activeGateways[0]['provider'] ?? 'direct_gateway',
            'transaction_id' => $fallbackTxn,
            'qr_string' => null,
            'vpa' => $activeGateways[0]['upi_vpa'] ?? null,
            'payee_name' => $ownerStore->name,
            'owner_gateways' => $activeGateways,
            'message' => $gwResult['error'] ?? null,
        ]);
    }

    public function completePortalPayment(Request $request, string $paymentId): JsonResponse
    {
        $resolved = $this->resolvePortalContext($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [$tenantId, $franchise] = $resolved;

        $payment = DB::table('franchise_payments')
            ->where('tenant_id', $tenantId)
            ->where('franchise_id', $franchise->id)
            ->where('id', $paymentId)
            ->first();
        if (! $payment) {
            return ApiResponse::error('resource.not_found', 'Franchise payment not found.', 404);
        }

        if ($payment->status === 'paid') {
            return ApiResponse::error('conflict.already_paid', 'This invoice is already paid.', 422);
        }

        $data = $request->validate([
            'provider' => ['nullable', 'string', 'max:40'],
            'payment_method' => ['nullable', 'string', 'max:40'],
            'gateway_reference' => ['nullable', 'string', 'max:160'],
        ]);

        $ref = trim((string) ($data['gateway_reference'] ?? ''));
        $provider = trim((string) ($data['provider'] ?? ''));
        $methodLower = strtolower(trim((string) ($data['payment_method'] ?? '')));
        $providerLower = strtolower($provider);
        $isManualTransfer = in_array($methodLower, ['manual_utr', 'bank_transfer', 'cheque', 'neft', 'rtgs', 'imps'], true)
            || in_array($providerLower, ['manual', 'manual_utr', 'bank_transfer'], true);

        if ($isManualTransfer && $ref !== '') {
            $manualResult = DB::transaction(function () use ($tenantId, $franchise, $paymentId, $data, $provider, $ref): array {
                $locked = DB::table('franchise_payments')
                    ->where('tenant_id', $tenantId)
                    ->where('franchise_id', $franchise->id)
                    ->where('id', $paymentId)
                    ->lockForUpdate()
                    ->first();
                if (! $locked) {
                    return ['error' => 'not_found'];
                }
                if ($locked->status === 'paid') {
                    return ['error' => 'already_paid'];
                }
                DB::table('franchise_payments')->where('id', $paymentId)->update([
                    'status' => 'pending_verification',
                    'payment_method' => $data['payment_method'] ?? 'manual_utr',
                    'gateway_provider' => $provider !== '' ? $provider : 'manual_utr',
                    'gateway_reference' => $ref,
                    'updated_at' => now(),
                ]);

                return ['ok' => DB::table('franchise_payments')->where('id', $paymentId)->first()];
            });

            if (($manualResult['error'] ?? null) === 'already_paid') {
                return ApiResponse::error('conflict.already_paid', 'This invoice is already paid.', 422);
            }

            $actorId = $request->attributes->get('franchise_actor_id') ?: $request->user()?->id;
            AuditLog::write($tenantId, $actorId, 'franchise.payment_submitted', $payment->invoice_number);

            return ApiResponse::ok($manualResult['ok']);
        }

        $ownerStore = Store::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
        $expectedPaise = max(0, (int) $payment->total_paise);
        $paid = false;
        if ($ownerStore && $provider !== '' && $ref !== '') {
            try {
                $verified = $this->gateways->verifyPosQrStatus($ownerStore, $ref, $provider, $expectedPaise);
                $paidAmount = isset($verified['amount_paise']) && is_numeric($verified['amount_paise'])
                    ? (int) $verified['amount_paise']
                    : 0;
                $paid = ($verified['paid'] ?? false) === true
                    && $expectedPaise > 0
                    && $paidAmount >= $expectedPaise;
            } catch (\Throwable) {
                $paid = false;
            }
        }
        if (! $paid) {
            $actorId = $request->attributes->get('franchise_actor_id') ?: $request->user()?->id;
            AuditLog::write($tenantId, $actorId, 'franchise.payment_not_verified', $payment->invoice_number);

            return ApiResponse::error(
                'payment.not_verified',
                'Payment was not verified or paid amount did not match the invoice total.',
                422,
            );
        }

        // SEC-15: Atomic lock + single-use gateway_reference check inside DB::transaction()
        $settled = DB::transaction(function () use ($tenantId, $franchise, $paymentId, $data, $provider, $ref): array {
            $locked = DB::table('franchise_payments')
                ->where('tenant_id', $tenantId)
                ->where('franchise_id', $franchise->id)
                ->where('id', $paymentId)
                ->lockForUpdate()
                ->first();
            if (! $locked) {
                return ['error' => 'not_found'];
            }
            if ($locked->status === 'paid') {
                return ['error' => 'already_paid'];
            }

            $replayed = DB::table('franchise_payments')
                ->where('tenant_id', $tenantId)
                ->where('gateway_reference', $ref)
                ->where('status', 'paid')
                ->where('id', '!=', $paymentId)
                ->lockForUpdate()
                ->exists();
            if ($replayed) {
                return ['error' => 'replayed_reference'];
            }

            DB::table('franchise_payments')->where('id', $paymentId)->update([
                'status' => 'paid',
                'payment_method' => $data['payment_method'] ?? 'online_gateway',
                'gateway_provider' => $provider !== '' ? $provider : 'store_owner_gateway',
                'gateway_reference' => $ref,
                'paid_at' => now(),
                'updated_at' => now(),
            ]);

            return ['ok' => DB::table('franchise_payments')->where('id', $paymentId)->first()];
        });

        if (($settled['error'] ?? null) === 'already_paid') {
            return ApiResponse::error('conflict.already_paid', 'This invoice is already paid.', 422);
        }
        if (($settled['error'] ?? null) === 'replayed_reference') {
            return ApiResponse::error('payment.duplicate_reference', 'This payment reference has already been redeemed for another invoice.', 409);
        }

        $actorId = $request->attributes->get('franchise_actor_id') ?: $request->user()?->id;
        AuditLog::write($tenantId, $actorId, 'franchise.payment_completed', $payment->invoice_number);

        return ApiResponse::ok($settled['ok']);
    }

    public function createPortalMaintenance(Request $request): JsonResponse
    {
        $resolved = $this->resolvePortalContext($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [$tenantId, $franchise] = $resolved;

        return $this->insertMaintenanceTicket($request, $tenantId, $franchise, 'franchisee');
    }

    public function updatePortalProfile(Request $request): JsonResponse
    {
        $resolved = $this->resolvePortalContext($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [$tenantId, $franchise, $isImpersonating] = $resolved;

        $data = $request->validate([
            'owner_phone' => ['nullable', 'string', 'max:32'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'map_url' => ['nullable', 'string', 'max:500'],
            'logo_url' => ['nullable', 'string', 'max:500'],
            'territory_name' => ['nullable', 'string', 'max:140'],
            'proofs' => ['nullable', 'array'],
            'new_password' => ['nullable', 'string', 'min:6', 'max:120'],
        ]);

        if (! empty($data['map_url']) && ! $this->isSafeUrlOrDataUri((string) $data['map_url'], false)) {
            return ApiResponse::error('validation.invalid_url', 'Invalid map URL scheme. Only http(s) or relative paths are allowed.', 422);
        }
        if (! empty($data['logo_url']) && ! $this->isSafeUrlOrDataUri((string) $data['logo_url'], false)) {
            return ApiResponse::error('validation.invalid_url', 'Invalid logo URL scheme. Only http(s) or relative paths are allowed.', 422);
        }
        if (array_key_exists('proofs', $data) && ($proofUrlError = $this->validateProofUrls($data['proofs'] ?? []))) {
            return $proofUrlError;
        }

        $updates = ['updated_at' => now()];
        if (array_key_exists('owner_phone', $data)) {
            $updates['owner_phone'] = $data['owner_phone'];
        }
        if (array_key_exists('latitude', $data)) {
            $updates['latitude'] = $data['latitude'];
        }
        if (array_key_exists('longitude', $data)) {
            $updates['longitude'] = $data['longitude'];
        }
        if (array_key_exists('territory_name', $data)) {
            $updates['territory_name'] = $data['territory_name'];
        }
        if (array_key_exists('map_url', $data)) {
            $updates['map_url'] = $data['map_url'];
        } elseif (isset($data['latitude']) && isset($data['longitude'])) {
            $updates['map_url'] = "https://www.google.com/maps?q={$data['latitude']},{$data['longitude']}";
        }
        if (array_key_exists('proofs', $data)) {
            // CRIT-07: Non-approver franchisees cannot self-verify documents (`verified: true` is stripped/ignored).
            $existingProofs = $this->decodeJsonArray($franchise->proofs);
            $updates['proofs'] = json_encode($this->normalizeProofs(
                $data['proofs'] ?? [],
                [],
                (bool) $isImpersonating,
                $existingProofs,
            ));
        }
        DB::table('franchises')->where('id', $franchise->id)->update($updates);

        $isOwnerAccount = $franchise->franchise_user_id
            && FranchiseAccess::isTenantOwner($tenantId, (string) $franchise->franchise_user_id);
        if (! empty($data['new_password']) && $franchise->franchise_user_id && ! $isOwnerAccount) {
            User::query()->where('id', $franchise->franchise_user_id)->update([
                'password' => Hash::make($data['new_password']),
            ]);
        }

        $fresh = DB::table('franchises')->where('id', $franchise->id)->first();

        return ApiResponse::ok($this->buildFranchisePayload($tenantId, $fresh));
    }

    public function adjustPortalStock(Request $request): JsonResponse
    {
        $resolved = $this->resolvePortalContext($request);
        if ($resolved instanceof JsonResponse) {
            return $resolved;
        }
        [$tenantId, $franchise] = $resolved;

        $data = $request->validate([
            'store_item_id' => ['required', 'uuid'],
            'on_hand' => ['required', 'numeric', 'min:0'],
            'reorder_point' => ['nullable', 'numeric', 'min:0'],
        ]);

        $item = DB::table('store_items')
            ->where('id', $data['store_item_id'])
            ->where('store_id', $franchise->store_id)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $item) {
            return ApiResponse::error('resource.not_found', 'Item not found in this franchise branch.', 404);
        }

        $model = StoreItem::query()->find($item->id);
        if (! $model) {
            return ApiResponse::error('stock.ledger_required', 'Stock changes must be posted to the ledger.', 422);
        }
        $actorId = $request->attributes->get('franchise_actor_id') ?: $request->user()?->id;
        app(PostStock::class)->setExactQty(
            $model,
            (float) $data['on_hand'],
            'adjustment',
            $model->cost_paise ? (int) $model->cost_paise : null,
            'franchise_adjustment',
            (string) $franchise->id,
            $actorId ? (string) $actorId : null,
        );
        AuditLog::write($tenantId, $actorId, 'franchise.stock_adjusted', $item->id);

        if (isset($data['reorder_point'])) {
            DB::table('store_items')->where('id', $item->id)->update([
                'reorder_point' => (float) $data['reorder_point'],
                'updated_at' => now(),
            ]);
        }

        return ApiResponse::ok(['updated' => true, 'on_hand' => (float) $data['on_hand']]);
    }

    /*
    |--------------------------------------------------------------------------
    | Internal Helpers
    |--------------------------------------------------------------------------
    */

    /**
     * @return array{0: string, 1: object, 2: bool}|JsonResponse
     */
    private function resolvePortalContext(Request $request): array|JsonResponse
    {
        $tenantContext = app(TenantContext::class);

        // 1. Dedicated X-Franchise-Token authentication (isolated from Tenant Console cookie session)
        // CRIT-07: Wrap pre-tenant token lookup in withoutTenantScope() so PostgreSQL 16 FORCE RLS
        // does not reject the initial franchises lookup with 0 rows before setTenantId() runs.
        $rawToken = $this->extractPortalToken($request);
        if ($rawToken !== '') {
            $claims = $this->verifyFranchiseToken($rawToken);
            if ($claims) {
                $franchise = $tenantContext->withoutTenantScope(
                    static fn () => DB::table('franchises')
                        ->where('id', $claims['franchise_id'])
                        ->where('tenant_id', $claims['tenant_id'])
                        ->first()
                );
                if ($franchise && $franchise->status !== 'suspended') {
                    $resolvedTenantId = (string) $franchise->tenant_id;
                    $tenantActive = $tenantContext->withoutTenantScope(
                        static fn () => DB::table('tenants')
                            ->where('id', $resolvedTenantId)
                            ->whereNull('deleted_at')
                            ->where('status', '!=', 'suspended')
                            ->exists()
                    );
                    if (! $tenantActive) {
                        return ApiResponse::error('auth.unauthorized', 'Parent store account is currently inactive.', 401);
                    }
                    if (! BusinessModules::isEnabledForTenant($resolvedTenantId, 'franchise')) {
                        return ApiResponse::error('module.disabled', 'Franchise Partner Portal is disabled for this store.', 403);
                    }
                    $tenantContext->setTenantId($resolvedTenantId);
                    $request->attributes->set('franchise_actor_id', (string) ($claims['user_id'] ?? $franchise->franchise_user_id));

                    return [$resolvedTenantId, $franchise, (bool) ($claims['impersonating'] ?? false)];
                }
            }

            return ApiResponse::error('auth.unauthorized', 'Franchise portal session expired. Please sign in again.', 401);
        }

        // 2. Fallback: Authenticated Tenant Owner inspecting a specific franchise (?franchise_id=...)
        $user = $request->user();
        if (! $user) {
            return ApiResponse::error('auth.unauthorized', 'Sign in to access the Franchise Portal.', 401);
        }

        $tenantId = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        $requestedId = trim((string) ($request->query('franchise_id') ?: ($request->hasSession() ? $request->session()->get('impersonating_franchise_id') : '') ?: ''));
        $isTenantOwner = $tenantId !== ''
            && $tenantContext->withoutTenantScope(
                static fn () => FranchiseAccess::isTenantOwner($tenantId, (string) $user->id)
            );

        if (! $isTenantOwner) {
            $direct = $tenantContext->withoutTenantScope(
                static fn () => DB::table('franchises')
                    ->where('franchise_user_id', $user->id)
                    ->when($tenantId !== '', fn ($q) => $q->where('tenant_id', $tenantId))
                    ->first()
            );
            if ($direct && $direct->status !== 'suspended') {
                $resolvedTenantId = (string) $direct->tenant_id;
                if (! BusinessModules::isEnabledForTenant($resolvedTenantId, 'franchise')) {
                    return ApiResponse::error('module.disabled', 'Franchise Partner Portal is disabled for this store.', 403);
                }
                $tenantContext->setTenantId($resolvedTenantId);
                $request->attributes->set('franchise_actor_id', (string) $user->id);

                return [$resolvedTenantId, $direct, false];
            }
        }

        if ($tenantId !== '' && $requestedId !== '' && ($isTenantOwner || $user->kind === 'platform')) {
            $target = $tenantContext->withoutTenantScope(
                static fn () => DB::table('franchises')
                    ->where('tenant_id', $tenantId)
                    ->where('id', $requestedId)
                    ->first()
            );
            if ($target) {
                if (! BusinessModules::isEnabledForTenant($tenantId, 'franchise')) {
                    return ApiResponse::error('module.disabled', 'Franchise Partner Portal is disabled for this store.', 403);
                }
                $tenantContext->setTenantId($tenantId);
                $request->attributes->set('franchise_actor_id', (string) $user->id);

                return [$tenantId, $target, true];
            }
        }

        if ($isTenantOwner && $tenantId !== '') {
            $first = $tenantContext->withoutTenantScope(
                static fn () => DB::table('franchises')
                    ->where('tenant_id', $tenantId)
                    ->orderByDesc('created_at')
                    ->first()
            );
            if ($first) {
                if (! BusinessModules::isEnabledForTenant($tenantId, 'franchise')) {
                    return ApiResponse::error('module.disabled', 'Franchise Partner Portal is disabled for this store.', 403);
                }
                $tenantContext->setTenantId($tenantId);
                $request->attributes->set('franchise_actor_id', (string) $user->id);

                return [$tenantId, $first, true];
            }
        }

        return ApiResponse::error('auth.unauthorized', 'Sign in to access the Franchise Portal.', 401);
    }

    private function extractPortalToken(Request $request): string
    {
        $headerToken = trim((string) $request->header('X-Franchise-Token', ''));
        if ($headerToken !== '') {
            return $headerToken;
        }
        // SEC-37: Accept bearer token from Authorization header; never accept secret tokens in URL query strings (?ftoken=)
        $authHeader = trim((string) $request->header('Authorization', ''));
        if (str_starts_with(strtolower($authHeader), 'bearer ')) {
            $bearer = trim(substr($authHeader, 7));
            if ($bearer !== '') {
                return $bearer;
            }
        }

        return '';
    }

    public static function issuePortalTokenFor(string $franchiseId, string $userId, string $tenantId, bool $isImpersonating = false): string
    {
        $payload = json_encode([
            'franchise_id' => $franchiseId,
            'user_id' => $userId,
            'tenant_id' => $tenantId,
            'impersonating' => $isImpersonating,
            'exp' => now()->addHours(24)->timestamp,
            'jti' => Str::random(16),
        ], JSON_UNESCAPED_SLASHES);
        $encoded = rtrim(strtr(base64_encode((string) $payload), '+/', '-_'), '=');
        $sig = hash_hmac('sha256', $encoded, (string) config('app.key'));

        return $encoded.'.'.$sig;
    }

    private function issueFranchiseToken(string $franchiseId, string $userId, string $tenantId, bool $isImpersonating = false): string
    {
        return self::issuePortalTokenFor($franchiseId, $userId, $tenantId, $isImpersonating);
    }

    /**
     * @return array<string, mixed>|null
     */
    private function verifyFranchiseToken(string $token): ?array
    {
        $parts = explode('.', $token, 2);
        if (count($parts) !== 2) {
            return null;
        }
        [$encoded, $sig] = $parts;
        $expected = hash_hmac('sha256', $encoded, (string) config('app.key'));
        if (! hash_equals($expected, $sig)) {
            return null;
        }
        if (PortalTokenRevocation::isRevoked('franchise', $token)) {
            return null;
        }
        $padded = strtr($encoded, '-_', '+/');
        $mod = strlen($padded) % 4;
        if ($mod > 0) {
            $padded .= str_repeat('=', 4 - $mod);
        }
        $decoded = json_decode((string) base64_decode($padded, true), true);
        if (! is_array($decoded) || empty($decoded['franchise_id']) || empty($decoded['tenant_id'])) {
            return null;
        }
        if ((int) ($decoded['exp'] ?? 0) < now()->timestamp) {
            return null;
        }

        return $decoded;
    }

    /**
     * @return array<string, mixed>
     */
    private function buildFranchisePayload(string $tenantId, object $franchise, bool $isImpersonating = false): array
    {
        $tenant = Tenant::query()->find($tenantId);
        $store = Store::query()->where('id', $franchise->store_id)->first();
        $plan = $franchise->franchise_plan_id
            ? DB::table('franchise_plans')->where('id', $franchise->franchise_plan_id)->first()
            : null;
        $plans = $this->formattedPlans($tenantId);

        $todayStart = now()->startOfDay();
        $monthStart = now()->startOfMonth();

        $todaySalesPaise = (int) DB::table('sales')
            ->where('store_id', $franchise->store_id)
            ->where('status', '!=', 'voided')
            ->where('created_at', '>=', $todayStart)
            ->sum('total_paise')
            + (int) DB::table('orders')
                ->where('store_id', $franchise->store_id)
                ->whereNotIn('status', ['rejected', 'cancelled'])
                ->whereNull('sale_id')
                ->where('created_at', '>=', $todayStart)
                ->sum('total_paise');

        $monthSalesPaise = (int) DB::table('sales')
            ->where('store_id', $franchise->store_id)
            ->where('status', '!=', 'voided')
            ->where('created_at', '>=', $monthStart)
            ->sum('total_paise')
            + (int) DB::table('orders')
                ->where('store_id', $franchise->store_id)
                ->whereNotIn('status', ['rejected', 'cancelled'])
                ->whereNull('sale_id')
                ->where('created_at', '>=', $monthStart)
                ->sum('total_paise');

        $totalOrdersCount = DB::table('sales')->where('store_id', $franchise->store_id)->where('status', '!=', 'voided')->count()
            + DB::table('orders')->where('store_id', $franchise->store_id)->whereNotIn('status', ['rejected', 'cancelled'])->whereNull('sale_id')->count();

        $categories = DB::table('tenant_categories')->where('tenant_id', $tenantId)->pluck('name', 'id');

        $items = DB::table('store_items')
            ->leftJoin('stock_balances', function ($join) use ($franchise) {
                $join->on('stock_balances.store_item_id', '=', 'store_items.id')
                    ->where('stock_balances.store_id', '=', $franchise->store_id);
            })
            ->where('store_items.store_id', $franchise->store_id)
            ->whereNull('store_items.deleted_at')
            ->orderBy('store_items.sku')
            ->get([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                'store_items.category_id',
                'store_items.cost_paise',
                'store_items.reorder_point',
                'store_items.status',
                'store_items.online_visible',
                DB::raw('coalesce(stock_balances.on_hand, 0) as on_hand'),
            ]);

        $prices = DB::table('store_item_prices')
            ->whereIn('store_item_id', $items->pluck('id'))
            ->orderByDesc('starts_at')
            ->get()
            ->unique('store_item_id')
            ->keyBy('store_item_id');

        $stockValuePaise = 0;
        $lowStockCount = 0;
        $inventoryList = $items->map(function ($it) use ($prices, $categories, &$stockValuePaise, &$lowStockCount) {
            $price = $prices->get($it->id);
            $selling = (int) ($price?->selling_price_paise ?? 0);
            $mrp = (int) ($price?->mrp_paise ?? $selling);
            $onHand = (float) $it->on_hand;
            $reorder = (float) ($it->reorder_point ?? 5);
            if ($onHand <= $reorder) {
                $lowStockCount++;
            }
            $stockValuePaise += (int) round($onHand * ((int) ($it->cost_paise ?: $selling)));

            return [
                'id' => $it->id,
                'sku' => $it->sku,
                'name' => $it->name_override ?: $it->sku,
                'category' => $it->category_id ? ($categories[$it->category_id] ?? 'Uncategorized') : 'Uncategorized',
                'on_hand' => $onHand,
                'reorder_point' => $reorder,
                'selling_price_paise' => $selling,
                'mrp_paise' => $mrp,
                'cost_paise' => (int) ($it->cost_paise ?? 0),
                'status' => $it->status ?? 'active',
                'online_visible' => (bool) ($it->online_visible ?? true),
            ];
        })->values();

        $recentSales = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.store_id', $franchise->store_id)
            ->orderByDesc('sales.created_at')
            ->limit(25)
            ->get([
                'sales.id',
                'sales.number',
                'sales.status',
                'sales.total_paise',
                'sales.created_at',
                DB::raw("coalesce(customers.name, 'Walk-in Customer') as customer_name"),
            ])
            ->map(fn ($s) => [
                'id' => $s->id,
                'number' => $s->number,
                'channel' => 'pos',
                'status' => $s->status,
                'total_paise' => (int) $s->total_paise,
                'customer_name' => $s->customer_name,
                'created_at' => $s->created_at,
            ]);

        $recentOrders = DB::table('orders')
            ->where('store_id', $franchise->store_id)
            ->whereNull('sale_id')
            ->orderByDesc('created_at')
            ->limit(25)
            ->get()
            ->map(fn ($o) => [
                'id' => $o->id,
                'number' => $o->number,
                'channel' => 'online',
                'status' => $o->status,
                'total_paise' => (int) $o->total_paise,
                'customer_name' => $o->customer_name ?: 'Online Customer',
                'created_at' => $o->created_at,
            ]);

        $payments = DB::table('franchise_payments')
            ->where('franchise_id', $franchise->id)
            ->orderByDesc('created_at')
            ->get()
            ->map(fn ($p) => [
                'id' => $p->id,
                'invoice_number' => $p->invoice_number,
                'type' => $p->type,
                'title' => $p->title,
                'description' => $p->description,
                'period_label' => $p->period_label,
                'amount_paise' => (int) $p->amount_paise,
                'tax_paise' => (int) $p->tax_paise,
                'total_paise' => (int) $p->total_paise,
                'status' => $p->status,
                'payment_method' => $p->payment_method,
                'gateway_provider' => $p->gateway_provider,
                'gateway_reference' => $p->gateway_reference,
                'due_date' => $p->due_date,
                'paid_at' => $p->paid_at,
                'created_at' => $p->created_at,
            ])
            ->values();

        $maintenanceLogs = DB::table('franchise_maintenance_logs')
            ->where('franchise_id', $franchise->id)
            ->orderByDesc('created_at')
            ->get()
            ->values();

        $terminals = DB::table('counters')->where('store_id', $franchise->store_id)->get(['id', 'name', 'code', 'status']);
        $proofs = $this->decodeJsonArray($franchise->proofs);
        $pendingDuePaise = (int) $payments->whereIn('status', ['pending', 'overdue'])->sum('total_paise');
        $paidPaise = (int) $payments->where('status', 'paid')->sum('total_paise');
        $estimatedRoyaltyPaise = (int) round($monthSalesPaise * ((int) $franchise->royalty_bps) / 10000);

        $tenantSettings = is_array($tenant?->settings) ? $tenant->settings : [];
        $rawLogoUrl = is_string($tenantSettings['logo_url'] ?? null) ? trim($tenantSettings['logo_url']) : '';
        $logoUrl = ($rawLogoUrl !== '' && $this->isSafeUrlOrDataUri($rawLogoUrl, false))
            ? $rawLogoUrl
            : '/selfx-logo.png';

        return [
            'is_impersonating' => $isImpersonating,
            'access_policy' => $this->login->resolveFranchiseAccessPolicy($tenant),
            'parent_brand' => [
                'id' => $tenant?->id,
                'name' => $tenant?->name ?? 'Brand Owner',
                'slug' => $tenant?->slug ?? '',
                'email' => $tenant?->email ?? '',
                'phone' => $tenant?->phone_e164 ?? '',
                'logo_url' => $logoUrl,
                'active_gateways' => $this->activeOwnerGateways($tenantId),
            ],
            'store' => $store ? [
                'id' => $store->id,
                'name' => $store->name,
                'code' => $store->code,
                'public_slug' => $store->public_slug,
                'address_line' => $store->address_line,
                'city' => $store->city,
                'state_code' => $store->state_code,
                'pincode' => $store->pincode,
                'gstin' => $store->gstin,
                'timezone' => $store->timezone ?? 'Asia/Kolkata',
                'status' => $store->status,
                'storefront_path' => '/store/'.rawurlencode((string) ($store->public_slug ?: $store->code)),
                'terminals' => $terminals,
            ] : null,
            'franchise' => [
                'id' => $franchise->id,
                'store_id' => $franchise->store_id,
                'franchise_code' => $franchise->franchise_code,
                'status' => $franchise->status,
                'owner_name' => $franchise->owner_name,
                'owner_email' => $franchise->owner_email,
                'owner_phone' => $franchise->owner_phone,
                'legal_entity_name' => $franchise->legal_entity_name,
                'gstin' => $franchise->gstin,
                'pan_number' => $franchise->pan_number,
                'aadhaar_or_gov_id' => $franchise->aadhaar_or_gov_id,
                'trade_license_number' => $franchise->trade_license_number,
                'latitude' => $franchise->latitude !== null ? (float) $franchise->latitude : null,
                'longitude' => $franchise->longitude !== null ? (float) $franchise->longitude : null,
                'map_url' => $franchise->map_url,
                'territory_name' => $franchise->territory_name,
                'territory_radius_km' => (float) ($franchise->territory_radius_km ?? 5),
                'billing_cycle' => $franchise->billing_cycle,
                'plan_fee_paise' => (int) $franchise->plan_fee_paise,
                'setup_fee_paise' => (int) $franchise->setup_fee_paise,
                'security_deposit_paise' => (int) $franchise->security_deposit_paise,
                'royalty_bps' => (int) $franchise->royalty_bps,
                'agreement_start_date' => $franchise->agreement_start_date,
                'agreement_end_date' => $franchise->agreement_end_date,
                'next_billing_date' => $franchise->next_billing_date,
                'proofs' => $proofs,
                'notes' => $franchise->notes,
                'plan' => $plan ? $this->formatPlan($plan) : null,
            ],
            'kpis' => [
                'today_sales_paise' => $todaySalesPaise,
                'month_sales_paise' => $monthSalesPaise,
                'total_orders' => $totalOrdersCount,
                'items_count' => $inventoryList->count(),
                'low_stock_count' => $lowStockCount,
                'stock_value_paise' => $stockValuePaise,
                'estimated_royalty_paise' => $estimatedRoyaltyPaise,
                'pending_due_paise' => $pendingDuePaise,
                'paid_total_paise' => $paidPaise,
                'open_maintenance_count' => $maintenanceLogs->whereIn('status', ['open', 'in_progress', 'scheduled'])->count(),
            ],
            'inventory' => $inventoryList,
            'recent_orders' => $recentSales->concat($recentOrders)->sortByDesc('created_at')->values()->take(30),
            'payments' => $payments,
            'available_plans' => $plans,
            'maintenance_logs' => $maintenanceLogs,
        ];
    }

    private function insertMaintenanceTicket(Request $request, string $tenantId, object $franchise, string $reportedBy): JsonResponse
    {
        $data = $request->validate([
            'category' => ['nullable', Rule::in(['equipment', 'pos_hardware', 'branding', 'store_audit', 'hvac_electrical', 'software', 'compliance'])],
            'priority' => ['nullable', Rule::in(['low', 'medium', 'high', 'critical'])],
            'title' => ['required', 'string', 'max:180'],
            'description' => ['nullable', 'string', 'max:2000'],
            'estimated_cost_rupees' => ['nullable', 'numeric', 'min:0'],
            'scheduled_date' => ['nullable', 'date'],
        ]);

        $count = DB::table('franchise_maintenance_logs')->where('tenant_id', $tenantId)->count() + 1;
        $ticketNumber = 'MNT-'.str_pad((string) $count, 4, '0', STR_PAD_LEFT);
        $id = (string) Str::uuid7();

        DB::table('franchise_maintenance_logs')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'franchise_id' => $franchise->id,
            'store_id' => $franchise->store_id,
            'ticket_number' => $ticketNumber,
            'category' => $data['category'] ?? 'equipment',
            'priority' => $data['priority'] ?? 'medium',
            'title' => trim($data['title']),
            'description' => $data['description'] ?? null,
            'status' => 'open',
            'reported_by' => $reportedBy,
            'estimated_cost_paise' => isset($data['estimated_cost_rupees']) ? (int) round((float) $data['estimated_cost_rupees'] * 100) : 0,
            'actual_cost_paise' => 0,
            'scheduled_date' => $data['scheduled_date'] ?? null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(DB::table('franchise_maintenance_logs')->where('id', $id)->first(), 201);
    }

    private function createInvoiceRecord(
        string $tenantId,
        string $franchiseId,
        string $storeId,
        string $type,
        string $title,
        ?string $description,
        int $amountPaise,
        string $dueDate,
        ?string $periodLabel = null
    ): string {
        $count = DB::table('franchise_payments')->where('tenant_id', $tenantId)->count() + 1;
        $invoiceNumber = 'FRINV-'.date('ym').'-'.str_pad((string) $count, 4, '0', STR_PAD_LEFT);
        $id = (string) Str::uuid7();

        DB::table('franchise_payments')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'franchise_id' => $franchiseId,
            'store_id' => $storeId,
            'invoice_number' => $invoiceNumber,
            'type' => $type,
            'title' => $title,
            'description' => $description,
            'period_label' => $periodLabel,
            'amount_paise' => $amountPaise,
            'tax_paise' => 0,
            'total_paise' => $amountPaise,
            'status' => 'pending',
            'due_date' => $dueDate,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return $id;
    }

    private function cloneDefaultCatalogToStore(string $tenantId, string $targetStoreId): void
    {
        $sourceStoreId = Store::query()
            ->where('tenant_id', $tenantId)
            ->where('id', '!=', $targetStoreId)
            ->orderByDesc('is_default')
            ->value('id');
        if (! $sourceStoreId) {
            return;
        }

        $sourceItems = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $sourceStoreId)
            ->whereNull('deleted_at')
            ->get();

        if ($sourceItems->isEmpty()) {
            return;
        }

        $sourcePrices = DB::table('store_item_prices')
            ->whereIn('store_item_id', $sourceItems->pluck('id'))
            ->get()
            ->keyBy('store_item_id');

        $defaultPriceListId = DB::table('price_lists')
            ->where('tenant_id', $tenantId)
            ->where('is_default', true)
            ->value('id')
            ?? DB::table('price_lists')->where('tenant_id', $tenantId)->value('id');

        foreach ($sourceItems as $item) {
            if (DB::table('store_items')->where('store_id', $targetStoreId)->where('sku', $item->sku)->exists()) {
                continue;
            }
            $newItemId = (string) Str::uuid7();
            DB::table('store_items')->insert([
                'id' => $newItemId,
                'tenant_id' => $tenantId,
                'store_id' => $targetStoreId,
                'master_product_id' => $item->master_product_id,
                'sku' => $item->sku,
                'name_override' => $item->name_override,
                'category_id' => $item->category_id,
                'sub_category_id' => $item->sub_category_id ?? null,
                'brand_id' => $item->brand_id,
                'unit_id' => $item->unit_id,
                'cost_paise' => $item->cost_paise ?? 0,
                'gst_bps' => $item->gst_bps ?? 0,
                'reorder_point' => $item->reorder_point ?? 5,
                'online_visible' => (bool) ($item->online_visible ?? true),
                'is_available' => (bool) ($item->is_available ?? true),
                'track_stock' => (bool) ($item->track_stock ?? true),
                'status' => $item->status ?? 'active',
                'image' => $item->image ?? null,
                'image_url' => $item->image_url ?? null,
                'details' => $item->details ?? null,
                'translations' => $item->translations ?? null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            $price = $sourcePrices->get($item->id);
            if ($price && $defaultPriceListId) {
                DB::table('store_item_prices')->insert([
                    'id' => (string) Str::uuid7(),
                    'price_list_id' => $price->price_list_id ?? $defaultPriceListId,
                    'store_item_id' => $newItemId,
                    'mrp_paise' => (int) ($price->mrp_paise ?? 0),
                    'selling_price_paise' => (int) ($price->selling_price_paise ?? 0),
                    'starts_at' => now(),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }

            DB::table('stock_balances')->insert([
                'id' => (string) Str::uuid7(),
                'store_id' => $targetStoreId,
                'store_item_id' => $newItemId,
                'on_hand' => 0,
                'reserved' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function ensureDefaultPlans(string $tenantId): void
    {
        if (DB::table('franchise_plans')->where('tenant_id', $tenantId)->exists()) {
            return;
        }

        $defaults = [
            [
                'name' => 'Express Retail Franchise',
                'code' => 'FR-EXPRESS-MO',
                'description' => 'Turnkey neighborhood retail format with POS, central inventory sync, and storefront support.',
                'billing_cycle' => 'monthly',
                'price_paise' => 1500000, // Rs 15,000/mo
                'setup_fee_paise' => 10000000, // Rs 1,00,000
                'security_deposit_paise' => 15000000, // Rs 1,50,000
                'royalty_bps' => 500, // 5%
                'marketing_fee_bps' => 100, // 1%
                'territory_radius_km' => 3.0,
                'features' => ['Brand License & Signage Pack', 'Central Catalog & Price Sync', 'Franchise Portal & Royalty Ledger', 'POS Counter & Receipt Branding'],
            ],
            [
                'name' => 'Flagship Territory Franchise',
                'code' => 'FR-FLAGSHIP-MO',
                'description' => 'Protected territory store format with exclusive hyperlocal delivery radius and marketing support.',
                'billing_cycle' => 'monthly',
                'price_paise' => 3500000, // Rs 35,000/mo
                'setup_fee_paise' => 25000000, // Rs 2,50,000
                'security_deposit_paise' => 40000000, // Rs 4,00,000
                'royalty_bps' => 400, // 4%
                'marketing_fee_bps' => 100, // 1%
                'territory_radius_km' => 10.0,
                'features' => ['Exclusive 10km Protected Territory', 'Priority Stock Allocation', 'Online Storefront & Delivery Fleet', 'Dedicated Brand Audits & Support'],
            ],
            [
                'name' => 'Master City Franchise (Annual)',
                'code' => 'FR-MASTER-YR',
                'description' => 'Annual master franchise commitment with reduced royalty and full multi-terminal licensing.',
                'billing_cycle' => 'yearly',
                'price_paise' => 36000000, // Rs 3,60,000/yr
                'setup_fee_paise' => 40000000, // Rs 4,00,000
                'security_deposit_paise' => 60000000, // Rs 6,00,000
                'royalty_bps' => 300, // 3%
                'marketing_fee_bps' => 50,
                'territory_radius_km' => 25.0,
                'features' => ['Full City Zone Exclusivity (25km)', 'Lower 3% Gross Sales Royalty', 'Annual SLA Maintenance Included', 'Full POS + Kiosk + Storefront Suite'],
            ],
        ];

        foreach ($defaults as $plan) {
            DB::table('franchise_plans')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'name' => $plan['name'],
                'code' => $plan['code'],
                'description' => $plan['description'],
                'billing_cycle' => $plan['billing_cycle'],
                'price_paise' => $plan['price_paise'],
                'setup_fee_paise' => $plan['setup_fee_paise'],
                'security_deposit_paise' => $plan['security_deposit_paise'],
                'royalty_bps' => $plan['royalty_bps'],
                'marketing_fee_bps' => $plan['marketing_fee_bps'],
                'territory_radius_km' => $plan['territory_radius_km'],
                'features' => json_encode($plan['features']),
                'is_active' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function formattedPlans(string $tenantId): array
    {
        return DB::table('franchise_plans')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_active')
            ->orderBy('price_paise')
            ->get()
            ->map(fn ($p) => $this->formatPlan($p))
            ->values()
            ->all();
    }

    /**
     * @return array<string, mixed>
     */
    private function formatPlan(object $p): array
    {
        return [
            'id' => $p->id,
            'name' => $p->name,
            'code' => $p->code,
            'description' => $p->description,
            'billing_cycle' => $p->billing_cycle,
            'price_paise' => (int) $p->price_paise,
            'setup_fee_paise' => (int) $p->setup_fee_paise,
            'security_deposit_paise' => (int) $p->security_deposit_paise,
            'royalty_bps' => (int) $p->royalty_bps,
            'marketing_fee_bps' => (int) ($p->marketing_fee_bps ?? 0),
            'territory_radius_km' => (float) ($p->territory_radius_km ?? 5),
            'features' => $this->decodeJsonArray($p->features),
            'is_active' => (bool) $p->is_active,
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function activeOwnerGateways(string $tenantId): array
    {
        $ownerStore = Store::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
        if (! $ownerStore) {
            return [];
        }

        $gateways = DB::table('payment_gateways')
            ->where('store_id', $ownerStore->id)
            ->where('status', 'active')
            ->get(['provider', 'mode', 'credentials_ciphertext']);

        $settings = is_array($ownerStore->settings) ? $ownerStore->settings : [];
        $gwConfigs = is_array($settings['gateway_configs'] ?? null) ? $settings['gateway_configs'] : [];
        $onlinePayments = is_array($settings['online_store']['payments'] ?? null) ? $settings['online_store']['payments'] : [];

        $list = [];
        foreach ($gateways as $gw) {
            if (in_array($gw->provider, ['cod', 'pay_at_store'], true)) {
                continue;
            }
            $list[] = [
                'provider' => $gw->provider,
                'mode' => $gw->mode ?? 'live',
                'has_credentials' => ! empty($gw->credentials_ciphertext),
                'upi_vpa' => $gwConfigs[$gw->provider]['upi_vpa'] ?? ($onlinePayments['upiQr']['vpa'] ?? null),
            ];
        }

        $upiVpa = trim((string) ($onlinePayments['upiQr']['vpa'] ?? ($gwConfigs['phonepe']['upi_vpa'] ?? '')));
        if ($upiVpa !== '' && ! collect($list)->contains('provider', 'upi_qr')) {
            $list[] = [
                'provider' => 'upi_qr',
                'mode' => 'live',
                'has_credentials' => true,
                'upi_vpa' => $upiVpa,
            ];
        }

        return $list;
    }

    /**
     * @param  array<int, mixed>  $incoming
     * @param  array<string, mixed>  $ids
     * @param  list<mixed>  $existingProofs
     * @return list<array<string, mixed>>
     */
    private function normalizeProofs(
        array $incoming,
        array $ids = [],
        bool $allowVerifiedFlag = true,
        array $existingProofs = [],
    ): array {
        if (count($incoming) > 0) {
            $existingByKey = [];
            foreach ($existingProofs as $ex) {
                if (is_array($ex) && ! empty($ex['key'])) {
                    $existingByKey[(string) $ex['key']] = $ex;
                }
            }

            $out = [];
            foreach ($incoming as $entry) {
                if (! is_array($entry)) {
                    continue;
                }
                $key = (string) ($entry['key'] ?? Str::slug((string) ($entry['label'] ?? 'doc')));
                $docNumber = (string) ($entry['document_number'] ?? '');
                $fileData = $entry['file_data'] ?? null;
                $url = $entry['url'] ?? null;
                $fileUrl = $entry['file_url'] ?? null;
                $documentUrl = $entry['document_url'] ?? null;

                if ($allowVerifiedFlag) {
                    $verified = (bool) ($entry['verified'] ?? false);
                } else {
                    // Non-approver clients cannot self-verify documents; preserve existing server-side
                    // verified=true ONLY when the underlying document data is unchanged.
                    $prev = $existingByKey[$key] ?? null;
                    $unchanged = is_array($prev)
                        && ! empty($prev['verified'])
                        && (string) ($prev['document_number'] ?? '') === $docNumber
                        && ($prev['file_data'] ?? null) === $fileData
                        && ($prev['url'] ?? null) === $url
                        && ($prev['file_url'] ?? null) === $fileUrl
                        && ($prev['document_url'] ?? null) === $documentUrl;
                    $verified = $unchanged;
                }

                $item = [
                    'key' => $key,
                    'label' => (string) ($entry['label'] ?? 'Supporting Document'),
                    'document_number' => $docNumber,
                    'file_data' => $fileData,
                    'file_name' => $entry['file_name'] ?? null,
                    'verified' => $verified,
                    'updated_at' => $entry['updated_at'] ?? now()->toIso8601String(),
                ];
                if ($url !== null) {
                    $item['url'] = $url;
                }
                if ($fileUrl !== null) {
                    $item['file_url'] = $fileUrl;
                }
                if ($documentUrl !== null) {
                    $item['document_url'] = $documentUrl;
                }
                $out[] = $item;
            }

            return $out;
        }

        return [
            ['key' => 'gov_id', 'label' => 'Government ID / Aadhaar', 'document_number' => (string) ($ids['aadhaar_or_gov_id'] ?? ''), 'file_data' => null, 'verified' => $allowVerifiedFlag && ! empty($ids['aadhaar_or_gov_id'])],
            ['key' => 'pan', 'label' => 'PAN Card', 'document_number' => (string) ($ids['pan_number'] ?? ''), 'file_data' => null, 'verified' => $allowVerifiedFlag && ! empty($ids['pan_number'])],
            ['key' => 'gstin', 'label' => 'GST Registration Certificate', 'document_number' => (string) ($ids['gstin'] ?? ''), 'file_data' => null, 'verified' => $allowVerifiedFlag && ! empty($ids['gstin'])],
            ['key' => 'trade_license', 'label' => 'Shop / Trade License', 'document_number' => (string) ($ids['trade_license_number'] ?? ''), 'file_data' => null, 'verified' => $allowVerifiedFlag && ! empty($ids['trade_license_number'])],
            ['key' => 'agreement', 'label' => 'Signed Franchise Agreement & Lease Proof', 'document_number' => '', 'file_data' => null, 'verified' => false],
        ];
    }

    /**
     * Validate all URL / file_data fields inside franchise proofs against an explicit scheme allowlist.
     *
     * @param  array<int, mixed>  $proofs
     */
    private function validateProofUrls(array $proofs): ?JsonResponse
    {
        foreach ($proofs as $entry) {
            if (! is_array($entry)) {
                continue;
            }
            if (isset($entry['file_data']) && is_string($entry['file_data']) && trim($entry['file_data']) !== '') {
                if (! $this->isSafeUrlOrDataUri($entry['file_data'], true)) {
                    return ApiResponse::error(
                        'validation.invalid_url',
                        'Invalid document file_data. Only http(s) URLs, relative paths, or base64 PNG/JPEG/WEBP/PDF data URIs are allowed.',
                        422,
                    );
                }
            }
            foreach (['url', 'file_url', 'document_url', 'logo_url'] as $urlField) {
                if (isset($entry[$urlField]) && is_string($entry[$urlField]) && trim($entry[$urlField]) !== '') {
                    if (! $this->isSafeUrlOrDataUri($entry[$urlField], false)) {
                        return ApiResponse::error(
                            'validation.invalid_url',
                            "Invalid {$urlField} scheme. Only http(s) URLs or relative paths are allowed.",
                            422,
                        );
                    }
                }
            }
        }

        return null;
    }

    /**
     * Allowlist-validate URLs and (optionally) base64 document/image data URIs.
     * Rejects `javascript:`, `vbscript:`, `data:text/html`, `file:`, protocol-relative `//`, and control chars.
     */
    private function isSafeUrlOrDataUri(?string $raw, bool $allowDataUri = false): bool
    {
        if ($raw === null) {
            return true;
        }
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return true;
        }

        // Reject ASCII control characters / obfuscated whitespace inside scheme prefixes
        if (preg_match('/[\x00-\x1F\x7F]/', $trimmed) === 1) {
            return false;
        }

        if ($allowDataUri && str_starts_with(strtolower($trimmed), 'data:')) {
            if (strlen($trimmed) > 3_000_000) {
                return false;
            }

            return preg_match('/^data:(image\/(png|jpe?g|webp)|application\/pdf);base64,[A-Za-z0-9+\/=]+$/i', $trimmed) === 1;
        }

        // Allow safe single-slash relative paths (never protocol-relative `//evil.com`)
        if (str_starts_with($trimmed, '/')) {
            return ! str_starts_with($trimmed, '//') && ! str_contains($trimmed, '\\');
        }

        if (filter_var($trimmed, FILTER_VALIDATE_URL) === false) {
            return false;
        }

        $scheme = strtolower((string) parse_url($trimmed, PHP_URL_SCHEME));
        $host = (string) parse_url($trimmed, PHP_URL_HOST);

        return in_array($scheme, ['http', 'https'], true) && $host !== '';
    }

    /**
     * @return list<mixed>
     */
    private function decodeJsonArray(mixed $raw): array
    {
        if (is_array($raw)) {
            return array_values($raw);
        }
        if (is_string($raw) && trim($raw) !== '') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? array_values($decoded) : [];
        }

        return [];
    }
}
