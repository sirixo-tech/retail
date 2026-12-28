<?php

namespace App\Modules\Support\Http\Controllers;

use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\IsoTime;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class SupportTicketController
{
    public const CUSTOMER_CATEGORIES = [
        'order_issue' => [
            'key' => 'order_issue',
            'label' => 'Order Status & Delay',
            'description' => 'Order not confirmed, preparation delay, wrong items packed, or invoice mismatch.',
            'requires_order_hint' => true,
            'sub_issues' => [
                'Order stuck in preparing/packing',
                'Order delayed beyond expected time',
                'Want to modify or cancel order',
                'Incorrect invoice or tax breakup',
            ],
        ],
        'delivery_issue' => [
            'key' => 'delivery_issue',
            'label' => 'Delivery & Rider Issue',
            'description' => 'Rider unreachable, wrong drop location, marked delivered prematurely, or missed time slot.',
            'requires_order_hint' => true,
            'sub_issues' => [
                'Rider not moving / unreachable',
                'Marked delivered but not received',
                'Delivery slot / address change request',
                'Store pickup / curb collection help',
            ],
        ],
        'item_quality' => [
            'key' => 'item_quality',
            'label' => 'Damaged, Missing or Wrong Item',
            'description' => 'Received damaged goods, missing quantity, expired item, or wrong size/color.',
            'requires_order_hint' => true,
            'sub_issues' => [
                'Missing item from package',
                'Damaged, leaked, or broken item',
                'Wrong size, color, or variant delivered',
                'Freshness / expiry concern',
            ],
        ],
        'payment_refund' => [
            'key' => 'payment_refund',
            'label' => 'Payment, UPI & Refund',
            'description' => 'Money debited but order failed, duplicate UPI charge, pending refund, or promo code issue.',
            'requires_order_hint' => false,
            'sub_issues' => [
                'Payment debited but order not created',
                'Refund status / UTR check',
                'UPI QR verification pending',
                'Coupon or loyalty points not applied',
            ],
        ],
        'returns_exchange' => [
            'key' => 'returns_exchange',
            'label' => 'Return, Replacement & Size Exchange',
            'description' => 'Request a product return, garment size exchange, or store credit note.',
            'requires_order_hint' => true,
            'sub_issues' => [
                'Apparel size / fit exchange',
                'Request pickup for return',
                'Credit note / replacement update',
            ],
        ],
        'account_otp' => [
            'key' => 'account_otp',
            'label' => 'Account Login, OTP & Loyalty',
            'description' => 'SMS OTP not arriving, invite code error, or loyalty points balance discrepancy.',
            'requires_order_hint' => false,
            'sub_issues' => [
                'OTP verification not working',
                'Store invite code / access issue',
                'Loyalty / gift card balance question',
            ],
        ],
        'product_enquiry' => [
            'key' => 'product_enquiry',
            'label' => 'Product Availability & Bulk Enquiry',
            'description' => 'Stock ETA, sizing/fabric questions, wholesale or bulk festive order pricing.',
            'requires_order_hint' => false,
            'sub_issues' => [
                'Restock notification / variant question',
                'Fashion sizing & fabric clarification',
                'Bulk / corporate order quote',
            ],
        ],
        'storefront_bug' => [
            'key' => 'storefront_bug',
            'label' => 'Website, Cart or AI Try-On Bug',
            'description' => 'Page error, cart glitch, pincode map issue, or Virtual Try-On AI failure.',
            'requires_order_hint' => false,
            'sub_issues' => [
                'Unable to add item / complete checkout',
                'Delivery pincode or map pin error',
                'AI Virtual Try-On rendering error',
            ],
        ],
        'other' => [
            'key' => 'other',
            'label' => 'Feedback & Other Queries',
            'description' => 'Store feedback, compliments, privacy requests, or anything else.',
            'requires_order_hint' => false,
            'sub_issues' => [
                'Store / staff feedback',
                'Privacy / account data request',
                'General question',
            ],
        ],
    ];

    public const TENANT_CATEGORIES = [
        'platform_bug' => [
            'key' => 'platform_bug',
            'label' => 'Software Bug / UI Crash',
            'description' => 'Unexpected error, 500 response, or UI defect across POS, Console, or Storefront.',
            'sub_issues' => [
                'POS billing screen error',
                'Inventory / ledger mismatch',
                'Storefront or checkout failure',
                'Report / PDF / GSTR export error',
            ],
        ],
        'billing_subscription' => [
            'key' => 'billing_subscription',
            'label' => 'Subscription, Plans & Invoices',
            'description' => 'Plan limits, UTR verification, trial extension, organization billing, or invoice correction.',
            'sub_issues' => [
                'UTR payment confirmation delay',
                'Upgrade / plan limit increase',
                'GST invoice billing details fix',
            ],
        ],
        'payment_gateway' => [
            'key' => 'payment_gateway',
            'label' => 'Payment Gateways & Settlements',
            'description' => 'Razorpay, PhonePe, Paytm, Stripe webhook failures, or settlement reconciliation.',
            'sub_issues' => [
                'Webhook signature / callback failure',
                'Test vs Live key switching',
                'Captured payment not marking paid',
            ],
        ],
        'hardware_printing' => [
            'key' => 'hardware_printing',
            'label' => 'POS Terminals, Scanners & Print Agent',
            'description' => 'Terminal pairing, LAN/USB print bridge connectivity, barcode labels, or hardware orders.',
            'sub_issues' => [
                'SelfX Print Agent offline / job stuck',
                'Barcode label formatting issue',
                'Hardware delivery / tracking status',
            ],
        ],
        'integrations_api' => [
            'key' => 'integrations_api',
            'label' => 'Integrations, Webhooks & AI Try-On',
            'description' => 'WooCommerce, Shopify, WhatsApp Cloud API, SMS DLT, or AI Try-On URL.',
            'sub_issues' => [
                'Shopify / WooCommerce sync error',
                'WhatsApp / SMS OTP delivery issue',
                'Virtual Try-On API / catalog sync failure',
            ],
        ],
        'domain_storefront' => [
            'key' => 'domain_storefront',
            'label' => 'Custom Domain, SSL & Maps',
            'description' => 'DNS CNAME verification, custom domain SSL provisioning, or Google Maps API behavior.',
            'sub_issues' => [
                'Custom domain CNAME not resolving',
                'Delivery radius / geocoding issue',
            ],
        ],
        'account_security' => [
            'key' => 'account_security',
            'label' => 'Account Access, RBAC & Multi-Branch',
            'description' => '2FA resets, staff logins, franchise portal access, or data import assistance.',
            'sub_issues' => [
                'Staff / Owner password or 2FA reset',
                'Franchise branch isolation query',
                'Bulk catalog / customer data migration',
            ],
        ],
        'feature_request' => [
            'key' => 'feature_request',
            'label' => 'Module Activation & Feature Request',
            'description' => 'Request a disabled module, workflow enhancement, or custom ERP integration.',
            'sub_issues' => [
                'Enable business module for tenant',
                'Custom report or GST export format',
            ],
        ],
        'customer_escalation' => [
            'key' => 'customer_escalation',
            'label' => 'Escalated Customer Issue',
            'description' => 'Shopper issue requiring platform investigation, gateway trace, or infrastructure logs.',
            'sub_issues' => [
                'Gateway / prepaid payment dispute',
                'Platform order sync failure',
            ],
        ],
        'general_enquiry' => [
            'key' => 'general_enquiry',
            'label' => 'General Platform Enquiry',
            'description' => 'Onboarding consultation, compliance query, or scheduled maintenance questions.',
            'sub_issues' => [
                'Training & onboarding call',
                'Compliance & backup question',
            ],
        ],
    ];

    public function publicCategories(string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        return ApiResponse::ok([
            'store_name' => $store->settings['online_store']['basics']['storeName'] ?? $store->name,
            'categories' => array_values(self::CUSTOMER_CATEGORIES),
        ]);
    }

    public function publicCreate(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        // Normalize user_app aliases (customer_name, customer_phone, customer_email, message) and fall back to authenticated shopper
        $customerAuth = app(StorefrontCustomerAuthService::class);
        $authResolved = $customerAuth->resolve($request, $store);
        $authCustomer = $authResolved['customer'] ?? null;

        $categoryAliases = [
            'order' => 'order_issue',
            'delivery' => 'delivery_issue',
            'payment' => 'payment_refund',
            'product' => 'item_quality',
            'returns' => 'returns_exchange',
            'account' => 'account_otp',
        ];
        $rawCategory = strtolower(trim((string) $request->input('category', '')));
        $mappedCategory = $categoryAliases[$rawCategory] ?? $rawCategory;

        $merged = [];
        if (! $request->filled('requester_name')) {
            $fallbackName = trim((string) ($request->input('customer_name') ?: ($authCustomer->name ?? '')));
            if ($fallbackName !== '') {
                $merged['requester_name'] = $fallbackName;
            }
        }
        if (! $request->filled('requester_phone')) {
            $fallbackPhone = trim((string) ($request->input('customer_phone') ?: ($authCustomer->phone_e164 ?? '')));
            if ($fallbackPhone !== '') {
                $merged['requester_phone'] = $fallbackPhone;
            }
        }
        if (! $request->filled('requester_email')) {
            $fallbackEmail = trim((string) ($request->input('customer_email') ?: ($authCustomer->email ?? '')));
            if ($fallbackEmail !== '') {
                $merged['requester_email'] = $fallbackEmail;
            }
        }
        if (! $request->filled('description') && $request->filled('message')) {
            $merged['description'] = (string) $request->input('message');
        }
        if ($mappedCategory !== '' && $mappedCategory !== $rawCategory) {
            $merged['category'] = $mappedCategory;
        }
        if ($merged !== []) {
            $request->merge($merged);
        }

        $data = $request->validate([
            'requester_name' => ['required', 'string', 'max:140'],
            // F-43: Allow email/Google/Apple shoppers without a phone number to open support tickets
            'requester_phone' => ['nullable', 'required_without:requester_email', 'string', 'max:32'],
            'requester_email' => ['nullable', 'required_without:requester_phone', 'email', 'max:180'],
            'category' => ['required', 'string', Rule::in(array_keys(self::CUSTOMER_CATEGORIES))],
            'sub_category' => ['nullable', 'string', 'max:120'],
            'order_number' => ['nullable', 'string', 'max:64'],
            'priority' => ['nullable', 'string', Rule::in(['low', 'medium', 'high', 'urgent'])],
            'subject' => ['required', 'string', 'min:3', 'max:200'],
            'description' => ['required', 'string', 'min:5', 'max:4000'],
        ]);

        $ticket = app(TenantContext::class)->withoutTenantScope(function () use ($store, $data): array {
            $ticketId = (string) Str::uuid7();
            $ticketNumber = $this->nextTicketNumber();
            $token = Str::random(32);
            $now = now();
            $prio = $data['priority'] ?? 'medium';
            [$respMins, $resHours] = match ($prio) {
                'urgent' => [15, 4],
                'high' => [30, 8],
                'low' => [1440, 168],
                default => [240, 72],
            };

            DB::table('support_tickets')->insert([
                'sla_first_response_due_at' => $now->copy()->addMinutes($respMins),
                'sla_resolution_due_at' => $now->copy()->addHours($resHours),
                'id' => $ticketId,
                'ticket_number' => $ticketNumber,
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'source' => 'customer',
                'handler_level' => 'tenant',
                'category' => $data['category'],
                'sub_category' => ! empty($data['sub_category']) ? trim((string) $data['sub_category']) : null,
                'affected_module' => 'online_store',
                'subject' => trim($data['subject']),
                'description' => trim($data['description']),
                'priority' => $data['priority'] ?? 'medium',
                'status' => 'open',
                'requester_name' => trim($data['requester_name']),
                'requester_email' => ! empty($data['requester_email']) ? trim((string) $data['requester_email']) : null,
                'requester_phone' => ! empty($data['requester_phone']) ? trim((string) $data['requester_phone']) : null,
                'order_number' => ! empty($data['order_number']) ? strtoupper(trim((string) $data['order_number'])) : null,
                'public_tracking_token' => $token,
                'metadata' => json_encode(['store_slug' => $store->public_slug, 'store_name' => $store->name]),
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            DB::table('support_ticket_messages')->insert([
                'id' => (string) Str::uuid7(),
                'ticket_id' => $ticketId,
                'tenant_id' => $store->tenant_id,
                'sender_type' => 'customer',
                'sender_user_id' => null,
                'sender_name' => trim($data['requester_name']),
                'body' => trim($data['description']),
                'is_internal_note' => false,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            $row = DB::table('support_tickets')->where('id', $ticketId)->first();

            return $this->presentTicket($row, includeMessages: true, viewerScope: 'public');
        });

        return ApiResponse::ok($ticket, 201);
    }

    public function publicLookup(Request $request, string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $ticketNumber = strtoupper(trim((string) $request->query('ticket_number', '')));
        $token = trim((string) (
            $request->query('token')
            ?: $request->query('tracking_token')
            ?: $request->header('X-Ticket-Token', '')
        ));

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $authResolved = $customerAuth->resolve($request, $store);
        $authCustomer = $authResolved['customer'] ?? null;

        // SEC-19: Require valid public tracking token or authenticated storefront customer session (no unauthenticated ?phone= PII dump)
        if ($token === '' && ! $authCustomer) {
            return ApiResponse::error(
                'auth.unauthenticated',
                'Sign in or provide your ticket tracking token to view support tickets.',
                401,
            );
        }

        $tickets = app(TenantContext::class)->withoutTenantScope(function () use ($store, $ticketNumber, $token, $authCustomer, $customerAuth): array {
            $query = DB::table('support_tickets')
                ->where('store_id', $store->id)
                ->where('source', 'customer');

            if ($token !== '') {
                $query->where('public_tracking_token', $token);
                if ($ticketNumber !== '') {
                    $query->where('ticket_number', $ticketNumber);
                }
            } else {
                $cust10 = $customerAuth->normalizePhone10((string) ($authCustomer->phone_e164 ?? ''));
                $custEmail = strtolower(trim((string) ($authCustomer->email ?? '')));
                if (strlen($cust10) < 10 && $custEmail === '') {
                    return [];
                }
                $query->where(function ($q) use ($cust10, $custEmail): void {
                    if (strlen($cust10) >= 10) {
                        $q->where('requester_phone', 'like', "%{$cust10}");
                    }
                    if ($custEmail !== '') {
                        if (strlen($cust10) >= 10) {
                            $q->orWhereRaw('LOWER(requester_email) = ?', [$custEmail]);
                        } else {
                            $q->whereRaw('LOWER(requester_email) = ?', [$custEmail]);
                        }
                    }
                });
                if ($ticketNumber !== '') {
                    $query->where('ticket_number', $ticketNumber);
                }
            }

            $rows = $query->orderByDesc('updated_at')->limit(25)->get();

            return $rows->map(fn ($r) => $this->presentTicket($r, includeMessages: true, viewerScope: 'public'))->all();
        });

        return ApiResponse::ok(['tickets' => $tickets]);
    }

    public function publicReply(Request $request, string $slug, string $ticketNumber): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'body' => ['required', 'string', 'min:1', 'max:3000'],
            'token' => ['nullable', 'string', 'max:128'],
            'tracking_token' => ['nullable', 'string', 'max:128'],
        ]);

        $providedToken = trim((string) (
            $data['token']
            ?? $data['tracking_token']
            ?? $request->header('X-Ticket-Token', '')
        ));

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $authResolved = $customerAuth->resolve($request, $store);
        $authCustomer = $authResolved['customer'] ?? null;

        // SEC-19: Require valid tracking token or authenticated storefront customer session
        if ($providedToken === '' && ! $authCustomer) {
            return ApiResponse::error('auth.unauthenticated', 'Sign in or provide your ticket tracking token to reply.', 401);
        }

        $ticket = app(TenantContext::class)->withoutTenantScope(function () use ($store, $ticketNumber, $data, $providedToken, $authCustomer, $customerAuth): ?array {
            $row = DB::table('support_tickets')
                ->where('store_id', $store->id)
                ->where('ticket_number', strtoupper(trim($ticketNumber)))
                ->first();
            if (! $row) {
                return null;
            }

            $storedToken = (string) ($row->public_tracking_token ?? '');
            $tokenMatch = $providedToken !== '' && $storedToken !== '' && hash_equals($storedToken, $providedToken);

            $sessionMatch = false;
            if ($authCustomer) {
                $cust10 = $customerAuth->normalizePhone10((string) ($authCustomer->phone_e164 ?? ''));
                $row10 = $customerAuth->normalizePhone10((string) ($row->requester_phone ?? ''));
                $custEmail = strtolower(trim((string) ($authCustomer->email ?? '')));
                $rowEmail = strtolower(trim((string) ($row->requester_email ?? '')));
                $sessionMatch = (strlen($cust10) === 10 && strlen($row10) === 10 && $cust10 === $row10)
                    || ($custEmail !== '' && $rowEmail !== '' && $custEmail === $rowEmail);
            }

            if (! $tokenMatch && ! $sessionMatch) {
                return ['unauthorized' => true];
            }

            $now = now();
            DB::table('support_ticket_messages')->insert([
                'id' => (string) Str::uuid7(),
                'ticket_id' => $row->id,
                'tenant_id' => $row->tenant_id,
                'sender_type' => 'customer',
                'sender_user_id' => null,
                'sender_name' => $row->requester_name,
                'body' => trim($data['body']),
                'is_internal_note' => false,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            $nextStatus = in_array($row->status, ['waiting_customer', 'resolved'], true)
                ? ($row->handler_level === 'platform' ? 'escalated' : 'open')
                : $row->status;

            DB::table('support_tickets')->where('id', $row->id)->update([
                'status' => $nextStatus,
                'updated_at' => $now,
            ]);

            $fresh = DB::table('support_tickets')->where('id', $row->id)->first();

            return $this->presentTicket($fresh, includeMessages: true, viewerScope: 'public');
        });

        if ($ticket === null) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }
        if (! empty($ticket['unauthorized'])) {
            return ApiResponse::error('auth.forbidden', 'Phone number or tracking token does not match this ticket.', 403);
        }

        return ApiResponse::ok($ticket);
    }

    public function tenantIndex(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $scope = (string) $request->query('scope', 'all'); // all | customer | platform | escalated
        $status = trim((string) $request->query('status', ''));
        $priority = trim((string) $request->query('priority', ''));
        $search = mb_strtolower(trim((string) $request->query('q', '')));

        $allTenantRows = DB::table('support_tickets')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('updated_at')
            ->get();

        $summary = [
            'total' => $allTenantRows->count(),
            'customer_open' => $allTenantRows->where('source', 'customer')->whereIn('status', ['open', 'in_progress', 'waiting_customer'])->count(),
            'escalated' => $allTenantRows->where('handler_level', 'platform')->where('source', 'customer')->whereNotIn('status', ['resolved', 'closed'])->count(),
            'platform_open' => $allTenantRows->where('source', 'tenant')->whereNotIn('status', ['resolved', 'closed'])->count(),
            'resolved' => $allTenantRows->whereIn('status', ['resolved', 'closed'])->count(),
        ];

        $filtered = $allTenantRows->filter(function ($row) use ($scope, $status, $priority, $search): bool {
            if ($scope === 'customer' && $row->source !== 'customer') {
                return false;
            }
            if ($scope === 'platform' && $row->source !== 'tenant') {
                return false;
            }
            if ($scope === 'escalated' && ! ($row->source === 'customer' && $row->handler_level === 'platform')) {
                return false;
            }
            if ($status !== '' && $status !== 'all' && $row->status !== $status) {
                return false;
            }
            if ($priority !== '' && $priority !== 'all' && $row->priority !== $priority) {
                return false;
            }
            if ($search !== '') {
                $hay = mb_strtolower("{$row->ticket_number} {$row->subject} {$row->requester_name} {$row->requester_phone} {$row->order_number} {$row->category}");
                if (! str_contains($hay, $search)) {
                    return false;
                }
            }

            return true;
        })->values();

        $presented = $this->presentMany($filtered, viewerScope: 'tenant');

        return ApiResponse::ok([
            'tickets' => $presented,
            'summary' => $summary,
            'categories' => [
                'tenant' => array_values(self::TENANT_CATEGORIES),
                'customer' => array_values(self::CUSTOMER_CATEGORIES),
            ],
        ]);
    }

    public function tenantCreate(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $storeId = $request->session()->get('active_store_id') ?: $request->session()->get('store_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'category' => ['required', 'string', Rule::in(array_keys(self::TENANT_CATEGORIES))],
            'sub_category' => ['nullable', 'string', 'max:120'],
            'affected_module' => ['nullable', 'string', 'max:64'],
            'priority' => ['nullable', 'string', Rule::in(['low', 'medium', 'high', 'urgent'])],
            'subject' => ['required', 'string', 'min:3', 'max:200'],
            'description' => ['required', 'string', 'min:5', 'max:5000'],
            'store_id' => ['nullable', 'uuid', Rule::exists('stores', 'id')->where('tenant_id', $tenantId)],
        ]);

        $actor = $request->user();
        $resolvedStoreId = $data['store_id'] ?? ($storeId ? (string) $storeId : null);
        $ticketId = (string) Str::uuid7();
        $ticketNumber = $this->nextTicketNumber();
        $now = now();

        DB::table('support_tickets')->insert([
            'id' => $ticketId,
            'ticket_number' => $ticketNumber,
            'tenant_id' => $tenantId,
            'store_id' => $resolvedStoreId,
            'source' => 'tenant',
            'handler_level' => 'platform',
            'category' => $data['category'],
            'sub_category' => ! empty($data['sub_category']) ? trim((string) $data['sub_category']) : null,
            'affected_module' => ! empty($data['affected_module']) ? trim((string) $data['affected_module']) : null,
            'subject' => trim($data['subject']),
            'description' => trim($data['description']),
            'priority' => $data['priority'] ?? 'medium',
            'status' => 'open',
            'requester_name' => $actor?->name ?: 'Store Owner',
            'requester_email' => $actor?->email,
            'requester_phone' => $actor?->phone_e164,
            'created_by_user_id' => $actor?->id ? (string) $actor->id : null,
            'public_tracking_token' => Str::random(32),
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        DB::table('support_ticket_messages')->insert([
            'id' => (string) Str::uuid7(),
            'ticket_id' => $ticketId,
            'tenant_id' => $tenantId,
            'sender_type' => 'tenant',
            'sender_user_id' => $actor?->id ? (string) $actor->id : null,
            'sender_name' => $actor?->name ?: 'Store Team',
            'body' => trim($data['description']),
            'is_internal_note' => false,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $row = DB::table('support_tickets')->where('id', $ticketId)->first();

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $actor?->id ? (string) $actor->id : null,
            module: 'support',
            action: 'support_ticket.created',
            entityType: 'support_ticket',
            entityId: $ticketId,
            entityLabel: $ticketNumber,
            after: [
                'ticket_number' => $ticketNumber,
                'category' => $data['category'],
                'priority' => $data['priority'] ?? 'medium',
                'status' => 'open',
                'subject' => trim($data['subject']),
            ],
            storeId: $resolvedStoreId,
            request: $request,
        );

        return ApiResponse::ok($this->presentTicket($row, includeMessages: true, viewerScope: 'tenant'), 201);
    }

    public function tenantShow(Request $request, string $ticketId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('support_tickets')->where('id', $ticketId)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }

        return ApiResponse::ok($this->presentTicket($row, includeMessages: true, viewerScope: 'tenant'));
    }

    public function tenantReply(Request $request, string $ticketId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('support_tickets')->where('id', $ticketId)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }

        $allowedStatuses = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
        if ($row->status === 'escalated' || $row->handler_level === 'platform') {
            $allowedStatuses[] = 'escalated';
        }

        $data = $request->validate([
            'body' => ['required', 'string', 'min:1', 'max:4000'],
            'is_internal_note' => ['nullable', 'boolean'],
            'next_status' => ['nullable', Rule::in($allowedStatuses)],
        ]);

        $actor = $request->user();
        $now = now();
        $isInternal = ! empty($data['is_internal_note']);

        DB::table('support_ticket_messages')->insert([
            'id' => (string) Str::uuid7(),
            'ticket_id' => $row->id,
            'tenant_id' => $tenantId,
            'sender_type' => 'tenant',
            'sender_user_id' => $actor?->id ? (string) $actor->id : null,
            'sender_name' => $actor?->name ?: 'Store Support',
            'body' => trim($data['body']),
            'is_internal_note' => $isInternal,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $nextStatus = $data['next_status'] ?? null;
        if (! $nextStatus && ! $isInternal && $row->source === 'customer' && $row->status === 'open') {
            $nextStatus = 'waiting_customer';
        }

        $updates = ['updated_at' => $now];
        if ($nextStatus) {
            $updates['status'] = $nextStatus;
            if (in_array($nextStatus, ['resolved', 'closed'], true)) {
                $updates['resolved_at'] = $now;
            }
        }
        DB::table('support_tickets')->where('id', $row->id)->update($updates);

        $fresh = DB::table('support_tickets')->where('id', $row->id)->first();

        return ApiResponse::ok($this->presentTicket($fresh, includeMessages: true, viewerScope: 'tenant'));
    }

    public function tenantUpdate(Request $request, string $ticketId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('support_tickets')->where('id', $ticketId)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }

        $allowedStatuses = ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'];
        if ($row->status === 'escalated' || $row->handler_level === 'platform') {
            $allowedStatuses[] = 'escalated';
        }

        $data = $request->validate([
            'status' => ['sometimes', Rule::in($allowedStatuses)],
            'priority' => ['sometimes', Rule::in(['low', 'medium', 'high', 'urgent'])],
            'resolution_summary' => ['sometimes', 'nullable', 'string', 'max:2000'],
        ]);

        $beforeSnapshot = [
            'status' => (string) $row->status,
            'priority' => (string) $row->priority,
            'resolution_summary' => $row->resolution_summary,
        ];

        $now = now();
        $updates = ['updated_at' => $now];
        if (isset($data['status'])) {
            $updates['status'] = $data['status'];
            $updates['resolved_at'] = in_array($data['status'], ['resolved', 'closed'], true) ? $now : null;
        }
        if (isset($data['priority'])) {
            $updates['priority'] = $data['priority'];
        }
        if (array_key_exists('resolution_summary', $data)) {
            $updates['resolution_summary'] = $data['resolution_summary'];
        }

        DB::table('support_tickets')->where('id', $row->id)->update($updates);
        $fresh = DB::table('support_tickets')->where('id', $row->id)->first();

        $afterSnapshot = [
            'status' => (string) ($fresh->status ?? $row->status),
            'priority' => (string) ($fresh->priority ?? $row->priority),
            'resolution_summary' => $fresh->resolution_summary ?? null,
        ];
        $diff = SettingsDiffHelper::diff($beforeSnapshot, $afterSnapshot);
        if ($diff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'support',
                action: 'support_ticket.updated',
                entityType: 'support_ticket',
                entityId: (string) $row->id,
                entityLabel: (string) $row->ticket_number,
                before: $diff['before'],
                after: $diff['after'],
                metadata: ['changed_fields' => array_column($diff['changes'], 'field')],
                storeId: $row->store_id ? (string) $row->store_id : null,
                request: $request,
            );
        }

        return ApiResponse::ok($this->presentTicket($fresh, includeMessages: true, viewerScope: 'tenant'));
    }

    public function tenantEscalate(Request $request, string $ticketId): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('support_tickets')->where('id', $ticketId)->where('tenant_id', $tenantId)->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }

        $data = $request->validate([
            'reason' => ['required', 'string', 'min:5', 'max:2000'],
            'priority' => ['nullable', Rule::in(['low', 'medium', 'high', 'urgent'])],
        ]);

        $actor = $request->user();
        $now = now();
        $reason = trim($data['reason']);

        DB::table('support_tickets')->where('id', $row->id)->update([
            'handler_level' => 'platform',
            'status' => 'escalated',
            'priority' => $data['priority'] ?? ($row->priority === 'low' ? 'medium' : $row->priority),
            'escalated_at' => $now,
            'escalated_by_user_id' => $actor?->id ? (string) $actor->id : null,
            'escalation_reason' => $reason,
            'updated_at' => $now,
        ]);

        DB::table('support_ticket_messages')->insert([
            'id' => (string) Str::uuid7(),
            'ticket_id' => $row->id,
            'tenant_id' => $tenantId,
            'sender_type' => 'system',
            'sender_user_id' => $actor?->id ? (string) $actor->id : null,
            'sender_name' => $actor?->name ?: 'Tenant Team',
            'body' => "Forwarded to Super Admin Platform Support: {$reason}",
            'is_internal_note' => false,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        $fresh = DB::table('support_tickets')->where('id', $row->id)->first();

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $actor?->id ? (string) $actor->id : null,
            module: 'support',
            action: 'support_ticket.escalated',
            entityType: 'support_ticket',
            entityId: (string) $row->id,
            entityLabel: (string) $row->ticket_number,
            severity: 'warning',
            before: [
                'handler_level' => (string) $row->handler_level,
                'status' => (string) $row->status,
                'priority' => (string) $row->priority,
            ],
            after: [
                'handler_level' => 'platform',
                'status' => 'escalated',
                'priority' => (string) ($fresh->priority ?? $row->priority),
            ],
            metadata: ['reason' => $reason],
            storeId: $row->store_id ? (string) $row->store_id : null,
            request: $request,
        );

        return ApiResponse::ok($this->presentTicket($fresh, includeMessages: true, viewerScope: 'tenant'));
    }

    public function platformIndex(Request $request): JsonResponse
    {
        $scope = (string) $request->query('scope', 'all'); // all | tenant | escalated
        $status = trim((string) $request->query('status', ''));
        $priority = trim((string) $request->query('priority', ''));
        $search = mb_strtolower(trim((string) $request->query('q', '')));

        $payload = app(TenantContext::class)->withoutTenantScope(function () use ($scope, $status, $priority, $search): array {
            $rows = DB::table('support_tickets')
                ->where(function ($q): void {
                    $q->where('handler_level', 'platform')
                        ->orWhereNotNull('escalated_at');
                })
                ->orderByDesc('updated_at')
                ->get();

            $summary = [
                'total' => $rows->count(),
                'open_queue' => $rows->whereNotIn('status', ['resolved', 'closed'])->count(),
                'escalated_customer' => $rows->where('source', 'customer')->whereNotIn('status', ['resolved', 'closed'])->count(),
                'tenant_direct' => $rows->where('source', 'tenant')->whereNotIn('status', ['resolved', 'closed'])->count(),
                'urgent_open' => $rows->whereIn('priority', ['high', 'urgent'])->whereNotIn('status', ['resolved', 'closed'])->count(),
                'resolved' => $rows->whereIn('status', ['resolved', 'closed'])->count(),
            ];

            $tenantNames = DB::table('tenants')->pluck('name', 'id');

            $filtered = $rows->filter(function ($row) use ($scope, $status, $priority, $search, $tenantNames): bool {
                if ($scope === 'tenant' && $row->source !== 'tenant') {
                    return false;
                }
                if ($scope === 'escalated' && $row->source !== 'customer') {
                    return false;
                }
                if ($status !== '' && $status !== 'all' && $row->status !== $status) {
                    return false;
                }
                if ($priority !== '' && $priority !== 'all' && $row->priority !== $priority) {
                    return false;
                }
                if ($search !== '') {
                    $tName = (string) ($tenantNames[$row->tenant_id] ?? '');
                    $hay = mb_strtolower("{$row->ticket_number} {$row->subject} {$row->requester_name} {$tName} {$row->category} {$row->affected_module}");
                    if (! str_contains($hay, $search)) {
                        return false;
                    }
                }

                return true;
            })->values();

            return [
                'tickets' => $this->presentMany($filtered, viewerScope: 'platform'),
                'summary' => $summary,
                'categories' => [
                    'tenant' => array_values(self::TENANT_CATEGORIES),
                    'customer' => array_values(self::CUSTOMER_CATEGORIES),
                ],
            ];
        });

        return ApiResponse::ok($payload);
    }

    public function platformShow(string $ticketId): JsonResponse
    {
        $ticket = app(TenantContext::class)->withoutTenantScope(function () use ($ticketId): ?array {
            $row = DB::table('support_tickets')->where('id', $ticketId)->first();
            if (! $row) {
                return null;
            }

            return $this->presentTicket($row, includeMessages: true, viewerScope: 'platform');
        });

        if (! $ticket) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }

        return ApiResponse::ok($ticket);
    }

    public function platformReply(Request $request, string $ticketId): JsonResponse
    {
        $data = $request->validate([
            'body' => ['required', 'string', 'min:1', 'max:5000'],
            'is_internal_note' => ['nullable', 'boolean'],
            'next_status' => ['nullable', Rule::in(['open', 'in_progress', 'waiting_customer', 'escalated', 'resolved', 'closed'])],
        ]);

        $ticket = app(TenantContext::class)->withoutTenantScope(function () use ($request, $ticketId, $data): ?array {
            $row = DB::table('support_tickets')->where('id', $ticketId)->first();
            if (! $row) {
                return null;
            }

            $actor = $request->user();
            $now = now();
            $isInternal = ! empty($data['is_internal_note']);

            DB::table('support_ticket_messages')->insert([
                'id' => (string) Str::uuid7(),
                'ticket_id' => $row->id,
                'tenant_id' => $row->tenant_id,
                'sender_type' => 'platform',
                'sender_user_id' => $actor?->id ? (string) $actor->id : null,
                'sender_name' => $actor?->name ? "{$actor->name} (Super Admin)" : 'SelfX Platform Support',
                'body' => trim($data['body']),
                'is_internal_note' => $isInternal,
                'created_at' => $now,
                'updated_at' => $now,
            ]);

            $nextStatus = $data['next_status'] ?? null;
            if (! $nextStatus && ! $isInternal && in_array($row->status, ['open', 'escalated'], true)) {
                $nextStatus = 'in_progress';
            }

            $updates = ['updated_at' => $now];
            if ($nextStatus) {
                $updates['status'] = $nextStatus;
                if (in_array($nextStatus, ['resolved', 'closed'], true)) {
                    $updates['resolved_at'] = $now;
                }
            }
            DB::table('support_tickets')->where('id', $row->id)->update($updates);

            $fresh = DB::table('support_tickets')->where('id', $row->id)->first();

            return $this->presentTicket($fresh, includeMessages: true, viewerScope: 'platform');
        });

        if (! $ticket) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }

        return ApiResponse::ok($ticket);
    }

    public function platformUpdate(Request $request, string $ticketId): JsonResponse
    {
        $data = $request->validate([
            'status' => ['sometimes', Rule::in(['open', 'in_progress', 'waiting_customer', 'escalated', 'resolved', 'closed'])],
            'priority' => ['sometimes', Rule::in(['low', 'medium', 'high', 'urgent'])],
            'handler_level' => ['sometimes', Rule::in(['tenant', 'platform'])],
            'resolution_summary' => ['sometimes', 'nullable', 'string', 'max:2000'],
        ]);

        $ticket = app(TenantContext::class)->withoutTenantScope(function () use ($ticketId, $data): ?array {
            $row = DB::table('support_tickets')->where('id', $ticketId)->first();
            if (! $row) {
                return null;
            }

            $now = now();
            $updates = ['updated_at' => $now];
            if (isset($data['status'])) {
                $updates['status'] = $data['status'];
                $updates['resolved_at'] = in_array($data['status'], ['resolved', 'closed'], true) ? $now : null;
            }
            if (isset($data['priority'])) {
                $updates['priority'] = $data['priority'];
            }
            if (isset($data['handler_level'])) {
                $updates['handler_level'] = $data['handler_level'];
            }
            if (array_key_exists('resolution_summary', $data)) {
                $updates['resolution_summary'] = $data['resolution_summary'];
            }

            DB::table('support_tickets')->where('id', $row->id)->update($updates);
            $fresh = DB::table('support_tickets')->where('id', $row->id)->first();

            return $this->presentTicket($fresh, includeMessages: true, viewerScope: 'platform');
        });

        if (! $ticket) {
            return ApiResponse::error('resource.not_found', 'Ticket not found.', 404);
        }

        return ApiResponse::ok($ticket);
    }

    /**
     * @param  Collection<int, object>  $rows
     * @param  'public'|'tenant'|'platform'  $viewerScope
     * @return list<array<string, mixed>>
     */
    private function presentMany($rows, string $viewerScope = 'public'): array
    {
        if ($rows->isEmpty()) {
            return [];
        }

        $publicView = $viewerScope === 'public';
        $tenantIds = $rows->pluck('tenant_id')->filter()->unique()->values();
        $storeIds = $rows->pluck('store_id')->filter()->unique()->values();
        $ticketIds = $rows->pluck('id')->values();

        $tenants = $tenantIds->isNotEmpty()
            ? DB::table('tenants')->whereIn('id', $tenantIds)->get(['id', 'name', 'slug'])->keyBy('id')
            : collect();
        $stores = $storeIds->isNotEmpty()
            ? DB::table('stores')->whereIn('id', $storeIds)->get(['id', 'name', 'public_slug'])->keyBy('id')
            : collect();

        // CRIT-09 / CRIT-31: Public hides ALL internal notes; Tenant hides ALL non-tenant (e.g. platform Super Admin) internal notes
        $msgsByTicket = DB::table('support_ticket_messages')
            ->whereIn('ticket_id', $ticketIds)
            ->when($viewerScope === 'public', fn ($q) => $q->where('is_internal_note', false))
            ->when($viewerScope === 'tenant', fn ($q) => $q->where(function ($sub): void {
                $sub->where('is_internal_note', false)
                    ->orWhere('sender_type', 'tenant');
            }))
            ->orderBy('created_at')
            ->get()
            ->groupBy('ticket_id');

        return $rows->map(function (object $row) use ($tenants, $stores, $msgsByTicket, $publicView): array {
            $msgs = ($msgsByTicket->get($row->id) ?? collect())->map(fn ($m) => [
                'id' => $m->id,
                'sender_type' => $m->sender_type,
                'sender_name' => $m->sender_name,
                'body' => $m->body,
                'is_internal_note' => (bool) $m->is_internal_note,
                'created_at' => IsoTime::toIso($m->created_at),
            ])->values()->all();

            return $this->formatRow(
                $row,
                $row->tenant_id ? ($tenants->get($row->tenant_id) ?? null) : null,
                $row->store_id ? ($stores->get($row->store_id) ?? null) : null,
                $msgs,
                $publicView,
            );
        })->all();
    }

    /**
     * @param  'public'|'tenant'|'platform'  $viewerScope
     */
    private function presentTicket(object $row, bool $includeMessages, string $viewerScope = 'public'): array
    {
        $publicView = $viewerScope === 'public';
        $tenant = $row->tenant_id ? DB::table('tenants')->where('id', $row->tenant_id)->first(['id', 'name', 'slug']) : null;
        $store = $row->store_id ? DB::table('stores')->where('id', $row->store_id)->first(['id', 'name', 'public_slug']) : null;

        $msgs = [];
        if ($includeMessages) {
            // CRIT-09 / CRIT-31: Public hides ALL internal notes; Tenant hides ALL non-tenant (e.g. platform Super Admin) internal notes
            $msgs = DB::table('support_ticket_messages')
                ->where('ticket_id', $row->id)
                ->when($viewerScope === 'public', fn ($q) => $q->where('is_internal_note', false))
                ->when($viewerScope === 'tenant', fn ($q) => $q->where(function ($sub): void {
                    $sub->where('is_internal_note', false)
                        ->orWhere('sender_type', 'tenant');
                }))
                ->orderBy('created_at')
                ->get()
                ->map(fn ($m) => [
                    'id' => $m->id,
                    'sender_type' => $m->sender_type,
                    'sender_name' => $m->sender_name,
                    'body' => $m->body,
                    'is_internal_note' => (bool) $m->is_internal_note,
                    'created_at' => IsoTime::toIso($m->created_at),
                ])->values()->all();
        }

        return $this->formatRow($row, $tenant, $store, $msgs, $publicView);
    }

    /**
     * @param  list<array<string, mixed>>  $msgs
     * @return array<string, mixed>
     */
    private function formatRow(object $row, ?object $tenant, ?object $store, array $msgs, bool $publicView): array
    {
        $catMeta = self::CUSTOMER_CATEGORIES[$row->category]
            ?? self::TENANT_CATEGORIES[$row->category]
            ?? ['label' => Str::headline((string) $row->category)];

        return [
            'id' => (string) $row->id,
            'ticket_number' => $row->ticket_number,
            'tenant_id' => $publicView ? null : $row->tenant_id,
            'tenant_name' => $tenant?->name,
            'tenant_slug' => $tenant?->slug,
            'store_id' => $publicView ? null : $row->store_id,
            'store_name' => $store?->name,
            'store_slug' => $store?->public_slug,
            'source' => $row->source,
            'handler_level' => $row->handler_level,
            'category' => $row->category,
            'category_label' => $catMeta['label'] ?? $row->category,
            'sub_category' => $row->sub_category,
            'affected_module' => $row->affected_module,
            'subject' => $row->subject,
            'description' => $row->description,
            'priority' => $row->priority,
            'status' => $row->status,
            'requester_name' => $row->requester_name,
            'requester_email' => $row->requester_email,
            'requester_phone' => $row->requester_phone,
            'order_number' => $row->order_number,
            'escalated_at' => IsoTime::toIso($row->escalated_at),
            'escalation_reason' => $publicView ? null : $row->escalation_reason,
            'resolved_at' => IsoTime::toIso($row->resolved_at),
            'resolution_summary' => $row->resolution_summary,
            'public_tracking_token' => $publicView ? $row->public_tracking_token : null,
            'messages_count' => count($msgs),
            'last_message_preview' => $msgs !== [] ? Str::limit((string) end($msgs)['body'], 110) : Str::limit((string) $row->description, 110),
            'messages' => $msgs,
            'created_at' => IsoTime::toIso($row->created_at),
            'updated_at' => IsoTime::toIso($row->updated_at),
        ];
    }

    private function nextTicketNumber(): string
    {
        $prefix = 'TKT-'.now()->format('ym').'-';
        do {
            $candidate = $prefix.strtoupper(Str::random(4));
        } while (DB::table('support_tickets')->where('ticket_number', $candidate)->exists());

        return $candidate;
    }
}
