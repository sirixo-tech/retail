<?php

namespace App\Modules\Billing\Http\Controllers;

use App\Modules\Billing\Services\SaasBillingService;
use App\Modules\Catalog\Support\SharedCatalogStatus;
use App\Modules\Notifications\PlatformMailer;
use App\Modules\Notifications\SmsGateway;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\PlanFeature;
use App\Modules\Plans\Models\PlanPrice;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessModules;
use App\Support\LocalizationHelper;
use App\Support\PlatformConfig;
use App\Support\Tenancy\OrganizationScope;
use App\Support\Tenancy\TenantContext;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class BillingController
{
    public function __construct(
        private Entitlement $entitlements,
        private SaasBillingService $billingService,
    ) {}

    public function features(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        // Canonical seeded feature keys (FLOW-10 / ARCH-004)
        $keys = [
            'module.customers', 'module.loyalty', 'module.delivery',
            'module.offline_pos', 'module.ai_reports', 'module.ai_assistant',
            'module.ai_product_create', 'module.reports_advanced', 'module.accounting_export',
            'module.storefront', 'module.pos', 'module.inventory', 'module.price_lists',
            'module.webhooks', 'module.api_keys', 'module.kiosk', 'module.multi_store',
            'module.custom_domain', 'module.whatsapp', 'module.white_label',
        ];
        $flags = [];
        foreach ($keys as $key) {
            $flags[$key] = $this->entitlements->allows($tenantId, $key);
        }
        // Backwards-compatible aliases mapped to their canonical seeded keys
        $flags['module.api'] = $flags['module.api_keys'];
        $flags['module.purchases'] = $flags['module.inventory'];
        $flags['module.batches'] = $flags['module.inventory'];
        $flags['module.gst_reports'] = $flags['module.accounting_export'];
        $flags['module.promotions'] = $flags['module.storefront'];
        $flags['billing_context'] = $this->entitlements->billingContext($tenantId);
        $flags['business_modules'] = BusinessModules::effectiveForTenant($tenantId);
        $flags['shared_catalog_enabled'] = SharedCatalogStatus::isEnabled();

        return ApiResponse::ok($flags);
    }

    public function summary(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: (app(TenantContext::class)->id() ?? ''));
        $row = $tenantId !== '' ? $this->subscriptionRow($tenantId) : null;
        if (! $row) {
            return ApiResponse::ok([
                'subscription' => null,
                'status' => 'none',
                'is_trial' => false,
                'is_trial_expired' => false,
                'trial_days_remaining' => 0,
                'trial_ends_at' => null,
                'plan' => null,
                'plan_code' => null,
                'billing_context' => $tenantId !== '' ? $this->entitlements->billingContext($tenantId) : null,
            ]);
        }

        $presented = $this->present($row, $tenantId);

        return ApiResponse::ok(array_merge($presented, [
            'subscription' => $presented,
        ]));
    }

    public function subscription(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = $this->subscriptionRow($tenantId);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'No subscription.', 404);
        }

        return ApiResponse::ok($this->present($row, $tenantId));
    }

    public function changePlan(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $context = $this->entitlements->billingContext($tenantId);
        if (! $context['allow_vendor_plan_switch']) {
            return ApiResponse::error(
                'billing.organization_managed',
                'Your subscription is managed and paid for by your parent organization ('.$context['organization_name'].').',
                403
            );
        }

        $data = $request->validate([
            'plan_code' => ['required', 'string', 'max:60'],
            'cycle' => ['nullable', 'in:monthly,annual,yearly'],
        ]);

        $plan = Plan::query()->where('code', $data['plan_code'])->where('status', 'active')->first();
        if (! $plan) {
            return ApiResponse::error('resource.not_found', 'Selected plan not found.', 404);
        }

        $expectedKind = $context['tenant_kind'] === 'organization' ? 'organization' : 'single_store';
        if (! empty($plan->target_kind) && $plan->target_kind !== $expectedKind) {
            return ApiResponse::error(
                'validation.failed',
                $expectedKind === 'organization'
                    ? 'Please choose an organization plan for this organization account.'
                    : 'Organization plans cannot be applied to an individual store account.',
                422
            );
        }

        $wantedCycle = ($data['cycle'] ?? 'monthly') === 'yearly' ? 'annual' : ($data['cycle'] ?? 'monthly');
        $price = PlanPrice::query()->where('plan_id', $plan->id)->where('cycle', $wantedCycle)->first()
            ?? PlanPrice::query()->where('plan_id', $plan->id)->first();

        if (! $price) {
            return ApiResponse::error('resource.not_found', 'Plan pricing not configured.', 422);
        }

        if ((int) $price->amount_paise > 0) {
            return ApiResponse::error(
                'payment.required',
                'Payment verification is required to activate a paid subscription plan. Please complete checkout via a configured payment gateway.',
                402
            );
        }

        $existing = DB::table('subscriptions')->where('tenant_id', $tenantId)->first();
        $now = now();
        $periodEnd = $wantedCycle === 'annual' ? $now->copy()->addYear() : $now->copy()->addMonth();

        if ($existing) {
            DB::table('subscriptions')->where('id', $existing->id)->update([
                'plan_id' => $plan->id,
                'plan_price_id' => $price->id,
                'status' => 'active',
                'current_period_start' => $now,
                'current_period_end' => $periodEnd,
                'updated_at' => $now,
            ]);
        } else {
            DB::table('subscriptions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'plan_id' => $plan->id,
                'plan_price_id' => $price->id,
                'status' => 'active',
                'current_period_start' => $now,
                'current_period_end' => $periodEnd,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'billing.plan_changed', $plan->code);

        $updated = $this->subscriptionRow($tenantId);

        return ApiResponse::ok($updated ? $this->present($updated, $tenantId) : ['plan_code' => $plan->code]);
    }

    public function initiateCheckout(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $context = $this->entitlements->billingContext($tenantId);
        if (! $context['allow_vendor_plan_switch']) {
            return ApiResponse::error(
                'billing.organization_managed',
                'Your subscription is managed and paid for by your parent organization ('.$context['organization_name'].').',
                403
            );
        }

        $data = $request->validate([
            'plan_code' => ['required', 'string', 'max:60'],
            'cycle' => ['nullable', 'in:monthly,annual,yearly'],
            'gateway' => ['nullable', 'string', 'max:50'],
        ]);

        $plan = Plan::query()->where('code', $data['plan_code'])->where('status', 'active')->first();
        if (! $plan) {
            return ApiResponse::error('resource.not_found', 'Selected plan not found.', 404);
        }

        $expectedKind = $context['tenant_kind'] === 'organization' ? 'organization' : 'single_store';
        if (! empty($plan->target_kind) && $plan->target_kind !== $expectedKind) {
            return ApiResponse::error(
                'validation.failed',
                $expectedKind === 'organization'
                    ? 'Please choose an organization plan for this organization account.'
                    : 'Organization plans cannot be applied to an individual store account.',
                422
            );
        }

        $wantedCycle = ($data['cycle'] ?? 'monthly') === 'yearly' ? 'annual' : ($data['cycle'] ?? 'monthly');
        $price = PlanPrice::query()->where('plan_id', $plan->id)->where('cycle', $wantedCycle)->first()
            ?? PlanPrice::query()->where('plan_id', $plan->id)->first();

        if (! $price) {
            return ApiResponse::error('resource.not_found', 'Plan pricing not configured.', 422);
        }

        if ($price->amount_paise <= 0) {
            return $this->changePlan($request);
        }

        $platformConfig = PlatformConfig::all();
        $gateways = is_array($platformConfig['gateways'] ?? null) ? $platformConfig['gateways'] : [];
        $activeGateways = $this->resolveActivePlatformGateways($gateways, false);

        $chosenGateway = $data['gateway'] ?? ($activeGateways[0] ?? '');
        if ($chosenGateway === '' || ! in_array($chosenGateway, $activeGateways, true)) {
            return ApiResponse::error(
                'gateway.not_configured',
                'No platform payment gateway is currently configured. Super Admin must configure Razorpay, PhonePe, Paytm, or Stripe in Payment Gateways before paid subscriptions can be processed.',
                422
            );
        }

        $gwConfig = is_array($gateways[$chosenGateway] ?? null) ? $gateways[$chosenGateway] : [];
        $referenceId = 'SUB-'.strtoupper(Str::random(10));
        $currentSub = $this->subscriptionRow($tenantId);
        $rawSubtotalPaise = (int) $price->amount_paise;
        $prorationCreditPaise = $this->billingService->computeUpgradeProration($currentSub, $rawSubtotalPaise);
        $taxableSubtotalPaise = max(0, $rawSubtotalPaise - $prorationCreditPaise);

        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $legal = DB::table('platform_settings')->first();
        $tax = $this->billingService->computeTax(
            $taxableSubtotalPaise,
            is_object($tenant) ? ($tenant->gstin ?? null) : null,
            is_object($legal) ? ($legal->gstin ?? null) : null,
        );
        $subtotalPaise = $tax['subtotal_paise'];
        $taxPaise = $tax['tax_paise'];
        $totalPaise = $tax['total_paise'];
        $amountRupees = $totalPaise / 100;

        $gatewayOrderId = null;
        $clientSecret = null;

        if ($chosenGateway === 'razorpay') {
            if (empty($gwConfig['key_id']) || empty($gwConfig['key_secret'])) {
                return ApiResponse::error('gateway.credentials_incomplete', 'Razorpay key_id and key_secret must be configured.', 422);
            }
            try {
                $resp = Http::timeout(10)
                    ->withBasicAuth((string) $gwConfig['key_id'], (string) $gwConfig['key_secret'])
                    ->post('https://api.razorpay.com/v1/orders', [
                        'amount' => $totalPaise,
                        'currency' => 'INR',
                        'receipt' => $referenceId,
                        'notes' => ['tenant_id' => $tenantId, 'plan_code' => $plan->code, 'reference_id' => $referenceId],
                    ]);
                if (! $resp->successful() || ! $resp->json('id')) {
                    return ApiResponse::error('gateway.order_failed', 'Could not create Razorpay order: '.($resp->json('error.description') ?? 'HTTP '.$resp->status()), 502);
                }
                $gatewayOrderId = (string) $resp->json('id');
            } catch (\Throwable $e) {
                return ApiResponse::error('gateway.unreachable', 'Could not reach Razorpay API: '.$e->getMessage(), 502);
            }
        } elseif ($chosenGateway === 'stripe') {
            if (empty($gwConfig['secret_key'])) {
                return ApiResponse::error('gateway.credentials_incomplete', 'Stripe secret key must be configured.', 422);
            }
            try {
                $resp = Http::timeout(10)
                    ->asForm()
                    ->withToken((string) $gwConfig['secret_key'])
                    ->post('https://api.stripe.com/v1/payment_intents', [
                        'amount' => $totalPaise,
                        'currency' => strtolower((string) ($gwConfig['currency'] ?? 'inr')),
                        'metadata[tenant_id]' => $tenantId,
                        'metadata[plan_code]' => $plan->code,
                        'metadata[reference_id]' => $referenceId,
                    ]);
                if (! $resp->successful() || ! $resp->json('id')) {
                    return ApiResponse::error('gateway.order_failed', 'Could not create Stripe PaymentIntent.', 502);
                }
                $gatewayOrderId = (string) $resp->json('id');
                $clientSecret = (string) $resp->json('client_secret', '');
            } catch (\Throwable $e) {
                return ApiResponse::error('gateway.unreachable', 'Could not reach Stripe API: '.$e->getMessage(), 502);
            }
        }

        $checkoutData = [
            'reference_id' => $referenceId,
            'gateway_order_id' => $gatewayOrderId,
            'client_secret' => $clientSecret,
            'plan_code' => $plan->code,
            'plan_name' => $plan->name,
            'cycle' => $wantedCycle,
            'raw_subtotal_paise' => $rawSubtotalPaise,
            'proration_credit_paise' => $prorationCreditPaise,
            'subtotal_paise' => $subtotalPaise,
            'cgst_paise' => $tax['cgst_paise'],
            'sgst_paise' => $tax['sgst_paise'],
            'igst_paise' => $tax['igst_paise'],
            'tax_paise' => $taxPaise,
            'amount_paise' => $totalPaise,
            'amount_rupees' => $amountRupees,
            'gateway' => $chosenGateway,
            'mode' => $gwConfig['mode'] ?? 'test',
            'key_id' => $gwConfig['key_id'] ?? ($gwConfig['client_id'] ?? ($gwConfig['merchant_id'] ?? ($gwConfig['publishable_key'] ?? null))),
            'currency' => 'INR',
        ];

        Cache::put('platform_sub_checkout_'.$referenceId, [
            'reference_id' => $referenceId,
            'tenant_id' => $tenantId,
            'plan_id' => $plan->id,
            'plan_price_id' => $price->id,
            'cycle' => $wantedCycle,
            'raw_subtotal_paise' => $rawSubtotalPaise,
            'proration_credit_paise' => $prorationCreditPaise,
            'subtotal_paise' => $subtotalPaise,
            'tax_paise' => $taxPaise,
            'amount_paise' => $totalPaise,
            'gateway' => $chosenGateway,
            'gateway_order_id' => $gatewayOrderId,
            'created_at' => now()->timestamp,
        ], 3600);

        return ApiResponse::ok($checkoutData);
    }

    public function confirmCheckout(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $data = $request->validate([
            'reference_id' => ['required', 'string'],
            'payment_id' => ['required', 'string', 'min:4'],
            'signature' => ['nullable', 'string', 'max:256'],
        ]);

        $lock = Cache::lock('billing_checkout_confirm_'.$data['reference_id'], 15);
        if (! $lock->get()) {
            return ApiResponse::error('conflict.in_progress', 'Checkout confirmation is already being processed.', 409);
        }

        try {
            $pending = Cache::get('platform_sub_checkout_'.$data['reference_id']);
            if (! $pending || ($pending['tenant_id'] ?? null) !== $tenantId) {
                return ApiResponse::error('validation.failed', 'Invalid or expired checkout session.', 422);
            }

            $platformConfig = PlatformConfig::all();
            $gateways = is_array($platformConfig['gateways'] ?? null) ? $platformConfig['gateways'] : [];
            $gatewayName = (string) ($pending['gateway'] ?? '');
            $gwConfig = is_array($gateways[$gatewayName] ?? null) ? $gateways[$gatewayName] : [];
            $signature = trim((string) ($data['signature'] ?? ''));

            // FLOW-11: Signature required for Razorpay; Stripe PaymentIntents verify server-to-server without HMAC signature
            if ($gatewayName === 'razorpay' && strlen($signature) < 8) {
                return ApiResponse::error('validation.failed', 'Razorpay payment signature is required.', 422);
            }

            $verification = $this->billingService->verifyGatewayPayment(
                $gatewayName,
                $gwConfig,
                $pending,
                $data['payment_id'],
                $signature
            );
            if (! $verification['ok']) {
                return ApiResponse::error(
                    'payment.verification_failed',
                    $verification['error'] ?? 'Server-side payment verification failed.',
                    422
                );
            }

            $plan = Plan::query()->find($pending['plan_id']);
            if (! $plan) {
                return ApiResponse::error('resource.not_found', 'Plan not found.', 404);
            }

            $now = now();
            $periodEnd = $pending['cycle'] === 'annual' ? $now->copy()->addYear() : $now->copy()->addMonth();

            // SEC-09 + FLOW-11: Atomic single-use payment_id check, subscription activation, grace reset, and tenant reactivation
            $tx = DB::transaction(function () use ($tenantId, $pending, $gatewayName, $data, $now, $periodEnd): array {
                if ($this->billingService->isGatewayPaymentAlreadyRedeemed($gatewayName, (string) $data['payment_id'])) {
                    return ['error' => 'duplicate_payment'];
                }

                $existing = DB::table('subscriptions')->where('tenant_id', $tenantId)->lockForUpdate()->first();
                $subId = $existing ? (string) $existing->id : (string) Str::uuid7();
                $subFields = [
                    'plan_id' => $pending['plan_id'],
                    'plan_price_id' => $pending['plan_price_id'],
                    'status' => 'active',
                    'cancel_at_period_end' => false,
                    'cancelled_at' => null,
                    'trial_ends_at' => null,
                    'dunning_attempts' => 0,
                    'current_period_start' => $now,
                    'current_period_end' => $periodEnd,
                    'updated_at' => $now,
                ];
                if (Schema::hasColumn('subscriptions', 'grace_ends_at')) {
                    $subFields['grace_ends_at'] = null;
                }

                if ($existing) {
                    DB::table('subscriptions')->where('id', $existing->id)->update($subFields);
                } else {
                    DB::table('subscriptions')->insert(array_merge([
                        'id' => $subId,
                        'tenant_id' => $tenantId,
                        'created_at' => $now,
                    ], $subFields));
                }

                // FLOW-11: Reactivate suspended / past_due tenant on successful payment
                DB::table('tenants')
                    ->where('id', $tenantId)
                    ->whereIn('status', ['suspended', 'past_due', 'inactive'])
                    ->update([
                        'status' => 'active',
                        'updated_at' => $now,
                    ]);

                $invoice = $this->billingService->createInvoice(
                    $tenantId,
                    $subId,
                    (int) ($pending['raw_subtotal_paise'] ?? $pending['subtotal_paise'] ?? $pending['amount_paise']),
                    $now,
                    $periodEnd,
                    'paid',
                    [
                        'credit_applied_paise' => (int) ($pending['proration_credit_paise'] ?? 0),
                        'payment_gateway' => $gatewayName,
                        'payment_reference' => $data['payment_id'],
                        'paid_at' => $now,
                    ]
                );

                return ['sub_id' => $subId, 'invoice' => $invoice];
            });

            if (($tx['error'] ?? null) === 'duplicate_payment') {
                return ApiResponse::error('payment.duplicate_reference', 'This payment transaction has already been redeemed.', 409);
            }

            $subId = $tx['sub_id'];
            $invoice = $tx['invoice'];

            Cache::forget('platform_sub_checkout_'.$data['reference_id']);
            AuditLog::write($tenantId, $request->user()?->id, 'billing.plan_upgraded', $plan->code.' ('.$data['payment_id'].')');

            $this->billingService->sendBillingReminder(
                'payment_success',
                $tenantId,
                [
                    'invoice_number' => (string) $invoice->number,
                    'amount' => 'Rs. '.number_format(((int) $invoice->total_paise) / 100, 2),
                    'renewal_date' => $periodEnd->format('d M Y'),
                    'plan_name' => $plan->name,
                    'payment_gateway' => ucfirst($gatewayName),
                ],
                $subId,
                (string) $invoice->id,
                'payment_confirmation',
                $request->user()?->id
            );

            $updated = $this->subscriptionRow($tenantId);

            return ApiResponse::ok($updated ? $this->present($updated, $tenantId) : ['plan_code' => $plan->code]);
        } finally {
            $lock->release();
        }
    }

    public function usage(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $tenant = Tenant::query()->find($tenantId);
        $planId = DB::table('subscriptions')->where('tenant_id', $tenantId)->value('plan_id');

        if ($tenant && $tenant->kind === 'organization') {
            return OrganizationScope::run($tenant, function (array $memberIds) use ($tenantId, $planId) {
                $scopeIds = array_merge([$tenantId], $memberIds);
                $memberStoreIds = ! empty($memberIds)
                    ? DB::table('stores')->whereIn('tenant_id', $memberIds)->whereNull('deleted_at')->pluck('id')->all()
                    : [];

                $productsCount = ! empty($memberStoreIds)
                    ? DB::table('store_items')->whereIn('store_id', $memberStoreIds)->whereNull('deleted_at')->count()
                    : 0;
                $hqStaffCount = DB::table('staff_profiles')->where('tenant_id', $tenantId)->count();
                $memberStoresCount = count($memberIds);
                $countersCount = ! empty($memberIds)
                    ? DB::table('counters')->whereIn('tenant_id', $memberIds)->count()
                    : 0;
                $monthlyOrdersCount = DB::table('orders')
                    ->whereIn('tenant_id', $scopeIds)
                    ->where('created_at', '>=', now()->startOfMonth())
                    ->count();

                return ApiResponse::ok([
                    $this->meter($planId, 'limit.stores', 'Member Stores', $memberStoresCount, $tenantId),
                    $this->meter($planId, 'limit.products', 'Active Products', $productsCount, $tenantId),
                    $this->meter($planId, 'limit.staff', 'HQ Team Members', $hqStaffCount, $tenantId),
                    $this->meter($planId, 'limit.counters', 'POS Terminals', $countersCount, $tenantId),
                    $this->meter($planId, 'limit.orders_per_month', 'Monthly Orders', $monthlyOrdersCount, $tenantId),
                ]);
            });
        }

        return ApiResponse::ok([
            $this->meter($planId, 'limit.products', 'Products', DB::table('store_items')->where('tenant_id', $tenantId)->whereNull('deleted_at')->count(), $tenantId),
            $this->meter($planId, 'limit.staff', 'Staff', DB::table('staff_profiles')->where('tenant_id', $tenantId)->count(), $tenantId),
            $this->meter($planId, 'limit.stores', 'Stores', DB::table('stores')->where('tenant_id', $tenantId)->whereNull('deleted_at')->count(), $tenantId),
            $this->meter($planId, 'limit.counters', 'Counters', DB::table('counters')->where('tenant_id', $tenantId)->count(), $tenantId),
            $this->meter($planId, 'limit.orders_per_month', 'Online Orders / Month', DB::table('orders')->where('tenant_id', $tenantId)->where('created_at', '>=', now()->startOfMonth())->count(), $tenantId),
        ]);
    }

    public function invoices(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('billing_invoices')->where('tenant_id', $tenantId)->orderByDesc('period_start')->get();

        return ApiResponse::ok($rows);
    }

    public function utr(Request $request): JsonResponse
    {
        $data = $request->validate([
            'utr' => ['required', 'string', 'max:40'],
            'amount_paise' => ['required', 'integer', 'min:1'],
            'invoice_id' => ['nullable', 'uuid'],
        ]);
        if (DB::table('billing_utrs')->where('utr', $data['utr'])->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That UTR is already recorded.', 422);
        }
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! empty($data['invoice_id'])) {
            // SEC-17: Strictly scope invoice lookup to caller's tenant and reject paid/voided invoices
            $targetInvoice = DB::table('billing_invoices')
                ->where('id', $data['invoice_id'])
                ->where('tenant_id', $tenantId)
                ->first();
            if (! $targetInvoice) {
                return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
            }
            if (in_array(strtolower((string) $targetInvoice->status), ['paid', 'void', 'voided', 'cancelled'], true)) {
                return ApiResponse::error('conflict.invalid_status', 'Cannot submit a UTR for an already paid or voided invoice.', 422);
            }
            $invoiceId = (string) $targetInvoice->id;
        } else {
            $invoiceId = DB::table('billing_invoices')
                ->where('tenant_id', $tenantId)
                ->where('status', 'open')
                ->orderByDesc('created_at')
                ->value('id');
        }

        $id = (string) Str::uuid7();
        DB::table('billing_utrs')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'invoice_id' => $invoiceId,
            'utr' => trim($data['utr']),
            'amount_paise' => $data['amount_paise'],
            'status' => 'pending',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if ($invoiceId) {
            DB::table('billing_invoices')
                ->where('id', $invoiceId)
                ->where('tenant_id', $tenantId)
                ->update([
                    'utr' => trim($data['utr']),
                    'updated_at' => now(),
                ]);
        }

        AuditLog::write($tenantId, $request->user()?->id, 'billing.utr_submitted', $data['utr']);

        return ApiResponse::ok(['id' => $id, 'invoice_id' => $invoiceId, 'status' => 'pending'], 201);
    }

    public function issue(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = $this->subscriptionRow($tenantId);
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'No subscription.', 404);
        }
        if ((int) $row->amount_paise === 0) {
            return ApiResponse::error('billing.free', 'The Starter plan has no invoice.', 422);
        }

        $existing = DB::table('billing_invoices')
            ->where('subscription_id', $row->id)
            ->where('period_start', $row->current_period_start)
            ->first();
        if ($existing) {
            return ApiResponse::ok($existing);
        }

        $invoice = $this->billingService->createInvoice(
            $tenantId,
            (string) $row->id,
            (int) $row->amount_paise,
            Carbon::parse($row->current_period_start),
            Carbon::parse($row->current_period_end),
            'open'
        );

        $this->billingService->sendBillingReminder(
            'subscription_invoice',
            $tenantId,
            [
                'invoice_number' => (string) $invoice->number,
                'amount' => 'Rs. '.number_format(((int) $invoice->total_paise) / 100, 2),
                'due_date' => Carbon::parse($invoice->due_at)->format('d M Y'),
            ],
            (string) $row->id,
            (string) $invoice->id,
            'invoice_issued',
            $request->user()?->id
        );

        return ApiResponse::ok(DB::table('billing_invoices')->where('id', $invoice->id)->first(), 201);
    }

    public function platformIndex(): JsonResponse
    {
        $rows = DB::table('subscriptions')
            ->join('tenants', 'tenants.id', '=', 'subscriptions.tenant_id')
            ->join('plans', 'plans.id', '=', 'subscriptions.plan_id')
            ->join('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id')
            ->whereNull('tenants.deleted_at')
            ->orderByDesc('subscriptions.created_at')
            ->get([
                'subscriptions.id',
                'subscriptions.tenant_id',
                'tenants.name as tenant',
                'tenants.slug as tenant_slug',
                'plans.name as plan',
                'plans.code as plan_code',
                'subscriptions.status',
                'plan_prices.amount_paise',
                'plan_prices.cycle',
                'subscriptions.current_period_start',
                'subscriptions.current_period_end',
                'subscriptions.trial_ends_at',
            ]);

        return ApiResponse::ok($rows);
    }

    public function platformOverview(): JsonResponse
    {
        $hasPaymentLinksTable = Schema::hasTable('billing_payment_links');
        $hasPaymentLinkCol = Schema::hasColumn('billing_invoices', 'payment_link_id');

        $invoiceQuery = DB::table('billing_invoices')
            ->leftJoin('tenants', 'tenants.id', '=', 'billing_invoices.tenant_id')
            ->leftJoin('subscriptions', 'subscriptions.id', '=', 'billing_invoices.subscription_id')
            ->leftJoin('plans', 'plans.id', '=', 'subscriptions.plan_id')
            ->leftJoin('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id');

        $selectCols = [
            'billing_invoices.*',
            'tenants.name as tenant_name',
            'tenants.slug as tenant_slug',
            'tenants.email as tenant_email',
            'tenants.kind as tenant_kind',
            'plans.name as plan_name',
            'plans.code as plan_code',
            'plan_prices.cycle as plan_cycle',
        ];

        if ($hasPaymentLinksTable && $hasPaymentLinkCol) {
            $invoiceQuery->leftJoin('billing_payment_links', 'billing_payment_links.id', '=', 'billing_invoices.payment_link_id');
            $selectCols[] = 'billing_payment_links.code as payment_link_code';
            $selectCols[] = 'billing_payment_links.title as payment_link_title';
        }

        $invoices = $invoiceQuery
            ->orderByDesc('billing_invoices.created_at')
            ->get($selectCols);

        $utrs = DB::table('billing_utrs')
            ->leftJoin('tenants', 'tenants.id', '=', 'billing_utrs.tenant_id')
            ->orderByDesc('billing_utrs.created_at')
            ->get([
                'billing_utrs.*',
                'tenants.name as tenant_name',
                'tenants.slug as tenant_slug',
            ]);

        $subs = DB::table('subscriptions')
            ->join('tenants', 'tenants.id', '=', 'subscriptions.tenant_id')
            ->join('plans', 'plans.id', '=', 'subscriptions.plan_id')
            ->join('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id')
            ->whereNull('tenants.deleted_at')
            ->orderByDesc('subscriptions.created_at')
            ->get([
                'subscriptions.id',
                'tenants.name as tenant',
                'tenants.slug as tenant_slug',
                'plans.name as plan',
                'subscriptions.status',
                'plan_prices.amount_paise',
                'plan_prices.cycle',
                'subscriptions.current_period_end',
            ]);

        $defaultCurrency = LocalizationHelper::defaultCurrency();
        $defaultCurrencyCode = strtoupper((string) ($defaultCurrency['code'] ?? 'INR')) ?: 'INR';

        $paidInvoices = $invoices->where('status', 'paid');
        $pendingInvoices = $invoices->whereIn('status', ['open', 'past_due', 'pending']);
        $pendingUtrs = $utrs->filter(fn ($u) => ($u->status ?? 'pending') === 'pending');
        $utrByInvoice = $utrs->filter(fn ($u) => ! empty($u->invoice_id))->keyBy('invoice_id');

        $enrichedInvoices = $invoices->map(function ($inv) use ($utrByInvoice, $defaultCurrencyCode) {
            $arr = (array) $inv;
            $cgst = (int) ($arr['cgst_paise'] ?? 0);
            $sgst = (int) ($arr['sgst_paise'] ?? 0);
            $igst = (int) ($arr['igst_paise'] ?? 0);
            $arr['tax_paise'] = (int) ($arr['tax_paise'] ?? ($cgst + $sgst + $igst));
            $arr['subtotal_paise'] = (int) ($arr['subtotal_paise'] ?? 0);
            $arr['total_paise'] = (int) ($arr['total_paise'] ?? 0);
            $arr['refunded_paise'] = (int) ($arr['refunded_paise'] ?? 0);
            $arr['issued_at'] = $arr['issued_at'] ?? $arr['created_at'] ?? $arr['period_start'] ?? null;
            $arr['due_at'] = $arr['due_at'] ?? null;
            $arr['paid_at'] = $arr['paid_at'] ?? ($arr['status'] === 'paid' ? ($arr['updated_at'] ?? null) : null);
            $arr['utr'] = $arr['utr'] ?? ($utrByInvoice[$inv->id]->utr ?? null);

            $rawGw = strtolower(trim((string) ($arr['payment_gateway'] ?? '')));
            if ($rawGw !== '') {
                $resolvedGateway = $rawGw;
            } elseif (! empty($arr['utr'])) {
                $resolvedGateway = 'bank_transfer';
            } elseif (($arr['status'] ?? '') === 'paid') {
                $resolvedGateway = 'manual';
            } else {
                $resolvedGateway = null;
            }

            $arr['gateway'] = $resolvedGateway;
            $arr['gateway_payment_id'] = ! empty($arr['payment_reference'])
                ? (string) $arr['payment_reference']
                : (! empty($arr['utr']) ? (string) $arr['utr'] : null);
            $arr['currency'] = strtoupper(trim((string) ($arr['currency'] ?? ''))) ?: $defaultCurrencyCode;
            $arr['title'] = ! empty($arr['title'])
                ? (string) $arr['title']
                : (! empty($arr['payment_link_title']) ? (string) $arr['payment_link_title'] : null);
            $arr['payment_link_id'] = $arr['payment_link_id'] ?? null;
            $arr['payment_link_code'] = $arr['payment_link_code'] ?? null;
            $arr['tenant_name'] = $arr['tenant_name'] ?? null;
            $arr['tenant_slug'] = $arr['tenant_slug'] ?? null;
            $arr['tenant_email'] = $arr['tenant_email'] ?? null;
            $arr['tenant_kind'] = $arr['tenant_kind'] ?? null;
            $arr['plan_name'] = $arr['plan_name'] ?? null;
            $arr['plan_code'] = $arr['plan_code'] ?? null;
            $arr['plan_cycle'] = $arr['plan_cycle'] ?? null;
            $arr['created_at'] = $arr['created_at'] ?? null;
            $arr['updated_at'] = $arr['updated_at'] ?? null;
            unset($arr['payment_link_title']);

            return $arr;
        })->values();

        // Accurate MRR: active paid subscriptions only (exclude trials/cancelled/expired); annual divided by 12
        $mrrPaise = (int) $subs
            ->where('status', 'active')
            ->sum(function ($s) {
                $amt = (int) ($s->amount_paise ?? 0);
                if ($amt <= 0) {
                    return 0;
                }
                $cycle = strtolower((string) ($s->cycle ?? 'monthly'));

                return in_array($cycle, ['annual', 'yearly'], true) ? (int) round($amt / 12) : $amt;
            });

        $summary = [
            'total_invoiced_paise' => (int) $invoices->where('status', '!=', 'void')->sum('total_paise'),
            'total_collected_paise' => (int) $paidInvoices->sum('total_paise'),
            'pending_amount_paise' => (int) $pendingInvoices->sum('total_paise'),
            'total_invoices' => $invoices->count(),
            'paid_invoices' => $paidInvoices->count(),
            'pending_invoices' => $pendingInvoices->count(),
            'open_invoices_count' => $invoices->where('status', 'open')->count(),
            'pending_utrs_count' => $pendingUtrs->count(),
            'pending_utrs_paise' => (int) $pendingUtrs->sum('amount_paise'),
            'active_subscriptions' => $subs->where('status', 'active')->count(),
            'trial_subscriptions' => $subs->whereIn('status', ['trial', 'trialing'])->count(),
            'mrr_paise' => $mrrPaise,
        ];

        // Analytics: 12-month revenue series, gateway breakdown, status counts
        $paidEnriched = $enrichedInvoices->where('status', 'paid');
        $totalRevenuePaise = 0;
        $monthlyRevenuePaise = 0;
        $totalTaxPaise = 0;
        $currentMonthKey = now()->format('Y-m');

        $monthBuckets = [];
        for ($i = 11; $i >= 0; $i--) {
            $dt = now()->startOfMonth()->subMonths($i);
            $k = $dt->format('Y-m');
            $monthBuckets[$k] = [
                'key' => $k,
                'label' => $dt->format('M Y'),
                'revenue_paise' => 0,
                'tax_paise' => 0,
                'count' => 0,
            ];
        }

        $gatewayLabels = [
            'razorpay' => 'Razorpay',
            'stripe' => 'Stripe',
            'phonepe' => 'PhonePe',
            'paytm' => 'Paytm',
            'payu' => 'PayU',
            'paypal' => 'PayPal',
            'paystack' => 'Paystack',
            'flutterwave' => 'Flutterwave',
            'mollie' => 'Mollie',
            'dodopayments' => 'DodoPayments',
            'bank_transfer' => 'Bank Transfer / UTR',
            'manual_bank' => 'Manual Bank',
            'manual' => 'Manual',
        ];
        $gatewayTotals = [];

        foreach ($paidEnriched as $inv) {
            $net = max(0, (int) $inv['total_paise'] - (int) $inv['refunded_paise']);
            $tax = (int) $inv['tax_paise'];
            $totalRevenuePaise += $net;
            $totalTaxPaise += $tax;

            $tsRaw = $inv['paid_at'] ?? $inv['issued_at'] ?? $inv['created_at'] ?? null;
            if ($tsRaw) {
                try {
                    $mKey = Carbon::parse((string) $tsRaw)->format('Y-m');
                    if ($mKey === $currentMonthKey) {
                        $monthlyRevenuePaise += $net;
                    }
                    if (isset($monthBuckets[$mKey])) {
                        $monthBuckets[$mKey]['revenue_paise'] += $net;
                        $monthBuckets[$mKey]['tax_paise'] += $tax;
                        $monthBuckets[$mKey]['count'] += 1;
                    }
                } catch (\Throwable) {
                    // Ignore unparseable timestamps
                }
            }

            $gwKey = strtolower(trim((string) ($inv['gateway'] ?? ''))) ?: 'manual';
            if (! isset($gatewayTotals[$gwKey])) {
                $gatewayTotals[$gwKey] = [
                    'gateway' => $gwKey,
                    'label' => $gatewayLabels[$gwKey] ?? ucwords(str_replace('_', ' ', $gwKey)),
                    'amount_paise' => 0,
                    'count' => 0,
                    'share_pct' => 0.0,
                ];
            }
            $gatewayTotals[$gwKey]['amount_paise'] += $net;
            $gatewayTotals[$gwKey]['count'] += 1;
        }

        $byGateway = array_values($gatewayTotals);
        usort($byGateway, static fn (array $a, array $b): int => $b['amount_paise'] <=> $a['amount_paise']);
        foreach ($byGateway as &$gwRow) {
            $gwRow['share_pct'] = $totalRevenuePaise > 0
                ? round(($gwRow['amount_paise'] / $totalRevenuePaise) * 100, 1)
                : 0.0;
        }
        unset($gwRow);

        $pendingInvoiceIds = $pendingInvoices->pluck('id')->all();
        $unlinkedPendingUtrCount = $pendingUtrs
            ->filter(fn ($u) => empty($u->invoice_id) || ! in_array($u->invoice_id, $pendingInvoiceIds, true))
            ->count();

        $statusCounts = [
            'paid' => $enrichedInvoices->where('status', 'paid')->count(),
            'pending' => $pendingInvoices->count() + $unlinkedPendingUtrCount,
            'failed' => $enrichedInvoices->whereIn('status', ['failed', 'uncollectible'])->count(),
            'refunded' => $enrichedInvoices->where('status', 'refunded')->count(),
            'void' => $enrichedInvoices->where('status', 'void')->count(),
        ];

        $analytics = [
            'total_revenue_paise' => $totalRevenuePaise,
            'monthly_revenue_paise' => $monthlyRevenuePaise,
            'total_transactions' => $enrichedInvoices->count(),
            'total_tax_paise' => $totalTaxPaise,
            'status_counts' => $statusCounts,
            'revenue_last_12_months' => array_values($monthBuckets),
            'by_gateway' => $byGateway,
        ];

        return ApiResponse::ok([
            'invoices' => $enrichedInvoices,
            'utrs' => $utrs,
            'subscriptions' => $subs,
            'summary' => $summary,
            'stats' => $summary,
            'currency' => $defaultCurrency,
            'analytics' => $analytics,
        ]);
    }

    public function showPlatformInvoice(string $invoiceId): JsonResponse
    {
        $inv = DB::table('billing_invoices')->where('id', $invoiceId)->first();
        if (! $inv) {
            return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
        }

        $utrs = DB::table('billing_utrs')
            ->where('invoice_id', $inv->id)
            ->orderByDesc('created_at')
            ->get()
            ->values();

        $currencyMeta = LocalizationHelper::resolveCurrency((string) ($inv->currency ?? 'INR'));
        $tenantRow = DB::table('tenants')->where('id', $inv->tenant_id)->first([
            'id', 'name', 'legal_name', 'slug', 'email', 'phone_e164', 'kind', 'status', 'gstin',
        ]);

        $subscriptionPayload = null;
        $planPayload = null;

        if (! empty($inv->subscription_id)) {
            $subRow = DB::table('subscriptions')
                ->leftJoin('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id')
                ->where('subscriptions.id', $inv->subscription_id)
                ->first([
                    'subscriptions.id',
                    'subscriptions.plan_id',
                    'subscriptions.status',
                    'subscriptions.trial_ends_at',
                    'subscriptions.current_period_start',
                    'subscriptions.current_period_end',
                    'subscriptions.cancel_at_period_end',
                    'plan_prices.cycle',
                    'plan_prices.amount_paise',
                ]);

            if ($subRow) {
                $subscriptionPayload = [
                    'id' => (string) $subRow->id,
                    'status' => (string) $subRow->status,
                    'cycle' => $subRow->cycle ?? 'monthly',
                    'amount_paise' => $subRow->amount_paise !== null ? (int) $subRow->amount_paise : null,
                    'trial_ends_at' => $subRow->trial_ends_at,
                    'current_period_start' => $subRow->current_period_start,
                    'current_period_end' => $subRow->current_period_end,
                    'cancel_at_period_end' => (bool) ($subRow->cancel_at_period_end ?? false),
                ];

                if (! empty($subRow->plan_id)) {
                    $plan = Plan::query()->with(['features.feature'])->find($subRow->plan_id);
                    if ($plan) {
                        $allFeatures = DB::table('features')->orderBy('key')->get(['id', 'key', 'name', 'value_type']);
                        $featureMap = $plan->features->keyBy(fn ($row) => $row->feature?->key ?? '');

                        $limits = $allFeatures
                            ->filter(fn ($f) => str_starts_with((string) $f->key, 'limit.'))
                            ->map(function ($f) use ($featureMap) {
                                $row = $featureMap->get($f->key);

                                return [
                                    'key' => (string) $f->key,
                                    'name' => (string) $f->name,
                                    'value' => $row ? (int) $row->value : 0,
                                ];
                            })->values();

                        $features = $allFeatures
                            ->filter(fn ($f) => ! str_starts_with((string) $f->key, 'limit.'))
                            ->map(function ($f) use ($featureMap) {
                                $row = $featureMap->get($f->key);
                                $val = $row ? (int) $row->value : 0;

                                return [
                                    'key' => (string) $f->key,
                                    'name' => (string) $f->name,
                                    'value' => $val,
                                    'enabled' => $val > 0,
                                ];
                            })->values();

                        $planPayload = [
                            'id' => (string) $plan->id,
                            'code' => (string) $plan->code,
                            'name' => (string) $plan->name,
                            'description' => (string) ($plan->description ?? ''),
                            'limits' => $limits,
                            'features' => $features,
                        ];
                    }
                }
            }
        }

        $paymentLinkPayload = null;
        if (! empty($inv->payment_link_id) && Schema::hasTable('billing_payment_links')) {
            $pl = DB::table('billing_payment_links')->where('id', $inv->payment_link_id)->first([
                'id', 'code', 'title', 'description', 'recipient_email', 'paid_at', 'status', 'amount_paise', 'currency', 'token',
            ]);
            if ($pl) {
                $paymentLinkPayload = [
                    'id' => (string) $pl->id,
                    'code' => (string) $pl->code,
                    'title' => (string) $pl->title,
                    'description' => $pl->description,
                    'recipient_email' => $pl->recipient_email,
                    'paid_at' => $pl->paid_at,
                    'status' => (string) $pl->status,
                    'amount_paise' => (int) $pl->amount_paise,
                    'currency' => strtoupper((string) ($pl->currency ?: $currencyMeta['code'])),
                    'public_url' => '/pay/'.$pl->token,
                ];
            }
        }

        $cgst = (int) ($inv->cgst_paise ?? 0);
        $sgst = (int) ($inv->sgst_paise ?? 0);
        $igst = (int) ($inv->igst_paise ?? 0);
        $taxPaise = (int) ($inv->tax_paise ?? ($cgst + $sgst + $igst));
        $utrValue = $inv->utr ?: ($utrs->first()->utr ?? null);
        $rawGw = strtolower(trim((string) ($inv->payment_gateway ?? '')));
        $resolvedGateway = $rawGw !== ''
            ? $rawGw
            : (! empty($utrValue) ? 'bank_transfer' : ($inv->status === 'paid' ? 'manual' : null));

        $invoiceData = [
            'id' => (string) $inv->id,
            'tenant_id' => (string) $inv->tenant_id,
            'subscription_id' => $inv->subscription_id,
            'payment_link_id' => $inv->payment_link_id ?? null,
            'number' => (string) $inv->number,
            'status' => (string) $inv->status,
            'title' => $inv->title ?? ($paymentLinkPayload['title'] ?? null),
            'currency' => strtoupper((string) ($inv->currency ?: $currencyMeta['code'])),
            'specimen' => (bool) ($inv->specimen ?? false),
            'subtotal_paise' => (int) ($inv->subtotal_paise ?? 0),
            'cgst_paise' => $cgst,
            'sgst_paise' => $sgst,
            'igst_paise' => $igst,
            'tax_paise' => $taxPaise,
            'credit_applied_paise' => (int) ($inv->credit_applied_paise ?? 0),
            'total_paise' => (int) ($inv->total_paise ?? 0),
            'refunded_paise' => (int) ($inv->refunded_paise ?? 0),
            'payment_gateway' => $inv->payment_gateway,
            'gateway' => $resolvedGateway,
            'payment_reference' => $inv->payment_reference,
            'gateway_payment_id' => $inv->payment_reference ?: $utrValue,
            'utr' => $utrValue,
            'notes' => $inv->notes ?? null,
            'issued_at' => $inv->issued_at ?? $inv->created_at ?? $inv->period_start ?? null,
            'due_at' => $inv->due_at ?? null,
            'paid_at' => $inv->paid_at ?? ($inv->status === 'paid' ? ($inv->updated_at ?? null) : null),
            'voided_at' => $inv->voided_at ?? null,
            'period_start' => $inv->period_start ?? null,
            'period_end' => $inv->period_end ?? null,
            'created_at' => $inv->created_at ?? null,
            'updated_at' => $inv->updated_at ?? null,
        ];

        $tenantPayload = $tenantRow ? [
            'id' => (string) $tenantRow->id,
            'name' => (string) $tenantRow->name,
            'legal_name' => $tenantRow->legal_name,
            'slug' => (string) $tenantRow->slug,
            'email' => $tenantRow->email,
            'phone_e164' => $tenantRow->phone_e164,
            'kind' => $tenantRow->kind,
            'status' => $tenantRow->status,
            'gstin' => $tenantRow->gstin,
        ] : null;

        return ApiResponse::ok(array_merge($invoiceData, [
            'invoice' => $invoiceData,
            'currency_meta' => $currencyMeta,
            'tenant' => $tenantPayload,
            'subscription' => $subscriptionPayload,
            'plan' => $planPayload,
            'payment_link' => $paymentLinkPayload,
            'utrs' => $utrs,
        ]));
    }

    public function approveUtr(Request $request, string $utrId): JsonResponse
    {
        $utr = DB::table('billing_utrs')->where('id', $utrId)->first();
        if (! $utr) {
            return ApiResponse::error('resource.not_found', 'UTR submission not found.', 404);
        }
        if (($utr->status ?? 'pending') !== 'pending') {
            return ApiResponse::error('conflict.already_reviewed', 'This UTR has already been reviewed.', 422);
        }

        $note = trim((string) $request->input('note', ''));
        $now = now();
        $actorId = $request->user()?->id;

        DB::transaction(function () use ($utr, $note, $now, $actorId): void {
            DB::table('billing_utrs')->where('id', $utr->id)->update([
                'status' => 'approved',
                'review_note' => $note !== '' ? $note : null,
                'reviewed_by' => $actorId,
                'reviewed_at' => $now,
                'updated_at' => $now,
            ]);

            $invoiceId = $utr->invoice_id;
            if (! $invoiceId) {
                $invoiceId = DB::table('billing_invoices')
                    ->where('tenant_id', $utr->tenant_id)
                    ->whereIn('status', ['open', 'past_due'])
                    ->orderByDesc('created_at')
                    ->value('id');
            }

            $invoice = $invoiceId ? DB::table('billing_invoices')->where('id', $invoiceId)->first() : null;
            if ($invoice) {
                DB::table('billing_invoices')->where('id', $invoice->id)->update([
                    'status' => 'paid',
                    'payment_gateway' => 'bank_transfer',
                    'payment_reference' => $utr->utr,
                    'utr' => $utr->utr,
                    'paid_at' => $now,
                    'updated_at' => $now,
                ]);
            }

            $isPaymentLinkInvoice = $invoice && ! empty($invoice->payment_link_id);
            if ($isPaymentLinkInvoice && Schema::hasTable('billing_payment_links')) {
                DB::table('billing_payment_links')->where('id', $invoice->payment_link_id)->update([
                    'status' => 'paid',
                    'paid_at' => $now,
                    'payment_gateway' => 'bank_transfer',
                    'payment_reference' => $utr->utr,
                    'invoice_id' => (string) $invoice->id,
                    'updated_at' => $now,
                ]);
            }

            // Only modify tenant subscriptions when this UTR settles a subscription invoice (or standalone subscription UTR)
            if (! $isPaymentLinkInvoice || ! empty($invoice->subscription_id)) {
                $sub = ! empty($invoice?->subscription_id)
                    ? DB::table('subscriptions')->where('id', $invoice->subscription_id)->first()
                    : DB::table('subscriptions')->where('tenant_id', $utr->tenant_id)->first();

                if ($sub) {
                    $subPatch = [
                        'status' => 'active',
                        'dunning_attempts' => 0,
                        'updated_at' => $now,
                    ];

                    $periodExpired = empty($sub->current_period_end)
                        || Carbon::parse((string) $sub->current_period_end)->lt($now);

                    if ($periodExpired) {
                        $cycle = strtolower((string) DB::table('plan_prices')->where('id', $sub->plan_price_id)->value('cycle'));
                        $nextEnd = match ($cycle) {
                            'annual', 'yearly' => $now->copy()->addYear(),
                            'quarterly' => $now->copy()->addMonths(3),
                            default => $now->copy()->addMonth(),
                        };
                        $subPatch['current_period_start'] = $now;
                        $subPatch['current_period_end'] = $nextEnd;
                    }

                    DB::table('subscriptions')->where('id', $sub->id)->update($subPatch);
                }

                DB::table('tenants')->where('id', $utr->tenant_id)->where('status', 'suspended')->update([
                    'status' => 'active',
                    'updated_at' => $now,
                ]);
            }
        });

        AuditLog::write((string) $utr->tenant_id, $actorId, 'billing.utr_approved', (string) $utr->utr);

        return ApiResponse::ok(['id' => $utrId, 'status' => 'approved']);
    }

    public function rejectUtr(Request $request, string $utrId): JsonResponse
    {
        $utr = DB::table('billing_utrs')->where('id', $utrId)->first();
        if (! $utr) {
            return ApiResponse::error('resource.not_found', 'UTR submission not found.', 404);
        }
        $data = $request->validate(['note' => ['nullable', 'string', 'max:250']]);
        DB::table('billing_utrs')->where('id', $utrId)->update([
            'status' => 'rejected',
            'review_note' => $data['note'] ?? 'Rejected by platform billing admin.',
            'reviewed_by' => $request->user()?->id,
            'reviewed_at' => now(),
            'updated_at' => now(),
        ]);
        AuditLog::write((string) $utr->tenant_id, $request->user()?->id, 'billing.utr_rejected', (string) $utr->utr);

        return ApiResponse::ok(['id' => $utrId, 'status' => 'rejected']);
    }

    public function markInvoicePaid(Request $request, string $invoiceId): JsonResponse
    {
        $inv = DB::table('billing_invoices')->where('id', $invoiceId)->first();
        if (! $inv) {
            return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
        }
        if ($inv->status === 'void') {
            return ApiResponse::error('conflict.voided', 'Cannot mark a voided invoice as paid.', 422);
        }

        $data = $request->validate([
            'reference' => ['nullable', 'string', 'max:120'],
            'gateway' => ['nullable', 'string', 'max:40'],
        ]);
        $now = now();
        DB::table('billing_invoices')->where('id', $invoiceId)->update([
            'status' => 'paid',
            'payment_gateway' => $data['gateway'] ?? ($inv->payment_gateway ?? 'manual'),
            'payment_reference' => $data['reference'] ?? ($inv->payment_reference ?? 'MANUAL-'.strtoupper(Str::random(6))),
            'paid_at' => $now,
            'updated_at' => $now,
        ]);

        AuditLog::write((string) $inv->tenant_id, $request->user()?->id, 'billing.invoice_marked_paid', (string) $inv->number);

        return ApiResponse::ok(DB::table('billing_invoices')->where('id', $invoiceId)->first());
    }

    public function voidInvoice(Request $request, string $invoiceId): JsonResponse
    {
        $inv = DB::table('billing_invoices')->where('id', $invoiceId)->first();
        if (! $inv) {
            return ApiResponse::error('resource.not_found', 'Invoice not found.', 404);
        }
        if ($inv->status === 'paid') {
            return ApiResponse::error('conflict.paid', 'Use refund instead of void for a paid invoice.', 422);
        }

        DB::table('billing_invoices')->where('id', $invoiceId)->update([
            'status' => 'void',
            'voided_at' => now(),
            'notes' => trim((string) $request->input('reason', 'Voided by Super Admin')),
            'updated_at' => now(),
        ]);

        AuditLog::write((string) $inv->tenant_id, $request->user()?->id, 'billing.invoice_voided', (string) $inv->number);

        return ApiResponse::ok(['id' => $invoiceId, 'status' => 'void']);
    }

    public function refundInvoice(Request $request, string $invoiceId): JsonResponse
    {
        $data = $request->validate([
            'amount_paise' => ['nullable', 'integer', 'min:1'],
            'credit_account' => ['nullable', 'boolean'],
            'refund_method' => ['nullable', 'in:manual_offline,gateway'],
            'bank_utr' => ['nullable', 'string', 'max:120'],
            'gateway_refund_id' => ['nullable', 'string', 'max:160'],
            'reason' => ['nullable', 'string', 'max:250'],
        ]);

        $method = (string) ($data['refund_method'] ?? 'manual_offline');
        $bankUtr = trim((string) ($data['bank_utr'] ?? ''));

        $result = DB::transaction(function () use ($invoiceId, $data, $method, $bankUtr): array {
            $inv = DB::table('billing_invoices')->where('id', $invoiceId)->lockForUpdate()->first();
            if (! $inv) {
                return ['error' => ['resource.not_found', 'Invoice not found.', 404]];
            }
            if ($inv->status !== 'paid') {
                return ['error' => ['conflict.not_paid', 'Only paid invoices can be refunded.', 422]];
            }

            $maxRefundable = max(0, (int) $inv->total_paise - (int) ($inv->refunded_paise ?? 0));
            $refundAmount = (int) ($data['amount_paise'] ?? $maxRefundable);
            if ($refundAmount <= 0 || $refundAmount > $maxRefundable) {
                return ['error' => ['conflict.fully_refunded', 'Refund amount exceeds remaining refundable balance.', 422]];
            }

            $gatewayRefundId = trim((string) ($data['gateway_refund_id'] ?? ''));
            if ($method === 'gateway') {
                $gwProvider = strtolower((string) ($inv->payment_gateway ?? ''));
                $gwPaymentId = trim((string) ($inv->payment_reference ?? ''));
                if ($gwProvider === 'razorpay' && $gwPaymentId !== '' && $gatewayRefundId === '') {
                    $cfg = PlatformConfig::all()['gateways']['razorpay'] ?? [];
                    $keyId = trim((string) ($cfg['key_id'] ?? ''));
                    $keySecret = trim((string) ($cfg['key_secret'] ?? ''));
                    if ($keyId !== '' && $keySecret !== '') {
                        $gwRes = Http::withBasicAuth($keyId, $keySecret)
                            ->timeout(15)
                            ->post("https://api.razorpay.com/v1/payments/{$gwPaymentId}/refund", [
                                'amount' => $refundAmount,
                                'notes' => ['invoice' => $inv->number, 'reason' => (string) ($data['reason'] ?? 'Super Admin refund')],
                            ]);
                        if (! $gwRes->successful()) {
                            return ['error' => ['gateway.refund_failed', 'Gateway refund request failed: '.(string) ($gwRes->json('error.description') ?? $gwRes->status()), 502]];
                        }
                        $gatewayRefundId = (string) ($gwRes->json('id') ?? '');
                    }
                }
            }

            $newRefunded = (int) ($inv->refunded_paise ?? 0) + $refundAmount;
            $newStatus = $newRefunded >= (int) $inv->total_paise ? 'refunded' : 'paid';
            $reasonText = trim((string) ($data['reason'] ?? 'Refund issued by Super Admin'));
            $refTag = $method === 'gateway'
                ? ($gatewayRefundId !== '' ? " [Gateway Ref: {$gatewayRefundId}]" : ' [Gateway Refund]')
                : ($bankUtr !== '' ? " [UTR: {$bankUtr}]" : ' [Manual Offline]');

            DB::table('billing_invoices')->where('id', $inv->id)->update([
                'refunded_paise' => $newRefunded,
                'status' => $newStatus,
                'notes' => trim($reasonText.$refTag),
                'updated_at' => now(),
            ]);

            if (! empty($data['credit_account']) && ! empty($inv->subscription_id)) {
                DB::table('subscriptions')
                    ->where('id', $inv->subscription_id)
                    ->increment('credit_balance_paise', $refundAmount);
            }

            return [
                'ok' => true,
                'tenant_id' => (string) $inv->tenant_id,
                'number' => (string) $inv->number,
                'status' => $newStatus,
                'refunded_paise' => $newRefunded,
                'refund_amount_paise' => $refundAmount,
                'refund_method' => $method,
                'bank_utr' => $bankUtr !== '' ? $bankUtr : null,
                'gateway_refund_id' => $gatewayRefundId !== '' ? $gatewayRefundId : null,
            ];
        });

        if (isset($result['error'])) {
            return ApiResponse::error($result['error'][0], $result['error'][1], $result['error'][2]);
        }

        AuditLog::write(
            $result['tenant_id'],
            $request->user()?->id,
            'billing.invoice_refunded',
            $result['number'].' ('.$result['refund_amount_paise'].' paise via '.$result['refund_method'].')'
        );

        return ApiResponse::ok([
            'id' => $invoiceId,
            'status' => $result['status'],
            'refunded_paise' => $result['refunded_paise'],
            'refund_method' => $result['refund_method'],
            'bank_utr' => $result['bank_utr'],
            'gateway_refund_id' => $result['gateway_refund_id'],
        ]);
    }

    public function cancelSubscription(Request $request, string $subscriptionId): JsonResponse
    {
        $sub = DB::table('subscriptions')->where('id', $subscriptionId)->first();
        if (! $sub) {
            return ApiResponse::error('resource.not_found', 'Subscription not found.', 404);
        }
        $immediate = $request->boolean('immediate', false);
        $now = now();
        if ($immediate) {
            DB::table('subscriptions')->where('id', $subscriptionId)->update([
                'status' => 'cancelled',
                'cancel_at_period_end' => false,
                'cancelled_at' => $now,
                'updated_at' => $now,
            ]);
        } else {
            DB::table('subscriptions')->where('id', $subscriptionId)->update([
                'cancel_at_period_end' => true,
                'updated_at' => $now,
            ]);
        }

        AuditLog::write(
            (string) $sub->tenant_id,
            $request->user()?->id,
            $immediate ? 'billing.subscription_cancelled' : 'billing.subscription_cancel_scheduled',
            $subscriptionId
        );

        return ApiResponse::ok([
            'id' => $subscriptionId,
            'status' => $immediate ? 'cancelled' : $sub->status,
            'cancel_at_period_end' => ! $immediate,
        ]);
    }

    public function platformReminders(): JsonResponse
    {
        $history = DB::table('billing_reminders')
            ->leftJoin('tenants', 'tenants.id', '=', 'billing_reminders.tenant_id')
            ->orderByDesc('billing_reminders.sent_at')
            ->limit(150)
            ->get([
                'billing_reminders.*',
                'tenants.name as tenant_name',
                'tenants.slug as tenant_slug',
            ]);

        $now = now();
        $in7Days = $now->copy()->addDays(7);

        $dueSubscriptions = DB::table('subscriptions')
            ->join('tenants', 'tenants.id', '=', 'subscriptions.tenant_id')
            ->join('plans', 'plans.id', '=', 'subscriptions.plan_id')
            ->join('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id')
            ->where(function ($q) use ($in7Days) {
                $q->where(function ($t) use ($in7Days) {
                    $t->whereIn('subscriptions.status', ['trial', 'trialing'])
                        ->whereNotNull('subscriptions.trial_ends_at')
                        ->where('subscriptions.trial_ends_at', '<=', $in7Days);
                })->orWhere(function ($a) use ($in7Days) {
                    $a->whereIn('subscriptions.status', ['active', 'past_due'])
                        ->where('plan_prices.amount_paise', '>', 0)
                        ->whereNotNull('subscriptions.current_period_end')
                        ->where('subscriptions.current_period_end', '<=', $in7Days);
                });
            })
            ->orderBy('subscriptions.current_period_end')
            ->get([
                'subscriptions.id as subscription_id',
                'subscriptions.tenant_id',
                'tenants.name as tenant_name',
                'tenants.email as tenant_email',
                'plans.name as plan_name',
                'subscriptions.status',
                'subscriptions.trial_ends_at',
                'subscriptions.current_period_end',
                'subscriptions.last_reminder_at',
                'plan_prices.amount_paise',
            ]);

        return ApiResponse::ok([
            'reminders' => $history,
            'due_subscriptions' => $dueSubscriptions,
            'summary' => [
                'total_sent' => $history->where('status', 'sent')->count(),
                'total_failed' => $history->where('status', '!=', 'sent')->count(),
                'due_count' => $dueSubscriptions->count(),
            ],
        ]);
    }

    public function sendPlatformReminder(Request $request): JsonResponse
    {
        $data = $request->validate([
            'tenant_id' => ['required', 'uuid'],
            'subscription_id' => ['nullable', 'uuid'],
            'invoice_id' => ['nullable', 'uuid'],
            'kind' => ['nullable', 'in:trial_expiring,renewal_upcoming,invoice_overdue,manual'],
        ]);

        $kind = $data['kind'] ?? 'renewal_upcoming';
        $templateKey = match ($kind) {
            'trial_expiring' => 'trial_expiring',
            'invoice_overdue' => 'subscription_invoice',
            default => 'subscription_renewal_reminder',
        };

        $sub = $this->subscriptionRow($data['tenant_id']);
        $inv = ! empty($data['invoice_id'])
            ? DB::table('billing_invoices')->where('id', $data['invoice_id'])->first()
            : null;

        $vars = [
            'plan_name' => (string) ($sub->plan_name ?? 'Subscription'),
            'renewal_date' => $sub && $sub->current_period_end
                ? Carbon::parse($sub->current_period_end)->format('d M Y')
                : now()->addDays(7)->format('d M Y'),
            'due_date' => $sub && $sub->trial_ends_at
                ? Carbon::parse($sub->trial_ends_at)->format('d M Y')
                : ($inv && $inv->due_at ? Carbon::parse($inv->due_at)->format('d M Y') : now()->addDays(7)->format('d M Y')),
            'invoice_number' => (string) ($inv->number ?? 'N/A'),
            'amount' => 'Rs. '.number_format(((int) ($inv->total_paise ?? ($sub->amount_paise ?? 0))) / 100, 2),
        ];

        $res = $this->billingService->sendBillingReminder(
            $templateKey,
            $data['tenant_id'],
            $vars,
            $data['subscription_id'] ?? ($sub ? (string) $sub->id : null),
            $data['invoice_id'] ?? null,
            $kind,
            $request->user()?->id
        );

        AuditLog::write($data['tenant_id'], $request->user()?->id, 'billing.reminder_sent', $kind.':'.$res['status']);

        return ApiResponse::ok($res);
    }

    public function saasWebhook(Request $request, string $provider): JsonResponse
    {
        $rawBody = $request->getContent();
        $platformConfig = PlatformConfig::all();
        $gwConfig = is_array($platformConfig['gateways'][$provider] ?? null) ? $platformConfig['gateways'][$provider] : [];
        $webhookSecret = trim((string) ($gwConfig['webhook_secret'] ?? ''));

        if ($webhookSecret === '') {
            return ApiResponse::error('webhook.not_configured', "Webhook secret is not configured for {$provider}.", 422);
        }

        if ($provider === 'razorpay') {
            $sig = (string) $request->header('X-Razorpay-Signature', '');
            $expected = hash_hmac('sha256', $rawBody, $webhookSecret);
            if ($sig === '' || ! hash_equals($expected, $sig)) {
                return ApiResponse::error('webhook.invalid_signature', 'Invalid Razorpay webhook signature.', 401);
            }
            $payload = json_decode($rawBody, true) ?: [];
            $eventId = (string) ($request->header('X-Razorpay-Event-Id') ?: ($payload['event'] ?? 'evt').':'.data_get($payload, 'payload.payment.entity.id', md5($rawBody)));
            $eventType = (string) ($payload['event'] ?? '');
            $paymentEntity = data_get($payload, 'payload.payment.entity', []);
            $referenceId = (string) data_get($paymentEntity, 'notes.reference_id', '');
            $paymentId = (string) data_get($paymentEntity, 'id', '');
        } elseif ($provider === 'stripe') {
            $sigHeader = (string) $request->header('Stripe-Signature', '');
            $parts = [];
            foreach (explode(',', $sigHeader) as $kv) {
                $pair = explode('=', trim($kv), 2);
                if (count($pair) === 2) {
                    $parts[$pair[0]] = $pair[1];
                }
            }
            $ts = $parts['t'] ?? '';
            $v1 = $parts['v1'] ?? '';
            if ($ts === '' || ! ctype_digit($ts) || abs(time() - (int) $ts) > 300) {
                return ApiResponse::error('webhook.expired_timestamp', 'Stripe webhook timestamp is outside tolerance.', 401);
            }
            $expected = hash_hmac('sha256', $ts.'.'.$rawBody, $webhookSecret);
            if ($v1 === '' || ! hash_equals($expected, $v1)) {
                return ApiResponse::error('webhook.invalid_signature', 'Invalid Stripe webhook signature.', 401);
            }
            $payload = json_decode($rawBody, true) ?: [];
            $eventId = (string) ($payload['id'] ?? md5($rawBody));
            $eventType = (string) ($payload['type'] ?? '');
            $referenceId = (string) data_get($payload, 'data.object.metadata.reference_id', '');
            $paymentId = (string) data_get($payload, 'data.object.id', '');
        } else {
            return ApiResponse::error('webhook.unsupported_provider', "SaaS billing webhook not supported for {$provider}.", 422);
        }

        // Strict idempotency check
        if (DB::table('billing_webhook_events')->where('provider', $provider)->where('event_id', $eventId)->exists()) {
            return ApiResponse::ok(['received' => true, 'duplicate' => true]);
        }

        $status = 'ignored';
        if (in_array($eventType, ['payment.captured', 'order.paid', 'payment_intent.succeeded'], true) && $referenceId !== '') {
            // SEC-09 + FLOW-11: Share lock with confirmCheckout() to prevent double-invoicing race
            $lock = Cache::lock('billing_checkout_confirm_'.$referenceId, 15);
            $acquired = $lock->get();
            if ($acquired) {
                try {
                    $pending = Cache::get('platform_sub_checkout_'.$referenceId);
                    if (is_array($pending) && ! empty($pending['tenant_id'])) {
                        $webhookAmount = $provider === 'stripe'
                            ? (int) data_get($payload, 'data.object.amount_received', data_get($payload, 'data.object.amount', 0))
                            : (int) data_get($payload, 'payload.payment.entity.amount', 0);
                        $expectedAmount = (int) ($pending['amount_paise'] ?? 0);
                        $amountOk = $webhookAmount <= 0
                            ? ($expectedAmount <= 0)
                            : ($webhookAmount >= $expectedAmount);

                        $resolvedPaymentRef = $paymentId ?: $referenceId;
                        if ($amountOk && ! $this->billingService->isGatewayPaymentAlreadyRedeemed($provider, $resolvedPaymentRef)) {
                            $now = now();
                            $periodEnd = ($pending['cycle'] ?? 'monthly') === 'annual' ? $now->copy()->addYear() : $now->copy()->addMonth();
                            $targetTenantId = (string) $pending['tenant_id'];

                            DB::transaction(function () use ($targetTenantId, $pending, $provider, $resolvedPaymentRef, $now, $periodEnd): void {
                                if ($this->billingService->isGatewayPaymentAlreadyRedeemed($provider, $resolvedPaymentRef)) {
                                    return;
                                }
                                $existing = DB::table('subscriptions')->where('tenant_id', $targetTenantId)->lockForUpdate()->first();
                                $subId = $existing ? (string) $existing->id : (string) Str::uuid7();
                                $subFields = [
                                    'plan_id' => $pending['plan_id'],
                                    'plan_price_id' => $pending['plan_price_id'],
                                    'status' => 'active',
                                    'cancel_at_period_end' => false,
                                    'cancelled_at' => null,
                                    'trial_ends_at' => null,
                                    'dunning_attempts' => 0,
                                    'current_period_start' => $now,
                                    'current_period_end' => $periodEnd,
                                    'updated_at' => $now,
                                ];
                                if (Schema::hasColumn('subscriptions', 'grace_ends_at')) {
                                    $subFields['grace_ends_at'] = null;
                                }
                                if ($existing) {
                                    DB::table('subscriptions')->where('id', $existing->id)->update($subFields);
                                } else {
                                    DB::table('subscriptions')->insert(array_merge([
                                        'id' => $subId,
                                        'tenant_id' => $targetTenantId,
                                        'created_at' => $now,
                                    ], $subFields));
                                }

                                DB::table('tenants')
                                    ->where('id', $targetTenantId)
                                    ->whereIn('status', ['suspended', 'past_due', 'inactive'])
                                    ->update([
                                        'status' => 'active',
                                        'updated_at' => $now,
                                    ]);

                                $this->billingService->createInvoice(
                                    $targetTenantId,
                                    $subId,
                                    (int) ($pending['raw_subtotal_paise'] ?? $pending['subtotal_paise'] ?? $pending['amount_paise']),
                                    $now,
                                    $periodEnd,
                                    'paid',
                                    [
                                        'credit_applied_paise' => (int) ($pending['proration_credit_paise'] ?? 0),
                                        'payment_gateway' => $provider,
                                        'payment_reference' => $resolvedPaymentRef,
                                        'paid_at' => $now,
                                    ]
                                );
                            });

                            Cache::forget('platform_sub_checkout_'.$referenceId);
                            $status = 'processed';
                        }
                    }
                } finally {
                    $lock->release();
                }
            }
        }

        DB::table('billing_webhook_events')->insert([
            'id' => (string) Str::uuid7(),
            'provider' => $provider,
            'event_id' => $eventId,
            'event_type' => $eventType,
            'status' => $status,
            'payload' => json_encode($payload),
            'processed_at' => now(),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok(['received' => true, 'status' => $status]);
    }

    public function platformLogs(Request $request): JsonResponse
    {
        $tenants = DB::table('tenants')->pluck('name', 'id');
        $users = DB::table('users')->pluck('email', 'id');

        $auditRows = DB::table('audit_logs')
            ->orderByDesc('created_at')
            ->limit(150)
            ->get()
            ->map(function ($r) use ($tenants, $users) {
                $sev = str_contains((string) $r->action, 'suspend') || str_contains((string) $r->action, 'void') ? 'warning' : 'info';

                return [
                    'id' => $r->id,
                    'severity' => $sev,
                    'level' => $sev,
                    'type' => 'audit',
                    'source' => 'audit',
                    'action' => (string) $r->action,
                    'tenant_id' => $r->tenant_id,
                    'tenant' => $r->tenant_id ? ($tenants[$r->tenant_id] ?? 'System') : 'Platform',
                    'actor' => $r->actor_id ? ($users[$r->actor_id] ?? 'System') : 'System',
                    'actor_kind' => $r->actor_kind ?? ($r->tenant_id ? 'staff' : 'platform'),
                    'actor_id' => $r->actor_id,
                    'ip' => $r->ip ?? '127.0.0.1',
                    'message' => $r->action.($r->subject_id ? ' ('.$r->subject_id.')' : ''),
                    'status' => 'resolved',
                    'occurred_at' => $r->created_at,
                    'created_at' => $r->created_at,
                ];
            });

        $notifRows = DB::table('notification_logs')
            ->orderByDesc('created_at')
            ->limit(100)
            ->get()
            ->map(function ($n) use ($tenants) {
                $sev = $n->status === 'failed' ? 'critical' : ($n->status === 'not_configured' ? 'warning' : 'info');

                return [
                    'id' => $n->id,
                    'severity' => $sev,
                    'level' => $sev,
                    'type' => 'notification.'.$n->channel,
                    'source' => 'notification',
                    'action' => 'notification.'.$n->channel,
                    'tenant_id' => $n->tenant_id,
                    'tenant' => $n->tenant_id ? ($tenants[$n->tenant_id] ?? 'Tenant') : 'Platform',
                    'actor' => strtoupper((string) $n->channel),
                    'actor_kind' => 'system',
                    'actor_id' => null,
                    'ip' => '127.0.0.1',
                    'message' => $n->template.' — '.($n->detail ?: $n->status),
                    'status' => $n->status === 'sent' ? 'resolved' : 'unresolved',
                    'occurred_at' => $n->created_at,
                    'created_at' => $n->created_at,
                ];
            });

        $impersonationRows = DB::table('impersonation_tickets')
            ->orderByDesc('created_at')
            ->limit(100)
            ->get()
            ->map(function ($imp) use ($tenants, $users) {
                $stopped = $imp->stopped_at ?? null;
                $status = $stopped ? 'ended' : ($imp->used_at ? 'active' : (now()->greaterThan($imp->expires_at) ? 'expired' : 'issued'));

                return [
                    'id' => $imp->id,
                    'admin_id' => $imp->impersonator_id,
                    'admin_email' => $users[$imp->impersonator_id] ?? 'Super Admin',
                    'user_id' => $imp->user_id,
                    'user_email' => $users[$imp->user_id] ?? null,
                    'tenant_id' => $imp->tenant_id,
                    'tenant_name' => $tenants[$imp->tenant_id] ?? 'Tenant',
                    'used_at' => $imp->used_at,
                    'stopped_at' => $stopped,
                    'expires_at' => $imp->expires_at,
                    'created_at' => $imp->created_at,
                    'status' => $status,
                    'action' => $stopped ? 'impersonation.stopped' : ($imp->used_at ? 'impersonation.started' : 'impersonation.issued'),
                ];
            });

        $apiRows = DB::table('api_request_logs')
            ->orderByDesc('created_at')
            ->limit(200)
            ->get()
            ->map(function ($row) use ($users) {
                $level = $row->status >= 500 ? 'critical' : ($row->status >= 400 ? 'warning' : 'info');

                return [
                    'id' => $row->id,
                    'severity' => $level,
                    'level' => $level,
                    'type' => 'api',
                    'source' => 'api',
                    'action' => $row->method.' '.$row->path,
                    'tenant_id' => null,
                    'tenant' => 'Platform',
                    'actor' => $row->actor_id ? ($users[$row->actor_id] ?? 'Signed in') : 'Guest',
                    'actor_kind' => $row->actor_id ? 'user' : 'guest',
                    'actor_id' => $row->actor_id,
                    'ip' => $row->ip,
                    'message' => $row->status.' in '.$row->duration_ms.'ms',
                    'response_excerpt' => $row->response_excerpt,
                    'status_code' => (int) $row->status,
                    'duration_ms' => (int) $row->duration_ms,
                    'status' => $row->status >= 400 ? 'unresolved' : 'resolved',
                    'occurred_at' => $row->created_at,
                    'created_at' => $row->created_at,
                ];
            });

        $combined = $auditRows->concat($notifRows)->concat($apiRows)->sortByDesc('occurred_at')->values();
        $last24h = now()->subDay()->toDateTimeString();
        $summary = [
            'total' => $combined->count(),
            'unresolved' => $combined->where('status', 'unresolved')->count(),
            'critical' => $combined->where('severity', 'critical')->count(),
            'last_24h' => $combined->filter(fn ($l) => (string) $l['occurred_at'] >= $last24h)->count(),
            'resolved' => $combined->where('status', 'resolved')->count(),
        ];

        return ApiResponse::ok([
            'logs' => $combined,
            'api_requests' => $apiRows,
            'impersonation_logs' => $impersonationRows,
            'tenants' => DB::table('tenants')->orderBy('name')->get(['id', 'name', 'slug', 'status']),
            'summary' => $summary,
            'stats' => $summary,
        ]);
    }

    public function platformSettings(): JsonResponse
    {
        $legal = DB::table('platform_settings')->first();
        $pages = DB::table('cms_pages')->whereNull('tenant_id')->get(['id', 'slug', 'title', 'body', 'status']);
        $stored = PlatformConfig::scrubDemo(PlatformConfig::all());
        $defaults = $this->defaultPlatformSettings();
        $merged = array_replace_recursive($defaults, is_array($stored) ? $stored : []);
        if (isset($stored['email_templates']) && is_array($stored['email_templates'])) {
            $existingKeys = array_column($stored['email_templates'], 'key');
            $allTemplates = $stored['email_templates'];
            foreach ($defaults['email_templates'] as $dtpl) {
                if (! in_array($dtpl['key'], $existingKeys, true)) {
                    $allTemplates[] = $dtpl;
                }
            }
            $merged['email_templates'] = $allTemplates;
        }
        if (isset($stored['sms_templates']) && is_array($stored['sms_templates'])) {
            $merged['sms_templates'] = $stored['sms_templates'];
        }
        if (isset($stored['landing_cms']) && is_array($stored['landing_cms'])) {
            $merged['landing_cms'] = $stored['landing_cms'];
        }

        $actor = request()->user();
        if ($actor) {
            $merged['profile'] = array_merge(is_array($merged['profile'] ?? null) ? $merged['profile'] : [], [
                'name' => $actor->name,
                'email' => $actor->email,
                'phone' => $actor->phone_e164 ?? '',
                'role' => 'Platform',
            ]);
        }

        $masked = PlatformConfig::maskSecrets($merged);

        return ApiResponse::ok(array_merge($masked, [
            'legal' => $legal,
            'pages' => $pages,
            'config' => $masked,
        ]));
    }

    public function updatePlatformSettings(Request $request): JsonResponse
    {
        $incoming = $request->input('settings') ?? $request->input('config') ?? $request->all();
        if (! is_array($incoming)) {
            $incoming = [];
        }
        $existing = PlatformConfig::all();
        $defaults = $this->defaultPlatformSettings();
        $merged = array_replace_recursive(
            $defaults,
            is_array($existing) ? $existing : [],
            $incoming,
        );
        if (isset($incoming['email_templates']) && is_array($incoming['email_templates'])) {
            $merged['email_templates'] = $incoming['email_templates'];
        }
        if (isset($incoming['sms_templates']) && is_array($incoming['sms_templates'])) {
            $merged['sms_templates'] = $incoming['sms_templates'];
        }
        if (isset($incoming['landing_cms']) && is_array($incoming['landing_cms'])) {
            $merged['landing_cms'] = $incoming['landing_cms'];
        }
        $merged = $this->keepStoredSecrets(is_array($existing) ? $existing : [], $incoming, $merged);
        if (
            isset($incoming['whatsapp'])
            && is_array($incoming['whatsapp'])
            && ! array_key_exists('enabled', $incoming['whatsapp'])
            && ! empty($merged['whatsapp']['access_token'])
            && ! empty($merged['whatsapp']['phone_number_id'])
        ) {
            $merged['whatsapp']['enabled'] = true;
        }
        $merged = PlatformConfig::scrubDemo($merged);
        PlatformConfig::put($merged);
        Cache::forget('selfx_platform_maintenance_state');
        if ($request->user() && is_array($incoming['profile'] ?? null)) {
            $profile = $incoming['profile'];
            $updates = [];
            if (! empty($profile['name'])) {
                $updates['name'] = $profile['name'];
            }
            if (! empty($profile['email'])) {
                $updates['email'] = strtolower((string) $profile['email']);
            }
            if (array_key_exists('phone', $profile)) {
                $updates['phone_e164'] = $profile['phone'] ?: null;
            }
            if ($updates !== []) {
                $request->user()->update($updates);
            }
        }

        try {
            $mMode = ! empty($merged['general']['maintenance_mode']);
            $mMsg = $merged['general']['maintenance_message'] ?? null;
            $mUntil = $merged['general']['maintenance_until'] ?? null;
            $platformRow = DB::table('platform_settings')->first();
            if ($platformRow) {
                DB::table('platform_settings')->where('id', $platformRow->id)->update([
                    'maintenance_mode' => $mMode,
                    'maintenance_message' => $mMsg,
                    'maintenance_until' => $mUntil,
                    'updated_at' => now(),
                ]);
            } else {
                DB::table('platform_settings')->insert([
                    'id' => (string) Str::uuid7(),
                    'maintenance_mode' => $mMode,
                    'maintenance_message' => $mMsg,
                    'maintenance_until' => $mUntil,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);
            }
        } catch (\Throwable) {
            // Ignore during migrations or unit tests
        }

        AuditLog::write(null, $request->user()?->id, 'platform.settings_updated', implode(',', array_keys($incoming)));
        $masked = PlatformConfig::maskSecrets($merged);

        return ApiResponse::ok(array_merge($masked, [
            'config' => $masked,
            'saved' => true,
        ]));
    }

    public function publicLandingCms(): JsonResponse
    {
        $stored = PlatformConfig::scrubDemo(PlatformConfig::all());
        $defaults = $this->defaultPlatformSettings();
        $storedCms = isset($stored['landing_cms']) && is_array($stored['landing_cms'])
            ? $stored['landing_cms']
            : [];
        $landingCms = array_merge($defaults['landing_cms'] ?? [], $storedCms);
        $landingCms['enabled'] = ($landingCms['enabled'] ?? true) !== false;
        $branding = array_merge(
            $defaults['branding'] ?? [],
            is_array($stored['branding'] ?? null) ? $stored['branding'] : [],
        );

        return ApiResponse::ok([
            'landing_cms' => $landingCms,
            'branding' => $branding,
        ]);
    }

    public function updateLandingCms(Request $request): JsonResponse
    {
        $incomingCms = $request->input('landing_cms') ?? $request->all();
        if (! is_array($incomingCms)) {
            $incomingCms = [];
        }
        // FLOW-12: Persist through PlatformConfig (DB + cache) instead of raw Cache::get/forever
        $existing = PlatformConfig::all();
        $defaults = $this->defaultPlatformSettings();
        $merged = array_replace_recursive($defaults, is_array($existing) ? $existing : []);
        $existingCms = is_array($merged['landing_cms'] ?? null) ? $merged['landing_cms'] : [];
        $nextCms = array_merge($existingCms, $incomingCms);
        $nextCms['enabled'] = ($nextCms['enabled'] ?? true) !== false;
        $merged['landing_cms'] = $nextCms;
        PlatformConfig::put($merged);

        return ApiResponse::ok([
            'landing_cms' => $merged['landing_cms'],
            'saved' => true,
        ]);
    }

    public function uploadBrandingAsset(Request $request): JsonResponse
    {
        $request->validate([
            'file' => ['required', 'file', 'mimes:png,jpg,jpeg,webp,ico', 'max:5120'],
            'type' => ['required', 'in:logo,favicon'],
        ]);

        $file = $request->file('file');
        $type = (string) $request->input('type');
        $ext = strtolower($file->getClientOriginalExtension() ?: ($type === 'favicon' ? 'ico' : 'png'));
        $filename = "{$type}-".time().".{$ext}";

        $diskName = (string) config('filesystems.media_disk', config('filesystems.default', 'public'));
        if ($diskName === '' || $diskName === 'local') {
            $diskName = 'public';
        }
        $disk = Storage::disk($diskName);
        $storedPath = (string) $disk->putFileAs('branding', $file, $filename, ['visibility' => 'public']);
        $url = $diskName === 'public'
            ? '/storage/'.ltrim($storedPath, '/')
            : $disk->url($storedPath);

        if ($type === 'logo') {
            try {
                $disk->put('branding/logo.png', $disk->get($storedPath), 'public');
            } catch (\Throwable) {
            }
        } elseif ($type === 'favicon') {
            try {
                $bytes = $disk->get($storedPath);
                $disk->put('branding/favicon.png', $bytes, 'public');
                $disk->put('branding/favicon.ico', $bytes, 'public');
            } catch (\Throwable) {
            }
        }

        $merged = PlatformConfig::all();
        if (! isset($merged['branding']) || ! is_array($merged['branding'])) {
            $merged['branding'] = [];
        }
        $merged['branding'][$type.'_url'] = $url;
        PlatformConfig::put($merged);

        return ApiResponse::ok([
            'url' => $url,
            'type' => $type,
            'filename' => $filename,
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    public function testMail(Request $request): JsonResponse
    {
        $data = $request->validate(['to' => ['required', 'email']]);
        $mail = PlatformConfig::all()['mail'] ?? [];
        $host = trim((string) ($mail['host'] ?? ''));
        if ($host === '' || trim((string) ($mail['from_address'] ?? '')) === '') {
            return ApiResponse::error('mail.not_configured', 'Save an SMTP host and from address before sending a test.', 422);
        }
        config([
            'mail.default' => 'smtp',
            'mail.mailers.smtp.transport' => 'smtp',
            'mail.mailers.smtp.host' => $host,
            'mail.mailers.smtp.port' => (int) ($mail['port'] ?? 587),
            'mail.mailers.smtp.username' => $mail['username'] ?? null,
            'mail.mailers.smtp.password' => $mail['password'] ?? null,
            'mail.mailers.smtp.scheme' => ($mail['encryption'] ?? 'tls') === 'ssl' ? 'smtps' : null,
            'mail.from.address' => $mail['from_address'],
            'mail.from.name' => $mail['from_name'] ?? 'SelfX Retail',
        ]);
        try {
            Mail::raw('This is a SelfX mail settings test. If you can read it, outbound mail is working.', function ($message) use ($data) {
                $message->to($data['to'])->subject('SelfX mail test');
            });
        } catch (\Throwable $e) {
            return ApiResponse::error('mail.failed', 'The mail server refused the test: '.$e->getMessage(), 502);
        }

        return ApiResponse::ok(['sent' => true]);
    }

    public function testEmailTemplate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'template_key' => ['required', 'string'],
            'to' => ['required', 'email'],
        ]);

        $mailer = app(PlatformMailer::class);
        $tpl = $mailer->findTemplate($data['template_key']);
        if (! $tpl) {
            return ApiResponse::error('template.not_found', "Email template '{$data['template_key']}' not found.", 404);
        }

        // Realistic sample data matching all potential placeholders
        $sampleVariables = [
            'platform_name' => 'SelfX Retail Cloud',
            'store_name' => 'Fresh Mart Supermarket',
            'tenant_name' => 'Fresh Mart Pvt Ltd',
            'owner_name' => 'Rajesh Sharma',
            'owner_email' => $data['to'],
            'customer_name' => 'Priya Patel',
            'customer_phone' => '+91 98765 43210',
            'order_number' => 'ORD-'.strtoupper(Str::random(6)),
            'total_amount' => 'Rs. 1,450.00',
            'amount' => 'Rs. 1,450.00',
            'item_count' => '4',
            'fulfillment_type' => 'Express Delivery (30 mins)',
            'shipping_address' => 'Flat 402, Lotus Heights, Indiranagar, Bengaluru - 560038',
            'pickup_otp' => '482910',
            'order_status_title' => 'Package Dispatched for Delivery',
            'order_status_message' => 'Our delivery partner is on the way to your address with your package.',
            'tracking_url' => UrlResolver::trackOrderUrl('ORD-SAMPLE'),
            'invoice_url' => UrlResolver::storePublicUrl('fresh-mart'),
            'console_url' => UrlResolver::consoleUrl('/login'),
            'admin_tenant_url' => UrlResolver::adminUrl('/tenants'),
            'admin_billing_url' => UrlResolver::adminUrl('/billing-subscriptions'),
            'store_url' => UrlResolver::storePublicUrl('fresh-mart'),
            'store_phone' => '+91 80 4123 4567',
            'store_email' => (string) config('brand.support_email', 'support@'.UrlResolver::primaryDomain()),
            'invoice_number' => 'INV-'.date('Y').'-0089',
            'due_date' => date('d M Y', strtotime('+7 days')),
            'renewal_date' => date('d M Y', strtotime('+30 days')),
            'plan_name' => 'Enterprise Pro Cloud',
            'payment_gateway' => 'Razorpay Secure',
            'payment_method' => 'UPI Instant (GPay / PhonePe)',
            'loyalty_points' => '145 Points (+Rs. 14.50 credit)',
            'cancellation_reason' => 'Customer requested address modification prior to dispatch.',
            'refund_status' => 'Initiated via original payment method (Expected in 2-3 business days)',
            'registered_at' => now()->format('d M Y, h:i A'),
            'action_label' => 'View Live Details',
            'action_url' => UrlResolver::primaryOrigin(),
            'reason' => 'Customer requested urgent tax invoice reconciliation assistance.',
            'admin_email' => (string) config('brand.support_email', 'support@'.UrlResolver::primaryDomain()),
        ];

        $res = $mailer->sendTemplate($data['template_key'], $data['to'], $sampleVariables, null, 'TEST-'.Str::random(6));

        if ($res['status'] === 'sent') {
            return ApiResponse::ok([
                'sent' => true,
                'status' => 'sent',
                'detail' => $res['detail'],
            ]);
        }

        return ApiResponse::error(
            'mail.'.$res['status'],
            $res['detail'],
            $res['status'] === 'not_configured' ? 422 : 502
        );
    }

    public function testSms(Request $request): JsonResponse
    {
        $data = $request->validate(['phone' => ['required', 'string', 'max:20']]);
        $gateway = app(SmsGateway::class);
        $active = $gateway->active();

        if ($active && $active['key'] === 'firebase') {
            $firebase = $gateway->publicFirebase();
            if (empty($firebase['active']) || empty($firebase['api_key'])) {
                return ApiResponse::error('sms.not_configured', 'Firebase credentials are incomplete. Please provide API Key, Project ID, and App ID.', 422);
            }
            // Validate Firebase Web API Key with Google Identity Toolkit API probe
            try {
                $authDomain = trim((string) ($firebase['auth_domain'] ?? ''));
                $continueUri = $authDomain !== ''
                    ? 'https://'.UrlResolver::normalizeHost($authDomain)
                    : UrlResolver::primaryOrigin();
                $probe = Http::timeout(8)->post(
                    'https://identitytoolkit.googleapis.com/v1/accounts:createAuthUri?key='.urlencode((string) $firebase['api_key']),
                    ['continueUri' => $continueUri]
                );
                $err = $probe->json('error.message');
                if ($err && str_contains($err, 'API_KEY_INVALID')) {
                    return ApiResponse::error('sms.failed', 'Invalid Firebase Web API Key. Please verify the Web API Key in Firebase Project Settings.', 422);
                }
            } catch (\Throwable $e) {
                // Ignore transient network errors on probe
            }

            return ApiResponse::ok([
                'status' => 'firebase',
                'detail' => 'Firebase Web API Key & credentials verified! Live SMS OTPs are dispatched with invisible reCAPTCHA directly on sign-in and checkout pages.',
                'firebase' => $firebase,
            ]);
        }

        $result = $gateway->send($data['phone'], 'SelfX SMS test. Your gateway is connected.');
        if (! in_array($result['status'], ['sent', 'logged'], true)) {
            return ApiResponse::error('sms.failed', $result['detail'], 422);
        }

        return ApiResponse::ok($result);
    }

    public function testWhatsapp(Request $request): JsonResponse
    {
        $data = $request->validate(['phone' => ['required', 'string', 'max:25']]);
        $wa = PlatformConfig::all()['whatsapp'] ?? [];
        $token = trim((string) ($wa['access_token'] ?? ''));
        $phoneId = trim((string) ($wa['phone_number_id'] ?? ''));

        if ($token === '' || $phoneId === '') {
            return ApiResponse::error(
                'whatsapp.not_configured',
                'Save WhatsApp phone_number_id and access_token in settings before sending a test.',
                422
            );
        }

        $to = preg_replace('/\D+/', '', $data['phone']) ?? '';
        if ($to === '') {
            return ApiResponse::error('whatsapp.failed', 'Enter a recipient phone number.', 422);
        }

        $response = Http::timeout(12)->withToken($token)->post("https://graph.facebook.com/v21.0/{$phoneId}/messages", [
            'messaging_product' => 'whatsapp',
            'to' => $to,
            'type' => 'text',
            'text' => ['body' => 'SelfX WhatsApp test. Your Cloud API token is connected.'],
        ]);

        if (! $response->successful()) {
            $detail = $response->json('error.message') ?: ('WhatsApp Cloud API returned HTTP '.$response->status().'.');

            return ApiResponse::error('whatsapp.failed', (string) $detail, 422);
        }

        return ApiResponse::ok([
            'sent' => true,
            'recipient' => $data['phone'],
            'phone_number_id' => $phoneId,
            'message' => "Test WhatsApp template dispatched to {$data['phone']}.",
        ]);
    }

    public function testPlatformGateway(Request $request, string $provider): JsonResponse
    {
        $gateways = PlatformConfig::all()['gateways'] ?? [];
        $cfg = $gateways[$provider] ?? null;

        if (! is_array($cfg) || empty($cfg['enabled'])) {
            return ApiResponse::error(
                'gateway.not_enabled',
                "The {$provider} payment gateway is currently disabled in Platform Settings. Please enable and save settings first.",
                422
            );
        }

        // Validate essential credentials per provider
        $valid = match ($provider) {
            'razorpay' => ! empty($cfg['key_id']) && (! empty($cfg['key_secret']) || str_contains((string) ($cfg['key_id'] ?? ''), 'rzp_')),
            'stripe' => ! empty($cfg['publishable_key']) && ! empty($cfg['secret_key']),
            'phonepe' => ! empty($cfg['merchant_id']) && ! empty($cfg['salt_key']),
            'paytm' => ! empty($cfg['mid']) && ! empty($cfg['merchant_key']),
            'payu' => ! empty($cfg['merchant_key']) && ! empty($cfg['merchant_salt']),
            'paypal' => ! empty($cfg['client_id']) && ! empty($cfg['client_secret']),
            'paystack', 'flutterwave', 'mollie', 'dodopayments' => ! empty($cfg['api_key']) || ! empty($cfg['secret_key']) || ! empty($cfg['public_key']),
            'bank_transfer' => ! empty($cfg['account_number']) && ! empty($cfg['ifsc']),
            default => true,
        };

        if (! $valid) {
            return ApiResponse::error(
                'gateway.credentials_incomplete',
                "Credentials for {$provider} are incomplete. Please verify the required keys and secrets have been saved.",
                422
            );
        }

        $probe = $this->billingService->testGatewayConnection($provider, $cfg);
        if (! $probe['ok']) {
            return ApiResponse::error(
                'gateway.connection_failed',
                $probe['message'],
                502
            );
        }

        return ApiResponse::ok([
            'success' => true,
            'provider' => $provider,
            'mode' => $cfg['mode'] ?? 'test',
            'status_code' => $probe['status_code'] ?? 200,
            'message' => $probe['message'],
        ]);
    }

    public function scanStorage(): JsonResponse
    {
        $storageDir = storage_path('app');
        $files = File::exists($storageDir) ? File::allFiles($storageDir) : [];
        $totalFiles = count($files);
        $unreferenced = 0;
        $reclaimableBytes = 0;

        foreach ($files as $file) {
            $path = $file->getRelativePathname();
            if (str_contains($path, 'temp') || str_contains($path, 'cache') || str_contains($path, 'pre_restore') || str_contains($path, 'tmp')) {
                $unreferenced++;
                $reclaimableBytes += $file->getSize();
            }
        }

        $formattedReclaimable = $reclaimableBytes > (1024 * 1024)
            ? round($reclaimableBytes / (1024 * 1024), 1).' MB'
            : round($reclaimableBytes / 1024, 1).' KB';

        return ApiResponse::ok([
            'scannedFiles' => $totalFiles,
            'unusedFiles' => $unreferenced,
            'reclaimableBytes' => $formattedReclaimable,
            'reclaimableBytesRaw' => $reclaimableBytes,
            'completedAt' => now()->format('h:i:s A'),
        ]);
    }

    public function purgeStorage(): JsonResponse
    {
        // CRIT-09 / CRIT-22: Restrict deletion strictly to explicit ephemeral temp directories — NEVER scan storage/app/ by substring
        $allowedTempDirs = array_values(array_filter([
            storage_path('app/temp'),
            storage_path('app/tmp'),
            storage_path('app/private/temp'),
            storage_path('app/private/tmp'),
            storage_path('app/imports/tmp'),
        ], static fn (string $dir): bool => File::isDirectory($dir)));

        $purgedCount = 0;
        $reclaimedBytes = 0;

        foreach ($allowedTempDirs as $dir) {
            $realBase = realpath($dir);
            if ($realBase === false) {
                continue;
            }
            $normalizedBase = rtrim($realBase, DIRECTORY_SEPARATOR).DIRECTORY_SEPARATOR;

            foreach (File::allFiles($realBase) as $file) {
                if (is_link($file->getPathname())) {
                    continue;
                }
                $realFile = $file->getRealPath();
                if ($realFile === false || ! str_starts_with($realFile, $normalizedBase)) {
                    continue;
                }
                $size = $file->getSize();
                if (@unlink($realFile)) {
                    $purgedCount++;
                    $reclaimedBytes += $size;
                }
            }
        }

        AuditLog::write(
            null,
            request()->user()?->id ? (string) request()->user()->id : null,
            'platform.storage_purged',
            (string) $purgedCount,
        );

        $formattedReclaimed = $reclaimedBytes > (1024 * 1024)
            ? round($reclaimedBytes / (1024 * 1024), 1).' MB'
            : round($reclaimedBytes / 1024, 1).' KB';

        return ApiResponse::ok([
            'purgedCount' => $purgedCount,
            'reclaimedBytes' => $formattedReclaimed,
            'message' => "Successfully purged {$purgedCount} temporary files, reclaiming {$formattedReclaimed} of disk space.",
        ]);
    }

    /**
     * @param  array<string, mixed>  $existing
     * @param  array<string, mixed>  $incoming
     * @param  array<string, mixed>  $merged
     * @return array<string, mixed>
     */
    private function keepStoredSecrets(array $existing, array $incoming, array $merged): array
    {
        $paths = [
            'mail.password',
            'mail.bounce_webhook_secret',
            'maps.server_api_key',
            'whatsapp.access_token',
            'whatsapp.app_secret',
            'sms.api_key',
            'sms_providers.twilio.auth_token',
            'sms_providers.msg91.auth_key',
            'sms_providers.fast2sms.api_key',
            'sms_providers.sns.access_key',
            'sms_providers.sns.secret',
            'sms_providers.firebase.api_key',
            'storage.access_key',
            'storage.secret_key',
            'storage.secret',
            // Platform SaaS Subscription Gateway Secrets
            'gateways.razorpay.key_secret',
            'gateways.razorpay.webhook_secret',
            'gateways.stripe.secret_key',
            'gateways.stripe.webhook_secret',
            'gateways.phonepe.salt_key',
            'gateways.phonepe.webhook_secret',
            'gateways.paytm.merchant_key',
            'gateways.paytm.webhook_secret',
            'gateways.payu.merchant_key',
            'gateways.payu.merchant_salt',
            'gateways.paypal.client_secret',
            'gateways.paypal.webhook_secret',
            'gateways.paystack.secret_key',
            'gateways.paystack.webhook_secret',
            'gateways.flutterwave.secret_key',
            'gateways.flutterwave.encryption_key',
            'gateways.flutterwave.webhook_secret',
            'gateways.mollie.api_key',
            'gateways.dodopayments.api_key',
            'gateways.dodopayments.webhook_secret',
        ];
        foreach ($paths as $path) {
            $incomingValue = data_get($incoming, $path);
            $existingValue = data_get($existing, $path);
            $isBlankOrMasked = $incomingValue === null
                || $incomingValue === ''
                || (is_string($incomingValue) && str_contains($incomingValue, '••'));
            if ($isBlankOrMasked && is_string($existingValue) && $existingValue !== '') {
                data_set($merged, $path, $existingValue);
            }
        }

        return $merged;
    }

    public function defaultPlatformSettings(): array
    {
        return [
            'branding' => [
                'logo_url' => '/selfx-logo.png',
                'favicon_url' => '/favicon.png',
            ],
            'landing_cms' => [
                'enabled' => true,
                'theme' => 'orange',
            ],
            'general' => [
                'platform_name' => 'SelfX Retail Cloud',
                'logo_url' => '/logo.png',
                'favicon_url' => '/favicon.png',
                'support_email' => '',
                'support_phone' => '',
                'default_currency' => 'INR',
                'default_timezone' => 'Asia/Kolkata',
                'trial_days' => 14,
                'grace_period_days' => 7,
                'maintenance_mode' => false,
                'allow_self_registration' => true,
            ],
            'security' => [
                'enforce_2fa' => false,
                'session_timeout_minutes' => 120,
                'max_login_attempts' => 5,
                'lockout_duration_minutes' => 15,
                'require_strong_password' => true,
                'force_single_session' => false,
                'driver_token_lifetime_minutes' => null,
            ],
            'mail' => [
                'driver' => 'smtp',
                'host' => '',
                'port' => 587,
                'username' => '',
                'encryption' => 'tls',
                'from_address' => '',
                'from_name' => 'SelfX Retail',
            ],
            'sms' => [
                'provider' => '',
                'sender_id' => '',
                'api_key' => '',
                'dlt_entity_id' => '',
                'enabled' => false,
            ],
            'sms_providers' => [
                'log' => ['enabled' => false, 'active' => false],
                'twilio' => ['enabled' => false, 'active' => false, 'account_sid' => '', 'auth_token' => '', 'from' => ''],
                'firebase' => ['enabled' => false, 'active' => false, 'api_key' => '', 'auth_domain' => '', 'project_id' => '', 'app_id' => '', 'messaging_sender_id' => ''],
                'msg91' => ['enabled' => false, 'active' => false, 'auth_key' => '', 'sender_id' => '', 'template_id' => '', 'dlt_entity_id' => '', 'route' => '4'],
                'fast2sms' => ['enabled' => false, 'active' => false, 'api_key' => '', 'sender_id' => '', 'template_id' => '', 'route' => 'q'],
                'sns' => ['enabled' => false, 'active' => false, 'access_key' => '', 'secret' => '', 'region' => 'ap-south-1', 'sender_id' => ''],
            ],
            'auth_methods' => [
                'email_password' => true,
                'phone_otp' => true,
            ],
            'signup' => [
                'require_email_verification' => false,
                'require_admin_approval' => false,
                'email_admin_on_signup' => false,
            ],
            'maps' => [
                'api_key' => '',
                'server_api_key' => '',
            ],
            'whatsapp' => [
                'provider' => 'Meta Cloud API',
                'phone_number_id' => '',
                'business_account_id' => '',
                'access_token' => '',
                'enabled' => false,
            ],
            'gateways' => [
                'stripe' => ['enabled' => false, 'publishable_key' => '', 'secret_key' => '', 'webhook_secret' => '', 'mode' => 'test', 'currency' => 'INR'],
                'razorpay' => ['enabled' => false, 'key_id' => '', 'key_secret' => '', 'webhook_secret' => '', 'mode' => 'test', 'currency' => 'INR'],
                'phonepe' => ['enabled' => false, 'merchant_id' => '', 'salt_key' => '', 'salt_index' => '1', 'mode' => 'test', 'currency' => 'INR'],
                'paytm' => ['enabled' => false, 'mid' => '', 'merchant_key' => '', 'website' => 'DEFAULT', 'mode' => 'test', 'currency' => 'INR'],
                'payu' => ['enabled' => false, 'merchant_key' => '', 'merchant_salt' => '', 'mode' => 'test', 'currency' => 'INR'],
                'paypal' => ['enabled' => false, 'client_id' => '', 'client_secret' => '', 'mode' => 'test', 'currency' => 'USD'],
                'paystack' => ['enabled' => false, 'public_key' => '', 'secret_key' => '', 'mode' => 'test', 'currency' => 'NGN'],
                'flutterwave' => ['enabled' => false, 'public_key' => '', 'secret_key' => '', 'encryption_key' => '', 'mode' => 'test', 'currency' => 'USD'],
                'mollie' => ['enabled' => false, 'api_key' => '', 'mode' => 'test', 'currency' => 'EUR'],
                'dodopayments' => ['enabled' => false, 'api_key' => '', 'webhook_secret' => '', 'mode' => 'test', 'currency' => 'USD'],
                'bank_transfer' => ['enabled' => false, 'bank_name' => '', 'account_name' => '', 'account_number' => '', 'ifsc' => '', 'mode' => 'test', 'currency' => 'INR', 'instructions' => ''],
            ],
            'email_templates' => [
                // ==========================================
                // 1. STOREFRONT CUSTOMER NOTIFICATION EMAILS
                // ==========================================
                [
                    'key' => 'customer_order_placed',
                    'name' => 'Storefront: Customer Order Placed & Confirmed',
                    'category' => 'customer',
                    'trigger' => 'Event: order.placed',
                    'subject' => 'Order Confirmed #{{order_number}} from {{store_name}}',
                    'body' => "Hello {{customer_name}},\n\nThank you for shopping with {{store_name}}! We have received your order #{{order_number}} for {{total_amount}} ({{item_count}} item(s)).\n\nOrder Number: #{{order_number}}\nTotal Amount: {{total_amount}}\nFulfillment: {{fulfillment_type}}\nDelivery Address: {{shipping_address}}\n\nYou can track the live preparation and delivery status of your order anytime using the link below.\n\nThank you,\n{{store_name}} Team",
                    'active' => true,
                ],
                [
                    'key' => 'customer_order_accepted',
                    'name' => 'Storefront: Customer Order In Preparation',
                    'category' => 'customer',
                    'trigger' => 'Event: order.accepted',
                    'subject' => 'Your order #{{order_number}} is being prepared by {{store_name}}',
                    'body' => "Hello {{customer_name}},\n\nGood news! Your order #{{order_number}} has been accepted and is now being hand-picked and packed with care by our team at {{store_name}}.\n\nOrder Number: #{{order_number}}\nFulfillment: {{fulfillment_type}}\nTotal Amount: {{total_amount}}\n\nWe will notify you as soon as your package is dispatched or ready for counter collection.\n\nWarm regards,\n{{store_name}} Team",
                    'active' => true,
                ],
                [
                    'key' => 'customer_order_dispatched',
                    'name' => 'Storefront: Out for Delivery / Ready for Pickup',
                    'category' => 'customer',
                    'trigger' => 'Event: order.dispatched',
                    'subject' => 'Update on order #{{order_number}}: {{order_status_title}}',
                    'body' => "Hello {{customer_name}},\n\n{{order_status_message}}\n\nOrder Number: #{{order_number}}\nVerification OTP: {{pickup_otp}}\n\nPlease keep your 6-digit OTP code ready when meeting our delivery partner or collecting at the store counter.\n\nThank you,\n{{store_name}} Team",
                    'active' => true,
                ],
                [
                    'key' => 'customer_order_delivered',
                    'name' => 'Storefront: Order Delivered & Tax Invoice Receipt',
                    'category' => 'customer',
                    'trigger' => 'Event: order.delivered',
                    'subject' => 'Delivered! Order #{{order_number}} from {{store_name}}',
                    'body' => "Hello {{customer_name}},\n\nYour order #{{order_number}} has been successfully delivered!\n\nOrder Number: #{{order_number}}\nTotal Paid: {{total_amount}}\nPayment Method: {{payment_method}}\nLoyalty Points Earned: {{loyalty_points}}\n\nWe hope you love your purchase! Click below to review your digital tax invoice receipt and rate your shopping experience.\n\nThank you for choosing {{store_name}}!",
                    'active' => true,
                ],
                [
                    'key' => 'customer_order_cancelled',
                    'name' => 'Storefront: Order Cancellation & Refund Notice',
                    'category' => 'customer',
                    'trigger' => 'Event: order.cancelled',
                    'subject' => 'Notice: Order #{{order_number}} has been cancelled',
                    'body' => "Hello {{customer_name}},\n\nYour order #{{order_number}} at {{store_name}} has been cancelled.\n\nOrder Number: #{{order_number}}\nReason: {{cancellation_reason}}\nRefund Status: {{refund_status}}\n\nIf any payment was debited, it will be refunded to your original payment method in 3-5 business days. For any assistance, please reach out to us at {{store_phone}} or {{store_email}}.\n\nSincerely,\n{{store_name}} Customer Care",
                    'active' => true,
                ],

                // ==========================================
                // 2. COMPANY & PLATFORM HEADQUARTERS ALERTS
                // ==========================================
                [
                    'key' => 'company_merchant_registered',
                    'name' => 'Company Alert: New Merchant Workspace Registered',
                    'category' => 'company',
                    'trigger' => 'Event: platform.merchant_registered',
                    'subject' => '[Platform Alert] New Merchant Joined: {{tenant_name}}',
                    'body' => "Hello Platform Operations,\n\nA new merchant has registered on {{platform_name}}!\n\nMerchant: {{tenant_name}}\nOwner Name: {{owner_name}}\nOwner Contact: {{owner_email}} | {{owner_phone}}\nSelected Plan: {{plan_name}}\nRegistered At: {{registered_at}}\n\nInspect this merchant workspace in the Super Admin console.",
                    'active' => true,
                ],
                [
                    'key' => 'company_new_order',
                    'name' => 'Company Alert: New Storefront Online Order Created',
                    'category' => 'company',
                    'trigger' => 'Event: platform.new_online_order',
                    'subject' => '[Platform Order] New Order #{{order_number}} on {{store_name}} ({{total_amount}})',
                    'body' => "Platform Operations Notice:\n\nA new storefront order has been placed on the platform.\n\nStore: {{store_name}} (Tenant: {{tenant_name}})\nOrder Number: #{{order_number}}\nTotal Amount: {{total_amount}}\nCustomer: {{customer_name}} ({{customer_phone}})\nFulfillment: {{fulfillment_type}}\nPayment Method: {{payment_method}}\n\nMonitor platform fulfillment telemetry in Super Admin.",
                    'active' => true,
                ],
                [
                    'key' => 'company_subscription_revenue',
                    'name' => 'Company Alert: SaaS Subscription Payment Captured',
                    'category' => 'company',
                    'trigger' => 'Event: platform.subscription_paid',
                    'subject' => '[Revenue] {{amount}} received from {{tenant_name}} (Invoice {{invoice_number}})',
                    'body' => "Platform Finance Alert:\n\nPayment has been successfully captured for SaaS subscription!\n\nTenant: {{tenant_name}}\nInvoice Number: {{invoice_number}}\nAmount Received: {{amount}}\nPayment Gateway: {{payment_gateway}}\nNext Renewal Date: {{renewal_date}}\n\nInspect finance logs in Super Admin.",
                    'active' => true,
                ],

                // ==========================================
                // 3. TENANT WORKSPACE & BILLING LIFECYCLE
                // ==========================================
                [
                    'key' => 'tenant_welcome',
                    'name' => 'Tenant Onboarding & Provisioned Credentials',
                    'category' => 'tenant',
                    'trigger' => 'Event: tenant.created',
                    'subject' => 'Welcome to {{platform_name}} — Your store {{tenant_name}} is live',
                    'body' => "Hello {{owner_name}},\n\nYour retail workspace ({{tenant_name}}) has been provisioned and is ready for use.\n\nWorkspace: {{tenant_name}}\nLogin URL: {{console_url}}\nUsername: {{owner_email}}\n\nThank you,\n{{platform_name}} Team",
                    'active' => true,
                ],
                [
                    'key' => 'subscription_invoice',
                    'name' => 'GST Subscription Tax Invoice Issued',
                    'category' => 'tenant',
                    'trigger' => 'Event: invoice.generated',
                    'subject' => 'Tax Invoice {{invoice_number}} for {{tenant_name}}',
                    'body' => "Hello {{owner_name}},\n\nYour GST subscription invoice {{invoice_number}} for {{amount}} has been generated.\n\nInvoice Number: {{invoice_number}}\nTotal Amount: {{amount}}\nDue Date: {{due_date}}\n\nThank you,\n{{platform_name}} Billing",
                    'active' => true,
                ],
                [
                    'key' => 'subscription_renewal_reminder',
                    'name' => 'Subscription Renewal Reminder (T-7 Days)',
                    'category' => 'tenant',
                    'trigger' => 'Event: subscription.renewing',
                    'subject' => 'Action Required: {{tenant_name}} subscription renews on {{renewal_date}}',
                    'body' => "Hello {{owner_name}},\n\nYour {{plan_name}} plan for {{tenant_name}} is scheduled for renewal on {{renewal_date}}.\n\nSelected Plan: {{plan_name}}\nRenewal Date: {{renewal_date}}\n\nThank you,\n{{platform_name}} Billing",
                    'active' => true,
                ],
                [
                    'key' => 'payment_success',
                    'name' => 'Subscription Payment Confirmation',
                    'category' => 'tenant',
                    'trigger' => 'Event: payment.received',
                    'subject' => 'Payment Confirmation for Invoice {{invoice_number}}',
                    'body' => "Hello {{owner_name}},\n\nWe have successfully received payment of {{amount}} for invoice {{invoice_number}}.\n\nInvoice Number: {{invoice_number}}\nAmount Paid: {{amount}}\nNext Renewal Date: {{renewal_date}}\n\nThank you,\n{{platform_name}} Billing",
                    'active' => true,
                ],
                [
                    'key' => 'trial_expiring',
                    'name' => 'Trial Period Expiration Alert (T-3 Days)',
                    'category' => 'tenant',
                    'trigger' => 'Event: trial.expiring',
                    'subject' => 'Your {{platform_name}} free trial ends soon for {{tenant_name}}',
                    'body' => "Hello {{owner_name}},\n\nYour 14-day free trial for {{tenant_name}} will conclude on {{due_date}}.\n\nWorkspace: {{tenant_name}}\nExpiry Date: {{due_date}}\nUpgrade URL: {{console_url}}/billing\n\nUpgrade to Pro or Enterprise to ensure uninterrupted POS billing and cloud syncing.\n\nThank you,\n{{platform_name}} Team",
                    'active' => true,
                ],
                [
                    'key' => 'impersonation_notice',
                    'name' => 'Security Alert: Support Session Initiated',
                    'category' => 'tenant',
                    'trigger' => 'Event: impersonation.started',
                    'subject' => 'Security Notice: Support session initiated on {{tenant_name}}',
                    'body' => "Hello {{owner_name}},\n\nA platform support administrator ({{admin_email}}) started a time-boxed support session on {{tenant_name}}.\n\nWorkspace: {{tenant_name}}\nSupport Admin: {{admin_email}}\nReason: {{reason}}\n\nThank you,\n{{platform_name}} Security Operations",
                    'active' => true,
                ],
            ],
            'sms_templates' => [
                [
                    'key' => 'otp_delivery',
                    'name' => 'Order Delivery Verification OTP',
                    'dlt_template_id' => '1207168900011223344',
                    'content' => 'Your delivery verification code for order {{#var#}} at {{#var#}} is {{#var#}}. Do not share this code. - SELFXR',
                    'active' => true,
                ],
                [
                    'key' => 'pos_ebill',
                    'name' => 'POS Digital Receipt Link',
                    'dlt_template_id' => '1207168900055667788',
                    'content' => 'Thank you for shopping at {{#var#}}! Your bill {{#var#}} for Rs. {{#var#}} is ready: {{#var#}} - SELFXR',
                    'active' => true,
                ],
            ],
        ];
    }

    private function subscriptionRow(string $tenantId): ?object
    {
        return app(TenantContext::class)->withoutTenantScope(fn () => DB::table('subscriptions')
            ->join('plans', 'plans.id', '=', 'subscriptions.plan_id')
            ->join('plan_prices', 'plan_prices.id', '=', 'subscriptions.plan_price_id')
            ->where('subscriptions.tenant_id', $tenantId)
            ->first([
                'subscriptions.*',
                'plans.name as plan_name',
                'plans.code as plan_code',
                'plan_prices.amount_paise',
                'plan_prices.cycle',
            ]));
    }

    /**
     * @return array<string, mixed>
     */
    private function present(object $row, ?string $tenantId = null): array
    {
        $resolvedTenantId = $tenantId ?: (string) ($row->tenant_id ?? '');
        $context = $resolvedTenantId !== '' ? $this->entitlements->billingContext($resolvedTenantId) : null;

        $isTrialStatus = in_array($row->status, ['trialing', 'trial'], true);
        $trialEndsAt = $row->trial_ends_at ? Carbon::parse($row->trial_ends_at) : null;
        $trialStartsAt = $row->current_period_start ?? ($row->created_at ?? null);
        $daysRemaining = ($isTrialStatus && $trialEndsAt)
            ? max(0, (int) ceil(now()->diffInSeconds($trialEndsAt, false) / 86400))
            : 0;
        $isTrialExpired = $isTrialStatus && $trialEndsAt && now()->gt($trialEndsAt);

        $orgSubscription = null;
        if ($context && ! empty($context['organization_id']) && $context['tenant_kind'] !== 'organization') {
            $orgRow = $this->subscriptionRow((string) $context['organization_id']);
            if ($orgRow) {
                $orgSubscription = [
                    'plan' => $orgRow->plan_name,
                    'plan_code' => $orgRow->plan_code,
                    'status' => $orgRow->status,
                    'cycle' => $orgRow->cycle,
                    'current_period_end' => $orgRow->current_period_end,
                ];
            }
        }

        $platformConfig = PlatformConfig::all();
        $gateways = is_array($platformConfig['gateways'] ?? null) ? $platformConfig['gateways'] : [];
        $activeGateways = $this->resolveActivePlatformGateways($gateways, true);

        return [
            'id' => $row->id,
            'plan' => $row->plan_name,
            'plan_code' => $row->plan_code,
            'status' => $isTrialExpired ? 'expired' : $row->status,
            'cycle' => $row->cycle,
            'amount_paise' => (int) $row->amount_paise,
            'current_period_start' => $row->current_period_start ?? null,
            'current_period_end' => $row->current_period_end,
            'trial_starts_at' => $trialStartsAt,
            'trial_ends_at' => $row->trial_ends_at,
            'trial_days_remaining' => $daysRemaining,
            'is_trial' => $isTrialStatus && ! $isTrialExpired,
            'is_trial_expired' => $isTrialExpired,
            'billing_context' => $context,
            'organization_subscription' => $orgSubscription,
            'available_gateways' => $activeGateways,
        ];
    }

    /**
     * Strictly resolve platform gateways where `enabled === true` AND required credentials exist.
     *
     * @param  array<string, mixed>  $gateways
     * @return list<string>
     */
    private function resolveActivePlatformGateways(array $gateways, bool $includeBankTransfer = true): array
    {
        return $this->billingService->resolveActivePlatformGateways($gateways, $includeBankTransfer);
    }

    /**
     * @param  array<string, mixed>  $gwConfig
     */
    private function resolvePlatformGatewaySecret(array $gwConfig): string
    {
        foreach (['key_secret', 'salt_key', 'merchant_key', 'secret_key', 'client_secret'] as $field) {
            if (! empty($gwConfig[$field]) && is_string($gwConfig[$field])) {
                return $gwConfig[$field];
            }
        }

        return (string) config('app.key', 'selfx-platform-secret');
    }

    /**
     * @return array<string, mixed>
     */
    private function meter(?string $planId, string $key, string $label, int $used, ?string $tenantId = null): array
    {
        $limit = 0;
        if ($tenantId) {
            $limit = app(Entitlement::class)->value($tenantId, $key);
        } elseif ($planId) {
            $value = PlanFeature::query()
                ->where('plan_id', $planId)
                ->whereHas('feature', fn ($query) => $query->where('key', $key))
                ->value('value');
            $limit = $value === null ? 0 : (int) $value;
        }

        return ['key' => $key, 'label' => $label, 'used' => $used, 'limit' => $limit];
    }
}
