<?php

namespace App\Modules\Billing\Http\Controllers;

use App\Modules\Billing\Services\SaasBillingService;
use App\Modules\Notifications\PlatformMailer;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BrandConfig;
use App\Support\LocalizationHelper;
use App\Support\PlatformConfig;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;

class PaymentLinkController
{
    public function __construct(
        private SaasBillingService $billingService,
        private PlatformMailer $mailer,
        private BrandConfig $brandConfig,
    ) {}

    public function index(Request $request): JsonResponse
    {
        $this->expireStaleLinks();

        $search = trim((string) $request->query('search', ''));
        $status = trim((string) $request->query('status', ''));
        $tenantId = trim((string) $request->query('tenant_id', ''));

        $statsQuery = DB::table('billing_payment_links');
        if ($tenantId !== '') {
            $statsQuery->where('tenant_id', $tenantId);
        }
        $allForStats = $statsQuery->get(['status', 'amount_paise']);

        $stats = [
            'active_count' => $allForStats->where('status', 'active')->count(),
            'outstanding_paise' => (int) $allForStats->where('status', 'active')->sum('amount_paise'),
            'paid_count' => $allForStats->where('status', 'paid')->count(),
            'collected_paise' => (int) $allForStats->where('status', 'paid')->sum('amount_paise'),
            'total_count' => $allForStats->count(),
        ];

        $query = DB::table('billing_payment_links as pl')
            ->leftJoin('tenants as t', 't.id', '=', 'pl.tenant_id')
            ->leftJoin('billing_invoices as inv', 'inv.id', '=', 'pl.invoice_id')
            ->orderByDesc('pl.created_at')
            ->select([
                'pl.*',
                't.name as tenant_name',
                't.slug as tenant_slug',
                't.email as tenant_email',
                't.phone_e164 as tenant_phone',
                'inv.number as invoice_number',
                'inv.status as invoice_status',
            ]);

        if ($tenantId !== '') {
            $query->where('pl.tenant_id', $tenantId);
        }
        if ($status !== '' && $status !== 'all') {
            $query->where('pl.status', $status);
        }
        if ($search !== '') {
            $like = '%'.mb_strtolower($search, 'UTF-8').'%';
            $query->where(function ($q) use ($like): void {
                $q->whereRaw('LOWER(pl.title) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(pl.code) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(pl.recipient_email, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(t.name, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(t.slug, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(t.email, \'\')) LIKE ?', [$like]);
            });
        }

        $links = $query->get()->map(fn (object $row): array => $this->presentLink($row))->values();

        return ApiResponse::ok([
            'links' => $links,
            'stats' => $stats,
            'currency' => LocalizationHelper::defaultCurrency(),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'tenant_id' => ['required', 'uuid', 'exists:tenants,id'],
            'title' => ['required', 'string', 'max:180'],
            'description' => ['nullable', 'string', 'max:1000'],
            'amount_paise' => ['required', 'integer', 'min:100'],
            'expires_at' => ['nullable', 'date'],
            'send_email' => ['nullable', 'boolean'],
            'recipient_email' => ['nullable', 'email', 'max:190'],
        ]);

        $tenant = DB::table('tenants')->where('id', $data['tenant_id'])->first();
        if (! $tenant) {
            return ApiResponse::error('resource.not_found', 'Tenant not found.', 404);
        }

        $defaultCurrency = LocalizationHelper::defaultCurrency();
        $currencyCode = strtoupper((string) ($defaultCurrency['code'] ?? 'INR')) ?: 'INR';

        $token = $this->generateUniqueToken();
        $code = $this->nextLinkCode();
        $now = now();
        $expiresAt = ! empty($data['expires_at']) ? Carbon::parse((string) $data['expires_at']) : null;
        $recipientEmail = trim((string) ($data['recipient_email'] ?? '')) ?: (trim((string) ($tenant->email ?? '')) ?: null);
        $id = (string) Str::uuid7();

        DB::table('billing_payment_links')->insert([
            'id' => $id,
            'token' => $token,
            'code' => $code,
            'tenant_id' => (string) $tenant->id,
            'title' => trim((string) $data['title']),
            'description' => isset($data['description']) && trim((string) $data['description']) !== ''
                ? trim((string) $data['description'])
                : null,
            'amount_paise' => (int) $data['amount_paise'],
            'currency' => $currencyCode,
            'status' => 'active',
            'expires_at' => $expiresAt,
            'recipient_email' => $recipientEmail,
            'email_sent_at' => null,
            'email_send_count' => 0,
            'paid_at' => null,
            'payment_gateway' => null,
            'payment_reference' => null,
            'invoice_id' => null,
            'created_by' => $request->user()?->id,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $emailSent = false;
        $emailError = null;

        if ($request->boolean('send_email', false)) {
            $linkObj = DB::table('billing_payment_links')->where('id', $id)->first();
            $dispatch = $this->dispatchPaymentLinkEmail($linkObj, $tenant, $recipientEmail, $request);
            $emailSent = $dispatch['sent'];
            $emailError = $dispatch['error'];
        }

        AuditLog::write(
            (string) $tenant->id,
            $request->user()?->id,
            'billing.payment_link_created',
            $code,
            [
                'payment_link_id' => $id,
                'amount_paise' => (int) $data['amount_paise'],
                'currency' => $currencyCode,
                'email_sent' => $emailSent,
            ]
        );

        $enriched = $this->findEnrichedLink($id);

        return ApiResponse::ok(array_merge($enriched ?? [], [
            'email_sent' => $emailSent,
            'email_error' => $emailError,
        ]), 201);
    }

    public function show(string $paymentLink): JsonResponse
    {
        $this->expireStaleLinks($paymentLink);

        $enriched = $this->findEnrichedLink($paymentLink);
        if (! $enriched) {
            return ApiResponse::error('resource.not_found', 'Payment link not found.', 404);
        }

        return ApiResponse::ok($enriched);
    }

    public function sendEmail(Request $request, string $paymentLink): JsonResponse
    {
        $this->expireStaleLinks($paymentLink);

        $link = DB::table('billing_payment_links')->where('id', $paymentLink)->first();
        if (! $link) {
            return ApiResponse::error('resource.not_found', 'Payment link not found.', 404);
        }
        if ($link->status !== 'active') {
            return ApiResponse::error(
                'payment_link.not_active',
                "Cannot send email for a payment link with status '{$link->status}'.",
                422
            );
        }

        $data = $request->validate([
            'recipient_email' => ['nullable', 'email', 'max:190'],
        ]);

        $tenant = DB::table('tenants')->where('id', $link->tenant_id)->first();
        $targetEmail = trim((string) ($data['recipient_email'] ?? ''))
            ?: trim((string) ($link->recipient_email ?? ''))
            ?: trim((string) ($tenant->email ?? ''));

        if ($targetEmail === '') {
            return ApiResponse::error('validation.failed', 'No recipient email address is available for this payment link.', 422);
        }

        if (! empty($data['recipient_email']) && $targetEmail !== $link->recipient_email) {
            DB::table('billing_payment_links')->where('id', $link->id)->update([
                'recipient_email' => $targetEmail,
                'updated_at' => now(),
            ]);
            $link = DB::table('billing_payment_links')->where('id', $link->id)->first();
        }

        $dispatch = $this->dispatchPaymentLinkEmail($link, $tenant, $targetEmail, $request);
        if (! $dispatch['sent']) {
            return ApiResponse::error(
                'mail.'.($dispatch['status'] ?? 'failed'),
                $dispatch['error'] ?? 'Failed to dispatch payment link email.',
                ($dispatch['status'] ?? '') === 'not_configured' ? 422 : 502
            );
        }

        AuditLog::write(
            (string) $link->tenant_id,
            $request->user()?->id,
            'billing.payment_link_email_sent',
            (string) $link->code,
            ['recipient_email' => $targetEmail]
        );

        $enriched = $this->findEnrichedLink($paymentLink);

        return ApiResponse::ok(array_merge($enriched ?? [], [
            'email_sent' => true,
            'email_error' => null,
        ]));
    }

    public function cancel(Request $request, string $paymentLink): JsonResponse
    {
        $this->expireStaleLinks($paymentLink);

        $link = DB::table('billing_payment_links')->where('id', $paymentLink)->first();
        if (! $link) {
            return ApiResponse::error('resource.not_found', 'Payment link not found.', 404);
        }
        if ($link->status === 'paid') {
            return ApiResponse::error('conflict.already_paid', 'Cannot cancel a payment link that has already been paid.', 422);
        }
        if ($link->status === 'cancelled') {
            return ApiResponse::ok($this->findEnrichedLink($paymentLink));
        }

        DB::table('billing_payment_links')->where('id', $paymentLink)->update([
            'status' => 'cancelled',
            'updated_at' => now(),
        ]);

        AuditLog::write(
            (string) $link->tenant_id,
            $request->user()?->id,
            'billing.payment_link_cancelled',
            (string) $link->code
        );

        return ApiResponse::ok($this->findEnrichedLink($paymentLink));
    }

    public function markPaid(Request $request, string $paymentLink): JsonResponse
    {
        $data = $request->validate([
            'gateway' => ['nullable', 'string', 'max:40'],
            'reference' => ['nullable', 'string', 'max:140'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $gateway = trim((string) ($data['gateway'] ?? '')) ?: 'manual_bank';
        $reference = trim((string) ($data['reference'] ?? '')) ?: ('MANUAL-'.strtoupper(Str::random(8)));
        $notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;
        $actorId = $request->user()?->id;

        $result = DB::transaction(function () use ($paymentLink, $gateway, $reference, $notes, $actorId): array {
            $link = DB::table('billing_payment_links')->where('id', $paymentLink)->lockForUpdate()->first();
            if (! $link) {
                return ['error' => ['resource.not_found', 'Payment link not found.', 404]];
            }
            if ($link->status === 'paid') {
                return ['error' => ['conflict.already_paid', 'This payment link has already been marked as paid.', 422]];
            }
            if ($link->status === 'cancelled') {
                return ['error' => ['conflict.cancelled', 'Cannot mark a cancelled payment link as paid.', 422]];
            }

            $now = now();
            $invoice = $this->billingService->createPaymentLinkInvoice($link, 'paid', [
                'payment_gateway' => $gateway,
                'payment_reference' => $reference,
                'utr' => $gateway === 'bank_transfer' ? $reference : null,
                'paid_at' => $now,
                'notes' => $notes,
            ]);

            DB::table('billing_payment_links')->where('id', $link->id)->update([
                'status' => 'paid',
                'paid_at' => $now,
                'payment_gateway' => $gateway,
                'payment_reference' => $reference,
                'invoice_id' => (string) $invoice->id,
                'updated_at' => $now,
            ]);

            // If any pending UTR was linked to this invoice, mark it approved cleanly
            DB::table('billing_utrs')
                ->where('invoice_id', $invoice->id)
                ->where('status', 'pending')
                ->update([
                    'status' => 'approved',
                    'review_note' => $notes ?: 'Marked paid via payment link settlement.',
                    'reviewed_by' => $actorId,
                    'reviewed_at' => $now,
                    'updated_at' => $now,
                ]);

            return [
                'ok' => true,
                'link' => DB::table('billing_payment_links')->where('id', $link->id)->first(),
                'invoice' => DB::table('billing_invoices')->where('id', $invoice->id)->first(),
            ];
        });

        if (isset($result['error'])) {
            return ApiResponse::error($result['error'][0], $result['error'][1], $result['error'][2]);
        }

        $linkObj = $result['link'];
        $invoiceObj = $result['invoice'];
        $tenant = DB::table('tenants')->where('id', $linkObj->tenant_id)->first();

        $this->dispatchPaymentReceiptEmail($linkObj, $invoiceObj, $tenant, $request);

        AuditLog::write(
            (string) $linkObj->tenant_id,
            $actorId,
            'billing.payment_link_marked_paid',
            (string) $linkObj->code,
            [
                'invoice_id' => (string) $invoiceObj->id,
                'invoice_number' => (string) $invoiceObj->number,
                'gateway' => $gateway,
                'reference' => $reference,
            ]
        );

        $enriched = $this->findEnrichedLink((string) $linkObj->id);

        return ApiResponse::ok(array_merge($enriched ?? [], [
            'link' => $enriched,
            'invoice' => $invoiceObj,
        ]));
    }

    public function publicShow(Request $request, string $token): JsonResponse
    {
        $link = DB::table('billing_payment_links')->where('token', $token)->first();
        if (! $link) {
            return ApiResponse::error('resource.not_found', 'Payment link not found.', 404);
        }

        if ($link->status === 'active' && ! empty($link->expires_at) && Carbon::parse((string) $link->expires_at)->isPast()) {
            DB::table('billing_payment_links')->where('id', $link->id)->update([
                'status' => 'expired',
                'updated_at' => now(),
            ]);
            $link = DB::table('billing_payment_links')->where('id', $link->id)->first();
        }

        $tenant = DB::table('tenants')->where('id', $link->tenant_id)->first([
            'id', 'name', 'legal_name', 'slug', 'email',
        ]);
        $invoice = ! empty($link->invoice_id)
            ? DB::table('billing_invoices')->where('id', $link->invoice_id)->first([
                'id', 'number', 'status', 'total_paise', 'currency', 'paid_at', 'payment_gateway', 'payment_reference',
            ])
            : null;
        $pendingUtr = $invoice
            ? DB::table('billing_utrs')
                ->where('invoice_id', $invoice->id)
                ->where('status', 'pending')
                ->orderByDesc('created_at')
                ->first(['id', 'utr', 'status', 'amount_paise', 'created_at'])
            : null;

        $currencyMeta = LocalizationHelper::resolveCurrency((string) ($link->currency ?? 'INR'));
        $gatewaysCfg = is_array(PlatformConfig::all()['gateways'] ?? null) ? PlatformConfig::all()['gateways'] : [];
        $publicGateways = $this->billingService->resolvePublicPlatformGateways($gatewaysCfg);
        $availableGateways = array_values(array_map(
            static fn (array $g): string => (string) $g['provider'],
            $publicGateways
        ));
        $bankTransfer = collect($publicGateways)->firstWhere('provider', 'bank_transfer');

        return ApiResponse::ok([
            'link' => [
                'id' => (string) $link->id,
                'token' => (string) $link->token,
                'code' => (string) $link->code,
                'title' => (string) $link->title,
                'description' => $link->description,
                'amount_paise' => (int) $link->amount_paise,
                'currency' => strtoupper((string) ($link->currency ?: $currencyMeta['code'])),
                'formatted_amount' => LocalizationHelper::formatAmount((int) $link->amount_paise, $currencyMeta),
                'status' => (string) $link->status,
                'expires_at' => $link->expires_at,
                'paid_at' => $link->paid_at,
                'payment_gateway' => $link->payment_gateway,
                'payment_reference' => $link->payment_reference,
                'invoice_id' => $link->invoice_id,
                'invoice_number' => $invoice?->number ?? null,
                'created_at' => $link->created_at,
            ],
            'currency' => $currencyMeta,
            'formatted_amount' => LocalizationHelper::formatAmount((int) $link->amount_paise, $currencyMeta),
            'tenant' => $tenant ? [
                'name' => (string) $tenant->name,
                'legal_name' => $tenant->legal_name,
                'slug' => (string) $tenant->slug,
                'email' => $tenant->email,
            ] : null,
            'branding' => $this->brandConfig->resolve($request),
            'invoice' => $invoice,
            'pending_utr' => $pendingUtr,
            'gateways' => $publicGateways,
            'available_gateways' => $availableGateways,
            'bank_transfer' => $bankTransfer ?: null,
        ]);
    }

    public function publicInitiate(Request $request, string $token): JsonResponse
    {
        $link = DB::table('billing_payment_links')->where('token', $token)->first();
        if (! $link) {
            return ApiResponse::error('resource.not_found', 'Payment link not found.', 404);
        }

        if ($link->status === 'active' && ! empty($link->expires_at) && Carbon::parse((string) $link->expires_at)->isPast()) {
            DB::table('billing_payment_links')->where('id', $link->id)->update([
                'status' => 'expired',
                'updated_at' => now(),
            ]);
            $link->status = 'expired';
        }

        if ($link->status !== 'active') {
            return ApiResponse::error(
                'payment_link.not_active',
                "This payment link is {$link->status} and can no longer be paid.",
                422
            );
        }

        $data = $request->validate([
            'gateway' => ['required', 'string', 'max:40'],
        ]);

        $chosenGateway = strtolower(trim((string) $data['gateway']));
        $gatewaysCfg = is_array(PlatformConfig::all()['gateways'] ?? null) ? PlatformConfig::all()['gateways'] : [];
        $activeOnlineGateways = $this->billingService->resolveActivePlatformGateways($gatewaysCfg, false);

        if (! in_array($chosenGateway, $activeOnlineGateways, true)) {
            return ApiResponse::error(
                'gateway.not_configured',
                "Payment gateway '{$chosenGateway}' is not enabled or configured on this platform.",
                422
            );
        }

        $gwConfig = is_array($gatewaysCfg[$chosenGateway] ?? null) ? $gatewaysCfg[$chosenGateway] : [];
        $referenceId = 'PLK-'.strtoupper(Str::random(10));
        $amountPaise = (int) $link->amount_paise;
        $currency = strtoupper((string) ($link->currency ?: LocalizationHelper::defaultCurrency()['code']));
        $gatewayOrderId = null;
        $clientSecret = null;

        if ($chosenGateway === 'razorpay') {
            try {
                $resp = Http::timeout(10)
                    ->withBasicAuth((string) $gwConfig['key_id'], (string) $gwConfig['key_secret'])
                    ->post('https://api.razorpay.com/v1/orders', [
                        'amount' => $amountPaise,
                        'currency' => $currency,
                        'receipt' => $referenceId,
                        'notes' => [
                            'payment_link_id' => (string) $link->id,
                            'payment_link_code' => (string) $link->code,
                            'tenant_id' => (string) $link->tenant_id,
                            'reference_id' => $referenceId,
                        ],
                    ]);
                if (! $resp->successful() || ! $resp->json('id')) {
                    return ApiResponse::error(
                        'gateway.order_failed',
                        'Could not create Razorpay order: '.($resp->json('error.description') ?? 'HTTP '.$resp->status()),
                        502
                    );
                }
                $gatewayOrderId = (string) $resp->json('id');
            } catch (\Throwable $e) {
                return ApiResponse::error('gateway.unreachable', 'Could not reach Razorpay API: '.$e->getMessage(), 502);
            }
        } elseif ($chosenGateway === 'stripe') {
            try {
                $resp = Http::timeout(10)
                    ->asForm()
                    ->withToken((string) $gwConfig['secret_key'])
                    ->post('https://api.stripe.com/v1/payment_intents', [
                        'amount' => $amountPaise,
                        'currency' => strtolower($currency),
                        'metadata[payment_link_id]' => (string) $link->id,
                        'metadata[payment_link_code]' => (string) $link->code,
                        'metadata[tenant_id]' => (string) $link->tenant_id,
                        'metadata[reference_id]' => $referenceId,
                    ]);
                if (! $resp->successful() || ! $resp->json('id')) {
                    return ApiResponse::error(
                        'gateway.order_failed',
                        'Could not create Stripe PaymentIntent: '.($resp->json('error.message') ?? 'HTTP '.$resp->status()),
                        502
                    );
                }
                $gatewayOrderId = (string) $resp->json('id');
                $clientSecret = (string) $resp->json('client_secret', '');
            } catch (\Throwable $e) {
                return ApiResponse::error('gateway.unreachable', 'Could not reach Stripe API: '.$e->getMessage(), 502);
            }
        }

        Cache::put('platform_paylink_'.$referenceId, [
            'reference_id' => $referenceId,
            'payment_link_id' => (string) $link->id,
            'token' => (string) $link->token,
            'tenant_id' => (string) $link->tenant_id,
            'amount_paise' => $amountPaise,
            'currency' => $currency,
            'gateway' => $chosenGateway,
            'gateway_order_id' => $gatewayOrderId,
            'created_at' => now()->timestamp,
        ], 3600);

        return ApiResponse::ok([
            'reference_id' => $referenceId,
            'gateway' => $chosenGateway,
            'gateway_order_id' => $gatewayOrderId,
            'client_secret' => $clientSecret,
            'key_id' => $gwConfig['key_id'] ?? ($gwConfig['publishable_key'] ?? ($gwConfig['merchant_id'] ?? ($gwConfig['mid'] ?? null))),
            'publishable_key' => $gwConfig['publishable_key'] ?? null,
            'mode' => (string) ($gwConfig['mode'] ?? 'test'),
            'amount_paise' => $amountPaise,
            'currency' => $currency,
            'payment_link_code' => (string) $link->code,
            'title' => (string) $link->title,
        ]);
    }

    public function publicConfirm(Request $request, string $token): JsonResponse
    {
        $link = DB::table('billing_payment_links')->where('token', $token)->first();
        if (! $link) {
            return ApiResponse::error('resource.not_found', 'Payment link not found.', 404);
        }

        $data = $request->validate([
            'reference_id' => ['required', 'string', 'max:80'],
            'payment_id' => ['required', 'string', 'min:4', 'max:140'],
            'signature' => ['nullable', 'string', 'max:256'],
        ]);

        $lock = Cache::lock('paylink_confirm_'.$data['reference_id'], 15);
        if (! $lock->get()) {
            return ApiResponse::error('conflict.in_progress', 'Payment confirmation is already being processed.', 409);
        }

        try {
            $pending = Cache::get('platform_paylink_'.$data['reference_id']);
            if (
                ! is_array($pending)
                || ($pending['payment_link_id'] ?? null) !== (string) $link->id
                || ($pending['token'] ?? null) !== $token
            ) {
                return ApiResponse::error('validation.failed', 'Invalid or expired payment checkout session.', 422);
            }

            $gatewaysCfg = is_array(PlatformConfig::all()['gateways'] ?? null) ? PlatformConfig::all()['gateways'] : [];
            $gatewayName = (string) ($pending['gateway'] ?? '');
            $gwConfig = is_array($gatewaysCfg[$gatewayName] ?? null) ? $gatewaysCfg[$gatewayName] : [];

            // SEC-09: Verify Stripe PaymentIntent ID strictly matches server-created gateway_order_id and exact amount
            if ($gatewayName === 'stripe') {
                $expectedOrderId = trim((string) ($pending['gateway_order_id'] ?? ''));
                if ($expectedOrderId === '' || ! hash_equals($expectedOrderId, trim((string) $data['payment_id']))) {
                    return ApiResponse::error(
                        'payment.verification_failed',
                        'Stripe PaymentIntent ID does not match this payment link session.',
                        422
                    );
                }
            }

            $verification = $this->billingService->verifyGatewayPayment(
                $gatewayName,
                $gwConfig,
                $pending,
                $data['payment_id'],
                (string) ($data['signature'] ?? '')
            );
            if (! $verification['ok']) {
                return ApiResponse::error(
                    'payment.verification_failed',
                    $verification['error'] ?? 'Server-side payment verification failed.',
                    422
                );
            }

            $tx = DB::transaction(function () use ($link, $gatewayName, $data, $pending): array {
                $locked = DB::table('billing_payment_links')->where('id', $link->id)->lockForUpdate()->first();
                if (! $locked) {
                    return ['error' => ['resource.not_found', 'Payment link not found.', 404]];
                }
                if ($locked->status === 'paid' && ! empty($locked->invoice_id)) {
                    return [
                        'ok' => true,
                        'already_paid' => true,
                        'link' => $locked,
                        'invoice' => DB::table('billing_invoices')->where('id', $locked->invoice_id)->first(),
                    ];
                }
                if ($locked->status === 'cancelled') {
                    return ['error' => ['conflict.cancelled', 'This payment link was cancelled.', 422]];
                }
                if ((int) ($pending['amount_paise'] ?? 0) !== (int) $locked->amount_paise) {
                    return ['error' => ['payment.amount_mismatch', 'Payment amount does not match payment link total.', 422]];
                }

                // SEC-09: Enforce single-use unique settlement inside locked transaction
                $replayedLink = DB::table('billing_payment_links')
                    ->where('payment_gateway', $gatewayName)
                    ->where('payment_reference', (string) $data['payment_id'])
                    ->where('status', 'paid')
                    ->where('id', '!=', $locked->id)
                    ->exists();
                $replayedInvoice = DB::table('billing_invoices')
                    ->where('payment_gateway', $gatewayName)
                    ->where('payment_reference', (string) $data['payment_id'])
                    ->where('status', 'paid')
                    ->exists();
                if ($replayedLink || $replayedInvoice) {
                    return ['error' => ['payment.duplicate_reference', 'This payment reference has already been redeemed.', 409]];
                }

                $now = now();
                $invoice = $this->billingService->createPaymentLinkInvoice($locked, 'paid', [
                    'payment_gateway' => $gatewayName,
                    'payment_reference' => $data['payment_id'],
                    'paid_at' => $now,
                ]);

                DB::table('billing_payment_links')->where('id', $locked->id)->update([
                    'status' => 'paid',
                    'paid_at' => $now,
                    'payment_gateway' => $gatewayName,
                    'payment_reference' => $data['payment_id'],
                    'invoice_id' => (string) $invoice->id,
                    'updated_at' => $now,
                ]);

                return [
                    'ok' => true,
                    'already_paid' => false,
                    'link' => DB::table('billing_payment_links')->where('id', $locked->id)->first(),
                    'invoice' => DB::table('billing_invoices')->where('id', $invoice->id)->first(),
                ];
            });

            if (isset($tx['error'])) {
                return ApiResponse::error($tx['error'][0], $tx['error'][1], $tx['error'][2]);
            }

            Cache::forget('platform_paylink_'.$data['reference_id']);

            $linkObj = $tx['link'];
            $invoiceObj = $tx['invoice'];

            if (empty($tx['already_paid'])) {
                $tenant = DB::table('tenants')->where('id', $linkObj->tenant_id)->first();
                $this->dispatchPaymentReceiptEmail($linkObj, $invoiceObj, $tenant, $request);

                AuditLog::write(
                    (string) $linkObj->tenant_id,
                    null,
                    'billing.payment_link_paid',
                    (string) $linkObj->code,
                    [
                        'gateway' => $gatewayName,
                        'payment_id' => $data['payment_id'],
                        'invoice_id' => (string) $invoiceObj->id,
                    ]
                );
            }

            return ApiResponse::ok([
                'link' => $this->findEnrichedLink((string) $linkObj->id),
                'invoice' => $invoiceObj,
            ]);
        } finally {
            $lock->release();
        }
    }

    public function publicSubmitUtr(Request $request, string $token): JsonResponse
    {
        $link = DB::table('billing_payment_links')->where('token', $token)->first();
        if (! $link) {
            return ApiResponse::error('resource.not_found', 'Payment link not found.', 404);
        }

        if ($link->status === 'active' && ! empty($link->expires_at) && Carbon::parse((string) $link->expires_at)->isPast()) {
            DB::table('billing_payment_links')->where('id', $link->id)->update([
                'status' => 'expired',
                'updated_at' => now(),
            ]);
            $link->status = 'expired';
        }

        if ($link->status !== 'active') {
            return ApiResponse::error(
                'payment_link.not_active',
                "This payment link is {$link->status} and cannot accept bank transfers.",
                422
            );
        }

        $gatewaysCfg = is_array(PlatformConfig::all()['gateways'] ?? null) ? PlatformConfig::all()['gateways'] : [];
        $activeWithBank = $this->billingService->resolveActivePlatformGateways($gatewaysCfg, true);
        if (! in_array('bank_transfer', $activeWithBank, true)) {
            return ApiResponse::error('gateway.not_enabled', 'Bank transfer is not currently enabled on this platform.', 422);
        }

        $data = $request->validate([
            'utr' => ['required', 'string', 'min:4', 'max:60'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $utr = trim((string) $data['utr']);
        $notes = isset($data['notes']) && trim((string) $data['notes']) !== '' ? trim((string) $data['notes']) : null;

        if (DB::table('billing_utrs')->where('utr', $utr)->exists()) {
            return ApiResponse::error('conflict.duplicate', 'That UTR / bank reference has already been submitted.', 422);
        }

        $tx = DB::transaction(function () use ($link, $utr, $notes): array {
            $locked = DB::table('billing_payment_links')->where('id', $link->id)->lockForUpdate()->first();
            if (! $locked || $locked->status !== 'active') {
                return ['error' => ['payment_link.not_active', 'Payment link is no longer active.', 422]];
            }

            $now = now();
            $invoice = $this->billingService->createPaymentLinkInvoice($locked, 'open', [
                'payment_gateway' => 'bank_transfer',
                'utr' => $utr,
                'notes' => $notes,
            ]);

            if (empty($locked->invoice_id)) {
                DB::table('billing_payment_links')->where('id', $locked->id)->update([
                    'invoice_id' => (string) $invoice->id,
                    'updated_at' => $now,
                ]);
            }

            $utrId = (string) Str::uuid7();
            DB::table('billing_utrs')->insert([
                'id' => $utrId,
                'tenant_id' => (string) $locked->tenant_id,
                'invoice_id' => (string) $invoice->id,
                'utr' => $utr,
                'amount_paise' => (int) $locked->amount_paise,
                'status' => 'pending',
                'review_note' => null,
                'reviewed_by' => null,
                'reviewed_at' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            return [
                'ok' => true,
                'utr_id' => $utrId,
                'invoice' => DB::table('billing_invoices')->where('id', $invoice->id)->first(),
            ];
        });

        if (isset($tx['error'])) {
            return ApiResponse::error($tx['error'][0], $tx['error'][1], $tx['error'][2]);
        }

        AuditLog::write(
            (string) $link->tenant_id,
            null,
            'billing.payment_link_utr_submitted',
            $utr,
            [
                'payment_link_id' => (string) $link->id,
                'invoice_id' => (string) $tx['invoice']->id,
            ]
        );

        return ApiResponse::ok([
            'id' => $tx['utr_id'],
            'utr_id' => $tx['utr_id'],
            'utr' => $utr,
            'status' => 'pending',
            'payment_link_id' => (string) $link->id,
            'invoice_id' => (string) $tx['invoice']->id,
            'invoice_number' => (string) $tx['invoice']->number,
        ], 201);
    }

    private function expireStaleLinks(?string $onlyId = null): void
    {
        $query = DB::table('billing_payment_links')
            ->where('status', 'active')
            ->whereNotNull('expires_at')
            ->where('expires_at', '<', now());

        if ($onlyId !== null) {
            $query->where('id', $onlyId);
        }

        $query->update([
            'status' => 'expired',
            'updated_at' => now(),
        ]);
    }

    private function generateUniqueToken(): string
    {
        do {
            $token = bin2hex(random_bytes(24));
        } while (DB::table('billing_payment_links')->where('token', $token)->exists());

        return $token;
    }

    private function nextLinkCode(): string
    {
        $prefix = 'PL-'.now()->format('Ym').'-';
        $existingCodes = DB::table('billing_payment_links')
            ->where('code', 'like', $prefix.'%')
            ->pluck('code');

        $max = 0;
        foreach ($existingCodes as $c) {
            $suffix = substr((string) $c, strlen($prefix));
            if (ctype_digit($suffix)) {
                $max = max($max, (int) $suffix);
            }
        }

        $seq = $max + 1;
        do {
            $candidate = $prefix.str_pad((string) $seq, 4, '0', STR_PAD_LEFT);
            $seq++;
        } while (DB::table('billing_payment_links')->where('code', $candidate)->exists());

        return $candidate;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function findEnrichedLink(string $id): ?array
    {
        $row = DB::table('billing_payment_links as pl')
            ->leftJoin('tenants as t', 't.id', '=', 'pl.tenant_id')
            ->leftJoin('billing_invoices as inv', 'inv.id', '=', 'pl.invoice_id')
            ->where('pl.id', $id)
            ->first([
                'pl.*',
                't.name as tenant_name',
                't.slug as tenant_slug',
                't.email as tenant_email',
                't.phone_e164 as tenant_phone',
                'inv.number as invoice_number',
                'inv.status as invoice_status',
            ]);

        return $row ? $this->presentLink($row) : null;
    }

    /**
     * @return array<string, mixed>
     */
    private function presentLink(object $row): array
    {
        $currencyMeta = LocalizationHelper::resolveCurrency((string) ($row->currency ?? 'INR'));

        return [
            'id' => (string) $row->id,
            'token' => (string) $row->token,
            'code' => (string) $row->code,
            'tenant_id' => (string) $row->tenant_id,
            'tenant_name' => $row->tenant_name ?? null,
            'tenant_slug' => $row->tenant_slug ?? null,
            'tenant_email' => $row->tenant_email ?? null,
            'tenant_phone' => $row->tenant_phone ?? null,
            'title' => (string) $row->title,
            'description' => $row->description,
            'amount_paise' => (int) $row->amount_paise,
            'currency' => strtoupper((string) ($row->currency ?: $currencyMeta['code'])),
            'currency_meta' => $currencyMeta,
            'formatted_amount' => LocalizationHelper::formatAmount((int) $row->amount_paise, $currencyMeta),
            'status' => (string) $row->status,
            'expires_at' => $row->expires_at,
            'recipient_email' => $row->recipient_email,
            'email_sent_at' => $row->email_sent_at,
            'email_send_count' => (int) ($row->email_send_count ?? 0),
            'paid_at' => $row->paid_at,
            'payment_gateway' => $row->payment_gateway,
            'payment_reference' => $row->payment_reference,
            'invoice_id' => $row->invoice_id,
            'invoice_number' => $row->invoice_number ?? null,
            'invoice_status' => $row->invoice_status ?? null,
            'public_url' => '/pay/'.$row->token,
            'created_by' => $row->created_by,
            'created_at' => $row->created_at,
            'updated_at' => $row->updated_at,
        ];
    }

    /**
     * @return array{sent: bool, status: string, error: ?string}
     */
    private function dispatchPaymentLinkEmail(?object $link, ?object $tenant, ?string $toEmail, Request $request): array
    {
        if (! $link) {
            return ['sent' => false, 'status' => 'failed', 'error' => 'Payment link record missing.'];
        }
        $to = trim((string) ($toEmail ?? ''));
        if ($to === '' || ! filter_var($to, FILTER_VALIDATE_EMAIL)) {
            return ['sent' => false, 'status' => 'failed', 'error' => 'No valid recipient email address available.'];
        }

        $brand = $this->brandConfig->resolve($request);
        $appName = (string) ($brand['app_name'] ?? 'SelfX Retail');
        $accentHex = (string) ($brand['admin_accent_hex'] ?? '#EA580C');
        $currencyMeta = LocalizationHelper::resolveCurrency((string) ($link->currency ?? 'INR'));
        $formattedAmount = LocalizationHelper::formatAmount((int) $link->amount_paise, $currencyMeta);
        $payUrl = UrlResolver::paymentLinkUrl(
            (string) $link->token,
            isset($tenant->id) ? (string) $tenant->id : (isset($link->tenant_id) ? (string) $link->tenant_id : null),
        );
        $expiryText = ! empty($link->expires_at)
            ? Carbon::parse((string) $link->expires_at)->format('d M Y, h:i A')
            : 'No expiry';

        $escApp = htmlspecialchars($appName, ENT_QUOTES, 'UTF-8');
        $escTenant = htmlspecialchars((string) ($tenant->name ?? 'Merchant'), ENT_QUOTES, 'UTF-8');
        $escTitle = htmlspecialchars((string) $link->title, ENT_QUOTES, 'UTF-8');
        $escCode = htmlspecialchars((string) $link->code, ENT_QUOTES, 'UTF-8');
        $escAmount = htmlspecialchars($formattedAmount, ENT_QUOTES, 'UTF-8');
        $escExpiry = htmlspecialchars($expiryText, ENT_QUOTES, 'UTF-8');
        $escUrl = htmlspecialchars($payUrl, ENT_QUOTES, 'UTF-8');
        $escDesc = ! empty($link->description)
            ? '<p style="margin:0 0 18px 0; font-size:14px; color:#475569; line-height:22px;">'.nl2br(htmlspecialchars((string) $link->description, ENT_QUOTES, 'UTF-8')).'</p>'
            : '';

        $subject = "Payment Request ({$link->code}): {$link->title} — {$formattedAmount}";
        $year = date('Y');
        $html = <<<HTML
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>{$escTitle}</title></head>
<body style="margin:0; padding:0; background-color:#f8fafc; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="padding:32px 16px;">
  <tr>
    <td align="center">
      <table width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px; background-color:#ffffff; border-radius:18px; border:1px solid #e2e8f0; overflow:hidden;">
        <tr>
          <td style="background-color:{$accentHex}; padding:22px 28px; color:#ffffff;">
            <div style="font-size:11px; font-weight:700; letter-spacing:1px; text-transform:uppercase; opacity:0.9;">{$escApp} Billing</div>
            <div style="font-size:20px; font-weight:800; margin-top:4px;">Payment Request</div>
          </td>
        </tr>
        <tr>
          <td style="padding:28px;">
            <p style="margin:0 0 12px 0; font-size:15px; font-weight:700; color:#0f172a;">Hello {$escTenant},</p>
            <p style="margin:0 0 16px 0; font-size:14px; color:#334155; line-height:22px;">A payment request has been issued for <strong>{$escTitle}</strong>.</p>
            {$escDesc}
            <div style="background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:12px; padding:16px 18px; margin:18px 0;">
              <table width="100%" cellpadding="0" cellspacing="0" border="0">
                <tr>
                  <td style="padding:5px 0; font-size:12px; color:#64748b;">Reference</td>
                  <td align="right" style="padding:5px 0; font-size:12px; font-weight:700; color:#0f172a; font-family:monospace;">{$escCode}</td>
                </tr>
                <tr>
                  <td style="padding:5px 0; font-size:12px; color:#64748b;">Amount Due</td>
                  <td align="right" style="padding:5px 0; font-size:18px; font-weight:800; color:{$accentHex};">{$escAmount}</td>
                </tr>
                <tr>
                  <td style="padding:5px 0; font-size:12px; color:#64748b;">Valid Until</td>
                  <td align="right" style="padding:5px 0; font-size:12px; font-weight:600; color:#0f172a;">{$escExpiry}</td>
                </tr>
              </table>
            </div>
            <div style="text-align:center; margin:24px 0 18px 0;">
              <a href="{$escUrl}" target="_blank" style="display:inline-block; background-color:{$accentHex}; color:#ffffff !important; font-size:14px; font-weight:700; text-decoration:none; padding:13px 32px; border-radius:10px;">Pay {$escAmount} Now &rarr;</a>
            </div>
            <p style="margin:0; font-size:12px; color:#64748b; text-align:center; word-break:break-all;">Or open this link directly: <a href="{$escUrl}" style="color:{$accentHex};">{$escUrl}</a></p>
          </td>
        </tr>
        <tr>
          <td style="background-color:#f8fafc; padding:16px 24px; border-top:1px solid #f1f5f9; text-align:center; font-size:11px; color:#94a3b8;">
            &copy; {$year} {$escApp}. Secure Hosted Payment Link.
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>
HTML;

        try {
            $res = $this->mailer->sendHtml(
                $to,
                $subject,
                $html,
                (string) $link->tenant_id,
                (string) $link->id,
                'billing.payment_link'
            );

            if (($res['status'] ?? '') === 'sent') {
                DB::table('billing_payment_links')->where('id', $link->id)->update([
                    'email_sent_at' => now(),
                    'email_send_count' => ((int) ($link->email_send_count ?? 0)) + 1,
                    'updated_at' => now(),
                ]);

                return ['sent' => true, 'status' => 'sent', 'error' => null];
            }

            return [
                'sent' => false,
                'status' => (string) ($res['status'] ?? 'failed'),
                'error' => (string) ($res['detail'] ?? 'Failed to dispatch payment link email.'),
            ];
        } catch (\Throwable $e) {
            return [
                'sent' => false,
                'status' => 'failed',
                'error' => $e->getMessage(),
            ];
        }
    }

    private function dispatchPaymentReceiptEmail(?object $link, ?object $invoice, ?object $tenant, Request $request): void
    {
        if (! $link || ! $invoice) {
            return;
        }
        $to = trim((string) ($link->recipient_email ?? '')) ?: trim((string) ($tenant->email ?? ''));
        if ($to === '' || ! filter_var($to, FILTER_VALIDATE_EMAIL)) {
            return;
        }

        try {
            $brand = $this->brandConfig->resolve($request);
            $appName = (string) ($brand['app_name'] ?? 'SelfX Retail');
            $currencyMeta = LocalizationHelper::resolveCurrency((string) ($invoice->currency ?? $link->currency ?? 'INR'));
            $formattedAmount = LocalizationHelper::formatAmount((int) $invoice->total_paise, $currencyMeta);

            $escApp = htmlspecialchars($appName, ENT_QUOTES, 'UTF-8');
            $escTenant = htmlspecialchars((string) ($tenant->name ?? 'Merchant'), ENT_QUOTES, 'UTF-8');
            $escTitle = htmlspecialchars((string) $link->title, ENT_QUOTES, 'UTF-8');
            $escInvNo = htmlspecialchars((string) $invoice->number, ENT_QUOTES, 'UTF-8');
            $escAmount = htmlspecialchars($formattedAmount, ENT_QUOTES, 'UTF-8');
            $escRef = htmlspecialchars((string) ($invoice->payment_reference ?? $link->payment_reference ?? 'N/A'), ENT_QUOTES, 'UTF-8');

            $subject = "Payment Receipt {$invoice->number} — {$link->title}";
            $html = <<<HTML
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><title>{$escInvNo}</title></head>
<body style="margin:0; padding:24px; background-color:#f8fafc; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="max-width:540px; margin:0 auto; background:#ffffff; border:1px solid #e2e8f0; border-radius:16px; padding:28px;">
  <div style="font-size:12px; font-weight:700; color:#16a34a; text-transform:uppercase;">Payment Received</div>
  <h2 style="margin:6px 0 14px 0; color:#0f172a;">Thank you, {$escTenant}</h2>
  <p style="font-size:14px; color:#334155;">We have received your payment for <strong>{$escTitle}</strong>.</p>
  <table width="100%" style="margin:16px 0; background:#f8fafc; border-radius:10px; padding:12px;">
    <tr><td style="font-size:12px; color:#64748b; padding:4px 0;">Invoice Number</td><td align="right" style="font-size:13px; font-weight:700;">{$escInvNo}</td></tr>
    <tr><td style="font-size:12px; color:#64748b; padding:4px 0;">Amount Paid</td><td align="right" style="font-size:15px; font-weight:800; color:#16a34a;">{$escAmount}</td></tr>
    <tr><td style="font-size:12px; color:#64748b; padding:4px 0;">Payment Reference</td><td align="right" style="font-size:12px; font-family:monospace;">{$escRef}</td></tr>
  </table>
  <p style="font-size:11px; color:#94a3b8; margin-top:20px;">Sent by {$escApp} Billing.</p>
</div>
</body>
</html>
HTML;

            $this->mailer->sendHtml(
                $to,
                $subject,
                $html,
                (string) $link->tenant_id,
                (string) $invoice->id,
                'billing.payment_link_receipt'
            );
        } catch (\Throwable) {
            // Never block payment settlement due to outbound mail errors
        }
    }
}
