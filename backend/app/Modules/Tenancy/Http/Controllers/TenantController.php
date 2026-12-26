<?php

namespace App\Modules\Tenancy\Http\Controllers;

use App\Modules\Billing\Services\SaasBillingService;
use App\Modules\Catalog\Jobs\IngestCatalogPage;
use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Catalog\Support\SourceEndpoint;
use App\Modules\Identity\Actions\LoginUser;
use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Identity\Support\PermissionCatalog;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\PlanPrice;
use App\Modules\Plans\Models\Subscription;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Actions\CreateTenant;
use App\Modules\Tenancy\Actions\ProvisionTenant;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BrandConfig;
use App\Support\LocalizationHelper;
use App\Support\Tenancy\OrganizationScope;
use App\Support\Tenancy\TenantContext;
use App\Support\Tenancy\TenantScope;
use App\Support\UrlResolver;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class TenantController
{
    /** @var list<string> */
    private const EXCLUDED_SALE_STATUSES = ['voided', 'void', 'cancelled', 'failed', 'draft', 'abandoned', 'awaiting_payment'];

    public function __construct(private CreateTenant $create, private ProvisionTenant $provision) {}

    public function index(Request $request): JsonResponse
    {
        $tenants = Tenant::query()
            ->with(['subscription.plan', 'subscription.planPrice', 'stores', 'organization'])
            ->when($request->query('kind'), fn ($q, $kind) => $q->where('kind', $kind))
            ->orderByDesc('created_at')
            ->get();

        $ids = $tenants->pluck('id');
        $orders = DB::table('sales')->whereIn('tenant_id', $ids)->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)->select('tenant_id', DB::raw('count(*) as aggregate'))->groupBy('tenant_id')->pluck('aggregate', 'tenant_id');
        $items = DB::table('store_items')
            ->join('stores', 'stores.id', '=', 'store_items.store_id')
            ->whereIn('stores.tenant_id', $ids)
            ->select('stores.tenant_id', DB::raw('count(*) as aggregate'))
            ->groupBy('stores.tenant_id')
            ->pluck('aggregate', 'tenant_id');
        $members = Tenant::query()->whereIn('organization_id', $ids)->select('organization_id', DB::raw('count(*) as aggregate'))->groupBy('organization_id')->pluck('aggregate', 'organization_id');

        return ApiResponse::ok($tenants->map(function (Tenant $tenant) use ($orders, $items, $members) {
            $row = $this->resource($tenant);
            $row['orders_count'] = (int) ($orders[$tenant->id] ?? 0);
            $row['items_count'] = (int) ($items[$tenant->id] ?? 0);
            $row['members_count'] = (int) ($members[$tenant->id] ?? 0);
            $row['plan_cycle'] = $tenant->subscription?->planPrice?->cycle;

            return $row;
        }));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'owner_name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180'],
            'password' => ['required', 'string', 'min:8'],
            'business_name' => ['required', 'string', 'max:160'],
            'legal_name' => ['nullable', 'string', 'max:160'],
            'phone' => ['nullable', 'string', 'max:20'],
            'gstin' => ['nullable', 'string', 'max:15'],
            'slug' => ['required', 'string', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', 'max:40'],
            'kind' => ['required', Rule::in(['single_store', 'organization'])],
            'plan_code' => ['required', 'string'],
            'cycle' => ['nullable', Rule::in(['monthly', 'quarterly', 'yearly', 'annual'])],
            'billing_mode' => ['nullable', Rule::in(['organization_pays', 'vendor_pays', 'hybrid'])],
            'organization_id' => ['nullable', 'uuid', 'exists:tenants,id'],
        ]);

        if (($data['cycle'] ?? '') === 'yearly') {
            $data['cycle'] = 'annual';
        }

        if (! empty($data['organization_id'])) {
            if ($data['kind'] === 'organization') {
                return ApiResponse::error('validation.failed', 'An organization cannot be nested inside another organization.', 422);
            }
            $org = Tenant::find($data['organization_id']);
            if (! $org || $org->kind !== 'organization') {
                return ApiResponse::error('validation.failed', 'Selected parent is not a valid organization.', 422);
            }
            $maxOutlets = app(Entitlement::class)->value($org->id, 'limit.stores');
            $currentOutlets = Tenant::query()->where('organization_id', $org->id)->count();
            if ($maxOutlets > 0 && $currentOutlets >= $maxOutlets) {
                return ApiResponse::error('entitlement.limit_exceeded', "Organization has reached its plan limit of {$maxOutlets} stores.", 422);
            }
        }

        $tenant = $this->create->handle($data, $request->header('Idempotency-Key'));

        return ApiResponse::ok($this->resource($tenant), 201);
    }

    public function show(Tenant $tenant): JsonResponse
    {
        $tenant->load(['subscription.plan', 'provisionSteps', 'stores', 'organization']);

        return ApiResponse::ok($this->detailedResource($tenant));
    }

    public function update(Request $request, Tenant $tenant): JsonResponse
    {
        $data = $request->validate([
            'name' => ['sometimes', 'string', 'max:160'],
            'legal_name' => ['nullable', 'string', 'max:160'],
            'email' => ['sometimes', 'email', 'max:180'],
            'phone_e164' => ['nullable', 'string', 'max:20'],
            'gstin' => ['nullable', 'string', 'max:15'],
            'pan' => ['nullable', 'string', 'max:10'],
            'custom_domain' => ['nullable', 'string', 'max:120'],
            'billing_mode' => ['nullable', Rule::in(['organization_pays', 'vendor_pays', 'hybrid'])],
            'settings' => ['nullable', 'array'],
        ]);

        if (isset($data['settings']) && is_array($data['settings'])) {
            $existingSettings = is_array($tenant->settings) ? $tenant->settings : [];
            $data['settings'] = array_replace_recursive($existingSettings, $data['settings']);
        }

        if (isset($data['billing_mode'])) {
            $settings = $data['settings'] ?? (is_array($tenant->settings) ? $tenant->settings : []);
            $settings['billing'] = array_merge(is_array($settings['billing'] ?? null) ? $settings['billing'] : [], [
                'mode' => $data['billing_mode'],
            ]);
            $data['settings'] = $settings;
        }

        $tenant->update($data);

        return ApiResponse::ok($this->detailedResource($tenant->fresh()));
    }

    public function destroy(Tenant $tenant): JsonResponse
    {
        $tenant->update(['status' => 'suspended']);
        $tenant->delete();

        return ApiResponse::ok(['message' => "Tenant '{$tenant->name}' has been safely archived."]);
    }

    public function provision(Tenant $tenant): JsonResponse
    {
        return ApiResponse::ok([
            'provision_status' => $tenant->provision_status,
            'steps' => $tenant->provisionSteps()->orderBy('created_at')->get(['step', 'status', 'attempts', 'last_error']),
        ]);
    }

    public function retry(Tenant $tenant): JsonResponse
    {
        $owner = $tenant->load('stores');
        $profile = StaffProfile::query()->where('tenant_id', $tenant->id)->with('user')->first();
        $this->provision->run(
            $tenant,
            $profile?->user?->name ?? $tenant->name,
            $profile?->user?->email ?? $tenant->email,
            null,
        );

        return ApiResponse::ok($this->resource($tenant->fresh()->load('subscription.plan', 'provisionSteps')));
    }

    public function uploadLogo(Request $request, Tenant $tenant): JsonResponse
    {
        $request->validate([
            'logo' => ['required', 'file', 'mimes:png,jpg,jpeg,webp', 'max:2048'],
        ]);
        $file = $request->file('logo');
        try {
            app(Entitlement::class)->assertStorage((string) $tenant->id, (int) ($file->getSize() ?: 0));
        } catch (\RuntimeException $e) {
            if ($e->getMessage() === 'entitlement.limit_exceeded') {
                return ApiResponse::error('entitlement.limit_exceeded', 'Storage quota exceeded for your current plan.', 402);
            }
            throw $e;
        }
        $ext = strtolower($file->guessExtension() ?: $file->getClientOriginalExtension() ?: 'png');
        $diskName = (string) config('filesystems.media_disk', config('filesystems.default', 'public'));
        if ($diskName === '' || $diskName === 'local') {
            $diskName = 'public';
        }
        $disk = Storage::disk($diskName);
        $filename = $tenant->id.'.'.$ext;
        $storedPath = $disk->putFileAs('branding/tenants', $file, $filename, ['visibility' => 'public']);
        $baseUrl = $diskName === 'public'
            ? '/storage/'.ltrim((string) $storedPath, '/')
            : $disk->url((string) $storedPath);
        $url = $baseUrl.'?v='.time();
        $settings = is_array($tenant->settings) ? $tenant->settings : [];
        $settings['logo_url'] = $url;
        $tenant->update(['settings' => $settings]);

        return ApiResponse::ok(['url' => $url]);
    }

    public function suspend(Request $request, Tenant $tenant): JsonResponse
    {
        $tenant->update(['status' => 'suspended']);

        // Revoke active API tokens for staff belonging solely to this suspended tenant
        $staffUserIds = DB::table('staff_profiles')
            ->where('tenant_id', $tenant->id)
            ->pluck('user_id');
        if ($staffUserIds->isNotEmpty() && Schema::hasTable('personal_access_tokens')) {
            DB::table('personal_access_tokens')->whereIn('tokenable_id', $staffUserIds)->delete();
        }

        AuditLog::write($tenant->id, $request->user()?->id, 'platform.tenant_suspended', $tenant->slug);

        return ApiResponse::ok($this->detailedResource($tenant->fresh()->load('subscription.plan')));
    }

    public function reactivate(Request $request, Tenant $tenant): JsonResponse
    {
        if ($tenant->provision_status !== 'completed') {
            return ApiResponse::error('conflict.not_provisioned', 'Finish provisioning before reactivating.', 409);
        }
        $tenant->update(['status' => 'active']);
        Cache::forget("signup_needs_approval:{$tenant->id}");
        AuditLog::write($tenant->id, $request->user()?->id, 'platform.tenant_reactivated', $tenant->slug);

        return ApiResponse::ok($this->detailedResource($tenant->fresh()->load('subscription.plan')));
    }

    public function testDb(Tenant $tenant): JsonResponse
    {
        $start = microtime(true);
        DB::select('SELECT 1');
        $latency = round((microtime(true) - $start) * 1000, 2);
        $driver = (string) config('database.connections.'.config('database.default').'.driver');

        return ApiResponse::ok([
            'status' => 'connected',
            'latency_ms' => $latency,
            'engine' => ucfirst($driver),
            'tested_at' => now()->toIso8601String(),
        ]);
    }

    public function adminAction(Request $request, Tenant $tenant): JsonResponse
    {
        $action = $request->validate([
            'action' => ['required', 'string', 'in:seed,clear_cache,sync_catalog'],
        ])['action'];

        if ($action === 'seed') {
            $profile = StaffProfile::query()->where('tenant_id', $tenant->id)->with('user')->first();
            $this->provision->run(
                $tenant,
                $profile?->user?->name ?? $tenant->name,
                $profile?->user?->email ?? $tenant->email,
                null,
            );

            return ApiResponse::ok([
                'action' => $action,
                'status' => 'completed',
                'message' => 'Store, counter, roles, and storefront defaults were checked and filled in where missing.',
            ]);
        }

        if ($action === 'clear_cache') {
            // Targeted cache invalidation only — never flush global cache (protects portal token revocations & OTP rate limits)
            Cache::forget('selfx_global_marketplace_v1');
            Cache::forget("tenant_settings:{$tenant->id}");
            Cache::forget("tenant_branding:{$tenant->id}");
            Cache::forget("tenant_branding:{$tenant->slug}");

            return ApiResponse::ok([
                'action' => $action,
                'status' => 'completed',
                'message' => 'Tenant branding, settings, and storefront marketplace caches cleared.',
            ]);
        }

        $source = ExternalSource::query()->where('provider', 'gs1')->first();
        if (! $source || ! $source->enabled) {
            return ApiResponse::error('validation.failed', 'Enable the GS1 catalog source before syncing.', 422);
        }
        if (! SourceEndpoint::supports('gs1')) {
            return ApiResponse::error('catalog.adapter_missing', 'GS1 does not have an ingest adapter.', 422);
        }
        IngestCatalogPage::dispatch('gs1', 1);

        return ApiResponse::ok([
            'action' => $action,
            'status' => 'queued',
            'message' => 'GS1 catalog pull queued. Imported rows appear in the master catalog.',
        ]);
    }

    public function changePlan(Request $request, Tenant $tenant): JsonResponse
    {
        $data = $request->validate([
            'plan_code' => ['required', 'string', 'max:60'],
            'cycle' => ['required', Rule::in(['monthly', 'quarterly', 'yearly', 'annual'])],
        ]);
        $plan = Plan::query()->where('code', $data['plan_code'])->where('status', 'active')->first();
        if (! $plan) {
            return ApiResponse::error('resource.not_found', 'That plan is not active.', 404);
        }
        if ($tenant->kind === 'organization') {
            $featureId = DB::table('features')->where('key', 'module.multi_store')->value('id');
            $enabled = ($plan->target_kind ?? '') === 'organization'
                || ($featureId && (int) DB::table('plan_features')->where('plan_id', $plan->id)->where('feature_id', $featureId)->value('value') > 0);
            if (! $enabled) {
                return ApiResponse::error('validation.failed', 'An organization needs a plan with multiple stores turned on.', 422);
            }
        }
        $wantedCycle = $data['cycle'] === 'yearly' ? 'annual' : $data['cycle'];
        $price = PlanPrice::query()->where('plan_id', $plan->id)->whereIn('cycle', [$wantedCycle, $data['cycle']])->where('active', true)->first();
        if (! $price) {
            return ApiResponse::error('validation.failed', 'That plan has no active price for the selected billing cycle.', 422);
        }
        $start = now();
        $end = match ($data['cycle']) {
            'quarterly' => $start->copy()->addMonths(3),
            'yearly', 'annual' => $start->copy()->addYear(),
            default => $start->copy()->addMonth(),
        };
        $existing = DB::table('subscriptions')->where('tenant_id', $tenant->id)->first();
        if ($existing) {
            DB::table('subscriptions')->where('id', $existing->id)->update([
                'plan_id' => $plan->id,
                'plan_price_id' => $price->id,
                'status' => 'active',
                'current_period_start' => $start,
                'current_period_end' => $end,
                'updated_at' => $start,
            ]);
        } else {
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'plan_id' => $plan->id,
                'plan_price_id' => $price->id,
                'status' => 'active',
                'current_period_start' => $start,
                'current_period_end' => $end,
                'cancel_at_period_end' => false,
                'created_at' => $start,
                'updated_at' => $start,
            ]);
        }

        return ApiResponse::ok($this->detailedResource($tenant->fresh()));
    }

    public function recordPayment(Request $request, Tenant $tenant): JsonResponse
    {
        $data = $request->validate([
            'utr' => ['nullable', 'string', 'max:60'],
            'gateway' => ['nullable', 'string', 'max:40'],
            'reference' => ['nullable', 'string', 'max:140'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);
        $subscription = DB::table('subscriptions')->where('tenant_id', $tenant->id)->first();
        if (! $subscription) {
            return ApiResponse::error('resource.not_found', 'This account has no subscription to bill.', 422);
        }
        $utr = trim((string) ($data['utr'] ?? ''));
        if ($utr !== '' && DB::table('billing_utrs')->where('utr', $utr)->exists()) {
            return ApiResponse::error('validation.failed', 'That payment reference is already recorded.', 422);
        }
        $price = DB::table('plan_prices')->where('id', $subscription->plan_price_id)->first();
        $amount = (int) ($price->amount_paise ?? 0);
        if ($amount <= 0) {
            return ApiResponse::error('billing.free', 'This plan has no charge to record.', 422);
        }

        $billingService = app(SaasBillingService::class);
        $legal = DB::table('platform_settings')->first();
        $platformGstin = is_object($legal) ? ($legal->gstin ?? null) : null;
        $tax = $billingService->computeTax($amount, $tenant->gstin ?? null, $platformGstin);

        $now = now();
        $gateway = trim((string) ($data['gateway'] ?? '')) ?: ($utr !== '' ? 'bank_transfer' : 'manual');
        $reference = trim((string) ($data['reference'] ?? '')) ?: ($utr !== '' ? $utr : ('MANUAL-'.strtoupper(Str::random(6))));
        $notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;
        $currency = strtoupper((string) (LocalizationHelper::defaultCurrency()['code'] ?? 'INR')) ?: 'INR';

        $existing = DB::table('billing_invoices')
            ->where('subscription_id', $subscription->id)
            ->where('period_start', $subscription->current_period_start)
            ->first();

        if ($existing) {
            $updatePayload = [
                'status' => 'paid',
                'subtotal_paise' => $tax['subtotal_paise'],
                'cgst_paise' => $tax['cgst_paise'],
                'sgst_paise' => $tax['sgst_paise'],
                'igst_paise' => $tax['igst_paise'],
                'tax_paise' => $tax['tax_paise'],
                'total_paise' => $tax['total_paise'],
                'payment_gateway' => $gateway,
                'payment_reference' => $reference,
                'utr' => $utr !== '' ? $utr : ($existing->utr ?? null),
                'issued_at' => $existing->issued_at ?? $now,
                'due_at' => $existing->due_at ?? $now,
                'paid_at' => $now,
                'notes' => $notes ?? ($existing->notes ?? null),
                'updated_at' => $now,
            ];
            if (Schema::hasColumn('billing_invoices', 'currency')) {
                $updatePayload['currency'] = $currency;
            }
            DB::table('billing_invoices')->where('id', $existing->id)->update($updatePayload);
            $invoiceId = (string) $existing->id;
        } else {
            $invoiceId = (string) Str::uuid7();
            $invoiceNumber = $billingService->nextInvoiceNumber();
            $insertPayload = [
                'id' => $invoiceId,
                'tenant_id' => $tenant->id,
                'subscription_id' => $subscription->id,
                'number' => $invoiceNumber,
                'status' => 'paid',
                'subtotal_paise' => $tax['subtotal_paise'],
                'cgst_paise' => $tax['cgst_paise'],
                'sgst_paise' => $tax['sgst_paise'],
                'igst_paise' => $tax['igst_paise'],
                'tax_paise' => $tax['tax_paise'],
                'credit_applied_paise' => 0,
                'total_paise' => $tax['total_paise'],
                'refunded_paise' => 0,
                'payment_gateway' => $gateway,
                'payment_reference' => $reference,
                'utr' => $utr !== '' ? $utr : null,
                'period_start' => $subscription->current_period_start,
                'period_end' => $subscription->current_period_end,
                'issued_at' => $now,
                'due_at' => $now,
                'paid_at' => $now,
                'notes' => $notes,
                'specimen' => ! is_string($platformGstin) || trim($platformGstin) === '',
                'created_at' => $now,
                'updated_at' => $now,
            ];
            if (Schema::hasColumn('billing_invoices', 'currency')) {
                $insertPayload['currency'] = $currency;
            }
            DB::table('billing_invoices')->insert($insertPayload);
        }

        // Only record an already-approved UTR entry when a UTR reference was provided
        if ($utr !== '') {
            DB::table('billing_utrs')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'invoice_id' => $invoiceId,
                'utr' => $utr,
                'amount_paise' => $tax['total_paise'],
                'status' => 'approved',
                'review_note' => $notes ?: 'Recorded as paid by Super Admin',
                'reviewed_by' => $request->user()?->id,
                'reviewed_at' => $now,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        return ApiResponse::ok($this->detailedResource($tenant->fresh()));
    }

    public function updateOwnerCredentials(Request $request, Tenant $tenant): JsonResponse
    {
        $data = $request->validate([
            'name' => ['nullable', 'string', 'max:120'],
            'email' => ['nullable', 'email', 'max:180'],
            'password' => ['nullable', 'string', 'min:8'],
        ]);

        return OrganizationScope::withoutScope(function () use ($request, $tenant, $data) {
            $ownerId = DB::table('model_has_roles as mhr')
                ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                ->where('mhr.tenant_id', $tenant->id)
                ->where('r.name', 'owner')
                ->value('mhr.model_id');

            if (! $ownerId) {
                $ownerId = DB::table('staff_profiles')->where('tenant_id', $tenant->id)->value('user_id');
            }

            $owner = $ownerId ? User::query()->find($ownerId) : null;
            if (! $owner) {
                return ApiResponse::error('resource.not_found', 'No owner account found for this tenant.', 404);
            }

            if (! empty($data['email'])) {
                $cleanEmail = strtolower(trim($data['email']));
                $conflict = User::query()
                    ->whereRaw('LOWER(email) = ?', [$cleanEmail])
                    ->where('id', '!=', $owner->id)
                    ->exists();
                if ($conflict) {
                    return ApiResponse::error('validation.failed', 'That email address is already used by another account.', 422);
                }
                $owner->email = $cleanEmail;
                $tenant->email = $cleanEmail;
                $tenant->save();
            }

            if (! empty($data['name'])) {
                $owner->name = trim($data['name']);
            }
            if (! empty($data['password'])) {
                $owner->password = Hash::make($data['password']);
                $owner->must_change_password = false;
            }
            $owner->save();

            AuditLog::write($tenant->id, $request->user()?->id, 'platform.owner_credentials_updated', (string) $owner->id, [
                'email_changed' => ! empty($data['email']),
                'password_changed' => ! empty($data['password']),
            ]);

            return ApiResponse::ok($this->detailedResource($tenant->fresh()));
        });
    }

    public function billingAction(Request $request, Tenant $tenant): JsonResponse
    {
        $data = $request->validate([
            'action' => ['required', Rule::in(['extend_trial', 'extend_period', 'lifetime_free', 'update_access'])],
            'days' => ['nullable', 'integer', 'min:1', 'max:365'],
            'months' => ['nullable', 'integer', 'min:1', 'max:120'],
            'trial_ends_at' => ['nullable', 'date'],
            'max_stores_override' => ['nullable', 'integer', 'min:-1', 'max:100000'],
            'max_orders_override' => ['nullable', 'integer', 'min:-1', 'max:10000000'],
        ]);

        return OrganizationScope::withoutScope(function () use ($request, $tenant, $data) {
            $sub = DB::table('subscriptions')->where('tenant_id', $tenant->id)->first();
            if (! $sub) {
                return ApiResponse::error('resource.not_found', 'This account has no subscription yet. Assign a plan first.', 422);
            }

            $now = now();
            $action = $data['action'];

            if ($action === 'extend_trial') {
                $days = (int) ($data['days'] ?? 14);
                $base = ! empty($sub->trial_ends_at) && Carbon::parse((string) $sub->trial_ends_at)->isFuture()
                    ? Carbon::parse((string) $sub->trial_ends_at)
                    : $now->copy();
                $nextTrialEnd = $base->addDays($days);
                DB::table('subscriptions')->where('id', $sub->id)->update([
                    'status' => 'trialing',
                    'trial_ends_at' => $nextTrialEnd,
                    'current_period_end' => $nextTrialEnd,
                    'updated_at' => $now,
                ]);
            } elseif ($action === 'extend_period') {
                $months = (int) ($data['months'] ?? 1);
                $base = ! empty($sub->current_period_end) && Carbon::parse((string) $sub->current_period_end)->isFuture()
                    ? Carbon::parse((string) $sub->current_period_end)
                    : $now->copy();
                $nextEnd = $base->addMonths($months);
                DB::table('subscriptions')->where('id', $sub->id)->update([
                    'status' => 'active',
                    'current_period_end' => $nextEnd,
                    'updated_at' => $now,
                ]);
            } elseif ($action === 'lifetime_free') {
                $lifetimeEnd = $now->copy()->addYears(100);
                DB::table('subscriptions')->where('id', $sub->id)->update([
                    'status' => 'active',
                    'trial_ends_at' => null,
                    'current_period_end' => $lifetimeEnd,
                    'updated_at' => $now,
                ]);
                $settings = is_array($tenant->settings) ? $tenant->settings : [];
                $settings['billing_override']['lifetime_free'] = true;
                $settings['billing_override']['granted_at'] = $now->toIso8601String();
                $tenant->update(['settings' => $settings]);
            } elseif ($action === 'update_access') {
                if (array_key_exists('trial_ends_at', $data)) {
                    $tEnd = ! empty($data['trial_ends_at']) ? Carbon::parse((string) $data['trial_ends_at'])->endOfDay() : null;
                    DB::table('subscriptions')->where('id', $sub->id)->update([
                        'trial_ends_at' => $tEnd,
                        'updated_at' => $now,
                    ]);
                }
                foreach (['max_stores_override' => 'limit.stores', 'max_orders_override' => 'limit.orders_per_month'] as $inputKey => $featureKey) {
                    if (array_key_exists($inputKey, $data) && $data[$inputKey] !== null) {
                        $featureId = DB::table('features')->where('key', $featureKey)->value('id');
                        if ($featureId) {
                            $existingOv = DB::table('tenant_feature_overrides')
                                ->where('tenant_id', $tenant->id)
                                ->where('feature_id', $featureId)
                                ->first();
                            if ($existingOv) {
                                DB::table('tenant_feature_overrides')->where('id', $existingOv->id)->update([
                                    'value' => (int) $data[$inputKey],
                                    'updated_at' => $now,
                                ]);
                            } else {
                                DB::table('tenant_feature_overrides')->insert([
                                    'id' => (string) Str::uuid7(),
                                    'tenant_id' => $tenant->id,
                                    'feature_id' => $featureId,
                                    'value' => (int) $data[$inputKey],
                                    'created_at' => $now,
                                    'updated_at' => $now,
                                ]);
                            }
                        }
                    }
                }
            }

            AuditLog::write($tenant->id, $request->user()?->id, 'platform.billing_action', $action, $data);

            return ApiResponse::ok($this->detailedResource($tenant->fresh()));
        });
    }

    public function linkTenant(Request $request, Tenant $tenant): JsonResponse
    {
        if ($tenant->kind !== 'organization') {
            return ApiResponse::error('validation.failed', 'Target is not an enterprise organization.', 422);
        }

        $data = $request->validate([
            'tenant_id' => ['required', 'string', 'exists:tenants,id'],
        ]);

        $child = Tenant::findOrFail($data['tenant_id']);
        if ($child->id === $tenant->id) {
            return ApiResponse::error('validation.failed', 'An organization cannot be linked to itself.', 422);
        }
        if ($child->kind === 'organization') {
            return ApiResponse::error('validation.failed', 'Organizations cannot be linked as member stores inside another organization.', 422);
        }
        if (! empty($child->organization_id) && $child->organization_id !== $tenant->id) {
            return ApiResponse::error('conflict.duplicate', "Store '{$child->name}' is already linked to another organization. Unlink it there first.", 409);
        }
        if ($child->organization_id === $tenant->id) {
            return ApiResponse::ok([
                'message' => "Store '{$child->name}' is already linked to {$tenant->name}.",
                'linked_tenant' => $this->resource($child),
            ]);
        }

        $maxOutlets = app(Entitlement::class)->value($tenant->id, 'limit.stores');
        $currentOutlets = Tenant::query()->where('organization_id', $tenant->id)->count();
        if ($maxOutlets > 0 && $currentOutlets >= $maxOutlets) {
            return ApiResponse::error('entitlement.limit_exceeded', "Organization has reached its plan limit of {$maxOutlets} stores.", 422);
        }

        $child->update(['organization_id' => $tenant->id]);
        AuditLog::write($tenant->id, $request->user()?->id, 'organization.tenant_linked', $child->id);

        return ApiResponse::ok([
            'message' => "Store '{$child->name}' successfully linked to {$tenant->name}.",
            'linked_tenant' => $this->resource($child->fresh()),
        ]);
    }

    public function unlinkTenant(Request $request, Tenant $tenant, Tenant $memberTenant): JsonResponse
    {
        if ($memberTenant->organization_id !== $tenant->id) {
            return ApiResponse::error('validation.failed', 'Store is not linked to this organization.', 422);
        }

        // Clear organization governance ceiling & price locks on the member so it is never permanently locked out
        $memberSettings = is_array($memberTenant->settings) ? $memberTenant->settings : [];
        unset($memberSettings['org_governance']);
        $memberTenant->update([
            'organization_id' => null,
            'settings' => $memberSettings,
        ]);

        // Clean up member references on the parent organization settings
        $orgSettings = is_array($tenant->settings) ? $tenant->settings : [];
        unset($orgSettings['member_placements'][$memberTenant->id]);
        unset($orgSettings['storefront']['store_visibility'][$memberTenant->id]);
        if (isset($orgSettings['storefront']['store_order']) && is_array($orgSettings['storefront']['store_order'])) {
            $orgSettings['storefront']['store_order'] = array_values(array_filter(
                $orgSettings['storefront']['store_order'],
                fn ($id) => (string) $id !== (string) $memberTenant->id
            ));
        }
        if (isset($orgSettings['billing']['covered_tenant_ids']) && is_array($orgSettings['billing']['covered_tenant_ids'])) {
            $orgSettings['billing']['covered_tenant_ids'] = array_values(array_filter(
                $orgSettings['billing']['covered_tenant_ids'],
                fn ($id) => (string) $id !== (string) $memberTenant->id
            ));
        }
        $tenant->update(['settings' => $orgSettings]);

        AuditLog::write($tenant->id, $request->user()?->id, 'organization.tenant_unlinked', $memberTenant->id);

        return ApiResponse::ok(['message' => "Store '{$memberTenant->name}' unlinked from {$tenant->name}."]);
    }

    public function availableTenants(Tenant $tenant): JsonResponse
    {
        $available = Tenant::query()
            ->where('id', '!=', $tenant->id)
            ->where('kind', '!=', 'organization')
            ->whereNull('organization_id')
            ->orderBy('name')
            ->get()
            ->map(fn (Tenant $t) => $this->resource($t));

        return ApiResponse::ok($available);
    }

    public function organizationOverview(Request $request): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        return OrganizationScope::run($org, function (array $memberTenantIds) use ($org) {
            $memberTenants = ! empty($memberTenantIds)
                ? Tenant::query()->whereIn('id', $memberTenantIds)->orderBy('name')->get()
                : collect();

            $storesByTenant = ! empty($memberTenantIds)
                ? Store::withoutGlobalScope(TenantScope::class)
                    ->whereIn('tenant_id', $memberTenantIds)
                    ->whereNull('deleted_at')
                    ->get()
                    ->groupBy('tenant_id')
                : collect();

            $orgSettings = is_array($org->settings) ? $org->settings : [];
            $placements = is_array($orgSettings['member_placements'] ?? null) ? $orgSettings['member_placements'] : [];
            $orgLocations = DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->orderBy('sort_order')
                ->get(['id', 'name', 'type', 'parent_id'])
                ->keyBy('id');

            $locationsList = [];
            $areaMap = [];
            $unassignedStoresCount = 0;

            foreach ($memberTenants as $mt) {
                $mtStores = $storesByTenant->get($mt->id, collect());
                $defaultStore = $mtStores->firstWhere('is_default', true) ?? $mtStores->first();
                $pl = is_array($placements[$mt->id] ?? null) ? $placements[$mt->id] : [];
                $locNode = ! empty($pl['location_id']) ? $orgLocations->get($pl['location_id']) : null;
                $explicitLoc = trim((string) (
                    $locNode?->name
                    ?: ($pl['venue_area'] ?? '')
                    ?: ($pl['block'] ?? '')
                    ?: ($defaultStore?->city ?: ($defaultStore?->address_line ?: ''))
                ));

                if ($explicitLoc !== '') {
                    $locationsList[$explicitLoc] = ($locationsList[$explicitLoc] ?? 0) + 1;
                    $areaMap[$explicitLoc][] = $mt->name;
                } else {
                    $unassignedStoresCount++;
                }
            }

            $scopeIds = array_merge([$org->id], $memberTenantIds);

            $todayOrders = DB::table('sales')
                ->whereIn('tenant_id', $scopeIds)
                ->whereDate('created_at', today())
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->count();

            $todayRevenuePaise = (int) DB::table('sales')
                ->whereIn('tenant_id', $scopeIds)
                ->whereDate('created_at', today())
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->sum('total_paise');

            $yesterdayOrders = DB::table('sales')
                ->whereIn('tenant_id', $scopeIds)
                ->whereDate('created_at', today()->subDay())
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->count();

            $yesterdayRevenuePaise = (int) DB::table('sales')
                ->whereIn('tenant_id', $scopeIds)
                ->whereDate('created_at', today()->subDay())
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->sum('total_paise');

            // 7-day revenue & orders trend for Executive Command Center ECharts
            $trendStart = today()->subDays(6)->startOfDay();
            $recentSales = DB::table('sales')
                ->whereIn('tenant_id', $scopeIds)
                ->where('created_at', '>=', $trendStart)
                ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                ->get(['tenant_id', 'total_paise', 'created_at']);

            $dailyTrendMap = [];
            for ($d = 6; $d >= 0; $d--) {
                $dayStr = today()->subDays($d)->toDateString();
                $dailyTrendMap[$dayStr] = ['date' => $dayStr, 'revenue_paise' => 0, 'orders' => 0];
            }
            foreach ($recentSales as $rs) {
                $dayKey = substr((string) $rs->created_at, 0, 10);
                if (isset($dailyTrendMap[$dayKey])) {
                    $dailyTrendMap[$dayKey]['revenue_paise'] += (int) $rs->total_paise;
                    $dailyTrendMap[$dayKey]['orders']++;
                }
            }

            $memberSalesToday = $memberTenantIds
                ? DB::table('sales')
                    ->whereIn('tenant_id', $memberTenantIds)
                    ->whereDate('created_at', today())
                    ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                    ->selectRaw('tenant_id, count(*) as orders_count, coalesce(sum(total_paise), 0) as revenue_paise')
                    ->groupBy('tenant_id')
                    ->get()
                    ->keyBy('tenant_id')
                : collect();

            $memberSales7d = $memberTenantIds
                ? DB::table('sales')
                    ->whereIn('tenant_id', $memberTenantIds)
                    ->where('created_at', '>=', $trendStart)
                    ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                    ->selectRaw('tenant_id, count(*) as orders_count, coalesce(sum(total_paise), 0) as revenue_paise')
                    ->groupBy('tenant_id')
                    ->get()
                    ->keyBy('tenant_id')
                : collect();

            $customersCount = DB::table('customers')
                ->whereIn('tenant_id', $scopeIds)
                ->count();

            $vendorsByArea = [];
            foreach ($areaMap as $aName => $sList) {
                $uniqueStores = array_values(array_unique($sList));
                $vendorsByArea[] = [
                    'area' => $aName,
                    'count' => count($uniqueStores),
                    'stores' => $uniqueStores,
                ];
            }

            $billingMode = $org->billing_mode ?? ($orgSettings['billing']['mode'] ?? 'organization_pays');
            $storeVisibility = is_array($orgSettings['storefront']['store_visibility'] ?? null)
                ? $orgSettings['storefront']['store_visibility']
                : [];

            $listedStoresCount = 0;
            $hiddenStoresCount = 0;
            $busyStoresToday = 0;
            $areaRevenue = [];

            $brand = app(BrandConfig::class);
            $mappedMembers = $memberTenants->map(function ($mt) use (
                $storesByTenant,
                $placements,
                $orgLocations,
                $memberSalesToday,
                $memberSales7d,
                $storeVisibility,
                $brand,
                &$listedStoresCount,
                &$hiddenStoresCount,
                &$busyStoresToday,
                &$areaRevenue
            ) {
                $mtStores = $storesByTenant->get($mt->id, collect());
                $defaultStore = $mtStores->firstWhere('is_default', true) ?? $mtStores->first();
                $isListed = array_key_exists($mt->id, $storeVisibility)
                    ? (bool) $storeVisibility[$mt->id]
                    : ($mt->status === 'active');

                if ($isListed) {
                    $listedStoresCount++;
                } else {
                    $hiddenStoresCount++;
                }

                $salesRow = $memberSalesToday->get($mt->id);
                $sales7Row = $memberSales7d->get($mt->id);
                $storeTodayOrders = (int) ($salesRow->orders_count ?? 0);
                $storeTodayRevenue = (int) ($salesRow->revenue_paise ?? 0);
                $store7dRevenue = (int) ($sales7Row->revenue_paise ?? 0);
                if ($storeTodayOrders > 0) {
                    $busyStoresToday++;
                }

                $pl = is_array($placements[$mt->id] ?? null) ? $placements[$mt->id] : [];
                $locNode = ! empty($pl['location_id']) ? $orgLocations->get($pl['location_id']) : null;
                $areaLabel = trim((string) ($locNode?->name ?: ($pl['venue_area'] ?? '') ?: ($pl['block'] ?? '') ?: ($defaultStore?->city ?: '')));
                $areaKey = $areaLabel !== '' ? $areaLabel : 'Unplaced';
                $areaRevenue[$areaKey] = ($areaRevenue[$areaKey] ?? 0) + $store7dRevenue;

                return [
                    'id' => $mt->id,
                    'name' => $mt->name,
                    'slug' => $mt->slug,
                    'public_slug' => $defaultStore?->public_slug ?? $mt->slug,
                    'active_storefront_url' => $brand->storefrontUrl((string) ($defaultStore?->public_slug ?? $mt->slug), $mt),
                    'city' => $defaultStore?->city,
                    'area' => $areaLabel !== '' ? $areaLabel : null,
                    'status' => $mt->status,
                    'listed' => $isListed,
                    'email' => $mt->email,
                    'locations_count' => $mtStores->count(),
                    'today_orders' => $storeTodayOrders,
                    'today_revenue_paise' => $storeTodayRevenue,
                    'week_revenue_paise' => $store7dRevenue,
                ];
            })->values();

            $areaRevenueRows = [];
            foreach ($areaRevenue as $aName => $rev) {
                $areaRevenueRows[] = ['area' => $aName, 'revenue_paise' => $rev];
            }
            usort($areaRevenueRows, fn ($a, $b) => $b['revenue_paise'] <=> $a['revenue_paise']);

            $logoUrl = $orgSettings['branding']['organization_logo_url']
                ?? $orgSettings['branding']['logo_url']
                ?? $orgSettings['logo_url']
                ?? $orgSettings['storefront']['logo_url']
                ?? null;

            return ApiResponse::ok([
                'organization' => [
                    'id' => $org->id,
                    'name' => $org->name,
                    'slug' => $org->slug,
                    'status' => $org->status ?? 'active',
                    'org_type' => $orgSettings['org_type'] ?? 'Retail Hub',
                    'logo_url' => $logoUrl,
                    'email' => $org->email,
                    'phone' => $org->phone_e164,
                    'billing_mode' => $billingMode,
                    'access_method' => $brand->effectiveAccessMethod($org),
                    'active_storefront_url' => $brand->storefrontUrl((string) $org->slug, $org),
                    'plan_name' => $org->subscription?->plan?->name,
                    'plan_code' => $org->subscription?->plan?->code,
                    'max_outlets' => app(Entitlement::class)->value($org->id, 'limit.stores'),
                    'active_outlets' => $memberTenants->count(),
                ],
                'kpis' => [
                    'stores' => $memberTenants->count(),
                    'locations' => max($orgLocations->count(), count($locationsList)),
                    'today_orders' => $todayOrders,
                    'today_revenue_paise' => $todayRevenuePaise,
                    'yesterday_orders' => $yesterdayOrders,
                    'yesterday_revenue_paise' => $yesterdayRevenuePaise,
                    'listed_stores' => $listedStoresCount,
                    'hidden_stores' => $hiddenStoresCount,
                    'busy_stores_today' => $busyStoresToday,
                    'registered_guests' => $customersCount,
                ],
                'daily_trend' => array_values($dailyTrendMap),
                'area_revenue' => $areaRevenueRows,
                'vendors_by_area' => $vendorsByArea,
                'unassigned_stores_count' => $unassignedStoresCount,
                'member_stores' => $mappedMembers,
            ]);
        });
    }

    public function organizationSettings(Request $request): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }
        $org->load(['subscription.plan', 'subscription.planPrice']);

        return ApiResponse::ok($this->buildOrganizationSettingsPayload($org));
    }

    public function updateOrganizationSettings(Request $request): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }
        $org->load(['subscription.plan', 'subscription.planPrice']);

        $data = $request->validate([
            'name' => ['nullable', 'string', 'max:160'],
            'legal_name' => ['nullable', 'string', 'max:160'],
            'org_type' => ['nullable', 'string', 'max:60'],
            'slug' => ['nullable', 'string', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', 'max:40'],
            'email' => ['nullable', 'email', 'max:180'],
            'phone' => ['nullable', 'string', 'max:20'],
            'gstin' => ['nullable', 'string', 'max:15'],
            'billing_mode' => ['nullable', Rule::in(['organization_pays', 'vendor_pays', 'hybrid'])],
            'storefront' => ['nullable', 'array'],
            'branding' => ['nullable', 'array'],
            'billing' => ['nullable', 'array'],
        ]);

        if (! empty($data['slug']) && $data['slug'] !== $org->slug) {
            $slugTaken = Tenant::withTrashed()->where('slug', $data['slug'])->where('id', '!=', $org->id)->exists()
                || BrandConfig::isReservedSubdomain((string) $data['slug'])
                || DB::table('reserved_slugs')->where('slug', strtolower((string) $data['slug']))->exists();
            if ($slugTaken) {
                return ApiResponse::error('conflict.duplicate', "The slug '{$data['slug']}' is already taken or reserved.", 422);
            }
            $org->slug = $data['slug'];
        }

        if (! empty($data['name'])) {
            $org->name = $data['name'];
        }
        if (array_key_exists('legal_name', $data) && $data['legal_name'] !== null) {
            $org->legal_name = $data['legal_name'];
        }
        if (! empty($data['email'])) {
            $org->email = $data['email'];
        }
        if (array_key_exists('phone', $data)) {
            $org->phone_e164 = $data['phone'];
        }
        if (array_key_exists('gstin', $data)) {
            $org->gstin = $data['gstin'];
        }

        $settings = is_array($org->settings) ? $org->settings : [];
        if (array_key_exists('org_type', $data) && trim((string) $data['org_type']) !== '') {
            $settings['org_type'] = trim((string) $data['org_type']);
        }

        if (isset($data['storefront']) && is_array($data['storefront'])) {
            if (! empty($data['storefront']['slug']) && $data['storefront']['slug'] !== $org->slug) {
                $sfSlug = strtolower(trim((string) $data['storefront']['slug']));
                if (! preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $sfSlug)) {
                    return ApiResponse::error('validation.failed', 'Storefront slug may only contain lowercase letters, numbers, and hyphens.', 422);
                }
                $taken = Tenant::withTrashed()->where('slug', $sfSlug)->where('id', '!=', $org->id)->exists()
                    || BrandConfig::isReservedSubdomain($sfSlug)
                    || DB::table('reserved_slugs')->where('slug', $sfSlug)->exists();
                if ($taken) {
                    return ApiResponse::error('conflict.duplicate', "The storefront slug '{$sfSlug}' is already taken or reserved.", 422);
                }
                $org->slug = $sfSlug;
                $data['storefront']['slug'] = $sfSlug;
            }
            $settings['storefront'] = array_replace_recursive(
                is_array($settings['storefront'] ?? null) ? $settings['storefront'] : [],
                $data['storefront']
            );
        }

        if (isset($data['branding']) && is_array($data['branding'])) {
            $settings['branding'] = array_replace_recursive(
                is_array($settings['branding'] ?? null) ? $settings['branding'] : [],
                $data['branding']
            );
            $unifiedLogo = trim((string) (
                $data['branding']['organization_logo_url']
                ?? $data['branding']['logo_url']
                ?? $data['branding']['storefront_logo_url']
                ?? ''
            ));
            if ($unifiedLogo !== '') {
                $settings['logo_url'] = $unifiedLogo;
                $settings['branding']['organization_logo_url'] = $unifiedLogo;
                $settings['branding']['storefront_logo_url'] = $unifiedLogo;
                $settings['branding']['logo_url'] = $unifiedLogo;
                $settings['storefront']['logo_url'] = $unifiedLogo;
            }
            if (! empty($data['branding']['cover_image_url'])) {
                $settings['storefront']['banner_url'] = $data['branding']['cover_image_url'];
            }
        }

        $resolvedMode = $data['billing_mode'] ?? ($data['billing']['mode'] ?? ($org->billing_mode ?? 'organization_pays'));
        if (in_array($resolvedMode, ['organization_pays', 'vendor_pays', 'hybrid'], true)) {
            $org->billing_mode = $resolvedMode;
        }

        if (isset($data['billing']) && is_array($data['billing'])) {
            $existingBilling = is_array($settings['billing'] ?? null) ? $settings['billing'] : [];
            $mergedBilling = array_merge($existingBilling, $data['billing'], ['mode' => $org->billing_mode]);
            if (array_key_exists('covered_tenant_ids', $data['billing'])) {
                $mergedBilling['covered_tenant_ids'] = array_values(array_unique(array_map('strval', (array) $data['billing']['covered_tenant_ids'])));
            }
            if (array_key_exists('covered_features', $data['billing'])) {
                $mergedBilling['covered_features'] = array_values(array_unique(array_map('strval', (array) $data['billing']['covered_features'])));
            }
            $settings['billing'] = $mergedBilling;
        } else {
            $settings['billing'] = array_merge(
                is_array($settings['billing'] ?? null) ? $settings['billing'] : [],
                ['mode' => $org->billing_mode]
            );
        }

        $org->settings = $settings;
        $org->save();

        AuditLog::write($org->id, $request->user()?->id, 'organization.settings_updated', $org->billing_mode);

        return ApiResponse::ok($this->buildOrganizationSettingsPayload($org->fresh(['subscription.plan', 'subscription.planPrice'])));
    }

    /**
     * @return array<string, mixed>
     */
    private function buildOrganizationSettingsPayload(Tenant $org): array
    {
        return OrganizationScope::run($org, function (array $memberIds) use ($org) {
            $settings = is_array($org->settings) ? $org->settings : [];
            $unifiedLogo = $settings['branding']['organization_logo_url']
                ?? $settings['logo_url']
                ?? $settings['branding']['logo_url']
                ?? $settings['storefront']['logo_url']
                ?? null;

            $storefront = array_replace_recursive([
                'enabled' => true,
                'name' => $org->name,
                'slug' => $org->slug,
                'tagline' => 'Explore all verified stores under '.$org->name,
                'description' => '',
                'logo_url' => $unifiedLogo,
                'banner_url' => $settings['branding']['cover_image_url'] ?? null,
                'banner_title' => 'Welcome to '.$org->name,
                'banner_subtitle' => 'Select a store below to browse its live catalog and order directly.',
                'announcement_text' => '',
                'contact_email' => $org->email,
                'contact_phone' => $org->phone_e164,
                'address' => '',
                'city' => '',
                'lat' => null,
                'lng' => null,
                'directions_url' => '',
                'social_links' => [
                    'instagram' => '',
                    'facebook' => '',
                    'whatsapp' => '',
                    'website' => '',
                ],
                'seo_title' => $org->name.' — Online Storefront Hub',
                'seo_description' => 'Order online from '.$org->name.' partner retail stores.',
                'store_visibility' => [],
                'store_order' => [],
            ], is_array($settings['storefront'] ?? null) ? $settings['storefront'] : []);
            $storefront['slug'] = $org->slug;

            $branding = array_replace_recursive([
                'organization_logo_url' => $unifiedLogo,
                'storefront_logo_url' => $unifiedLogo,
                'logo_url' => $unifiedLogo,
                'cover_image_url' => $storefront['banner_url'] ?? null,
                'primary_color' => '#F26B21',
                'secondary_color' => '#7C3AED',
                'accent_color' => '#16A34A',
                'theme_mode' => 'light',
                'font_family' => 'Plus Jakarta Sans',
            ], is_array($settings['branding'] ?? null) ? $settings['branding'] : []);

            $billingMode = $org->billing_mode ?? ($settings['billing']['mode'] ?? 'organization_pays');
            $billing = array_replace_recursive([
                'mode' => $billingMode,
                'allow_vendor_plan_switch' => $billingMode !== 'organization_pays',
                'covered_tenant_ids' => [],
                'covered_features' => [],
            ], is_array($settings['billing'] ?? null) ? $settings['billing'] : []);
            $billing['mode'] = $billingMode;

            $memberTenants = ! empty($memberIds)
                ? Tenant::query()->whereIn('id', $memberIds)->orderBy('name')->get()
                : collect();

            $storesByTenant = ! empty($memberIds)
                ? Store::withoutGlobalScope(TenantScope::class)
                    ->whereIn('tenant_id', $memberIds)
                    ->whereNull('deleted_at')
                    ->get()
                    ->groupBy('tenant_id')
                : collect();

            $subsByTenant = ! empty($memberIds)
                ? Subscription::withoutGlobalScope(TenantScope::class)
                    ->with(['plan', 'planPrice'])
                    ->whereIn('tenant_id', $memberIds)
                    ->get()
                    ->keyBy('tenant_id')
                : collect();

            $visibilityMap = is_array($storefront['store_visibility'] ?? null) ? $storefront['store_visibility'] : [];
            $orderList = is_array($storefront['store_order'] ?? null) ? array_values($storefront['store_order']) : [];
            $brand = app(BrandConfig::class);

            $membersFormatted = $memberTenants->map(function (Tenant $mt) use ($storesByTenant, $subsByTenant, $visibilityMap, $orderList, $billing) {
                $mtStores = $storesByTenant->get($mt->id, collect());
                $defaultStore = $mtStores->firstWhere('is_default', true) ?? $mtStores->first();
                $customPath = trim((string) ($defaultStore?->settings['online_store']['basics']['storeUrlPath'] ?? ''));
                $publicSlug = $customPath !== '' ? $customPath : ($defaultStore?->public_slug ?? $mt->slug);
                $visible = array_key_exists($mt->id, $visibilityMap) ? (bool) $visibilityMap[$mt->id] : true;
                $sortIdx = array_search($mt->id, $orderList, true);
                $isCovered = match ($billing['mode']) {
                    'organization_pays' => true,
                    'vendor_pays' => false,
                    'hybrid' => empty($billing['covered_tenant_ids']) || in_array($mt->id, $billing['covered_tenant_ids'], true),
                    default => true,
                };

                $activeGateways = $defaultStore
                    ? DB::table('payment_gateways')->where('store_id', $defaultStore->id)->where('status', 'active')->pluck('provider')->values()->all()
                    : [];

                $sub = $subsByTenant->get($mt->id);

                return [
                    'id' => $mt->id,
                    'store_id' => $defaultStore?->id,
                    'name' => $mt->name,
                    'slug' => $mt->slug,
                    'public_slug' => $publicSlug,
                    'city' => $defaultStore?->city ?? '',
                    'address' => $defaultStore?->address_line ?? '',
                    'status' => $mt->status,
                    'email' => $mt->email,
                    'phone' => $mt->phone_e164,
                    'visible_on_hub' => $visible,
                    'display_order' => $sortIdx === false ? 999 : (int) $sortIdx,
                    'plan_name' => $sub?->plan?->name ?? 'Starter',
                    'plan_code' => $sub?->plan?->code ?? 'starter',
                    'subscription_status' => $sub?->status ?? 'active',
                    'is_covered_by_org' => $isCovered,
                    'active_gateways' => $activeGateways,
                ];
            })->sortBy('display_order')->values();

            $allFeatures = DB::table('features')
                ->where('key', 'not like', 'limit.%')
                ->orderBy('key')
                ->get(['key', 'name']);

            return [
                'organization' => [
                    'id' => $org->id,
                    'name' => $org->name,
                    'legal_name' => $org->legal_name,
                    'org_type' => $settings['org_type'] ?? 'Retail Hub',
                    'slug' => $org->slug,
                    'email' => $org->email,
                    'phone' => $org->phone_e164,
                    'gstin' => $org->gstin,
                    'billing_mode' => $billingMode,
                    'access_method' => $brand->effectiveAccessMethod($org),
                    'subdomain' => $org->subdomain,
                    'custom_domain' => $org->custom_domain,
                    'active_storefront_url' => $brand->storefrontUrl((string) $org->slug, $org),
                    'plan_name' => $org->subscription?->plan?->name,
                    'plan_code' => $org->subscription?->plan?->code,
                    'subscription_status' => $org->subscription?->status,
                ],
                'storefront' => $storefront,
                'branding' => $branding,
                'billing' => $billing,
                'member_stores' => $membersFormatted,
                'available_features' => $allFeatures,
            ];
        });
    }

    public function override(Request $request, Tenant $tenant): JsonResponse
    {
        $data = $request->validate([
            'key' => ['required', 'string'],
            'value' => ['required', 'integer'],
        ]);
        $featureId = DB::table('features')->where('key', $data['key'])->value('id');
        if (! $featureId) {
            return ApiResponse::error('validation.failed', 'Unknown feature.', 422);
        }
        $existing = DB::table('tenant_feature_overrides')->where('tenant_id', $tenant->id)->where('feature_id', $featureId)->first();
        if ($existing) {
            DB::table('tenant_feature_overrides')->where('id', $existing->id)->update([
                'value' => $data['value'],
                'updated_at' => now(),
            ]);
        } else {
            DB::table('tenant_feature_overrides')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'feature_id' => $featureId,
                'value' => $data['value'],
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return ApiResponse::ok(['key' => $data['key'], 'value' => $data['value']]);
    }

    /**
     * @return array<string, mixed>
     */
    private function resource(Tenant $tenant): array
    {
        return [
            'id' => $tenant->id,
            'name' => $tenant->name,
            'legal_name' => $tenant->legal_name,
            'slug' => $tenant->slug,
            'email' => $tenant->email,
            'phone' => $tenant->phone_e164,
            'gstin' => $tenant->gstin,
            'kind' => $tenant->kind,
            'billing_mode' => $tenant->billing_mode ?? 'organization_pays',
            'status' => $tenant->status,
            'organization_id' => $tenant->organization_id,
            'organization_name' => $tenant->organization?->name,
            'custom_domain' => $tenant->custom_domain,
            'provision_status' => $tenant->provision_status,
            'plan' => $tenant->subscription?->plan?->name,
            'plan_code' => $tenant->subscription?->plan?->code,
            'stores_count' => $tenant->stores?->count() ?? 0,
            'created_at' => $tenant->created_at?->toIso8601String(),
            'domain' => UrlResolver::tenantDomain((string) $tenant->slug, (string) $tenant->id),
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function detailedResource(Tenant $tenant): array
    {
        return OrganizationScope::withoutScope(function () use ($tenant) {
            $tenant->loadMissing(['organization']);
            $sub = Subscription::withoutGlobalScope(TenantScope::class)
                ->with(['plan', 'planPrice'])
                ->where('tenant_id', $tenant->id)
                ->first();
            $tenantStores = Store::withoutGlobalScope(TenantScope::class)
                ->where('tenant_id', $tenant->id)
                ->whereNull('deleted_at')
                ->get();

            // Users & staff profiles
            $users = $tenant->staffProfiles()->with('user')->get()->map(function ($sp) {
                return [
                    'id' => $sp->id,
                    'user_id' => $sp->user_id,
                    'name' => $sp->user?->name ?? $sp->display_name,
                    'email' => $sp->user?->email,
                    'role' => $sp->display_name ?? 'Owner',
                    'status' => $sp->status ?? 'active',
                    'created_at' => $sp->created_at?->toIso8601String(),
                ];
            });

            if ($users->isEmpty()) {
                $users = collect([[
                    'id' => $tenant->id,
                    'user_id' => null,
                    'name' => $tenant->name,
                    'email' => $tenant->email,
                    'role' => 'Owner',
                    'status' => 'active',
                    'created_at' => $tenant->created_at?->toIso8601String(),
                ]]);
            }

            $ownerId = DB::table('model_has_roles as mhr')
                ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                ->where('mhr.tenant_id', $tenant->id)
                ->where('r.name', 'owner')
                ->value('mhr.model_id');
            $ownerUser = $ownerId ? User::query()->find($ownerId) : null;

            $franchisesByStore = DB::table('franchises')
                ->where('tenant_id', $tenant->id)
                ->get()
                ->keyBy('store_id');

            // Stores
            $stores = $tenantStores->map(function ($s) use ($franchisesByStore) {
                $fr = $franchisesByStore->get($s->id);

                return [
                    'id' => $s->id,
                    'name' => $s->name,
                    'code' => $s->code,
                    'city' => $s->city ?? '',
                    'status' => $s->status ?? 'active',
                    'is_franchise' => $fr !== null,
                    'franchise_code' => $fr?->franchise_code,
                    'franchise_owner' => $fr?->owner_name,
                ];
            });

            // Member tenants if kind === 'organization'
            $memberTenants = collect();
            $memberIds = [];
            $orgLocationsCount = 0;
            if ($tenant->kind === 'organization') {
                $orgLocationsCount = DB::table('organization_locations')
                    ->where('tenant_id', $tenant->id)
                    ->count();
                $rawMembers = Tenant::query()
                    ->where('organization_id', $tenant->id)
                    ->orderBy('name')
                    ->get();
                $memberIds = $rawMembers->pluck('id')->all();

                $memberStores = ! empty($memberIds)
                    ? Store::withoutGlobalScope(TenantScope::class)
                        ->whereIn('tenant_id', $memberIds)
                        ->whereNull('deleted_at')
                        ->get()
                        ->groupBy('tenant_id')
                    : collect();
                $memberSubs = ! empty($memberIds)
                    ? Subscription::withoutGlobalScope(TenantScope::class)
                        ->with('plan')
                        ->whereIn('tenant_id', $memberIds)
                        ->get()
                        ->keyBy('tenant_id')
                    : collect();
                $memberOrders = ! empty($memberIds)
                    ? DB::table('sales')->whereIn('tenant_id', $memberIds)->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)->selectRaw('tenant_id, count(*) as aggregate')->groupBy('tenant_id')->pluck('aggregate', 'tenant_id')
                    : collect();
                $memberItems = ! empty($memberIds)
                    ? DB::table('store_items as si')
                        ->join('stores as s', 's.id', '=', 'si.store_id')
                        ->whereIn('s.tenant_id', $memberIds)
                        ->whereNull('si.deleted_at')
                        ->selectRaw('s.tenant_id, count(*) as aggregate')
                        ->groupBy('s.tenant_id')
                        ->pluck('aggregate', 'tenant_id')
                    : collect();

                $orgSettings = is_array($tenant->settings) ? $tenant->settings : [];
                $placements = is_array($orgSettings['member_placements'] ?? null) ? $orgSettings['member_placements'] : [];

                $memberTenants = $rawMembers->map(function (Tenant $m) use ($memberStores, $memberSubs, $memberOrders, $memberItems, $placements) {
                    $mStores = $memberStores->get($m->id, collect());
                    $defStore = $mStores->firstWhere('is_default', true) ?? $mStores->first();
                    $pl = is_array($placements[$m->id] ?? null) ? $placements[$m->id] : [];
                    $locLabel = $this->formatPlacement($pl) ?: ($defStore?->city ?: '');

                    return [
                        'id' => $m->id,
                        'name' => $m->name,
                        'legal_name' => $m->legal_name,
                        'slug' => $m->slug,
                        'email' => $m->email,
                        'status' => $m->status,
                        'plan' => $memberSubs->get($m->id)?->plan?->name,
                        'location_label' => $locLabel,
                        'domain' => app(BrandConfig::class)->storefrontUrl((string) $m->slug, $m),
                        'stores_count' => $mStores->count(),
                        'items_count' => (int) ($memberItems[$m->id] ?? 0),
                        'orders_count' => (int) ($memberOrders[$m->id] ?? 0),
                        'created_at' => $m->created_at?->toIso8601String(),
                    ];
                })->values();
            }

            // Usage metrics (aggregated across member stores when kind === 'organization')
            $scopeIds = $tenant->kind === 'organization' ? array_merge([$tenant->id], $memberIds) : [$tenant->id];
            $allStoreIds = $tenant->kind === 'organization' && ! empty($memberIds)
                ? DB::table('stores')->whereIn('tenant_id', $memberIds)->whereNull('deleted_at')->pluck('id')
                : $tenantStores->pluck('id');

            $productCount = $allStoreIds->isNotEmpty()
                ? DB::table('store_items')->whereIn('store_id', $allStoreIds)->whereNull('deleted_at')->count()
                : 0;
            $customerCount = DB::table('customers')->whereIn('tenant_id', $scopeIds)->count();
            $ordersToday = DB::table('sales')->whereIn('tenant_id', $scopeIds)->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)->whereDate('created_at', today())->count();
            $revenueToday = (float) (DB::table('sales')->whereIn('tenant_id', $scopeIds)->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)->whereDate('created_at', today())->sum('total_paise') / 100);
            $posCount = DB::table('counters')->whereIn('tenant_id', $scopeIds)->count();
            $whatsappCount = DB::table('notification_logs')->whereIn('tenant_id', $scopeIds)->where('channel', 'whatsapp')->count();

            $entitlement = app(Entitlement::class);
            $prodLimit = $entitlement->value($tenant->id, 'limit.products');
            $staffLimit = $entitlement->value($tenant->id, 'limit.staff');
            $storeLimit = $entitlement->value($tenant->id, 'limit.stores');
            $counterLimit = $entitlement->value($tenant->id, 'limit.counters');
            $smsLimit = $entitlement->value($tenant->id, 'limit.sms_per_month');
            $ordersLimit = $entitlement->value($tenant->id, 'limit.orders_per_month');

            $planId = $sub?->plan_id;
            $featureAccess = [];
            if ($planId) {
                $featureAccess = DB::table('plan_features')
                    ->join('features', 'plan_features.feature_id', '=', 'features.id')
                    ->where('plan_features.plan_id', $planId)
                    ->where('plan_features.value', '!=', '0')
                    ->pluck('features.name')
                    ->toArray();
            }

            $defaultConn = config('database.default');
            $driver = (string) config("database.connections.{$defaultConn}.driver", $defaultConn);
            $database = (string) config("database.connections.{$defaultConn}.database", '');
            $dbName = $driver === 'sqlite' ? basename($database) : $database;
            $price = $sub?->planPrice;
            $invoices = DB::table('billing_invoices')->where('tenant_id', $tenant->id)->orderByDesc('created_at')->limit(12)->get();
            $ordersCount = DB::table('sales')->whereIn('tenant_id', $scopeIds)->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)->count();
            $itemsCount = $productCount;
            $brand = app(BrandConfig::class);
            $tSettings = is_array($tenant->settings) ? $tenant->settings : [];
            $isLifetimeFree = (bool) ($tSettings['billing_override']['lifetime_free'] ?? false);

            return [
                'id' => $tenant->id,
                'name' => $tenant->name,
                'legal_name' => $tenant->legal_name,
                'org_type' => $tSettings['org_type'] ?? 'Retail Hub',
                'slug' => $tenant->slug,
                'email' => $tenant->email,
                'phone' => $tenant->phone_e164,
                'gstin' => $tenant->gstin,
                'pan' => $tenant->pan,
                'status' => $tenant->status,
                'kind' => $tenant->kind ?? 'single_store',
                'billing_mode' => $tenant->billing_mode ?? 'organization_pays',
                'timezone' => $tenant->timezone ?? 'Asia/Kolkata',
                'currency' => $tenant->currency ?? 'INR',
                'access_method' => $brand->effectiveAccessMethod($tenant),
                'subdomain' => $tenant->subdomain,
                'domain' => $brand->storefrontUrl((string) $tenant->slug, $tenant),
                'active_storefront_url' => $brand->storefrontUrl((string) $tenant->slug, $tenant),
                'custom_domain' => $tenant->custom_domain,
                'settings' => $tSettings,
                'created_at' => $tenant->created_at?->toIso8601String(),
                'updated_at' => $tenant->updated_at?->toIso8601String(),
                'owner' => [
                    'id' => $ownerUser?->id,
                    'name' => $ownerUser?->name ?? ($users->first()['name'] ?? $tenant->name),
                    'email' => $ownerUser?->email ?? $tenant->email,
                    'phone' => $ownerUser?->phone_e164 ?? $tenant->phone_e164,
                ],
                'subscription' => [
                    'status' => $sub?->status,
                    'plan_name' => $sub?->plan?->name,
                    'plan_code' => $sub?->plan?->code,
                    'amount' => $price ? ((int) $price->amount_paise) / 100 : 0,
                    'cycle' => $price?->cycle,
                    'lifetime_free' => $isLifetimeFree,
                    'trial_ends_at' => $sub?->trial_ends_at ? Carbon::parse($sub->trial_ends_at)->toDateString() : null,
                    'current_period_end' => $sub?->current_period_end ? Carbon::parse($sub->current_period_end)->toDateString() : null,
                    'renews_at' => $isLifetimeFree
                        ? 'Lifetime'
                        : ($sub?->current_period_end ? Carbon::parse($sub->current_period_end)->format('M d, Y') : null),
                ],
                'billing' => [
                    'invoiced_paise' => (int) $invoices->sum('total_paise'),
                    'collected_paise' => (int) $invoices->where('status', 'paid')->sum('total_paise'),
                    'outstanding_paise' => (int) $invoices->where('status', '!=', 'paid')->sum('total_paise'),
                    'invoices' => $invoices->map(fn ($invoice) => [
                        'id' => $invoice->id,
                        'number' => $invoice->number,
                        'status' => $invoice->status,
                        'total_paise' => (int) $invoice->total_paise,
                        'created_at' => $invoice->created_at,
                    ])->values(),
                ],
                'usage_limits' => [
                    'products' => ['current' => $productCount, 'limit' => $this->presentPlanLimit($prodLimit)],
                    'users' => ['current' => $users->count(), 'limit' => $this->presentPlanLimit($staffLimit)],
                    'stores' => [
                        'current' => $tenant->kind === 'organization' ? $memberTenants->count() : $stores->count(),
                        'limit' => $this->presentPlanLimit($storeLimit),
                    ],
                    'orders_per_month' => ['current' => $ordersCount, 'limit' => $this->presentPlanLimit($ordersLimit)],
                    'customers' => ['current' => $customerCount, 'limit' => null],
                    'pos_counters' => ['current' => $posCount, 'limit' => $this->presentPlanLimit($counterLimit)],
                    'whatsapp_messages' => ['current' => $whatsappCount, 'limit' => $this->presentPlanLimit($smsLimit)],
                ],
                'feature_access' => $featureAccess,
                'db_config' => [
                    'engine' => ucfirst($driver).' shared schema',
                    'driver' => $driver,
                    'name' => $dbName,
                    'host' => $driver === 'sqlite' ? null : config("database.connections.{$defaultConn}.host"),
                    'port' => $driver === 'sqlite' ? null : config("database.connections.{$defaultConn}.port"),
                    'username' => $driver === 'sqlite' ? null : config("database.connections.{$defaultConn}.username"),
                    'status' => 'Connected',
                ],
                'organization' => $tenant->organization ? [
                    'id' => $tenant->organization->id,
                    'name' => $tenant->organization->name,
                    'slug' => $tenant->organization->slug,
                ] : null,
                'locations_count' => $orgLocationsCount,
                'hq_members_count' => $users->count(),
                'member_tenants' => $memberTenants,
                'stores' => $stores,
                'users' => $users,
                'today_orders' => $ordersToday,
                'today_revenue' => $revenueToday,
                'orders_count' => $ordersCount,
                'items_count' => $itemsCount,
                'franchises_count' => $franchisesByStore->count(),
                'franchise_access' => app(LoginUser::class)->resolveFranchiseAccessPolicy($tenant),
            ];
        });
    }

    public function updateFranchiseAccess(Request $request, Tenant $tenant): JsonResponse
    {
        $data = $request->validate([
            'store_console_enabled' => ['required', 'boolean'],
            'pos_enabled' => ['required', 'boolean'],
            'online_store_enabled' => ['required', 'boolean'],
        ]);

        $settings = is_array($tenant->settings) ? $tenant->settings : [];
        $settings['franchise_access'] = [
            'portal_mandatory' => true,
            'store_console_enabled' => (bool) $data['store_console_enabled'],
            'pos_enabled' => (bool) $data['pos_enabled'],
            'online_store_enabled' => (bool) $data['online_store_enabled'],
        ];
        $tenant->update(['settings' => $settings]);
        AuditLog::write($tenant->id, $request->user()?->id, 'platform.franchise_access_updated', json_encode($settings['franchise_access']));

        return ApiResponse::ok($this->detailedResource($tenant->fresh()));
    }

    public function organizationMembers(Request $request): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        return OrganizationScope::run($org, function (array $memberIds) use ($org, $request) {
            $orgSettings = is_array($org->settings) ? $org->settings : [];
            $placements = is_array($orgSettings['member_placements'] ?? null) ? $orgSettings['member_placements'] : [];
            $areas = array_values((array) ($orgSettings['areas'] ?? []));
            $visibilityMap = is_array($orgSettings['storefront']['store_visibility'] ?? null)
                ? $orgSettings['storefront']['store_visibility']
                : [];

            $locationsPayload = app(OrganizationLocationController::class)->buildPayload($org);
            $locFlat = collect($locationsPayload['locations'] ?? [])->keyBy('id');

            $members = ! empty($memberIds)
                ? Tenant::query()->whereIn('id', $memberIds)->orderBy('name')->get()
                : collect();

            $storesByTenant = ! empty($memberIds)
                ? Store::withoutGlobalScope(TenantScope::class)
                    ->whereIn('tenant_id', $memberIds)
                    ->whereNull('deleted_at')
                    ->get()
                    ->groupBy('tenant_id')
                : collect();

            $ownersByTenant = ! empty($memberIds)
                ? DB::table('model_has_roles as mhr')
                    ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                    ->join('users as u', 'u.id', '=', 'mhr.model_id')
                    ->whereIn('mhr.tenant_id', $memberIds)
                    ->where('r.name', 'owner')
                    ->get(['mhr.tenant_id', 'u.name as owner_name', 'u.email as owner_email'])
                    ->keyBy('tenant_id')
                : collect();

            $itemsCountByTenant = ! empty($memberIds)
                ? DB::table('store_items as si')
                    ->join('stores as s', 's.id', '=', 'si.store_id')
                    ->whereIn('s.tenant_id', $memberIds)
                    ->whereNull('si.deleted_at')
                    ->selectRaw('s.tenant_id, count(*) as aggregate')
                    ->groupBy('s.tenant_id')
                    ->pluck('aggregate', 'tenant_id')
                : collect();

            $ordersCountByTenant = ! empty($memberIds)
                ? DB::table('sales')
                    ->whereIn('tenant_id', $memberIds)
                    ->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)
                    ->selectRaw('tenant_id, count(*) as aggregate')
                    ->groupBy('tenant_id')
                    ->pluck('aggregate', 'tenant_id')
                : collect();

            $listedCount = 0;
            $hiddenCount = 0;
            $unplacedCount = 0;
            $brand = app(BrandConfig::class);

            $mapped = $members->map(function (Tenant $mt) use (
                $storesByTenant,
                $placements,
                $locFlat,
                $visibilityMap,
                $ownersByTenant,
                $itemsCountByTenant,
                $ordersCountByTenant,
                $brand,
                &$listedCount,
                &$hiddenCount,
                &$unplacedCount
            ) {
                $mtStores = $storesByTenant->get($mt->id, collect());
                $defaultStore = $mtStores->firstWhere('is_default', true) ?? $mtStores->first();
                $customPath = trim((string) ($defaultStore?->settings['online_store']['basics']['storeUrlPath'] ?? ''));
                $publicSlug = $customPath !== '' ? $customPath : ($defaultStore?->public_slug ?? $mt->slug);

                $rawPlace = is_array($placements[$mt->id] ?? null) ? $placements[$mt->id] : [];
                $locId = trim((string) ($rawPlace['location_id'] ?? ''));
                $locNode = $locId !== '' ? $locFlat->get($locId) : null;

                $placement = [
                    'location_id' => $locId !== '' ? $locId : null,
                    'venue_area' => (string) ($locNode['name'] ?? ($rawPlace['venue_area'] ?? '')),
                    'block' => (string) ($rawPlace['block'] ?? ''),
                    'floor' => (string) ($rawPlace['floor'] ?? ''),
                    'unit_number' => (string) ($rawPlace['unit_number'] ?? ''),
                    'sort_order' => (int) ($rawPlace['sort_order'] ?? 0),
                ];
                $displayLabel = $this->formatPlacement($placement);
                $fallbackArea = trim((string) ($defaultStore?->city ?? ''));
                $isPlaced = $displayLabel !== '';

                if (! $isPlaced) {
                    $unplacedCount++;
                }

                $mtSettings = is_array($mt->settings) ? $mt->settings : [];
                $gov = is_array($mtSettings['org_governance'] ?? null) ? $mtSettings['org_governance'] : [];
                $membershipStatus = (string) ($gov['membership_status'] ?? ($mt->status === 'active' ? 'active' : 'hidden'));

                $listed = array_key_exists($mt->id, $visibilityMap)
                    ? (bool) $visibilityMap[$mt->id]
                    : ($membershipStatus === 'active');

                if ($listed) {
                    $listedCount++;
                } else {
                    $hiddenCount++;
                }

                $ownerRow = $ownersByTenant->get($mt->id);

                // Resolve top-level group area for grouped card layout (Image 2)
                $groupArea = trim($placement['venue_area'] ?: $placement['block']) ?: ($fallbackArea !== '' ? $fallbackArea : 'Unplaced');
                $groupAreaType = $locNode ? ucfirst((string) $locNode['type']) : ($groupArea === 'Unplaced' ? 'Unplaced' : 'Building');
                if ($locNode && ! empty($locNode['parent_id'])) {
                    $cursor = $locNode;
                    $guard = 0;
                    while ($cursor && ! empty($cursor['parent_id']) && $locFlat->has($cursor['parent_id']) && $guard < 10) {
                        $cursor = $locFlat->get($cursor['parent_id']);
                        $guard++;
                    }
                    if ($cursor) {
                        $groupArea = (string) $cursor['name'];
                        $groupAreaType = ucfirst((string) $cursor['type']);
                    }
                }

                return [
                    'id' => $mt->id,
                    'name' => $mt->name,
                    'slug' => $mt->slug,
                    'public_slug' => $publicSlug,
                    'active_storefront_url' => $brand->storefrontUrl((string) $publicSlug, $mt),
                    'store_category' => (string) ($mtSettings['category'] ?? ($mtSettings['store_category'] ?? '')),
                    'status' => $mt->status,
                    'membership_status' => $membershipStatus,
                    'listed' => $listed,
                    'owner_name' => $ownerRow->owner_name ?? $mt->name,
                    'owner_email' => $ownerRow->owner_email ?? $mt->email,
                    'placement' => $placement,
                    'placement_label' => $displayLabel ?: ($fallbackArea !== '' ? $fallbackArea : 'Unplaced'),
                    'is_placed' => $isPlaced,
                    'group_area' => $groupArea,
                    'group_area_type' => $groupAreaType,
                    'branches_count' => $mtStores->count(),
                    'products_count' => (int) ($itemsCountByTenant[$mt->id] ?? 0),
                    'orders_count' => (int) ($ordersCountByTenant[$mt->id] ?? 0),
                ];
            })->sortBy([
                fn (array $a, array $b) => ($a['placement']['sort_order'] ?? 0) <=> ($b['placement']['sort_order'] ?? 0),
                fn (array $a, array $b) => strcasecmp($a['name'], $b['name']),
            ])->values();

            $maxOutlets = app(Entitlement::class)->value($org->id, 'limit.stores');

            return ApiResponse::ok([
                'organization' => [
                    'id' => $org->id,
                    'name' => $org->name,
                    'slug' => $org->slug,
                    'plan_name' => $org->subscription?->plan?->name ?? 'Organization Plan',
                    'max_outlets' => $maxOutlets,
                    'active_outlets' => $members->count(),
                ],
                'is_impersonating' => (bool) $request->session()->get('impersonator_id'),
                'stats' => [
                    'member_stores' => $members->count(),
                    'listed' => $listedCount,
                    'hidden' => $hiddenCount,
                    'unplaced' => $unplacedCount,
                ],
                'areas' => $areas,
                'locations' => $locationsPayload['locations'] ?? [],
                'members' => $mapped,
            ]);
        });
    }

    public function storeOrganizationMember(Request $request): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $maxOutlets = app(Entitlement::class)->value($org->id, 'limit.stores');
        $currentOutlets = Tenant::query()->where('organization_id', $org->id)->count();
        if ($maxOutlets > 0 && $currentOutlets >= $maxOutlets) {
            return ApiResponse::error(
                'entitlement.limit_exceeded',
                "Organization has reached its plan limit of {$maxOutlets} stores. Upgrade your plan to add more.",
                422
            );
        }

        $data = $request->validate([
            'business_name' => ['required', 'string', 'max:160'],
            'store_category' => ['nullable', 'string', 'max:80'],
            'owner_name' => ['required', 'string', 'max:120'],
            'email' => ['required', 'email', 'max:180'],
            'password' => ['required', 'string', 'min:8'],
            'slug' => ['nullable', 'string', 'regex:/^[a-z0-9]+(?:-[a-z0-9]+)*$/', 'max:40'],
            'phone' => ['nullable', 'string', 'max:20'],
            'location_id' => ['nullable', 'uuid'],
            'venue_area' => ['nullable', 'string', 'max:80'],
            'block' => ['nullable', 'string', 'max:80'],
            'floor' => ['nullable', 'string', 'max:40'],
            'unit_number' => ['nullable', 'string', 'max:40'],
        ]);

        if (User::query()->whereRaw('LOWER(email) = ?', [strtolower(trim($data['email']))])->exists()) {
            return ApiResponse::error('validation.failed', 'That owner email is already registered.', 422);
        }

        $slug = ! empty($data['slug']) ? strtolower(trim($data['slug'])) : Str::slug($data['business_name']);
        if ($slug === '') {
            $slug = 'store-'.strtolower(Str::random(6));
        }
        $baseSlug = substr($slug, 0, 32);
        $suffix = 1;
        while (Tenant::withTrashed()->where('slug', $slug)->exists()
            || BrandConfig::isReservedSubdomain($slug)
            || DB::table('reserved_slugs')->where('slug', $slug)->exists()) {
            $slug = $baseSlug.'-'.($suffix++);
        }

        // Resolve hierarchical location if location_id was selected
        $locationId = ! empty($data['location_id']) ? (string) $data['location_id'] : null;
        $resolvedAreaName = trim((string) ($data['venue_area'] ?? ''));
        $resolvedBlock = trim((string) ($data['block'] ?? ''));
        $resolvedFloor = trim((string) ($data['floor'] ?? ''));
        if ($locationId !== null) {
            $locRow = DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->where('id', $locationId)
                ->first();
            if ($locRow) {
                $resolvedAreaName = (string) $locRow->name;
                if ($locRow->type === 'block' && $resolvedBlock === '') {
                    $resolvedBlock = (string) $locRow->name;
                } elseif ($locRow->type === 'floor' && $resolvedFloor === '') {
                    $resolvedFloor = (string) $locRow->name;
                }
            } else {
                $locationId = null;
            }
        }

        // P0-1 FIX: plans table uses `status = 'active'` and `sort` (NOT `is_active` / `sort_order`)
        $planCode = DB::table('plans')
            ->where('target_kind', 'single_store')
            ->where('status', 'active')
            ->orderBy('sort')
            ->value('code') ?: 'starter';

        // P0-4 FIX: run CreateTenant + member store sync under withoutTenantScope so PostgreSQL FORCE RLS passes
        $tenant = app(TenantContext::class)->withoutTenantScope(function () use ($data, $slug, $planCode, $org, $locationId, $resolvedAreaName, $resolvedBlock, $resolvedFloor) {
            $created = $this->create->handle([
                'owner_name' => $data['owner_name'],
                'email' => strtolower(trim($data['email'])),
                'password' => $data['password'],
                'business_name' => $data['business_name'],
                'phone' => $data['phone'] ?? null,
                'slug' => $slug,
                'kind' => 'single_store',
                'plan_code' => $planCode,
                'cycle' => 'monthly',
                'organization_id' => $org->id,
                'billing_mode' => $org->billing_mode ?? 'organization_pays',
            ], null);

            if (! empty($data['store_category'])) {
                $mtSettings = is_array($created->settings) ? $created->settings : [];
                $mtSettings['category'] = trim((string) $data['store_category']);
                $mtSettings['store_category'] = trim((string) $data['store_category']);
                $created->settings = $mtSettings;
                $created->save();
            }

            $placement = [
                'location_id' => $locationId,
                'venue_area' => $resolvedAreaName,
                'block' => $resolvedBlock,
                'floor' => $resolvedFloor,
                'unit_number' => trim((string) ($data['unit_number'] ?? '')),
                'sort_order' => 0,
            ];

            $orgSettings = is_array($org->settings) ? $org->settings : [];
            $orgSettings['member_placements'][$created->id] = $placement;
            $orgSettings['storefront']['store_visibility'][$created->id] = true;
            $org->settings = $orgSettings;
            $org->save();

            $areaCity = trim($placement['venue_area'] ?: $placement['block']);
            $formattedLabel = $this->formatPlacement($placement);
            if ($areaCity !== '' || $formattedLabel !== '') {
                $defaultStore = Store::withoutGlobalScope(TenantScope::class)
                    ->where('tenant_id', $created->id)
                    ->orderByDesc('is_default')
                    ->first();
                if ($defaultStore) {
                    if ($areaCity !== '') {
                        $defaultStore->city = $areaCity;
                    }
                    if ($formattedLabel !== '') {
                        $defaultStore->address_line = $formattedLabel;
                    }
                    $defaultStore->save();
                }
            }

            return $created;
        });

        AuditLog::write($org->id, $request->user()?->id, 'organization.member_created', $tenant->id);

        return ApiResponse::ok([
            'id' => $tenant->id,
            'name' => $tenant->name,
            'slug' => $tenant->slug,
        ], 201);
    }

    public function showOrganizationMember(Request $request, Tenant $memberTenant): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }
        if ($denied = $this->resolveMemberTenant($org, $memberTenant)) {
            return $denied;
        }

        return OrganizationScope::run($org, function () use ($org, $memberTenant, $request) {
            $memberStores = Store::withoutGlobalScope(TenantScope::class)
                ->where('tenant_id', $memberTenant->id)
                ->whereNull('deleted_at')
                ->get();

            $orgSettings = is_array($org->settings) ? $org->settings : [];
            $placements = is_array($orgSettings['member_placements'] ?? null) ? $orgSettings['member_placements'] : [];
            $areas = array_values((array) ($orgSettings['areas'] ?? []));
            $locationsPayload = app(OrganizationLocationController::class)->buildPayload($org);
            $visibilityMap = is_array($orgSettings['storefront']['store_visibility'] ?? null)
                ? $orgSettings['storefront']['store_visibility']
                : [];

            $rawPlace = is_array($placements[$memberTenant->id] ?? null) ? $placements[$memberTenant->id] : [];
            $placement = [
                'location_id' => ! empty($rawPlace['location_id']) ? (string) $rawPlace['location_id'] : null,
                'venue_area' => (string) ($rawPlace['venue_area'] ?? ''),
                'block' => (string) ($rawPlace['block'] ?? ''),
                'floor' => (string) ($rawPlace['floor'] ?? ''),
                'unit_number' => (string) ($rawPlace['unit_number'] ?? ''),
                'sort_order' => (int) ($rawPlace['sort_order'] ?? 0),
            ];

            $defaultStore = $memberStores->firstWhere('is_default', true) ?? $memberStores->first();
            $customPath = trim((string) ($defaultStore?->settings['online_store']['basics']['storeUrlPath'] ?? ''));
            $publicSlug = $customPath !== '' ? $customPath : ($defaultStore?->public_slug ?? $memberTenant->slug);

            $ownerRow = DB::table('model_has_roles as mhr')
                ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                ->join('users as u', 'u.id', '=', 'mhr.model_id')
                ->where('mhr.tenant_id', $memberTenant->id)
                ->where('r.name', 'owner')
                ->first(['u.name as owner_name', 'u.email as owner_email']);

            $branchIds = $memberStores->pluck('id')->all();
            $productsCount = ! empty($branchIds)
                ? DB::table('store_items')->whereIn('store_id', $branchIds)->whereNull('deleted_at')->count()
                : 0;
            $ordersCount = DB::table('sales')->where('tenant_id', $memberTenant->id)->whereNotIn('status', self::EXCLUDED_SALE_STATUSES)->count();

            $mtSettings = is_array($memberTenant->settings) ? $memberTenant->settings : [];
            $gov = is_array($mtSettings['org_governance'] ?? null) ? $mtSettings['org_governance'] : [];
            $membershipStatus = (string) ($gov['membership_status'] ?? ($memberTenant->status === 'active' ? 'active' : 'hidden'));
            $listed = array_key_exists($memberTenant->id, $visibilityMap)
                ? (bool) $visibilityMap[$memberTenant->id]
                : ($membershipStatus === 'active');

            $allowAllPerms = (bool) ($gov['allow_all_permissions'] ?? true);
            $allowedPermissions = array_values(array_map('strval', (array) ($gov['allowed_permissions'] ?? [])));
            $priceLocks = is_array($gov['price_locks'] ?? null) ? $gov['price_locks'] : [];
            $lockedCategoryIds = array_values(array_map('strval', (array) ($priceLocks['category_ids'] ?? [])));
            $lockedItemIds = array_values(array_map('strval', (array) ($priceLocks['item_ids'] ?? [])));
            $maxBranchesOverride = isset($gov['max_branches']) && is_numeric($gov['max_branches']) ? (int) $gov['max_branches'] : 1;

            $categories = DB::table('tenant_categories')
                ->where('tenant_id', $memberTenant->id)
                ->orderBy('sort_order')
                ->orderBy('name')
                ->get(['id', 'name', 'code']);

            // P0-2 FIX: use driver-aware catalog_products / catalog.products (NOT non-existent `products` table!)
            $catalogProductsTable = DB::getDriverName() === 'pgsql' ? 'catalog.products' : 'catalog_products';
            $searchQ = trim((string) $request->query('q', ''));
            $items = ! empty($branchIds)
                ? DB::table('store_items as si')
                    ->leftJoin($catalogProductsTable.' as p', 'p.id', '=', 'si.master_product_id')
                    ->whereIn('si.store_id', $branchIds)
                    ->whereNull('si.deleted_at')
                    ->when($searchQ !== '', function ($q) use ($searchQ) {
                        $like = '%'.strtolower($searchQ).'%';
                        $q->where(function ($sub) use ($like) {
                            $sub->whereRaw('lower(coalesce(si.name_override, p.name, si.sku)) like ?', [$like])
                                ->orWhereRaw('lower(si.sku) like ?', [$like]);
                        });
                    })
                    ->orderByRaw('coalesce(si.name_override, p.name, si.sku) asc')
                    ->limit(300)
                    ->get(['si.id', 'si.sku', 'si.name_override', 'p.name as product_name', 'si.category_id'])
                : collect();

            $itemIds = $items->pluck('id')->all();
            $latestPrices = ! empty($itemIds)
                ? DB::table('store_item_prices')
                    ->whereIn('store_item_id', $itemIds)
                    ->orderByDesc('starts_at')
                    ->get()
                    ->unique('store_item_id')
                    ->keyBy('store_item_id')
                : collect();

            $mappedItems = $items->map(function ($it) use ($latestPrices) {
                $pr = $latestPrices->get($it->id);

                return [
                    'id' => $it->id,
                    'sku' => $it->sku,
                    'name' => $it->name_override ?: ($it->product_name ?: $it->sku),
                    'category_id' => $it->category_id,
                    'selling_price_paise' => $pr ? (int) $pr->selling_price_paise : 0,
                    'mrp_paise' => $pr ? (int) $pr->mrp_paise : 0,
                ];
            })->values();

            return ApiResponse::ok([
                'organization' => [
                    'id' => $org->id,
                    'name' => $org->name,
                    'slug' => $org->slug,
                ],
                'is_impersonating' => (bool) $request->session()->get('impersonator_id'),
                'areas' => $areas,
                'locations' => $locationsPayload['locations'] ?? [],
                'member' => [
                    'id' => $memberTenant->id,
                    'name' => $memberTenant->name,
                    'slug' => $memberTenant->slug,
                    'public_slug' => $publicSlug,
                    'store_category' => (string) ($mtSettings['category'] ?? ($mtSettings['store_category'] ?? '')),
                    'status' => $memberTenant->status,
                    'membership_status' => $membershipStatus,
                    'listed' => $listed,
                    'owner_name' => $ownerRow->owner_name ?? $memberTenant->name,
                    'owner_email' => $ownerRow->owner_email ?? $memberTenant->email,
                    'placement' => $placement,
                    'placement_label' => $this->formatPlacement($placement),
                    'branches_count' => $memberStores->count(),
                    'products_count' => $productsCount,
                    'orders_count' => $ordersCount,
                    'branches' => $memberStores->map(fn ($st) => [
                        'id' => $st->id,
                        'name' => $st->name,
                        'code' => $st->code,
                        'city' => $st->city,
                        'address_line' => $st->address_line,
                        'is_default' => (bool) $st->is_default,
                    ])->values(),
                ],
                'governance' => [
                    'allow_all_permissions' => $allowAllPerms,
                    'allowed_permissions' => $allowedPermissions,
                    'locked_category_ids' => $lockedCategoryIds,
                    'locked_item_ids' => $lockedItemIds,
                    'max_branches' => $maxBranchesOverride,
                ],
                'permission_catalog' => $this->permissionCatalogForGovernance(),
                'catalog' => [
                    'categories' => $categories->map(fn ($c) => [
                        'id' => $c->id,
                        'name' => $c->name,
                        'code' => $c->code,
                    ])->values(),
                    'items' => $mappedItems,
                ],
            ]);
        });
    }

    public function updateOrganizationMember(Request $request, Tenant $memberTenant): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }
        if ($denied = $this->resolveMemberTenant($org, $memberTenant)) {
            return $denied;
        }

        $data = $request->validate([
            'location_id' => ['nullable', 'uuid'],
            'store_category' => ['nullable', 'string', 'max:80'],
            'venue_area' => ['nullable', 'string', 'max:80'],
            'block' => ['nullable', 'string', 'max:80'],
            'floor' => ['nullable', 'string', 'max:40'],
            'unit_number' => ['nullable', 'string', 'max:40'],
            'sort_order' => ['nullable', 'integer', 'min:0', 'max:9999'],
            'listed' => ['nullable', 'boolean'],
            'membership_status' => ['nullable', Rule::in(['active', 'hidden', 'pending'])],
            'allow_all_permissions' => ['nullable', 'boolean'],
            'allowed_permissions' => ['nullable', 'array'],
            'allowed_permissions.*' => ['string', 'max:80'],
            'max_branches' => ['nullable', 'integer', 'min:1', 'max:500'],
        ]);

        $orgSettings = is_array($org->settings) ? $org->settings : [];
        $existingPlace = is_array($orgSettings['member_placements'][$memberTenant->id] ?? null)
            ? $orgSettings['member_placements'][$memberTenant->id]
            : [];

        $nextLocationId = array_key_exists('location_id', $data)
            ? (! empty($data['location_id']) ? (string) $data['location_id'] : null)
            : ($existingPlace['location_id'] ?? null);

        $venueArea = array_key_exists('venue_area', $data) ? trim((string) ($data['venue_area'] ?? '')) : (string) ($existingPlace['venue_area'] ?? '');
        if ($nextLocationId) {
            $locRow = DB::table('organization_locations')
                ->where('tenant_id', $org->id)
                ->where('id', $nextLocationId)
                ->first();
            if ($locRow) {
                $venueArea = (string) $locRow->name;
            } else {
                $nextLocationId = null;
            }
        }

        $placement = [
            'location_id' => $nextLocationId,
            'venue_area' => $venueArea,
            'block' => array_key_exists('block', $data) ? trim((string) ($data['block'] ?? '')) : (string) ($existingPlace['block'] ?? ''),
            'floor' => array_key_exists('floor', $data) ? trim((string) ($data['floor'] ?? '')) : (string) ($existingPlace['floor'] ?? ''),
            'unit_number' => array_key_exists('unit_number', $data) ? trim((string) ($data['unit_number'] ?? '')) : (string) ($existingPlace['unit_number'] ?? ''),
            'sort_order' => array_key_exists('sort_order', $data) ? (int) $data['sort_order'] : (int) ($existingPlace['sort_order'] ?? 0),
        ];
        $orgSettings['member_placements'][$memberTenant->id] = $placement;

        $mtSettings = is_array($memberTenant->settings) ? $memberTenant->settings : [];
        if (array_key_exists('store_category', $data)) {
            $mtSettings['category'] = trim((string) ($data['store_category'] ?? ''));
            $mtSettings['store_category'] = $mtSettings['category'];
        }
        $gov = is_array($mtSettings['org_governance'] ?? null) ? $mtSettings['org_governance'] : [];

        if (isset($data['membership_status'])) {
            $gov['membership_status'] = $data['membership_status'];
        }
        $nextStatus = (string) ($gov['membership_status'] ?? 'active');

        if (array_key_exists('listed', $data)) {
            $orgSettings['storefront']['store_visibility'][$memberTenant->id] = (bool) $data['listed'];
        } elseif (isset($data['membership_status'])) {
            $orgSettings['storefront']['store_visibility'][$memberTenant->id] = ($nextStatus === 'active');
        }

        $allPlacements = $orgSettings['member_placements'] ?? [];
        $allMembers = Tenant::query()->where('organization_id', $org->id)->get(['id', 'name']);
        $sortedIds = $allMembers->sortBy([
            fn ($t) => (int) ($allPlacements[$t->id]['sort_order'] ?? 0),
            fn ($t) => strtolower((string) $t->name),
        ])->pluck('id')->values()->all();
        $orgSettings['storefront']['store_order'] = $sortedIds;

        $org->settings = $orgSettings;
        $org->save();

        if (array_key_exists('allow_all_permissions', $data)) {
            $gov['allow_all_permissions'] = (bool) $data['allow_all_permissions'];
        }
        if (array_key_exists('allowed_permissions', $data)) {
            $gov['allowed_permissions'] = array_values(array_unique(array_map('strval', $data['allowed_permissions'] ?? [])));
        }
        if (array_key_exists('max_branches', $data) && $data['max_branches'] !== null) {
            $gov['max_branches'] = (int) $data['max_branches'];
        }

        $mtSettings['org_governance'] = $gov;
        $memberTenant->settings = $mtSettings;
        $memberTenant->save();

        // P0-3 & P0-4 FIX: sync placement label into member's default store under withoutTenantScope
        $areaCity = trim($placement['venue_area'] ?: $placement['block']);
        $formattedLabel = $this->formatPlacement($placement);
        app(TenantContext::class)->withoutTenantScope(function () use ($memberTenant, $areaCity, $formattedLabel) {
            $defaultStore = Store::withoutGlobalScope(TenantScope::class)
                ->where('tenant_id', $memberTenant->id)
                ->orderByDesc('is_default')
                ->first();
            if ($defaultStore && ($areaCity !== '' || $formattedLabel !== '')) {
                if ($areaCity !== '') {
                    $defaultStore->city = $areaCity;
                }
                if ($formattedLabel !== '') {
                    $defaultStore->address_line = $formattedLabel;
                }
                $defaultStore->save();
            }
        });

        AuditLog::write($org->id, $request->user()?->id, 'organization.member_updated', $memberTenant->id);

        return $this->showOrganizationMember($request, $memberTenant->fresh());
    }

    public function updateOrganizationMemberPriceLocks(Request $request, Tenant $memberTenant): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }
        if ($denied = $this->resolveMemberTenant($org, $memberTenant)) {
            return $denied;
        }

        $data = $request->validate([
            'locked_category_ids' => ['present', 'array'],
            'locked_category_ids.*' => ['string', 'max:64'],
            'locked_item_ids' => ['present', 'array'],
            'locked_item_ids.*' => ['string', 'max:64'],
        ]);

        $mtSettings = is_array($memberTenant->settings) ? $memberTenant->settings : [];
        $gov = is_array($mtSettings['org_governance'] ?? null) ? $mtSettings['org_governance'] : [];
        $gov['price_locks'] = [
            'category_ids' => array_values(array_unique(array_map('strval', $data['locked_category_ids']))),
            'item_ids' => array_values(array_unique(array_map('strval', $data['locked_item_ids']))),
        ];
        $mtSettings['org_governance'] = $gov;
        $memberTenant->settings = $mtSettings;
        $memberTenant->save();

        AuditLog::write($org->id, $request->user()?->id, 'organization.member_price_locks_updated', $memberTenant->id);

        return ApiResponse::ok([
            'locked_category_ids' => $gov['price_locks']['category_ids'],
            'locked_item_ids' => $gov['price_locks']['item_ids'],
        ]);
    }

    public function saveOrganizationAreas(Request $request): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }

        $data = $request->validate([
            'areas' => ['present', 'array'],
            'areas.*.id' => ['nullable', 'string', 'max:64'],
            'areas.*.name' => ['required', 'string', 'max:80'],
            'areas.*.type' => ['nullable', 'string', 'max:40'],
        ]);

        $areas = collect($data['areas'])->map(fn (array $a) => [
            'id' => ! empty($a['id']) ? (string) $a['id'] : (string) Str::uuid7(),
            'name' => trim($a['name']),
            'type' => trim((string) ($a['type'] ?? 'Block')) ?: 'Block',
        ])->values()->all();

        $orgSettings = is_array($org->settings) ? $org->settings : [];
        $orgSettings['areas'] = $areas;
        $org->settings = $orgSettings;
        $org->save();

        return ApiResponse::ok(['areas' => $areas]);
    }

    public function impersonateOrganizationMember(Request $request, Tenant $memberTenant): JsonResponse
    {
        $org = $this->resolveActiveOrganization($request);
        if ($org instanceof JsonResponse) {
            return $org;
        }
        if ($denied = $this->resolveMemberTenant($org, $memberTenant)) {
            return $denied;
        }

        if ($request->session()->get('impersonator_id')) {
            return ApiResponse::error(
                'impersonation.nested_blocked',
                'Leave the current impersonation session before opening another store.',
                409
            );
        }

        if ($memberTenant->status === 'suspended') {
            return ApiResponse::error('auth.suspended', 'This store is suspended.', 403);
        }

        return app(TenantContext::class)->withoutTenantScope(function () use ($request, $memberTenant) {
            $ownerId = DB::table('model_has_roles')
                ->join('roles', 'roles.id', '=', 'model_has_roles.role_id')
                ->where('model_has_roles.tenant_id', $memberTenant->id)
                ->where('roles.name', 'owner')
                ->value('model_has_roles.model_id');

            if (! $ownerId) {
                $ownerId = DB::table('staff_profiles')
                    ->where('tenant_id', $memberTenant->id)
                    ->value('user_id');
            }

            $owner = $ownerId ? User::query()->find($ownerId) : null;
            if (! $owner) {
                return ApiResponse::error('resource.not_found', 'This store has no owner account yet.', 404);
            }

            $token = Str::random(48);
            DB::table('impersonation_tickets')->insert([
                'id' => (string) Str::uuid7(),
                'token_hash' => hash('sha256', $token),
                'tenant_id' => $memberTenant->id,
                'impersonator_id' => $request->user()->id,
                'user_id' => $owner->id,
                'expires_at' => now()->addMinutes(2),
                'used_at' => null,
                'created_at' => now(),
            ]);

            AuditLog::write($memberTenant->id, $request->user()->id, 'organization.impersonation_started', $owner->id);

            return ApiResponse::ok([
                'ticket' => $token,
                'tenant' => $memberTenant->name,
            ]);
        });
    }

    private function resolveActiveOrganization(Request $request): Tenant|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'No active organization found.', 401);
        }

        $org = Tenant::query()->with(['subscription.plan'])->find($tenantId);
        if (! $org || $org->kind !== 'organization') {
            return ApiResponse::error('auth.forbidden', 'This endpoint is only available inside an organization workspace.', 403);
        }

        return $org;
    }

    private function resolveMemberTenant(Tenant $org, Tenant $memberTenant): ?JsonResponse
    {
        if ((string) $memberTenant->organization_id !== (string) $org->id) {
            return ApiResponse::error('auth.forbidden', 'This store does not belong to your organization.', 403);
        }

        return null;
    }

    /**
     * @param  array<string, mixed>  $p
     */
    private function formatPlacement(array $p): string
    {
        $parts = [];
        $head = trim((string) ($p['block'] ?? '')) ?: trim((string) ($p['venue_area'] ?? ''));
        if ($head !== '') {
            $parts[] = $head;
        }
        $floor = trim((string) ($p['floor'] ?? ''));
        if ($floor !== '') {
            $parts[] = preg_match('/^\d+$/', $floor) ? "Floor {$floor}" : $floor;
        }
        $unit = trim((string) ($p['unit_number'] ?? ''));
        if ($unit !== '') {
            $parts[] = $unit;
        }

        return implode(' · ', $parts);
    }

    /**
     * @return list<array{group: string, items: list<array{key: string, label: string}>}>
     */
    private function permissionCatalogForGovernance(): array
    {
        return PermissionCatalog::governanceGroups();
    }

    private function presentPlanLimit(int $value): int|string|null
    {
        if ($value < 0) {
            return 'unlimited';
        }
        if ($value === 0) {
            return null;
        }

        return $value;
    }
}
