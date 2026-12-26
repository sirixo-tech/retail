<?php

namespace App\Modules\Customers\Http\Controllers;

use App\Modules\Customers\Services\CustomerAccountDeletionService;
use App\Modules\Identity\Http\Controllers\PortalAuthController;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Orders\Http\Controllers\OrderReturnController;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Pos\Support\DriverTelemetryResolver;
use App\Modules\Support\Http\Controllers\SupportTicketController;
use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use App\Support\PlatformConfig;
use App\Support\PortalTokenRevocation;
use App\Support\Tenancy\TenantContext;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;

class CustomerPortalController
{
    public function __construct(
        private readonly PaymentGatewayService $gateways,
        private readonly SmsGateway $sms,
        private readonly CustomerAccountDeletionService $deletionService,
        private readonly LoyaltyProgramService $loyaltyService,
    ) {}

    public function requestOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'phone' => ['required', 'string', 'max:24'],
            'tenant_id' => ['nullable', 'uuid'],
            'store_slug' => ['nullable', 'string', 'max:120'],
        ]);

        [$last10, $e164] = $this->normalizePhone($data['phone']);
        if (strlen($last10) < 10) {
            return ApiResponse::error('validation.failed', 'Enter a valid 10-digit mobile number.', 422);
        }

        // SEC-29: Per-phone OTP cooldown (60s) and hourly cap (10/hr)
        if (! app()->environment('testing')) {
            $cooldownKey = "customer_portal_otp_cd:{$last10}";
            if (Cache::has($cooldownKey)) {
                return ApiResponse::error('auth.rate_limited', 'Please wait a minute before requesting another OTP.', 429);
            }
            $hourKey = "customer_portal_otp_hr:{$last10}";
            $sentThisHour = (int) Cache::get($hourKey, 0);
            if ($sentThisHour >= 10) {
                return ApiResponse::error('auth.rate_limited', 'Too many OTP requests for this mobile number. Try again later.', 429);
            }
            Cache::put($cooldownKey, true, now()->addSeconds(60));
            Cache::put($hourKey, $sentThisHour + 1, now()->addHour());
        }

        $tenantIdHint = $this->resolveTenantIdHint($data['tenant_id'] ?? null, $data['store_slug'] ?? null);
        $accounts = $this->findCustomerAccountsByPhone($last10, $e164, $tenantIdHint);

        if (empty($accounts)) {
            return ApiResponse::error(
                'resource.not_found',
                'No walk-in or online customer profile found for this mobile number yet. Place an order or ask the cashier to add your number first.',
                404
            );
        }

        // Enforce tenant portal_auth.customer.mobile_otp server-side
        $eligibleAccounts = [];
        foreach ($accounts as $acc) {
            $tid = (string) ($acc['tenant_id'] ?? '');
            if ($tid === '' || PortalAuthController::isMethodEnabled($tid, 'customer', 'mobile_otp')) {
                $eligibleAccounts[] = $acc;
            }
        }
        if ($eligibleAccounts === []) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP login is disabled for the Customer Portal.', 403);
        }

        $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
        $otpTenantId = $tenantIdHint ?: (string) ($eligibleAccounts[0]['tenant_id'] ?? 'default');
        $smsResult = $this->sms->sendForTenantOrPlatform(
            $otpTenantId !== 'default' ? $otpTenantId : null,
            $e164,
            "Your SelfX Customer Portal OTP is {$code}. Valid for 10 minutes.",
            ['event_key' => 'customer_portal.otp']
        );
        $smsDelivered = in_array($smsResult['status'], ['sent', 'logged'], true);

        if (! $smsDelivered) {
            if ($smsResult['status'] === 'quota_exceeded') {
                return ApiResponse::error(
                    'sms.quota_exceeded',
                    $smsResult['detail'] ?: 'Monthly SMS limit reached for this store.',
                    429
                );
            }
            if ($smsResult['status'] === 'failed') {
                Cache::forget("customer_portal_otp_cd:{$last10}");

                return ApiResponse::error(
                    'sms.failed',
                    $smsResult['detail'] ?: 'Failed to send verification code via SMS carrier. Please try again.',
                    502
                );
            }
            if (! app()->environment(['local', 'testing'])) {
                Cache::forget("customer_portal_otp_cd:{$last10}");

                return ApiResponse::error(
                    'sms.not_configured',
                    'Mobile OTP login is currently unavailable because no transactional SMS gateway is configured. Please sign in with Email & Password or contact the store.',
                    503
                );
            }
        }

        // ARCH-008: Tenant-scope Customer Portal OTP cache key
        $otpCacheKey = "customer_portal_otp:{$otpTenantId}:{$last10}";
        Cache::put($otpCacheKey, [
            'hash' => hash_hmac('sha256', $code, $this->signingKey()),
            'tenant_id' => $otpTenantId,
            'attempts' => 0,
            'expires_at' => now()->addMinutes(10)->timestamp,
        ], now()->addMinutes(12));

        $payload = [
            'sent' => true,
            'phone_masked' => '******'.substr($last10, -4),
            'tenant_id' => $otpTenantId,
            'accounts_found' => count($eligibleAccounts),
            'sms_gateway_active' => $smsDelivered || $this->sms->canSendArbitrary(),
            'via' => $smsResult['via'],
        ];
        if (app()->environment('local', 'testing')) {
            $payload['dev_otp'] = $code;
        }

        return ApiResponse::ok($payload);
    }

    public function verifyOtp(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['phone_otp']) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'phone' => ['required', 'string', 'max:24'],
            'otp' => ['required', 'string', 'max:10'],
            'tenant_id' => ['nullable', 'uuid'],
            'store_slug' => ['nullable', 'string', 'max:120'],
        ]);

        [$last10, $e164] = $this->normalizePhone($data['phone']);
        if (strlen($last10) < 10) {
            return ApiResponse::error('validation.failed', 'Enter a valid 10-digit mobile number.', 422);
        }

        $tenantIdHint = $this->resolveTenantIdHint($data['tenant_id'] ?? null, $data['store_slug'] ?? null);
        $accounts = $this->findCustomerAccountsByPhone($last10, $e164, $tenantIdHint);
        if (empty($accounts)) {
            return ApiResponse::error('resource.not_found', 'No customer account matches this number.', 404);
        }

        $selected = $accounts[0];
        $otpTenantId = $tenantIdHint ?: (string) $selected['tenant_id'];
        $otpCacheKey = "customer_portal_otp:{$otpTenantId}:{$last10}";
        $cached = Cache::get($otpCacheKey);
        if (! is_array($cached) || (int) ($cached['expires_at'] ?? 0) < time()) {
            return ApiResponse::error('auth.otp_expired', 'OTP expired or not requested. Please request a new code.', 422);
        }
        if ((int) ($cached['attempts'] ?? 0) >= 5) {
            return ApiResponse::error('auth.otp_locked', 'Too many failed attempts. Please request a new OTP.', 429);
        }

        $expectedHash = (string) ($cached['hash'] ?? '');
        $providedHash = hash_hmac('sha256', trim($data['otp']), $this->signingKey());
        if (! hash_equals($expectedHash, $providedHash)) {
            $cached['attempts'] = (int) ($cached['attempts'] ?? 0) + 1;
            Cache::put($otpCacheKey, $cached, now()->addMinutes(10));

            return ApiResponse::error('auth.invalid_otp', 'Invalid verification code.', 401);
        }
        Cache::forget($otpCacheKey);

        if (! PortalAuthController::isMethodEnabled((string) $selected['tenant_id'], 'customer', 'mobile_otp')) {
            return ApiResponse::error('auth.method_disabled', 'Mobile OTP login is disabled for the Customer Portal.', 403);
        }

        $token = $this->issueToken((string) $selected['customer_id'], (string) $selected['tenant_id'], (string) $selected['phone_e164']);

        return ApiResponse::ok([
            'token' => $token,
            'customer' => $selected,
            'accounts' => [$selected],
        ]);
    }

    public function loginWithPassword(Request $request): JsonResponse
    {
        if (! PlatformConfig::authMethods()['email_password']) {
            return ApiResponse::error('auth.method_disabled', 'Email & password sign-in is turned off by the platform.', 403);
        }

        $data = $request->validate([
            'email' => ['required', 'email', 'max:180'],
            'password' => ['required', 'string', 'max:160'],
            'store_slug' => ['nullable', 'string', 'max:120'],
            'tenant_id' => ['nullable', 'uuid'],
        ]);

        $email = strtolower(trim($data['email']));
        $password = (string) $data['password'];
        $tenantIdHint = ! empty($data['tenant_id']) ? (string) $data['tenant_id'] : null;

        $storeSlug = trim((string) ($data['store_slug'] ?? ''));
        if ($tenantIdHint === null && $storeSlug !== '') {
            $cleanSlug = strtolower($storeSlug);
            $tenantIdHint = app(TenantContext::class)->withoutTenantScope(function () use ($cleanSlug): ?string {
                $storeTid = DB::table('stores')
                    ->whereNull('deleted_at')
                    ->where(function ($q) use ($cleanSlug): void {
                        $q->whereRaw('LOWER(public_slug) = ?', [$cleanSlug])
                            ->orWhereRaw('LOWER(code) = ?', [$cleanSlug]);
                    })
                    ->value('tenant_id');
                if ($storeTid) {
                    return (string) $storeTid;
                }
                $directTid = DB::table('tenants')
                    ->whereRaw('LOWER(slug) = ?', [$cleanSlug])
                    ->whereNull('deleted_at')
                    ->value('id');

                return $directTid ? (string) $directTid : null;
            });
        }

        if ($tenantIdHint !== null && ! PortalAuthController::isMethodEnabled($tenantIdHint, 'customer', 'email_password')) {
            return ApiResponse::error('auth.method_disabled', 'Email & Password login is disabled for the Customer Portal.', 403);
        }

        $candidates = app(TenantContext::class)->withoutTenantScope(function () use ($email, $tenantIdHint) {
            return DB::table('customers as c')
                ->join('tenants as t', 't.id', '=', 'c.tenant_id')
                ->whereNull('c.deleted_at')
                ->whereRaw('LOWER(c.email) = ?', [$email])
                ->when($tenantIdHint !== null, fn ($q) => $q->where('c.tenant_id', $tenantIdHint))
                ->orderByDesc('c.updated_at')
                ->get([
                    'c.id as customer_id',
                    'c.tenant_id',
                    'c.name',
                    'c.phone_e164',
                    'c.email',
                    'c.portal_password_hash',
                    'c.loyalty_points',
                    't.name as tenant_name',
                    't.slug as tenant_slug',
                ]);
        });

        if ($candidates->isEmpty()) {
            return ApiResponse::error('auth.invalid_credentials', 'Invalid email or password.', 401);
        }

        $anyEnabled = false;
        foreach ($candidates as $cand) {
            if (PortalAuthController::isMethodEnabled((string) $cand->tenant_id, 'customer', 'email_password')) {
                $anyEnabled = true;
                break;
            }
        }
        if (! $anyEnabled) {
            return ApiResponse::error('auth.method_disabled', 'Email & Password login is disabled for the Customer Portal.', 403);
        }

        $matched = null;
        foreach ($candidates as $cand) {
            if (! empty($cand->portal_password_hash) && Hash::check($password, (string) $cand->portal_password_hash)) {
                $matched = $cand;
                break;
            }
        }

        if (! $matched) {
            return ApiResponse::error('auth.invalid_credentials', 'Invalid email or password.', 401);
        }

        if (! PortalAuthController::isMethodEnabled((string) $matched->tenant_id, 'customer', 'email_password')) {
            return ApiResponse::error('auth.method_disabled', 'Email & Password login is disabled for the Customer Portal.', 403);
        }

        $selected = [
            'customer_id' => (string) $matched->customer_id,
            'tenant_id' => (string) $matched->tenant_id,
            'name' => $matched->name,
            'phone_e164' => $matched->phone_e164,
            'email' => $matched->email,
            'loyalty_points' => (int) $matched->loyalty_points,
            'tenant_name' => $matched->tenant_name,
            'tenant_slug' => $matched->tenant_slug,
        ];

        // SEC-08: Never expose other tenants' customer records or phones on password login
        $accounts = [$selected];

        $token = self::issueTokenForCustomer((object) [
            'id' => (string) $matched->customer_id,
            'tenant_id' => (string) $matched->tenant_id,
            'phone_e164' => (string) ($matched->phone_e164 ?? ''),
        ]);

        return ApiResponse::ok([
            'token' => $token,
            'customer' => $selected,
            'accounts' => $accounts,
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        $rawToken = $this->extractToken($request);
        if ($rawToken !== '') {
            PortalTokenRevocation::revoke('customer', $rawToken, now()->addDays(15));
        }

        return ApiResponse::ok(['logged_out' => true]);
    }

    public function switchTenant(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $currentTenantId] = $auth;

        $data = $request->validate([
            'tenant_id' => ['required', 'uuid'],
            'otp' => ['nullable', 'string', 'max:12'],
            'password' => ['nullable', 'string', 'max:160'],
        ]);

        $targetTenantId = (string) $data['tenant_id'];
        if ($targetTenantId === (string) $currentTenantId) {
            $token = $this->issueToken((string) $customer->id, $targetTenantId, (string) ($customer->phone_e164 ?? ''));

            return ApiResponse::ok([
                'token' => $token,
                'customer' => [
                    'customer_id' => (string) $customer->id,
                    'tenant_id' => $targetTenantId,
                    'name' => $customer->name,
                    'phone_e164' => $customer->phone_e164,
                    'email' => $customer->email,
                    'loyalty_points' => (int) ($customer->loyalty_points ?? 0),
                ],
                'accounts' => [],
            ]);
        }

        // SEC-08: Cross-tenant switch requires per-tenant proof of possession (fresh tenant-scoped OTP or target password)
        [$last10, $e164] = $this->normalizePhone((string) ($customer->phone_e164 ?? ''));
        $targetRow = app(TenantContext::class)->withoutTenantScope(function () use ($targetTenantId, $last10, $e164, $customer) {
            return DB::table('customers as c')
                ->join('tenants as t', 't.id', '=', 'c.tenant_id')
                ->where('c.tenant_id', $targetTenantId)
                ->whereNull('c.deleted_at')
                ->where(function ($q) use ($last10, $e164, $customer): void {
                    if ($last10 !== '' && strlen($last10) === 10) {
                        $q->where('c.phone_e164', $last10)
                            ->orWhere('c.phone_e164', $e164)
                            ->orWhere('c.phone_e164', '+91'.$last10)
                            ->orWhere('c.phone_e164', '91'.$last10);
                    }
                    if (! empty($customer->email)) {
                        $q->orWhereRaw('LOWER(c.email) = ?', [strtolower((string) $customer->email)]);
                    }
                })
                ->first([
                    'c.id as customer_id',
                    'c.tenant_id',
                    'c.name',
                    'c.phone_e164',
                    'c.email',
                    'c.portal_password_hash',
                    'c.loyalty_points',
                    't.name as tenant_name',
                    't.slug as tenant_slug',
                ]);
        });

        if (! $targetRow) {
            return ApiResponse::error('resource.not_found', 'Customer account not found for that store.', 404);
        }

        $verifiedTarget = false;
        $providedOtp = trim((string) ($data['otp'] ?? ''));
        $providedPassword = (string) ($data['password'] ?? '');

        if ($providedOtp !== '' && strlen($last10) === 10) {
            $otpKey = "customer_portal_otp:{$targetTenantId}:{$last10}";
            $cached = Cache::get($otpKey);
            if (is_array($cached) && (int) ($cached['expires_at'] ?? 0) >= time() && (int) ($cached['attempts'] ?? 0) < 5) {
                $expectedHash = (string) ($cached['hash'] ?? '');
                $providedHash = hash_hmac('sha256', $providedOtp, $this->signingKey());
                if (hash_equals($expectedHash, $providedHash)) {
                    Cache::forget($otpKey);
                    $verifiedTarget = true;
                } else {
                    $cached['attempts'] = (int) ($cached['attempts'] ?? 0) + 1;
                    Cache::put($otpKey, $cached, now()->addMinutes(10));
                }
            }
        } elseif ($providedPassword !== '' && ! empty($targetRow->portal_password_hash)) {
            $verifiedTarget = Hash::check($providedPassword, (string) $targetRow->portal_password_hash);
        }

        if (! $verifiedTarget) {
            return ApiResponse::error(
                'auth.verification_required',
                'Switching stores requires verifying a store-specific OTP or password.',
                403,
            );
        }

        $target = [
            'customer_id' => (string) $targetRow->customer_id,
            'tenant_id' => (string) $targetRow->tenant_id,
            'name' => $targetRow->name,
            'phone_e164' => $targetRow->phone_e164,
            'email' => $targetRow->email,
            'loyalty_points' => (int) $targetRow->loyalty_points,
            'tenant_name' => $targetRow->tenant_name,
            'tenant_slug' => $targetRow->tenant_slug,
        ];

        $token = $this->issueToken((string) $target['customer_id'], (string) $target['tenant_id'], (string) ($target['phone_e164'] ?? ''));

        return ApiResponse::ok([
            'token' => $token,
            'customer' => $target,
            'accounts' => [$target],
        ]);
    }

    private function resolveTenantIdHint(?string $tenantId, ?string $storeSlug): ?string
    {
        if (! empty($tenantId)) {
            return (string) $tenantId;
        }
        $cleanSlug = strtolower(trim((string) ($storeSlug ?? '')));
        if ($cleanSlug === '') {
            return null;
        }

        return app(TenantContext::class)->withoutTenantScope(function () use ($cleanSlug): ?string {
            $storeTid = DB::table('stores')
                ->whereNull('deleted_at')
                ->where(function ($q) use ($cleanSlug): void {
                    $q->whereRaw('LOWER(public_slug) = ?', [$cleanSlug])
                        ->orWhereRaw('LOWER(code) = ?', [$cleanSlug]);
                })
                ->value('tenant_id');
            if ($storeTid) {
                return (string) $storeTid;
            }
            $directTid = DB::table('tenants')
                ->whereRaw('LOWER(slug) = ?', [$cleanSlug])
                ->whereNull('deleted_at')
                ->value('id');

            return $directTid ? (string) $directTid : null;
        });
    }

    public function dashboard(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $tenant = DB::table('tenants')->where('id', $tenantId)->first(['id', 'name', 'slug', 'email', 'phone_e164', 'gstin', 'settings']);
        $store = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first(['id', 'name', 'code', 'public_slug', 'address_line', 'city', 'state_code', 'pincode', 'gstin', 'settings']);

        $storeSettings = is_string($store?->settings) ? json_decode($store->settings, true) : (is_array($store?->settings) ? $store->settings : []);

        $sales = $this->customerSales($tenantId, $customer);
        $saleIds = $sales->pluck('id')->all();
        $paymentsBySale = empty($saleIds)
            ? collect()
            : DB::table('sale_payments')->whereIn('sale_id', $saleIds)->get()->groupBy('sale_id');

        $enrichedInvoices = $sales->map(function ($s) use ($paymentsBySale) {
            $pmts = $paymentsBySale->get($s->id, collect());
            $paidPart = (int) $pmts->where('method', '!=', 'khata')->sum('amount_paise');

            return [
                'id' => $s->id,
                'number' => $s->number,
                'store_id' => $s->store_id,
                'status' => $s->status,
                'subtotal_paise' => (int) $s->subtotal_paise,
                'discount_paise' => (int) $s->discount_paise,
                'tax_paise' => (int) $s->cgst_paise + (int) $s->sgst_paise + (int) $s->igst_paise + (int) $s->cess_paise,
                'total_paise' => (int) $s->total_paise,
                'paid_paise' => $paidPart,
                'payment_methods' => $pmts->pluck('method')->unique()->values()->all(),
                'created_at' => $s->created_at,
            ];
        })->values();

        $orders = $this->customerOnlineOrders($tenantId, $customer);
        [$custLast10, $custE164] = $this->normalizePhone((string) ($customer->phone_e164 ?? ''));
        $custPhoneVariants = strlen($custLast10) === 10
            ? array_values(array_unique(array_filter([$custE164, $custLast10, '+91'.$custLast10, '91'.$custLast10, '0'.$custLast10])))
            : [];
        $returns = DB::table('order_returns')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($customer, $custPhoneVariants): void {
                $q->where('customer_id', $customer->id);
                if ($custPhoneVariants !== []) {
                    $q->orWhereIn('requester_phone', $custPhoneVariants);
                }
            })
            ->orderByDesc('created_at')
            ->limit(50)
            ->get();

        $tickets = $this->customerTickets($tenantId, $customer);

        // Monthly 12-month chart: Invoiced vs Paid across sales
        $months = [];
        for ($i = 11; $i >= 0; $i--) {
            $m = now()->subMonthsNoOverflow($i);
            $key = $m->format('Y-m');
            $months[$key] = [
                'month_key' => $key,
                'label' => $m->format('M y'),
                'invoiced_paise' => 0,
                'paid_paise' => 0,
            ];
        }

        foreach ($enrichedInvoices as $inv) {
            $k = Carbon::parse((string) $inv['created_at'])->format('Y-m');
            if (isset($months[$k]) && $inv['status'] !== 'voided') {
                $months[$k]['invoiced_paise'] += (int) $inv['total_paise'];
                $months[$k]['paid_paise'] += (int) $inv['paid_paise'];
            }
        }

        $currentMonthKey = now()->format('Y-m');
        $invoicedThisMonth = (int) ($months[$currentMonthKey]['invoiced_paise'] ?? 0);
        $paidThisMonth = (int) ($months[$currentMonthKey]['paid_paise'] ?? 0);
        $totalInvoicesCount = $enrichedInvoices->where('status', '!=', 'voided')->count();
        $totalInvoicesSum = (int) $enrichedInvoices->where('status', '!=', 'voided')->sum('total_paise');

        // SEC (F-02): Strict tenant scoping on dashboard accounts — never dump cross-tenant customer rows
        [$last10, $e164] = $this->normalizePhone((string) ($customer->phone_e164 ?? ''));
        $accounts = $this->findCustomerAccountsByPhone($last10, $e164, $tenantId);
        if ($accounts === []) {
            $accounts = [[
                'customer_id' => $customer->id,
                'tenant_id' => $tenantId,
                'name' => $customer->name,
                'phone_e164' => $customer->phone_e164,
                'email' => $customer->email,
                'loyalty_points' => (int) $customer->loyalty_points,
                'tenant_name' => $tenant?->name,
                'tenant_slug' => $tenant?->slug,
            ]];
        }

        $tenantSafe = $tenant ? [
            'id' => $tenant->id,
            'name' => $tenant->name,
            'slug' => $tenant->slug,
            'email' => $tenant->email,
            'phone_e164' => $tenant->phone_e164,
            'gstin' => $tenant->gstin,
        ] : null;
        $storeSafe = $store ? [
            'id' => $store->id,
            'name' => $store->name,
            'code' => $store->code,
            'public_slug' => $store->public_slug,
            'address_line' => $store->address_line,
            'city' => $store->city,
            'state_code' => $store->state_code,
            'pincode' => $store->pincode,
            'gstin' => $store->gstin,
            'logo_url' => $storeSettings['online_store']['branding']['logoUrl'] ?? null,
            'support_phone' => $storeSettings['online_store']['contact']['supportPhone'] ?? null,
            'support_email' => $storeSettings['online_store']['contact']['supportEmail'] ?? null,
        ] : null;

        return ApiResponse::ok([
            'customer' => [
                'id' => $customer->id,
                'name' => $customer->name,
                'phone_e164' => $customer->phone_e164,
                'email' => $customer->email,
                'gstin' => $customer->gstin,
                'loyalty_points' => (int) $customer->loyalty_points,
            ],
            'tenant' => $tenantSafe,
            'store' => $storeSafe,
            'accounts' => $accounts,
            'kpis' => [
                'invoiced_this_month_paise' => $invoicedThisMonth,
                'paid_this_month_paise' => $paidThisMonth,
                'total_invoices' => $totalInvoicesCount,
                'avg_invoice_paise' => $totalInvoicesCount > 0 ? (int) round($totalInvoicesSum / $totalInvoicesCount) : 0,
                'total_invoiced_12m_paise' => (int) collect($months)->sum('invoiced_paise'),
                'loyalty_points' => (int) $customer->loyalty_points,
            ],
            'monthly_chart' => array_values($months),
            'right_now' => [
                'active_orders' => $orders->whereNotIn('status', ['delivered', 'picked_up', 'cancelled'])->count(),
                'pending_returns' => $returns->whereIn('status', ['requested', 'approved', 'received', 'inspected'])->count(),
                'open_tickets' => collect($tickets)->whereNotIn('status', ['resolved', 'closed'])->count(),
            ],
            'invoices' => $enrichedInvoices,
            'orders' => $orders,
            'returns' => $returns,
            'tickets' => $tickets,
            'support_categories' => array_values(SupportTicketController::CUSTOMER_CATEGORIES),
        ]);
    }

    public function invoiceReceipt(Request $request, string $sale): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $row = DB::table('sales')
            ->where('id', $sale)
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customer->id)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
        }

        $store = DB::table('stores')->where('id', $row->store_id)->first(['id', 'name', 'address_line', 'city', 'state_code', 'pincode', 'gstin']);
        $lines = DB::table('sale_lines')->where('sale_id', $row->id)->get();
        $payments = DB::table('sale_payments')->where('sale_id', $row->id)->get();

        return ApiResponse::ok([
            'id' => $row->id,
            'number' => $row->number,
            'status' => $row->status,
            'store' => $store,
            'subtotal_paise' => (int) $row->subtotal_paise,
            'discount_paise' => (int) $row->discount_paise,
            'cgst_paise' => (int) $row->cgst_paise,
            'sgst_paise' => (int) $row->sgst_paise,
            'igst_paise' => (int) $row->igst_paise,
            'total_paise' => (int) $row->total_paise,
            'created_at' => $row->created_at,
            'lines' => $lines,
            'payments' => $payments,
            'license_keys' => [],
        ]);
    }

    public function requestOrderReturn(Request $request, string $order): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $orderRow = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($order): void {
                if (Str::isUuid($order)) {
                    $q->where('id', $order)->orWhere('number', $order);
                } else {
                    $q->where('number', $order);
                }
            })
            ->first();
        if (! $orderRow) {
            return ApiResponse::error('resource.not_found', 'Order not found.', 404);
        }

        // SEC-19: Fail closed when customer phone is empty unless customer_id directly matches the order
        $ownsByCustomerId = ! empty($orderRow->customer_id) && (string) $orderRow->customer_id === (string) $customer->id;
        $cust10 = substr(preg_replace('/\D/', '', (string) ($customer->phone_e164 ?? '')), -10);
        $ord10 = substr(preg_replace('/\D/', '', (string) ($orderRow->customer_phone ?? '')), -10);
        $ownsByPhone = strlen($cust10) === 10 && strlen($ord10) === 10 && hash_equals($cust10, $ord10);
        if (! $ownsByCustomerId && ! $ownsByPhone) {
            return ApiResponse::error('auth.forbidden', 'Order does not belong to your account.', 403);
        }

        $data = $request->validate([
            'reason_code' => ['required', 'string', 'max:120'],
            'request_type' => ['nullable', Rule::in(['return_refund', 'refund_only', 'replacement'])],
            'customer_notes' => ['nullable', 'string', 'max:1000'],
            'refund_method' => ['nullable', Rule::in(['original_gateway', 'upi', 'cash', 'bank_transfer'])],
            'evidence_urls' => ['nullable', 'array', 'max:5'],
            'evidence_urls.*' => ['string', 'max:500'],
            'lines' => ['required', 'array', 'min:1'],
            'lines.*.order_line_id' => ['nullable', 'uuid'],
            'lines.*.store_item_id' => ['required_without:lines.*.order_line_id', 'nullable', 'uuid'],
            'lines.*.qty' => ['required', 'numeric', 'gt:0'],
        ]);

        $orderStore = DB::table('stores')->where('id', $orderRow->store_id)->where('tenant_id', $tenantId)->first();

        try {
            $created = OrderReturnController::createReturnForOrder($orderRow, array_merge($data, [
                'customer_id' => $customer->id,
                'requester_name' => $customer->name,
                'requester_phone' => (string) ($customer->phone_e164 ?: $orderRow->customer_phone),
            ]), $orderStore);
        } catch (RuntimeException $e) {
            return ApiResponse::error('return.invalid', $e->getMessage(), 422);
        }

        return ApiResponse::ok($created, 201);
    }

    public function createSupportTicket(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $data = $request->validate([
            'category' => ['required', 'string', Rule::in(array_keys(SupportTicketController::CUSTOMER_CATEGORIES))],
            'subject' => ['required', 'string', 'min:3', 'max:180'],
            'description' => ['required', 'string', 'min:4', 'max:4000'],
            'order_number' => ['nullable', 'string', 'max:80'],
            'priority' => ['nullable', Rule::in(['low', 'medium', 'high', 'urgent'])],
        ]);

        $storeId = DB::table('stores')->where('tenant_id', $tenantId)->orderByDesc('is_default')->value('id');
        $ticketId = (string) Str::uuid7();
        $number = 'SUP-'.strtoupper(Str::random(6));
        $trackingToken = Str::random(24);
        $now = now();

        DB::table('support_tickets')->insert([
            'id' => $ticketId,
            'ticket_number' => $number,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'source' => 'customer_portal',
            'handler_level' => 'tenant',
            'category' => $data['category'],
            'subject' => $data['subject'],
            'description' => $data['description'],
            'priority' => $data['priority'] ?? 'medium',
            'status' => 'open',
            'requester_name' => $customer->name,
            'requester_email' => $customer->email,
            'requester_phone' => $customer->phone_e164,
            'order_number' => $data['order_number'] ?? null,
            'public_tracking_token' => $trackingToken,
            'metadata' => json_encode(['customer_id' => $customer->id]),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('support_ticket_messages')->insert([
            'id' => (string) Str::uuid7(),
            'ticket_id' => $ticketId,
            'tenant_id' => $tenantId,
            'sender_type' => 'customer',
            'sender_name' => $customer->name,
            'body' => $data['description'],
            'is_internal_note' => false,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return ApiResponse::ok(DB::table('support_tickets')->where('id', $ticketId)->first(), 201);
    }

    public function replySupportTicket(Request $request, string $ticket): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $data = $request->validate([
            'body' => ['required_without:message', 'nullable', 'string', 'min:1', 'max:4000'],
            'message' => ['required_without:body', 'nullable', 'string', 'min:1', 'max:4000'],
        ]);
        $body = trim((string) ($data['body'] ?? ($data['message'] ?? '')));
        if ($body === '') {
            return ApiResponse::error('validation.failed', 'Reply message cannot be empty.', 422);
        }

        $row = DB::table('support_tickets')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($ticket): void {
                if (Str::isUuid($ticket)) {
                    $q->where('id', $ticket)->orWhere('ticket_number', strtoupper(trim($ticket)));
                } else {
                    $q->where('ticket_number', strtoupper(trim($ticket)));
                }
            })
            ->first();

        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Support ticket not found.', 404);
        }

        // Strict ownership verification
        $meta = is_string($row->metadata ?? null) ? (json_decode($row->metadata, true) ?: []) : (is_array($row->metadata ?? null) ? $row->metadata : []);
        $ownsByMeta = ! empty($meta['customer_id']) && (string) $meta['customer_id'] === (string) $customer->id;
        [$cust10] = $this->normalizePhone((string) ($customer->phone_e164 ?? ''));
        [$row10] = $this->normalizePhone((string) ($row->requester_phone ?? ''));
        $ownsByPhone = strlen($cust10) === 10 && strlen($row10) === 10 && hash_equals($cust10, $row10);
        $custEmail = strtolower(trim((string) ($customer->email ?? '')));
        $rowEmail = strtolower(trim((string) ($row->requester_email ?? '')));
        $ownsByEmail = $custEmail !== '' && $rowEmail !== '' && hash_equals($custEmail, $rowEmail);

        if (! $ownsByMeta && ! $ownsByPhone && ! $ownsByEmail) {
            return ApiResponse::error('auth.forbidden', 'This support ticket does not belong to your account.', 403);
        }

        if ((string) $row->status === 'closed') {
            return ApiResponse::error('validation.failed', 'Closed support tickets cannot receive new replies.', 422);
        }

        $msgId = (string) Str::uuid7();
        $now = now();

        DB::table('support_ticket_messages')->insert([
            'id' => $msgId,
            'ticket_id' => $row->id,
            'tenant_id' => $tenantId,
            'sender_type' => 'customer',
            'sender_user_id' => null,
            'sender_name' => $customer->name ?: ($row->requester_name ?: 'Customer'),
            'body' => $body,
            'is_internal_note' => false,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $nextStatus = in_array((string) $row->status, ['waiting_customer', 'resolved'], true)
            ? ((string) $row->handler_level === 'platform' ? 'escalated' : 'open')
            : (string) $row->status;

        DB::table('support_tickets')->where('id', $row->id)->update([
            'status' => $nextStatus,
            'updated_at' => $now,
        ]);

        $freshTicket = DB::table('support_tickets')->where('id', $row->id)->first();
        $messages = DB::table('support_ticket_messages')
            ->where('ticket_id', $row->id)
            ->where('is_internal_note', false)
            ->orderBy('created_at')
            ->get();
        if ($freshTicket) {
            $freshTicket->messages = $messages;
        }

        return ApiResponse::ok([
            'message' => DB::table('support_ticket_messages')->where('id', $msgId)->first(),
            'ticket' => $freshTicket,
        ], 201);
    }

    public function loyalty(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $store = Store::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();

        $profile = $this->loyaltyService->customerLoyaltyProfile($tenantId, $customer, $store, 100);

        $entries = DB::table('loyalty_entries as le')
            ->leftJoin('sales as s', 's.id', '=', 'le.sale_id')
            ->where('le.tenant_id', $tenantId)
            ->where('le.customer_id', $customer->id)
            ->orderByDesc('le.created_at')
            ->limit(100)
            ->get([
                'le.id',
                'le.direction',
                'le.points',
                'le.sale_id',
                's.number as sale_number',
                'le.created_at',
            ]);

        return ApiResponse::ok(array_merge($profile, [
            'points_balance' => (int) ($customer->loyalty_points ?? 0),
            'loyalty_points' => (int) ($customer->loyalty_points ?? 0),
            'entries' => $entries,
        ]));
    }

    public function listAddresses(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        return ApiResponse::ok([
            'addresses' => $this->fetchPortalAddresses($tenantId, (string) $customer->id),
        ]);
    }

    public function storeAddress(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $data = $request->validate([
            'label' => ['nullable', 'string', 'max:32'],
            'recipient_name' => ['nullable', 'string', 'max:120'],
            'recipient_phone' => ['nullable', 'string', 'max:24'],
            'line1' => ['required', 'string', 'max:255'],
            'line2' => ['nullable', 'string', 'max:255'],
            'landmark' => ['nullable', 'string', 'max:180'],
            'city' => ['nullable', 'string', 'max:100'],
            'state' => ['nullable', 'string', 'max:100'],
            'pincode' => ['nullable', 'string', 'max:12'],
            'latitude' => ['nullable', 'numeric', 'between:-90,90'],
            'longitude' => ['nullable', 'numeric', 'between:-180,180'],
            'is_default' => ['nullable', 'boolean'],
        ]);

        $addressId = DB::transaction(function () use ($tenantId, $customer, $data): string {
            $hasDeletedAt = Schema::hasColumn('customer_addresses', 'deleted_at');
            $hasDefault = Schema::hasColumn('customer_addresses', 'is_default');

            $existingQuery = DB::table('customer_addresses')
                ->where('tenant_id', $tenantId)
                ->where('customer_id', $customer->id);
            if ($hasDeletedAt) {
                $existingQuery->whereNull('deleted_at');
            }
            $existingCount = $existingQuery->count();
            $makeDefault = $existingCount === 0 || ! empty($data['is_default']);

            if ($makeDefault && $hasDefault) {
                $resetQuery = DB::table('customer_addresses')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customer->id);
                if ($hasDeletedAt) {
                    $resetQuery->whereNull('deleted_at');
                }
                $resetQuery->update(['is_default' => false, 'updated_at' => now()]);
            }

            $id = (string) Str::uuid7();
            $now = now();
            $insert = [
                'id' => $id,
                'tenant_id' => $tenantId,
                'customer_id' => $customer->id,
                'line1' => trim($data['line1']),
                'city' => isset($data['city']) && trim((string) $data['city']) !== '' ? trim((string) $data['city']) : null,
                'pincode' => isset($data['pincode']) && trim((string) $data['pincode']) !== '' ? trim((string) $data['pincode']) : null,
                'created_at' => $now,
                'updated_at' => $now,
            ];

            if (Schema::hasColumn('customer_addresses', 'label')) {
                $insert['label'] = trim((string) ($data['label'] ?? '')) ?: 'Home';
            }
            if (Schema::hasColumn('customer_addresses', 'recipient_name')) {
                $insert['recipient_name'] = trim((string) ($data['recipient_name'] ?? '')) ?: (string) $customer->name;
            }
            if (Schema::hasColumn('customer_addresses', 'recipient_phone')) {
                $insert['recipient_phone'] = trim((string) ($data['recipient_phone'] ?? '')) ?: (string) ($customer->phone_e164 ?? '');
            }
            if (Schema::hasColumn('customer_addresses', 'line2')) {
                $insert['line2'] = isset($data['line2']) && trim((string) $data['line2']) !== '' ? trim((string) $data['line2']) : null;
            }
            if (Schema::hasColumn('customer_addresses', 'landmark')) {
                $insert['landmark'] = isset($data['landmark']) && trim((string) $data['landmark']) !== '' ? trim((string) $data['landmark']) : null;
            }
            if (Schema::hasColumn('customer_addresses', 'state')) {
                $insert['state'] = isset($data['state']) && trim((string) $data['state']) !== '' ? trim((string) $data['state']) : null;
            }
            if (Schema::hasColumn('customer_addresses', 'latitude')) {
                $insert['latitude'] = $data['latitude'] ?? null;
                $insert['longitude'] = $data['longitude'] ?? null;
            }
            if ($hasDefault) {
                $insert['is_default'] = $makeDefault;
            }

            DB::table('customer_addresses')->insert($insert);

            return $id;
        });

        return ApiResponse::ok([
            'address' => DB::table('customer_addresses')->where('id', $addressId)->first(),
            'addresses' => $this->fetchPortalAddresses($tenantId, (string) $customer->id),
        ], 201);
    }

    public function deleteAddress(Request $request, string $address): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        if (! Str::isUuid($address)) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        $hasDeletedAt = Schema::hasColumn('customer_addresses', 'deleted_at');
        $hasDefault = Schema::hasColumn('customer_addresses', 'is_default');

        $query = DB::table('customer_addresses')
            ->where('id', $address)
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customer->id);
        if ($hasDeletedAt) {
            $query->whereNull('deleted_at');
        }
        $row = $query->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Saved address not found.', 404);
        }

        DB::transaction(function () use ($row, $tenantId, $customer, $hasDeletedAt, $hasDefault): void {
            if ($hasDeletedAt) {
                DB::table('customer_addresses')->where('id', $row->id)->update([
                    'deleted_at' => now(),
                    'is_default' => false,
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('customer_addresses')->where('id', $row->id)->delete();
            }

            if ($hasDefault && ! empty($row->is_default)) {
                $nextQuery = DB::table('customer_addresses')
                    ->where('tenant_id', $tenantId)
                    ->where('customer_id', $customer->id)
                    ->orderByDesc('created_at');
                if ($hasDeletedAt) {
                    $nextQuery->whereNull('deleted_at');
                }
                $nextId = $nextQuery->value('id');
                if ($nextId) {
                    DB::table('customer_addresses')->where('id', $nextId)->update([
                        'is_default' => true,
                        'updated_at' => now(),
                    ]);
                }
            }
        });

        return ApiResponse::ok([
            'deleted' => true,
            'addresses' => $this->fetchPortalAddresses($tenantId, (string) $customer->id),
        ]);
    }

    public function getDeletionRequest(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        return ApiResponse::ok([
            'request' => $this->deletionService->getLatestRequest($tenantId, (string) $customer->id),
            'blockers' => $this->deletionService->evaluateBlockers($tenantId, $customer),
        ]);
    }

    public function submitDeletionRequest(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $data = $request->validate([
            'reason' => ['nullable', 'string', 'max:1000'],
        ]);

        $res = $this->deletionService->submitRequest(
            $tenantId,
            $customer,
            'customer_portal',
            $data['reason'] ?? null,
        );

        return ApiResponse::ok($res, ! empty($res['already_pending']) ? 200 : 201);
    }

    public function cancelDeletionRequest(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $cancelled = $this->deletionService->cancelRequest($tenantId, (string) $customer->id);
        if (! $cancelled) {
            return ApiResponse::error('resource.not_found', 'No active deletion request found to cancel.', 404);
        }

        return ApiResponse::ok([
            'request' => $cancelled,
            'cancelled' => true,
        ]);
    }

    public function updateProfile(Request $request): JsonResponse
    {
        $auth = $this->authenticate($request);
        if ($auth instanceof JsonResponse) {
            return $auth;
        }
        [$customer, $tenantId] = $auth;

        $data = $request->validate([
            'name' => ['required', 'string', 'max:120'],
            'email' => ['nullable', 'email', 'max:160'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'portal_password' => ['nullable', 'string', 'min:6', 'max:120'],
        ]);

        $updates = [
            'name' => trim($data['name']),
            'updated_at' => now(),
        ];

        if (array_key_exists('email', $data)) {
            $emailVal = $data['email'] !== null ? strtolower(trim((string) $data['email'])) : '';
            $updates['email'] = $emailVal !== '' ? $emailVal : null;
        }

        if (array_key_exists('gstin', $data)) {
            $gst = $data['gstin'] !== null ? strtoupper(trim((string) $data['gstin'])) : '';
            if ($gst !== '' && ! preg_match('/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/', $gst)) {
                return ApiResponse::error('validation.failed', 'Please enter a valid 15-character GSTIN.', 422);
            }
            $updates['gstin'] = $gst !== '' ? $gst : null;
        }

        if (! empty($data['portal_password']) && Schema::hasColumn('customers', 'portal_password_hash')) {
            $updates['portal_password_hash'] = Hash::make((string) $data['portal_password']);
        }

        DB::table('customers')->where('id', $customer->id)->where('tenant_id', $tenantId)->update($updates);

        $fresh = DB::table('customers')->where('id', $customer->id)->first();
        if ($fresh) {
            unset($fresh->portal_password_hash);
        }

        return ApiResponse::ok($fresh);
    }

    private function fetchPortalAddresses(string $tenantId, string $customerId)
    {
        $query = DB::table('customer_addresses')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId);
        if (Schema::hasColumn('customer_addresses', 'deleted_at')) {
            $query->whereNull('deleted_at');
        }
        if (Schema::hasColumn('customer_addresses', 'is_default')) {
            $query->orderByDesc('is_default');
        }

        return $query->orderByDesc('created_at')->get();
    }

    /**
     * @return list<array<string, mixed>>
     */
    private function findCustomerAccountsByPhone(string $last10, string $e164, ?string $tenantId = null): array
    {
        // SEC (F-02): Guard empty / short phone numbers — NEVER execute LIKE '%' across tenants.
        if ($last10 === '' || strlen($last10) < 10) {
            return [];
        }

        $variants = array_values(array_unique(array_filter([
            $e164,
            $last10,
            '+91'.$last10,
            '91'.$last10,
            '0'.$last10,
        ])));

        if ($variants === []) {
            return [];
        }

        $queryRunner = function () use ($variants, $tenantId): array {
            $rows = DB::table('customers as c')
                ->join('tenants as t', 't.id', '=', 'c.tenant_id')
                ->whereNull('c.deleted_at')
                ->when($tenantId !== null && $tenantId !== '', fn ($q) => $q->where('c.tenant_id', $tenantId))
                ->whereIn('c.phone_e164', $variants)
                ->orderByDesc('c.updated_at')
                ->get([
                    'c.id as customer_id',
                    'c.tenant_id',
                    'c.name',
                    'c.phone_e164',
                    'c.email',
                    'c.loyalty_points',
                    't.name as tenant_name',
                    't.slug as tenant_slug',
                ]);

            return $rows->map(fn ($r) => [
                'customer_id' => $r->customer_id,
                'tenant_id' => $r->tenant_id,
                'name' => $r->name,
                'phone_e164' => $r->phone_e164,
                'email' => $r->email,
                'loyalty_points' => (int) $r->loyalty_points,
                'tenant_name' => $r->tenant_name,
                'tenant_slug' => $r->tenant_slug,
            ])->values()->all();
        };

        // When tenant-scoped, execute strictly inside the tenant scope; only bypass for pre-auth phone OTP login.
        if ($tenantId !== null && $tenantId !== '') {
            return $queryRunner();
        }

        return app(TenantContext::class)->withoutTenantScope($queryRunner);
    }

    private function customerSales(string $tenantId, object $customer)
    {
        return DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customer->id)
            ->orderByDesc('created_at')
            ->limit(150)
            ->get();
    }

    private function customerOnlineOrders(string $tenantId, object $customer)
    {
        [$last10, $e164] = $this->normalizePhone((string) ($customer->phone_e164 ?? ''));
        $phoneVariants = strlen($last10) === 10
            ? array_values(array_unique(array_filter([$e164, $last10, '+91'.$last10, '91'.$last10, '0'.$last10])))
            : [];
        $hasCustomerIdCol = Schema::hasColumn('orders', 'customer_id');

        $orders = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($customer, $phoneVariants, $hasCustomerIdCol): void {
                if ($hasCustomerIdCol) {
                    $q->where('customer_id', $customer->id);
                    if ($phoneVariants !== []) {
                        $q->orWhereIn('customer_phone', $phoneVariants);
                    }
                } elseif ($phoneVariants !== []) {
                    $q->whereIn('customer_phone', $phoneVariants);
                } else {
                    $q->whereRaw('1 = 0');
                }
            })
            ->orderByDesc('created_at')
            ->limit(60)
            ->get();

        $orderIds = $orders->pluck('id')->all();
        $lines = empty($orderIds)
            ? collect()
            : DB::table('order_lines')->whereIn('order_id', $orderIds)->get()->groupBy('order_id');
        $telemetryByOrder = DriverTelemetryResolver::forOrders($orders);

        return $orders->map(function ($o) use ($lines, $telemetryByOrder) {
            $driverMeta = $telemetryByOrder[(string) $o->id] ?? null;
            $o->lines = $lines->get($o->id, collect())->values();
            if ($driverMeta) {
                $o->delivery_status = $driverMeta['delivery_status'];
                $o->delivery_staff_name = $driverMeta['delivery_staff_name'];
                $o->delivery_staff_phone = $driverMeta['delivery_staff_phone'];
                $o->delivery_vehicle_type = $driverMeta['delivery_vehicle_type'];
                $o->delivery_vehicle_number = $driverMeta['delivery_vehicle_number'];
                $o->driver_lat = $driverMeta['driver_lat'];
                $o->driver_lng = $driverMeta['driver_lng'];
            }

            return $o;
        });
    }

    private function customerTickets(string $tenantId, object $customer): array
    {
        [$last10, $e164] = $this->normalizePhone((string) ($customer->phone_e164 ?? ''));
        $phoneVariants = strlen($last10) === 10
            ? array_values(array_unique(array_filter([$e164, $last10, '+91'.$last10, '91'.$last10, '0'.$last10])))
            : [];
        $hasEmail = ! empty($customer->email);

        if ($phoneVariants === [] && ! $hasEmail) {
            return [];
        }

        $tickets = DB::table('support_tickets')
            ->where('tenant_id', $tenantId)
            ->where(function ($q) use ($phoneVariants, $customer, $hasEmail): void {
                if ($phoneVariants !== []) {
                    $q->whereIn('requester_phone', $phoneVariants);
                    if ($hasEmail) {
                        $q->orWhere('requester_email', $customer->email);
                    }
                } else {
                    $q->where('requester_email', $customer->email);
                }
            })
            ->orderByDesc('created_at')
            ->limit(50)
            ->get();

        $ids = $tickets->pluck('id')->all();
        $msgs = empty($ids)
            ? collect()
            : DB::table('support_ticket_messages')
                ->whereIn('ticket_id', $ids)
                ->where('is_internal_note', false)
                ->orderBy('created_at')
                ->get()
                ->groupBy('ticket_id');

        return $tickets->map(function ($t) use ($msgs) {
            $t->messages = $msgs->get($t->id, collect())->values();

            return $t;
        })->all();
    }

    /**
     * @return array{0: string, 1: string}
     */
    private function normalizePhone(string $raw): array
    {
        $digits = preg_replace('/\D+/', '', $raw) ?? '';
        $last10 = strlen($digits) >= 10 ? substr($digits, -10) : $digits;
        $e164 = $last10 !== '' ? '+91'.$last10 : '';

        return [$last10, $e164];
    }

    /**
     * @return array{0: object, 1: string}|JsonResponse
     */
    private function authenticate(Request $request): array|JsonResponse
    {
        $rawToken = $this->extractToken($request);
        if ($rawToken === '' || ! str_contains($rawToken, '.')) {
            return ApiResponse::error('auth.unauthorized', 'Customer Portal sign-in required.', 401);
        }

        if (PortalTokenRevocation::isRevoked('customer', $rawToken)) {
            return ApiResponse::error('auth.unauthorized', 'Customer Portal session signed out. Please sign in again.', 401);
        }

        [$payloadB64, $sigB64] = explode('.', $rawToken, 2);
        $expectedSig = $this->base64UrlEncode(hash_hmac('sha256', $payloadB64, $this->signingKey(), true));
        if (! hash_equals($expectedSig, $sigB64)) {
            return ApiResponse::error('auth.unauthorized', 'Invalid Customer Portal session.', 401);
        }

        $payload = json_decode($this->base64UrlDecode($payloadB64), true);
        if (! is_array($payload) || empty($payload['customer_id']) || empty($payload['tenant_id']) || (int) ($payload['exp'] ?? 0) < time()) {
            return ApiResponse::error('auth.unauthorized', 'Customer Portal session expired. Please sign in again.', 401);
        }

        $tenantId = (string) $payload['tenant_id'];
        app(TenantContext::class)->setTenantId($tenantId);

        $customer = DB::table('customers')
            ->where('id', $payload['customer_id'])
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->first();
        if (! $customer) {
            return ApiResponse::error('auth.unauthorized', 'Customer profile no longer active.', 401);
        }

        return [$customer, $tenantId];
    }

    private function extractToken(Request $request): string
    {
        return trim((string) ($request->header('X-Customer-Portal-Token') ?: $request->bearerToken() ?: ''));
    }

    public static function issueTokenForCustomer(object $customer): string
    {
        $customerId = (string) ($customer->id ?? ($customer->customer_id ?? ''));
        $tenantId = (string) ($customer->tenant_id ?? '');
        $phoneE164 = (string) ($customer->phone_e164 ?? ($customer->phone ?? ''));

        $payload = json_encode([
            'jti' => (string) Str::uuid7(),
            'customer_id' => $customerId,
            'tenant_id' => $tenantId,
            'phone_e164' => $phoneE164,
            'exp' => time() + 60 * 60 * 24 * 14,
        ], JSON_THROW_ON_ERROR);
        $payloadB64 = self::base64UrlEncodeStatic($payload);
        $sigB64 = self::base64UrlEncodeStatic(hash_hmac('sha256', $payloadB64, self::signingKeyStatic(), true));

        return "{$payloadB64}.{$sigB64}";
    }

    private function issueToken(string $customerId, string $tenantId, string $phoneE164): string
    {
        return self::issueTokenForCustomer((object) [
            'id' => $customerId,
            'tenant_id' => $tenantId,
            'phone_e164' => $phoneE164,
        ]);
    }

    private static function signingKeyStatic(): string
    {
        $key = (string) config('app.key', 'selfx-customer-portal-secret');
        if (str_starts_with($key, 'base64:')) {
            $decoded = base64_decode(substr($key, 7), true);
            if ($decoded !== false) {
                return $decoded;
            }
        }

        return $key !== '' ? $key : 'selfx-customer-portal-secret';
    }

    private function signingKey(): string
    {
        return self::signingKeyStatic();
    }

    private static function base64UrlEncodeStatic(string $data): string
    {
        return rtrim(strtr(base64_encode($data), '+/', '-_'), '=');
    }

    private function base64UrlEncode(string $data): string
    {
        return self::base64UrlEncodeStatic($data);
    }

    private function base64UrlDecode(string $data): string
    {
        $len = strlen($data);
        $pad = $len % 4 === 0 ? $len : $len + (4 - $len % 4);

        return (string) base64_decode(str_pad(strtr($data, '-_', '+/'), $pad, '='), true);
    }
}
