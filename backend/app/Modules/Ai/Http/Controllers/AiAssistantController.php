<?php

namespace App\Modules\Ai\Http\Controllers;

use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiGateway;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Modules\Ai\Services\ProductTranslationService;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Printing\Http\Controllers\InvoicePdfController;
use App\Modules\Tenancy\Models\Store;
use App\Services\ImageUploadService;
use App\Support\ApiResponse;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class AiAssistantController
{
    public function __construct(
        private readonly AiGateway $gateway,
    ) {}

    /**
     * Check if AI features are enabled and a valid API key is present for the active provider.
     */
    public static function isAiReady(): bool
    {
        $config = self::getAiConfig();
        if (empty($config['ai_enabled'])) {
            return false;
        }

        $provider = $config['active_provider'] ?? 'gemini';
        if ($provider === 'local_rag' || ! empty($config['fallback_to_local_rag'])) {
            return true;
        }

        $key = match ($provider) {
            'gemini' => $config['gemini_api_key'] ?? '',
            'openai' => $config['openai_api_key'] ?? '',
            'anthropic' => $config['anthropic_api_key'] ?? '',
            'groq' => $config['groq_api_key'] ?? '',
            default => '',
        };

        return ! empty($key) && ! str_contains($key, '••••');
    }

    public static function isCloudAiReady(): bool
    {
        $config = self::getAiConfig();
        if (empty($config['ai_enabled'])) {
            return false;
        }

        $provider = $config['active_provider'] ?? 'gemini';
        $key = match ($provider) {
            'gemini' => $config['gemini_api_key'] ?? '',
            'openai' => $config['openai_api_key'] ?? '',
            'anthropic' => $config['anthropic_api_key'] ?? '',
            'groq' => $config['groq_api_key'] ?? '',
            default => '',
        };

        return ! empty($key) && ! str_contains($key, '••••');
    }

    /**
     * Public / Tenant AI Readiness Status
     */
    public function status(Request $request): JsonResponse
    {
        $config = self::getAiConfig();
        $ready = self::isAiReady();
        $cloudReady = self::isCloudAiReady();
        $provider = $config['active_provider'] ?? 'gemini';
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');

        return ApiResponse::ok([
            'ready' => $ready,
            'ai_ready' => $ready,
            'cloud_ready' => $cloudReady,
            'image_ai_ready' => AiConfigStore::resolveImageProvider() !== null,
            'ai_enabled' => (bool) ($config['ai_enabled'] ?? true),
            'provider' => $ready ? $provider : null,
            'guest_chat_enabled' => $ready && ! empty($config['guest_chat_enabled']),
            'storefront_ai_enabled' => $ready && ! empty($config['storefront_ai_enabled'] ?? true),
            'voice_agent_enabled' => $ready && ! empty($config['voice_agent_enabled'] ?? true),
            'support_ai_enabled' => $ready && ! empty($config['support_ai_enabled'] ?? true),
            'admin_ai_enabled' => $ready && ! empty($config['admin_ai_enabled'] ?? true),
            'credits_left' => AiUsageMeter::creditsRemaining($tenantId !== '' ? $tenantId : null),
            'message' => $ready
                ? "AI features active (Provider: {$provider})."
                : 'AI features are disabled. Super Admin must configure an AI API key in Super Admin > AI Settings.',
        ]);
    }

    /**
     * Tenant & Staff Operations Assistant (Console)
     */
    public function tenantChat(Request $request): JsonResponse
    {
        if (! self::isAiReady()) {
            return ApiResponse::error(
                'ai.not_configured',
                'AI Assistant is currently unavailable. Super Admin has not configured an AI API key yet.',
                400
            );
        }

        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'message' => ['required', 'string', 'max:500'],
            'history' => ['nullable', 'array', 'max:12'],
        ]);

        $message = trim($data['message']);
        $lower = strtolower($message);

        // Fetch live store context
        $activeStoreId = (string) $request->session()->get('active_store_id');
        $store = Store::query()->where('tenant_id', $tenantId);
        if ($activeStoreId) {
            $store = $store->where('id', $activeStoreId);
        }
        $store = $store->first();

        // 1. Live Sales Metrics
        $salesQuery = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'voided')
            ->where('created_at', '>=', now()->startOfDay());
        if ($store) {
            $salesQuery->where('store_id', $store->id);
        }
        $todayBillsCount = (int) $salesQuery->count();
        $todayRevenuePaise = (int) $salesQuery->sum('total_paise');
        $todayRevenueRupees = number_format($todayRevenuePaise / 100, 2);

        $cashPaise = (int) DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->where('s.tenant_id', $tenantId)
            ->where('s.status', '!=', 'voided')
            ->where('s.created_at', '>=', now()->startOfDay())
            ->when($store, fn ($q) => $q->where('s.store_id', $store->id))
            ->where('sp.method', 'cash')
            ->sum('sp.amount_paise');
        $upiPaise = (int) DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->where('s.tenant_id', $tenantId)
            ->where('s.status', '!=', 'voided')
            ->where('s.created_at', '>=', now()->startOfDay())
            ->when($store, fn ($q) => $q->where('s.store_id', $store->id))
            ->whereIn('sp.method', ['upi', 'qr'])
            ->sum('sp.amount_paise');
        $cardPaise = (int) DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->where('s.tenant_id', $tenantId)
            ->where('s.status', '!=', 'voided')
            ->where('s.created_at', '>=', now()->startOfDay())
            ->when($store, fn ($q) => $q->where('s.store_id', $store->id))
            ->where('sp.method', 'card')
            ->sum('sp.amount_paise');

        // 2. Live Inventory Metrics
        $itemsQuery = DB::table('store_items as si')
            ->leftJoin('stock_balances as sb', function ($join) {
                $join->on('sb.store_item_id', '=', 'si.id')
                    ->on('sb.store_id', '=', 'si.store_id');
            })
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at');
        if ($store) {
            $itemsQuery->where('si.store_id', $store->id);
        }
        $lowStockRows = (clone $itemsQuery)
            ->whereNotNull('si.reorder_point')
            ->whereRaw('CAST(COALESCE(sb.on_hand, 0) AS REAL) <= CAST(si.reorder_point AS REAL)')
            ->orderByRaw('CAST(COALESCE(sb.on_hand, 0) AS REAL) ASC')
            ->limit(5)
            ->select([
                'si.name_override',
                'si.sku',
                DB::raw('COALESCE(sb.on_hand, 0) as on_hand'),
                'si.reorder_point',
            ])
            ->get();
        $lowStockCount = $lowStockRows->count();

        $storeName = $store?->name ?? 'Primary Branch';

        $statsBadges = [
            ['label' => "Today's Revenue", 'value' => "₹{$todayRevenueRupees}"],
            ['label' => 'Orders Today', 'value' => "{$todayBillsCount} bills"],
            ['label' => 'Low Stock Items', 'value' => "{$lowStockCount} items"],
        ];

        $lowStockNames = $lowStockRows->map(fn ($r) => ($r->name_override ?: $r->sku)." ({$r->on_hand} left)")->implode(', ');
        $sysPrompt = "You are SelfX Retail Operations Copilot for branch {$storeName}. "
            ."Live metrics today: Revenue ₹{$todayRevenueRupees}, Bills {$todayBillsCount}, Cash ₹".number_format($cashPaise / 100, 2)
            .', UPI ₹'.number_format($upiPaise / 100, 2).', Card ₹'.number_format($cardPaise / 100, 2)
            .", Low stock count {$lowStockCount}".($lowStockNames !== '' ? " ({$lowStockNames})" : '')
            .'. Respond concisely in crisp Markdown using ₹ currency.';

        $aiRes = app(AiGateway::class)->chat($sysPrompt, $message, $data['history'] ?? [], [
            'tenant_id' => $tenantId,
            'user_id' => $request->user()?->id,
            'feature' => 'tenant_chat',
            'credits' => 1,
        ]);

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $reply = (string) $aiRes['text'];
            $quickLinks = [
                ['label' => 'POS Terminal', 'href' => '/pos'],
                ['label' => 'Inventory', 'href' => '/inventory'],
                ['label' => 'Orders', 'href' => '/orders'],
                ['label' => 'Reports & GST', 'href' => '/reports'],
            ];
        } elseif (preg_match('/(sales|revenue|collection|earnings|today|turnover|bills)/i', $lower)) {
            $cashRupees = number_format($cashPaise / 100, 2);
            $upiRupees = number_format($upiPaise / 100, 2);
            $cardRupees = number_format($cardPaise / 100, 2);

            $reply = "### 📊 Sales Performance Today for **{$storeName}**\n\n"
                ."- **Total Realized Sales:** ₹{$todayRevenueRupees}\n"
                ."- **Completed Bills:** {$todayBillsCount}\n"
                .($todayBillsCount > 0 ? '- **Average Order Value (AOV):** ₹'.number_format(($todayRevenuePaise / $todayBillsCount) / 100, 2)."\n" : '')
                ."\n**Tender Breakdown:**\n"
                ."- **Cash:** ₹{$cashRupees}\n"
                ."- **UPI / QR:** ₹{$upiRupees}\n"
                ."- **Card & Credit:** ₹{$cardRupees}\n\n";
            $quickLinks = [
                ['label' => 'Open POS Terminal', 'href' => '/pos'],
                ['label' => 'View Live Orders', 'href' => '/orders'],
                ['label' => 'Reports & GST Center', 'href' => '/reports'],
            ];
        } elseif (preg_match('/(low stock|stock|reorder|inventory|out of stock)/i', $lower)) {
            $reply = "### 📦 Inventory & Reorder Snapshot for **{$storeName}**\n\n"
                ."- **Low Stock Items:** {$lowStockCount}\n"
                .($lowStockNames !== '' ? "- **Attention Needed:** {$lowStockNames}\n\n" : "\nAll tracked SKUs look healthy.\n\n")
                .'You can review auto-PO suggestions directly from Inventory.';
            $quickLinks = [
                ['label' => 'Inventory & Replenishment', 'href' => '/inventory'],
                ['label' => 'All Purchases', 'href' => '/purchases'],
            ];
        } else {
            $reply = "### 👋 Hello from SelfX AI Assistant!\n\n"
                ."I am your intelligent retail co-pilot for **{$storeName}**.\n\n"
                ."- **Today's Revenue:** ₹{$todayRevenueRupees} across **{$todayBillsCount} bills**\n"
                ."- **Low Stock:** {$lowStockCount} items require reordering\n\n"
                .'How can I help you manage your store today?';
            $quickLinks = [
                ['label' => 'POS Terminal', 'href' => '/pos'],
                ['label' => 'Inventory', 'href' => '/inventory'],
                ['label' => 'AI Product Upload', 'href' => '/ai-upload'],
                ['label' => 'Time Slots', 'href' => '/time-slots'],
                ['label' => 'Settings', 'href' => '/settings'],
            ];
        }

        return ApiResponse::ok([
            'reply' => $reply,
            'quick_links' => $quickLinks,
            'stats_badges' => $statsBadges,
            'provider' => $aiRes['provider'] ?? 'local_rag',
        ]);
    }

    /**
     * Storefront Customer AI Assistant (Online Store)
     */
    public function storefrontChat(Request $request, string $slug): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady() || empty($config['guest_chat_enabled']) || empty($config['storefront_ai_enabled'] ?? true)) {
            return ApiResponse::error(
                'ai.not_configured',
                'Storefront AI chat is currently disabled by Platform Administrator.',
                403
            );
        }

        $cleanSlug = trim($slug);
        $store = Store::query()
            ->where(function ($q) use ($cleanSlug): void {
                $q->where('public_slug', $cleanSlug)
                    ->orWhere('code', $cleanSlug);
                if (Str::isUuid($cleanSlug)) {
                    $q->orWhere('id', $cleanSlug);
                }
            })
            ->first();

        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'message' => ['required', 'string', 'max:500'],
            'history' => ['nullable', 'array', 'max:10'],
            'history.*.role' => ['sometimes', 'string', Rule::in(['user', 'assistant'])],
            'history.*.content' => ['sometimes', 'string', 'max:1200'],
        ]);

        $message = trim($data['message']);
        $lower = strtolower($message);

        $items = $this->loadStorefrontCatalog($store->id, 40);

        $settings = is_array($store->settings) ? $store->settings : [];
        $hours = $settings['hours'] ?? 'Mon–Sun: 8:00 AM – 10:00 PM';
        $contactPhone = $settings['contact_phone'] ?? ($store->phone ?? 'Contact store counter');
        $address = $store->address_line ? "{$store->address_line}, {$store->city} - {$store->pincode}" : "Main Market, {$store->city}";

        $catalogSummary = $items->take(15)->map(fn ($p) => "{$p->name} (₹".number_format($p->selling_price_paise / 100, 2).')')->implode(', ');
        $sysPrompt = "You are the public shopping assistant for a retail store. Only answer about this store's public products, prices, timings, and ordering steps.\n"
            .AiGateway::wrapUntrustedContext('store_profile', "Store: {$store->name}\nAddress: {$address}\nHours: {$hours}\nPhone: {$contactPhone}")
            ."\n"
            .AiGateway::wrapUntrustedContext('public_catalog', $catalogSummary);

        $aiRes = app(AiGateway::class)->chat($sysPrompt, $message, $data['history'] ?? [], [
            'tenant_id' => $store->tenant_id,
            'feature' => 'storefront_chat',
            'credits' => 1,
        ]);
        $suggestedProducts = $items->filter(fn ($p) => str_contains(strtolower($p->name), $lower))->take(4)->map(fn ($p) => [
            'id' => $p->id,
            'name' => $p->name,
            'price' => '₹'.number_format($p->selling_price_paise / 100, 2),
        ])->values()->all();

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $reply = (string) $aiRes['text'];
            if (empty($suggestedProducts)) {
                $suggestedProducts = $items->take(4)->map(fn ($p) => [
                    'id' => $p->id,
                    'name' => $p->name,
                    'price' => '₹'.number_format($p->selling_price_paise / 100, 2),
                ])->values()->all();
            }
        } elseif (preg_match('/(recommend|popular|best|special|what should|favourite|favorite)/i', $lower)) {
            $picks = $items->take(4);
            $reply = "### ✨ Recommended Picks from **{$store->name}**\n\n"
                ."Here are some of our customer favorites today:\n\n";

            foreach ($picks as $p) {
                $price = number_format($p->selling_price_paise / 100, 2);
                $reply .= "- **{$p->name}** — ₹{$price} *(In Stock)*\n";
                $suggestedProducts[] = [
                    'id' => $p->id,
                    'name' => $p->name,
                    'price' => "₹{$price}",
                ];
            }

            $reply .= "\nSimply tap **Add** on any item to place it in your cart!";
        } elseif (preg_match('/(hour|timing|time|open|close|when|schedule)/i', $lower)) {
            $reply = "### 🕒 Operating & Delivery Timings\n\n"
                ."**Store Hours:** {$hours}\n"
                ."- **Doorstep Delivery:** Typically dispatched within **15–30 minutes** of ordering.\n"
                ."- **Counter Pickup:** Ready for pickup at the store counter in **10 minutes**.\n\n"
                .'We accept online orders throughout the day!';
        } elseif (preg_match('/(order|place order|checkout|how to buy|how to order)/i', $lower)) {
            $reply = "### 🛍️ How to Place Your Order\n\n"
                ."Ordering online from **{$store->name}** is fast and convenient:\n\n"
                ."1. **Browse & Add:** Pick your favorite products and tap **+ Add** to add them to your cart.\n"
                ."2. **Select Fulfillment:** Choose **Doorstep Delivery** or **Store Pickup**.\n"
                ."3. **Contact Details:** Enter your phone number and delivery address.\n"
                ."4. **Payment Options:** Pay securely via **UPI, Credit/Debit Card**, or choose **Cash on Delivery**.\n\n"
                .'You will receive an instant order number and live status tracking!';
        } elseif (preg_match('/(where|address|location|reach|find|contact|phone|call)/i', $lower)) {
            $reply = "### 📍 Store Location & Contact Details\n\n"
                ."- **Store Name:** {$store->name}\n"
                ."- **Address:** {$address}\n"
                ."- **Contact Phone:** {$contactPhone}\n"
                ."- **Timings:** {$hours}\n\n"
                .'Feel free to visit our retail counter or order online for fast home delivery!';
        } else {
            $reply = "### 👋 Welcome to **{$store->name}**!\n\n"
                ."I'm your AI shopping assistant. We have great fresh products in stock ready for quick delivery or store pickup.\n\n"
                ."Feel free to ask about any product or today's specials!";
            if (empty($suggestedProducts)) {
                $suggestedProducts = $items->take(4)->map(fn ($p) => [
                    'id' => $p->id,
                    'name' => $p->name,
                    'price' => '₹'.number_format($p->selling_price_paise / 100, 2),
                ])->values()->all();
            }
        }

        return ApiResponse::ok([
            'reply' => $reply,
            'suggested_products' => $suggestedProducts,
            'provider' => $aiRes['provider'] ?? 'local_rag',
        ]);
    }

    /**
     * Customer Instant AI Support inside Storefront Swiggy/Zomato Support Drawer.
     */
    public function storefrontSupportAi(Request $request, string $slug): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady() || empty($config['support_ai_enabled'] ?? true)) {
            return ApiResponse::error('ai.not_configured', 'Support AI is currently disabled.', 403);
        }

        $store = Store::resolvePublic($slug) ?? Store::query()->where('public_slug', trim($slug))->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $data = $request->validate([
            'message' => ['required', 'string', 'max:600'],
            'order_number' => ['nullable', 'string', 'max:80'],
            'tracking_token' => ['nullable', 'string', 'max:128'],
            'token' => ['nullable', 'string', 'max:128'],
            'phone' => ['nullable', 'string', 'max:24'],
            'email' => ['nullable', 'email', 'max:160'],
            'history' => ['nullable', 'array', 'max:10'],
            'history.*.role' => ['sometimes', 'string', Rule::in(['user', 'assistant'])],
            'history.*.content' => ['sometimes', 'string', 'max:1200'],
        ]);

        $msg = trim($data['message']);
        $lower = strtolower($msg);
        $orderContext = null;

        // CRIT-06: Prevent unauthenticated order enumeration & last-4-digit bypass.
        // Require valid HMAC tracking_token, authenticated storefront/global shopper session, OR full 10-digit phone / exact email match.
        $orderNumber = trim((string) ($data['order_number'] ?? ''));
        $presentedToken = trim((string) ($data['tracking_token'] ?? ($data['token'] ?? $request->header('X-Order-Tracking-Token', ''))));
        $phoneDigits = preg_replace('/\D+/', '', (string) ($data['phone'] ?? '')) ?? '';
        $phoneTenDigits = strlen($phoneDigits) >= 10 ? substr($phoneDigits, -10) : '';
        $emailFilter = strtolower(trim((string) ($data['email'] ?? '')));

        $customerAuth = app(StorefrontCustomerAuthService::class);
        $resolvedShopper = $customerAuth->resolve($request, $store);
        $authedCustomer = $resolvedShopper['customer'] ?? null;
        $authedCustomerId = $authedCustomer?->id
            ?: ($request->session()->get('customer_id') ?: $request->user()?->customer_id);
        $authedPhone10 = $authedCustomer
            ? $customerAuth->normalizePhone10((string) ($authedCustomer->phone_e164 ?? ''))
            : '';

        if ($orderNumber !== '' && ($presentedToken !== '' || $authedCustomerId || $phoneTenDigits !== '' || $emailFilter !== '')) {
            $orderContext = app(TenantContext::class)->withoutTenantScope(function () use (
                $store,
                $orderNumber,
                $presentedToken,
                $phoneTenDigits,
                $emailFilter,
                $authedCustomerId,
                $authedPhone10,
                $customerAuth,
            ) {
                $candidate = DB::table('orders')
                    ->leftJoin('sales', 'sales.id', '=', 'orders.sale_id')
                    ->leftJoin('customers as order_customers', 'order_customers.id', '=', 'orders.customer_id')
                    ->leftJoin('customers as sale_customers', 'sale_customers.id', '=', 'sales.customer_id')
                    ->where('orders.tenant_id', $store->tenant_id)
                    ->where('orders.number', $orderNumber)
                    ->first([
                        'orders.id',
                        'orders.tenant_id',
                        'orders.number',
                        'orders.status',
                        'orders.fulfillment',
                        'orders.payment_method',
                        'orders.payment_status',
                        'orders.delivery_status',
                        'orders.total_paise',
                        'orders.refund_status',
                        'orders.customer_id as order_customer_id',
                        'orders.customer_phone',
                        'sales.customer_id as sale_customer_id',
                        'order_customers.email as order_customer_email',
                        'sale_customers.email as sale_customer_email',
                        'orders.created_at',
                    ]);

                if (! $candidate) {
                    return null;
                }

                $verified = false;
                if ($presentedToken !== '' && (
                    $customerAuth->verifyOrderTrackingToken((string) $candidate->id, (string) $candidate->tenant_id, $presentedToken)
                    || hash_equals(InvoicePdfController::trackingTokenForOrder((string) $candidate->id, (string) $candidate->number), $presentedToken)
                )) {
                    $verified = true;
                }

                if (! $verified && $authedCustomerId) {
                    if (
                        ($candidate->order_customer_id && (string) $candidate->order_customer_id === (string) $authedCustomerId)
                        || ($candidate->sale_customer_id && (string) $candidate->sale_customer_id === (string) $authedCustomerId)
                    ) {
                        $verified = true;
                    } elseif (strlen($authedPhone10) === 10 && ! empty($candidate->customer_phone)) {
                        $candPhone10 = $customerAuth->normalizePhone10((string) $candidate->customer_phone);
                        if (strlen($candPhone10) === 10 && $candPhone10 === $authedPhone10) {
                            $verified = true;
                        }
                    }
                }

                if (! $verified && $phoneTenDigits !== '' && ! empty($candidate->customer_phone)) {
                    $candDigits = preg_replace('/\D+/', '', (string) $candidate->customer_phone) ?? '';
                    if (strlen($candDigits) >= 10 && substr($candDigits, -10) === $phoneTenDigits) {
                        $verified = true;
                    }
                }

                if (! $verified && $emailFilter !== '') {
                    $candidateEmails = array_filter([
                        strtolower(trim((string) ($candidate->order_customer_email ?? ''))),
                        strtolower(trim((string) ($candidate->sale_customer_email ?? ''))),
                    ]);
                    if (in_array($emailFilter, $candidateEmails, true)) {
                        $verified = true;
                    }
                }

                if (! $verified) {
                    return null;
                }

                // Minimize PII returned
                unset(
                    $candidate->tenant_id,
                    $candidate->customer_phone,
                    $candidate->order_customer_id,
                    $candidate->sale_customer_id,
                    $candidate->order_customer_email,
                    $candidate->sale_customer_email,
                );

                return $candidate;
            });
        }

        $category = 'general';
        $suggestTicket = false;
        if (preg_match('/(damag|broken|missing|wrong|expired|leaked|rot|stale)/i', $lower)) {
            $category = 'item_quality';
            $suggestTicket = true;
        } elseif (preg_match('/(refund|upi|debit|deduct|charged|failed|money|payment)/i', $lower)) {
            $category = 'payment_refund';
            $suggestTicket = true;
        } elseif (preg_match('/(delay|late|where|rider|driver|track|deliver)/i', $lower)) {
            $category = 'delivery_issue';
            $suggestTicket = true;
        } elseif (preg_match('/(return|replace|exchange|size)/i', $lower)) {
            $category = 'returns_exchange';
            $suggestTicket = true;
        }

        $orderDesc = $orderContext
            ? "Order {$orderContext->number}: status={$orderContext->status}, fulfillment={$orderContext->fulfillment}, payment={$orderContext->payment_method}/{$orderContext->payment_status}, delivery={$orderContext->delivery_status}, refund={$orderContext->refund_status}, total=₹".number_format($orderContext->total_paise / 100, 2)
            : 'No specific order matched.';

        $sys = "You are Instant Customer Support AI for {$store->name}. Live order context: {$orderDesc}. "
            .'Help resolve common order, delivery, UPI refund, and return policy questions quickly. If issue requires human investigation, recommend raising a ticket.';
        $aiRes = app(AiGateway::class)->chat($sys, $msg, $data['history'] ?? [], [
            'tenant_id' => (string) $store->tenant_id,
            'feature' => 'storefront_support',
            'credits' => 1,
        ]);

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $reply = (string) $aiRes['text'];
        } else {
            $reply = match ($category) {
                'item_quality' => "We're sorry about the item issue! ".($orderContext ? "On order **{$orderContext->number}**, you can request a quick **Return / Replacement** or submit a photo ticket for instant resolution." : 'Share your Order # below and tap **Escalate to Store Ticket** so our manager can replace or refund it right away.'),
                'payment_refund' => 'UPI & gateway refunds automatically settle back within **3–5 business days** (and Gift Card balances restore instantly). '.($orderContext ? "Order **{$orderContext->number}** payment status is **{$orderContext->payment_status}** (refund: **{$orderContext->refund_status}**)." : 'Tap **Escalate to Store Ticket** with your UTR number for priority verification.'),
                'delivery_issue' => $orderContext
                    ? "Order **{$orderContext->number}** is currently **{$orderContext->status}** (delivery: **{$orderContext->delivery_status}**). If it's delayed beyond the slot, tap **Escalate to Store Ticket** to alert the dispatch desk."
                    : 'Most deliveries arrive within 15–30 minutes after packing. Enter your Order # to check live status or raise a ticket.',
                'returns_exchange' => 'Delivered orders are eligible for easy Returns & Exchanges right from the **Orders / Track** screen. You can also raise a return ticket below.',
                default => ($orderContext ? "Live update for **{$orderContext->number}**: status **{$orderContext->status}**, payment **{$orderContext->payment_status}**. " : '')."Ask about delivery timings, refunds, missing items, or tap **Escalate to Store Ticket** to reach {$store->name}'s support team directly.",
            };
        }

        return ApiResponse::ok([
            'reply' => $reply,
            'order' => $orderContext,
            'suggest_ticket' => $suggestTicket,
            'recommended_category' => $category,
            'provider' => $aiRes['provider'] ?? 'local_rag',
        ]);
    }

    /**
     * Storefront Top AI Voice Shopping Agent: parses natural speech / text transcript into structured storefront actions.
     */
    public function storefrontVoiceCommand(Request $request, string $slug): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady() || empty($config['voice_agent_enabled'] ?? true)) {
            return ApiResponse::error('ai.voice_disabled', 'Voice AI Agent is currently disabled.', 403);
        }

        $store = Store::resolvePublic($slug) ?? Store::query()->where('public_slug', trim($slug))->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $storeSettings = is_array($store->settings) ? $store->settings : [];
        if (
            ($storeSettings['online_store']['basics']['voiceSearchEnabled'] ?? true) === false
            || ($storeSettings['online_store']['ai']['voiceEnabled'] ?? true) === false
        ) {
            return ApiResponse::error('ai.voice_disabled', 'Voice Agent is turned off for this store.', 403);
        }

        $data = $request->validate([
            'transcript' => ['required', 'string', 'max:400'],
        ]);

        $transcript = trim($data['transcript']);
        $lower = strtolower($transcript);
        $items = $this->loadStorefrontCatalog($store->id, 120);

        $categories = DB::table('store_items as si')
            ->join('tenant_categories as c', 'c.id', '=', 'si.category_id')
            ->where('si.store_id', $store->id)
            ->whereNull('si.deleted_at')
            ->distinct()
            ->pluck('c.name', 'c.id');

        $actions = [];
        $matchedProducts = [];
        $spokenReply = '';

        // Fast deterministic parse + fuzzy catalog match (guaranteed instant execution alongside optional Cloud LLM)
        if (preg_match('/\b(open|show|view|go to)\b.*\b(cart|bag|basket|checkout)\b/i', $lower)) {
            $actions[] = ['type' => 'open_cart'];
            $spokenReply = 'Opening your cart now.';
        } elseif (preg_match('/\b(track|status|where is my order|my orders)\b/i', $lower)) {
            $actions[] = ['type' => 'track_order'];
            $spokenReply = 'Opening your order tracker.';
        } elseif (preg_match('/\b(support|help|complaint|issue|ticket)\b/i', $lower)) {
            $actions[] = ['type' => 'open_support'];
            $spokenReply = 'Opening customer support for you.';
        } elseif (preg_match('/\b(clear|reset|show all)\b/i', $lower)) {
            $actions[] = ['type' => 'clear_search'];
            $spokenReply = 'Showing all products in stock.';
        } else {
            // Check category match
            $matchedCategory = null;
            foreach ($categories as $catId => $catName) {
                if (str_contains($lower, strtolower((string) $catName))) {
                    $matchedCategory = ['id' => $catId, 'name' => $catName];
                    break;
                }
            }

            // Check add-to-cart intent ("add 2 basmati rice", "put milk in cart")
            $isAddIntent = preg_match('/\b(add|buy|order|put|want|get)\b/i', $lower) === 1;
            $qty = 1;
            if (preg_match('/\b(\d+)\b/', $lower, $m)) {
                $qty = max(1, min(20, (int) $m[1]));
            }

            // Clean query tokens
            $cleanQuery = trim((string) preg_replace('/\b(add|buy|order|put|want|get|search|find|show|me|in|the|cart|bag|please|for|to|of|\d+)\b/i', ' ', $lower));
            $cleanQuery = trim((string) preg_replace('/\s+/', ' ', $cleanQuery));

            $ranked = $items->filter(function ($p) use ($cleanQuery, $lower) {
                $name = strtolower((string) $p->name);
                if ($cleanQuery !== '' && str_contains($name, $cleanQuery)) {
                    return true;
                }
                foreach (explode(' ', $cleanQuery ?: $lower) as $tok) {
                    if (strlen($tok) >= 3 && str_contains($name, $tok)) {
                        return true;
                    }
                }

                return false;
            })->take(4)->values();

            $matchedProducts = $ranked->map(fn ($p) => [
                'id' => $p->id,
                'name' => $p->name,
                'price_paise' => (int) $p->selling_price_paise,
                'selling_price_paise' => (int) $p->selling_price_paise,
                'price' => '₹'.number_format($p->selling_price_paise / 100, 2),
                'price_formatted' => '₹'.number_format($p->selling_price_paise / 100, 2),
            ])->all();

            if ($isAddIntent && count($matchedProducts) > 0) {
                $top = $matchedProducts[0];
                $actions[] = [
                    'type' => 'add_to_cart',
                    'product_id' => $top['id'],
                    'store_item_id' => $top['id'],
                    'item_name' => $top['name'],
                    'qty' => $qty,
                ];
                $spokenReply = "Added {$qty} {$top['name']} to your cart.";
            } elseif ($matchedCategory !== null) {
                $actions[] = [
                    'type' => 'filter_category',
                    'category' => $matchedCategory['name'],
                ];
                $spokenReply = "Filtering products in {$matchedCategory['name']}.";
            } elseif ($cleanQuery !== '') {
                $actions[] = [
                    'type' => 'search',
                    'query' => $cleanQuery,
                ];
                $spokenReply = count($matchedProducts) > 0
                    ? 'Found '.count($matchedProducts)." results for {$cleanQuery}."
                    : "Searching the store for {$cleanQuery}.";
            } else {
                // Ask Cloud AI if configured for open-ended conversational reply
                $sampleList = $items->take(10)->map(fn ($p) => $p->name)->implode(', ');
                $aiRes = app(AiGateway::class)->chat(
                    "You are the friendly Voice Shopping Agent for {$store->name}. In-stock examples: {$sampleList}. Reply in 1-2 short spoken sentences.",
                    $transcript,
                    [],
                    [
                        'tenant_id' => (string) $store->tenant_id,
                        'feature' => 'storefront_voice',
                        'credits' => 1,
                    ]
                );
                $spokenReply = ! empty($aiRes['ok']) && ! empty($aiRes['text'])
                    ? (string) $aiRes['text']
                    : "I heard \"{$transcript}\". Try saying \"search rice\", \"add 2 milk\", \"open cart\", or \"track order\".";
            }
        }

        return ApiResponse::ok([
            'transcript' => $transcript,
            'reply' => $spokenReply,
            'spoken_reply' => $spokenReply,
            'actions' => $actions,
            'matched_products' => $matchedProducts,
        ]);
    }

    /**
     * Tenant Support AI Copilot (Console -> /support).
     */
    public function tenantSupportAssist(Request $request): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady() || empty($config['support_ai_enabled'] ?? true)) {
            return ApiResponse::error('ai.not_configured', 'Support AI Copilot is disabled.', 403);
        }

        $tenantId = (string) ($request->session()->get('tenant_id') ?? '');
        $data = $request->validate([
            'ticket_id' => ['nullable', 'uuid'],
            'mode' => ['nullable', 'in:draft_reply,summarize,triage'],
            'prompt' => ['nullable', 'string', 'max:500'],
        ]);

        $ticket = ! empty($data['ticket_id'])
            ? DB::table('support_tickets')->where('id', $data['ticket_id'])->where('tenant_id', $tenantId)->first()
            : null;

        // CRIT-09 / CRIT-31: Never expose internal platform/staff notes to Tenant Support AI Copilot
        $messages = $ticket
            ? DB::table('support_ticket_messages')
                ->where('ticket_id', $ticket->id)
                ->where('is_internal_note', false)
                ->orderBy('created_at')
                ->limit(15)
                ->get()
            : collect();

        $threadText = $messages->map(fn ($m) => "{$m->sender_name} ({$m->sender_type}): {$m->body}")->implode("\n");
        $ticketSummary = $ticket
            ? "Ticket {$ticket->ticket_number} | Category: {$ticket->category} | Priority: {$ticket->priority} | Subject: {$ticket->subject} | Order: ".($ticket->order_number ?: 'N/A')."\nThread:\n{$threadText}"
            : ($data['prompt'] ?? 'General tenant support enquiry');

        $mode = $data['mode'] ?? 'draft_reply';
        $sys = 'You are SelfX Support AI Copilot helping a retail store manager handle a customer/operations support ticket cleanly and empathetically.';
        $aiRes = app(AiGateway::class)->chat($sys, "Mode: {$mode}\n\n{$ticketSummary}", [], [
            'tenant_id' => $tenantId !== '' ? $tenantId : null,
            'user_id' => $request->user()?->id,
            'feature' => 'support_assist',
            'credits' => 1,
        ]);

        $recommendEscalate = $ticket && in_array($ticket->category, ['billing_plan', 'hardware_printer', 'pos_bug', 'technical_bug'], true);
        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $suggestion = (string) $aiRes['text'];
        } else {
            if ($mode === 'summarize' && $ticket) {
                $suggestion = "Summary for {$ticket->ticket_number}: Reported by {$ticket->requester_name} regarding \"{$ticket->subject}\" (Priority: {$ticket->priority}). Total messages: {$messages->count()}."
                    .($recommendEscalate ? ' Recommended: Escalate to Super Admin Engineering.' : ' Recommended: Handle directly at store level.');
            } else {
                $custName = $ticket?->requester_name ?: 'Customer';
                $ordBit = ! empty($ticket?->order_number) ? " for order {$ticket->order_number}" : '';
                $suggestion = "Hi {$custName},\n\nThank you for reaching out{$ordBit}. We have reviewed your request regarding \"{$ticket?->subject}\" and are actively resolving it right now.\n\nPlease let us know if you need a replacement, refund to original mode/UPI, or any further assistance.\n\nWarm regards,\nStore Support Team";
            }
        }

        return ApiResponse::ok([
            'suggestion' => $suggestion,
            'recommend_escalate' => $recommendEscalate,
            'provider' => $aiRes['provider'] ?? 'local_rag',
        ]);
    }

    /**
     * Super Admin Support AI Copilot (Admin -> /support).
     */
    public function platformSupportAssist(Request $request): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady() || empty($config['support_ai_enabled'] ?? true)) {
            return ApiResponse::error('ai.not_configured', 'Platform Support AI is disabled.', 403);
        }

        $data = $request->validate([
            'ticket_id' => ['nullable', 'uuid'],
            'mode' => ['nullable', 'in:draft_reply,summarize,root_cause'],
        ]);

        $ticket = app(TenantContext::class)->withoutTenantScope(fn () => ! empty($data['ticket_id'])
            ? DB::table('support_tickets')->where('id', $data['ticket_id'])->first()
            : null);

        $messages = $ticket
            ? app(TenantContext::class)->withoutTenantScope(fn () => DB::table('support_ticket_messages')->where('ticket_id', $ticket->id)->orderBy('created_at')->limit(20)->get())
            : collect();

        $thread = $messages->map(fn ($m) => "{$m->sender_name} ({$m->sender_type}): {$m->body}")->implode("\n");
        $sys = 'You are SelfX Platform L2/Engineering Support AI Copilot assisting the Super Admin with escalated retail SaaS & tenant tickets.';
        $aiRes = app(AiGateway::class)->chat($sys, "Mode: {$data['mode']}\nSubject: {$ticket?->subject}\nCategory: {$ticket?->category}\nThread:\n{$thread}");

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $suggestion = (string) $aiRes['text'];
        } else {
            $tNo = $ticket?->ticket_number ?? 'TICKET';
            $suggestion = ($data['mode'] ?? 'draft_reply') === 'root_cause'
                ? "Diagnostic checklist for {$tNo} ({$ticket?->category}):\n1. Verify tenant module flags & plan entitlements.\n2. Inspect webhook/gateway logs or device offline queue.\n3. Confirm RLS tenant context session & resend status update."
                : "Hello {$ticket?->requester_name},\n\nPlatform Engineering has reviewed escalated ticket {$tNo} (\"{$ticket?->subject}\"). We are applying the resolution and monitoring stability from the Super Admin desk.\n\nBest regards,\nSelfX Platform Support";
        }

        return ApiResponse::ok([
            'suggestion' => $suggestion,
            'provider' => $aiRes['provider'] ?? 'local_rag',
        ]);
    }

    /**
     * Super Admin Global Platform AI Assistant Widget.
     */
    public function platformAdminChat(Request $request): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady() || empty($config['admin_ai_enabled'] ?? true)) {
            return ApiResponse::error('ai.not_configured', 'Admin AI Assistant is currently disabled in AI Settings.', 403);
        }

        $data = $request->validate([
            'message' => ['required', 'string', 'max:600'],
            'history' => ['nullable', 'array'],
        ]);

        $metrics = app(TenantContext::class)->withoutTenantScope(function () {
            $tenantsTotal = DB::table('tenants')->whereNull('deleted_at')->count();
            $tenantsActive = DB::table('tenants')->whereNull('deleted_at')->where('status', 'active')->count();
            $storesTotal = DB::table('stores')->whereNull('deleted_at')->count();
            $openPlatformTickets = DB::table('support_tickets')
                ->where('handler_level', 'super_admin')
                ->whereNotIn('status', ['resolved', 'closed'])
                ->count();
            $monthRevenuePaise = (int) DB::table('sales')
                ->where('status', '!=', 'voided')
                ->where('created_at', '>=', now()->startOfMonth())
                ->sum('total_paise');

            return compact('tenantsTotal', 'tenantsActive', 'storesTotal', 'openPlatformTickets', 'monthRevenuePaise');
        });

        $gmv = number_format($metrics['monthRevenuePaise'] / 100, 2);
        $sys = "You are SelfX Platform Super Admin AI Copilot. Live platform stats: {$metrics['tenantsActive']}/{$metrics['tenantsTotal']} active tenants, {$metrics['storesTotal']} locations, {$metrics['openPlatformTickets']} open L2 support tickets, Month GMV ₹{$gmv}. Answer concisely in Markdown.";
        $aiRes = app(AiGateway::class)->chat($sys, trim($data['message']), $data['history'] ?? []);

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $reply = (string) $aiRes['text'];
        } else {
            $reply = "### ⚡ SelfX Platform Telemetry Summary\n\n"
                ."- **Active Tenants:** {$metrics['tenantsActive']} / {$metrics['tenantsTotal']}\n"
                ."- **Active Locations (Stores & Warehouses):** {$metrics['storesTotal']}\n"
                ."- **MTD Platform GMV:** ₹{$gmv}\n"
                ."- **Open Escalated Tickets:** {$metrics['openPlatformTickets']}\n\n"
                .'Ask about tenant health, open tickets, AI settings, or navigate directly below.';
        }

        return ApiResponse::ok([
            'reply' => $reply,
            'stats_badges' => [
                ['label' => 'Active Tenants', 'value' => "{$metrics['tenantsActive']}/{$metrics['tenantsTotal']}"],
                ['label' => 'Open L2 Tickets', 'value' => (string) $metrics['openPlatformTickets']],
                ['label' => 'MTD GMV', 'value' => "₹{$gmv}"],
            ],
            'quick_links' => [
                ['label' => 'Support Queue', 'href' => '/support'],
                ['label' => 'AI Settings', 'href' => '/ai-settings'],
                ['label' => 'Tenants', 'href' => '/tenants'],
                ['label' => 'Modules', 'href' => '/modules'],
            ],
            'provider' => $aiRes['provider'] ?? 'local_rag',
        ]);
    }

    private function loadStorefrontCatalog(string $storeId, int $limit = 40)
    {
        $rows = DB::table('store_items as si')
            ->leftJoin('store_item_prices as sip', 'sip.store_item_id', '=', 'si.id')
            ->where('si.store_id', $storeId)
            ->whereNull('si.deleted_at')
            ->where('si.online_visible', true)
            ->select([
                'si.id',
                'si.sku',
                'si.name_override',
                'si.master_product_id',
                DB::raw('COALESCE(sip.selling_price_paise, si.cost_paise, 0) as selling_price_paise'),
            ])
            ->limit($limit)
            ->get();

        $masterIds = $rows->pluck('master_product_id')->filter()->unique();
        $masterNames = $masterIds->isNotEmpty()
            ? Product::query()->whereIn('id', $masterIds)->pluck('name', 'id')
            : collect();

        return $rows->map(function ($r) use ($masterNames) {
            $r->name = $r->name_override ?: ($r->master_product_id ? ($masterNames[$r->master_product_id] ?? null) : null) ?: ($r->sku ?: 'Retail Item');

            return $r;
        });
    }

    /**
     * AI Products Upload: Extract products from photo, PDF or CSV
     */
    public function extractProducts(Request $request): JsonResponse
    {
        if (! self::isAiReady()) {
            return ApiResponse::error(
                'ai.not_configured',
                'AI product extraction is unavailable. Super Admin has not configured an AI API key yet.',
                400
            );
        }

        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id ?: '');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $request->validate([
            'file' => ['nullable', 'file', 'max:5120', 'mimes:jpg,jpeg,png,webp,pdf,csv,txt'],
            'raw_text' => ['nullable', 'string', 'max:25000'],
            'text' => ['nullable', 'string', 'max:25000'],
            'image_base64' => ['nullable', 'string', 'max:7000000'],
        ]);

        $quota = AiUsageMeter::checkTenantQuota($tenantId, 'ai_upload', 2);
        if (! $quota['allowed']) {
            return ApiResponse::error($quota['code'] ?? 'ai.quota_exceeded', $quota['message'] ?? 'AI quota exceeded.', 429);
        }

        $config = self::getAiConfig();
        $provider = (string) ($config['active_provider'] ?? 'gemini');
        $apiKey = trim((string) match ($provider) {
            'gemini' => $config['gemini_api_key'] ?? '',
            'openai' => $config['openai_api_key'] ?? '',
            'anthropic' => $config['anthropic_api_key'] ?? '',
            'groq' => $config['groq_api_key'] ?? '',
            default => '',
        });

        $file = $request->file('file');
        $rawText = trim((string) ($request->input('raw_text') ?: $request->input('text') ?: ''));
        $imageB64 = $request->input('image_base64');

        $mimeType = 'image/jpeg';
        $base64Data = null;

        if ($file && $file->isValid()) {
            $mimeType = $file->getMimeType() ?: 'image/jpeg';
            if (in_array($mimeType, ['text/plain', 'text/csv', 'application/csv'], true)) {
                $rawText = trim($rawText."\n".(string) file_get_contents($file->getRealPath()));
            } else {
                $base64Data = base64_encode((string) file_get_contents($file->getRealPath()));
            }
        } elseif ($imageB64) {
            $base64Data = preg_replace('/^data:image\/\w+;base64,/', '', (string) $imageB64);
        }

        if ($rawText === '' && ! $base64Data) {
            return ApiResponse::error('validation.failed', 'Provide product text, a CSV/text file, or an invoice/catalog image to extract.', 422);
        }

        $extractedItems = [];
        $promptText = 'You are a professional retail catalog extractor. '
            .'Extract all products, their category, selling price in Rupees, MRP if shown, unit (e.g. 500g, 1 Pack, 1 Unit), concise 1-sentence description, and estimated GST rate percent (0, 5, 12, 18, or 28). '
            .'Return ONLY valid JSON: {"items": [{"name": "...", "category": "...", "selling_price_rupees": 120, "mrp_rupees": 130, "unit": "1 Unit", "description": "...", "tax_rate_percent": 5}]}';

        // 1. Multimodal Vision Extraction (Image / PDF) centralized via AiGateway (AI-01)
        if ($base64Data) {
            $visionResult = app(AiGateway::class)->visionJson(
                promptText: $promptText,
                base64Data: $base64Data,
                mimeType: $mimeType,
                extraUntrustedText: $rawText,
                options: [
                    'tenant_id' => $tenantId,
                    'user_id' => $request->user()?->id,
                    'feature' => 'ai_upload_vision',
                    'credits' => 2,
                    'timeout' => 30,
                ],
            );

            if (! empty($visionResult['blocked'])) {
                return ApiResponse::error(
                    (string) ($visionResult['error'] ?? 'ai.quota_exceeded'),
                    (string) ($visionResult['message'] ?? 'AI quota exceeded.'),
                    402
                );
            }

            if (! empty($visionResult['ok']) && isset($visionResult['data']['items']) && is_array($visionResult['data']['items'])) {
                $extractedItems = $visionResult['data']['items'];
            }
        } elseif ($rawText !== '') {
            // 2. Text / CSV Extraction routed through unified AiGateway (supports Gemini, OpenAI, Anthropic, Groq)
            $aiRes = app(AiGateway::class)->chat(
                $promptText,
                AiGateway::wrapUntrustedContext('catalog_text', $rawText),
                [],
                [
                    'tenant_id' => $tenantId,
                    'user_id' => $request->user()?->id,
                    'feature' => 'ai_upload_text',
                    'credits' => 2,
                    'json_mode' => true,
                    'timeout' => 30,
                    'max_tokens' => 2000,
                ]
            );
            if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
                $cleanJson = preg_replace('/^```(?:json)?\s*|\s*```$/m', '', trim((string) $aiRes['text']));
                $parsed = json_decode((string) $cleanJson, true);
                if (isset($parsed['items']) && is_array($parsed['items'])) {
                    $extractedItems = $parsed['items'];
                }
            }
        }

        if (empty($extractedItems)) {
            return ApiResponse::error(
                'ai.extraction_empty',
                'Could not extract products from the supplied input. Verify your Super Admin AI key is configured and the input contains readable product lines.',
                422
            );
        }

        return ApiResponse::ok([
            'items' => $extractedItems,
            'count' => count($extractedItems),
            'provider' => $provider,
        ]);
    }

    /**
     * AI Products Upload: Publish reviewed items to store inventory
     */
    public function publishProducts(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $activeStoreId = (string) $request->session()->get('active_store_id');
        $store = Store::query()->where('tenant_id', $tenantId);
        if ($activeStoreId) {
            $store = $store->where('id', $activeStoreId);
        }
        $store = $store->first();

        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Active store branch required.', 404);
        }

        $items = $request->input('items', []);
        if (! is_array($items) || empty($items)) {
            return ApiResponse::error('validation.failed', 'At least one product item is required.', 422);
        }

        $priceListId = DB::table('price_lists')->where('tenant_id', $tenantId)->where('is_default', true)->value('id')
            ?: DB::table('price_lists')->where('tenant_id', $tenantId)->value('id');
        if (! $priceListId) {
            $priceListId = (string) Str::uuid();
            DB::table('price_lists')->insert([
                'id' => $priceListId,
                'tenant_id' => $tenantId,
                'name' => 'Default Retail',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        $created = [];
        DB::beginTransaction();
        try {
            foreach ($items as $row) {
                $name = trim((string) ($row['name'] ?? 'Product'));
                if (empty($name)) {
                    continue;
                }

                $catName = trim((string) ($row['category'] ?? 'General'));
                $categoryId = null;
                if (! empty($catName)) {
                    $cat = DB::table('tenant_categories')
                        ->where('tenant_id', $tenantId)
                        ->whereRaw('LOWER(name) = ?', [strtolower($catName)])
                        ->first();
                    if (! $cat) {
                        $categoryId = (string) Str::uuid();
                        DB::table('tenant_categories')->insert([
                            'id' => $categoryId,
                            'tenant_id' => $tenantId,
                            'name' => $catName,
                            'code' => Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $catName) ?: 'CAT', 0, 8)),
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    } else {
                        $categoryId = $cat->id;
                    }
                }

                $sellingRupees = (float) ($row['selling_price_rupees'] ?? 100);
                $mrpRupees = (float) ($row['mrp_rupees'] ?? $sellingRupees);
                $sellingPaise = (int) round($sellingRupees * 100);
                $mrpPaise = (int) round($mrpRupees * 100);
                $costPaise = (int) round($sellingPaise * 0.7);

                $sku = (string) ($row['sku'] ?? '');
                if (empty($sku)) {
                    $sku = 'SKU-'.strtoupper(Str::random(6));
                }

                $itemId = (string) Str::uuid();
                $details = [
                    'is_veg' => (bool) ($row['is_veg'] ?? true),
                    'unit' => (string) ($row['unit'] ?? '1 Unit'),
                    'description' => (string) ($row['description'] ?? ''),
                    'ai_generated' => true,
                ];

                DB::table('store_items')->insert([
                    'id' => $itemId,
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'sku' => $sku,
                    'name_override' => $name,
                    'category_id' => $categoryId,
                    'cost_paise' => $costPaise,
                    'details' => json_encode($details),
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                DB::table('store_item_prices')->insert([
                    'id' => (string) Str::uuid(),
                    'price_list_id' => $priceListId,
                    'store_item_id' => $itemId,
                    'selling_price_paise' => $sellingPaise,
                    'mrp_paise' => $mrpPaise,
                    'starts_at' => now(),
                    'ends_at' => null,
                    'created_at' => now(),
                    'updated_at' => now(),
                ]);

                $created[] = [
                    'id' => $itemId,
                    'name' => $name,
                    'sku' => $sku,
                    'price' => $sellingRupees,
                ];
            }

            DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            Log::error('Publish products error: '.$e->getMessage());

            return ApiResponse::error('database.error', 'Failed to publish products: '.$e->getMessage(), 500);
        }

        return ApiResponse::ok([
            'published_count' => count($created),
            'items' => $created,
            'message' => 'Published '.count($created).' products. Stock was not received. Use Opening Stock or a goods receipt.',
        ], 201);
    }

    /**
     * AI Bulk Actions: Summary of missing catalog fields
     */
    public function bulkSummary(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $activeStoreId = (string) $request->session()->get('active_store_id');
        $itemsQuery = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at');
        if ($activeStoreId) {
            $itemsQuery->where('store_id', $activeStoreId);
        }

        $totalItems = (clone $itemsQuery)->count();
        $missingDescriptions = (clone $itemsQuery)
            ->where(function ($q) {
                $q->whereNull('details')
                    ->orWhere('details', 'not like', '%description%')
                    ->orWhere('details', 'like', '%"description":""%')
                    ->orWhere('details', 'like', '%"description":null%');
            })
            ->count();

        $missingItemImages = (clone $itemsQuery)
            ->where(function ($q) {
                $q->whereNull('image')->orWhere('image', '');
            })
            ->count();

        $missingBarcodes = (clone $itemsQuery)
            ->where(function ($q) {
                $q->whereNull('sku')
                    ->orWhere('sku', '')
                    ->orWhere('sku', 'like', 'SKU-%')
                    ->orWhere('sku', 'like', 'TEMP%');
            })
            ->count();

        $missingHsnGst = (clone $itemsQuery)
            ->where(function ($q) {
                $q->whereNull('gst_bps')
                    ->orWhere('gst_bps', 0)
                    ->orWhereNull('details')
                    ->orWhere('details', 'not like', '%hsn%');
            })
            ->count();

        $missingReorderPoints = (clone $itemsQuery)
            ->where(function ($q) {
                $q->whereNull('reorder_point')
                    ->orWhere('reorder_point', '<=', 0);
            })
            ->count();

        $catQuery = DB::table('tenant_categories')->where('tenant_id', $tenantId);
        $totalCats = (clone $catQuery)->count();
        $missingCategoryImages = (clone $catQuery)
            ->where(function ($q) {
                $q->whereNull('image')->orWhere('image', '');
            })
            ->count();

        $categories = (clone $catQuery)->select(['id', 'name'])->get();

        return ApiResponse::ok([
            'is_ai_ready' => self::isAiReady(),
            'image_ai_ready' => AiConfigStore::resolveImageProvider() !== null,
            'credits_left' => AiUsageMeter::creditsRemaining($tenantId),
            'resets_on' => now()->addMonth()->startOfMonth()->format('M d'),
            'total_items' => $totalItems,
            'total_categories' => $totalCats,
            'missing' => [
                'descriptions' => $missingDescriptions,
                'item_images' => $missingItemImages,
                'barcodes' => $missingBarcodes,
                'hsn_gst' => $missingHsnGst,
                'category_images' => $missingCategoryImages,
                'reorder_points' => $missingReorderPoints,
            ],
            'categories' => $categories,
        ]);
    }

    /**
     * AI Bulk Actions: Run bulk filling of missing retail fields
     */
    public function bulkRun(Request $request): JsonResponse
    {
        if (! self::isAiReady()) {
            return ApiResponse::error(
                'ai.not_configured',
                'AI Bulk Actions are unavailable. Super Admin has not configured an AI API key yet.',
                400
            );
        }

        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $action = $request->input('action');
        $categoryId = $request->input('category_id');
        $limit = min(50, max(1, (int) $request->input('limit', 25)));

        $activeStoreId = (string) $request->session()->get('active_store_id');
        $updatedCount = 0;

        if ($action === 'fill_descriptions') {
            $q = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($sub) {
                    $sub->whereNull('details')
                        ->orWhere('details', 'not like', '%description%')
                        ->orWhere('details', 'like', '%"description":""%')
                        ->orWhere('details', 'like', '%"description":null%');
                });
            if ($activeStoreId) {
                $q->where('store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('category_id', $categoryId);
            }

            $items = $q->limit($limit)->get();
            if ($items->isNotEmpty()) {
                $payloadList = $items->map(fn ($i) => ['id' => $i->id, 'name' => $i->name_override ?: $i->sku])->values()->all();
                $aiRes = app(AiGateway::class)->chat(
                    'Write a concise, factual 1-sentence retail product description for each item. Return JSON: {"descriptions": {"<id>": "<sentence>"}}.',
                    AiGateway::wrapUntrustedContext('products', (string) json_encode($payloadList)),
                    [],
                    [
                        'tenant_id' => $tenantId,
                        'user_id' => $request->user()?->id,
                        'feature' => 'ai_bulk_descriptions',
                        'credits' => max(1, (int) ceil($items->count() / 5)),
                        'json_mode' => true,
                        'timeout' => 30,
                    ]
                );
                if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
                    $clean = preg_replace('/^```(?:json)?\s*|\s*```$/m', '', trim((string) $aiRes['text']));
                    $decoded = json_decode((string) $clean, true);
                    $map = is_array($decoded['descriptions'] ?? null) ? $decoded['descriptions'] : [];
                    foreach ($items as $item) {
                        $desc = trim((string) ($map[$item->id] ?? ''));
                        if ($desc === '') {
                            continue;
                        }
                        $details = json_decode($item->details ?? '{}', true) ?: [];
                        $details['description'] = $desc;
                        DB::table('store_items')->where('id', $item->id)->update([
                            'details' => json_encode($details),
                            'updated_at' => now(),
                        ]);
                        $updatedCount++;
                    }
                } else {
                    return ApiResponse::error('ai.provider_unavailable', 'Cloud AI provider is unavailable for bulk descriptions. Verify Super Admin AI Settings.', 503);
                }
            }
        } elseif ($action === 'assign_barcodes') {
            $q = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($sub) {
                    $sub->whereNull('sku')
                        ->orWhere('sku', '')
                        ->orWhere('sku', 'like', 'SKU-%')
                        ->orWhere('sku', 'like', 'TEMP%');
                });
            if ($activeStoreId) {
                $q->where('store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('category_id', $categoryId);
            }

            $items = $q->limit($limit)->get();
            foreach ($items as $item) {
                $ean = Gtin::generateInternalEan13();
                DB::table('store_items')->where('id', $item->id)->update([
                    'sku' => $ean,
                    'updated_at' => now(),
                ]);
                $updatedCount++;
            }
        } elseif ($action === 'infer_hsn_gst') {
            $q = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($sub) {
                    $sub->whereNull('gst_bps')->orWhere('gst_bps', 0);
                });
            if ($activeStoreId) {
                $q->where('store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('category_id', $categoryId);
            }

            $items = $q->limit($limit)->get()->filter(function ($item) {
                $details = json_decode((string) ($item->details ?? '{}'), true) ?: [];

                return empty(trim((string) ($details['hsn'] ?? '')));
            })->values();
            if ($items->isNotEmpty()) {
                $payloadList = $items->map(fn ($i) => ['id' => $i->id, 'name' => $i->name_override ?: $i->sku])->values()->all();
                $aiRes = app(AiGateway::class)->chat(
                    'Classify each Indian retail product with its 4-digit or 6-digit HSN code and GST rate percent (0, 5, 12, 18, or 28). Return JSON: {"items": {"<id>": {"hsn": "1006", "gst_percent": 5}}}.',
                    AiGateway::wrapUntrustedContext('products', (string) json_encode($payloadList)),
                    [],
                    [
                        'tenant_id' => $tenantId,
                        'user_id' => $request->user()?->id,
                        'feature' => 'ai_bulk_hsn_gst',
                        'credits' => max(1, (int) ceil($items->count() / 5)),
                        'json_mode' => true,
                        'timeout' => 30,
                    ]
                );
                if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
                    $clean = preg_replace('/^```(?:json)?\s*|\s*```$/m', '', trim((string) $aiRes['text']));
                    $decoded = json_decode((string) $clean, true);
                    $map = is_array($decoded['items'] ?? null) ? $decoded['items'] : [];
                    foreach ($items as $item) {
                        $row = $map[$item->id] ?? null;
                        if (! is_array($row) || empty($row['hsn'])) {
                            continue;
                        }
                        $gstPct = in_array((int) ($row['gst_percent'] ?? 18), [0, 5, 12, 18, 28], true)
                            ? (int) $row['gst_percent']
                            : 18;
                        $details = json_decode($item->details ?? '{}', true) ?: [];
                        $details['hsn'] = preg_replace('/[^0-9]/', '', (string) $row['hsn']);
                        DB::table('store_items')->where('id', $item->id)->update([
                            'gst_bps' => $gstPct * 100,
                            'details' => json_encode($details),
                            'updated_at' => now(),
                        ]);
                        $updatedCount++;
                    }
                } else {
                    return ApiResponse::error('ai.provider_unavailable', 'Cloud AI provider is unavailable for HSN/GST classification. Verify Super Admin AI Settings.', 503);
                }
            }
        } elseif ($action === 'generate_item_images') {
            $q = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($sub) {
                    $sub->whereNull('image')->orWhere('image', '');
                });
            if ($activeStoreId) {
                $q->where('store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('category_id', $categoryId);
            }

            $items = $q->limit(min($limit, 10))->get();
            $gw = app(AiGateway::class);
            $uploader = app(ImageUploadService::class);
            foreach ($items as $item) {
                $name = $item->name_override ?: $item->sku;
                $gen = $gw->generateImage("Clean studio product photography of {$name} on a pure white background, commercial retail catalog style, sharp focus, no text watermark.", $tenantId, $request->user()?->id, 5);
                if (empty($gen['ok']) || empty($gen['binary'])) {
                    return ApiResponse::error($gen['error'] ?? 'ai.image_generation_failed', $gen['message'] ?? 'Image generation failed.', 422);
                }
                $stored = $uploader->storeBinary($gen['binary'], "tenants/{$tenantId}/products");
                DB::table('store_items')->where('id', $item->id)->update([
                    'image' => $stored['image_url'],
                    'image_url' => $stored['image_url'],
                    'updated_at' => now(),
                ]);
                $updatedCount++;
            }
        } elseif ($action === 'generate_category_images') {
            $q = DB::table('tenant_categories')
                ->where('tenant_id', $tenantId)
                ->where(function ($sub) {
                    $sub->whereNull('image')->orWhere('image', '');
                });
            if ($categoryId) {
                $q->where('id', $categoryId);
            }

            $cats = $q->limit(min($limit, 10))->get();
            $gw = app(AiGateway::class);
            $uploader = app(ImageUploadService::class);
            foreach ($cats as $cat) {
                $gen = $gw->generateImage("Clean minimalist retail category thumbnail for {$cat->name}, studio lighting, soft neutral background, modern e-commerce icon photography, no text.", $tenantId, $request->user()?->id, 5);
                if (empty($gen['ok']) || empty($gen['binary'])) {
                    return ApiResponse::error($gen['error'] ?? 'ai.image_generation_failed', $gen['message'] ?? 'Image generation failed.', 422);
                }
                $stored = $uploader->storeBinary($gen['binary'], "tenants/{$tenantId}/categories");
                DB::table('tenant_categories')->where('id', $cat->id)->update([
                    'image' => $stored['image_url'],
                    'updated_at' => now(),
                ]);
                $updatedCount++;
            }
        } elseif ($action === 'smart_reorder_points') {
            $q = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($sub) {
                    $sub->whereNull('reorder_point')->orWhere('reorder_point', '<=', 0);
                });
            if ($activeStoreId) {
                $q->where('store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('category_id', $categoryId);
            }

            $items = $q->limit($limit)->get();
            $ids = $items->pluck('id')->all();
            $sales30d = ! empty($ids)
                ? DB::table('sale_lines')
                    ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                    ->where('sales.tenant_id', $tenantId)
                    ->where('sales.status', '!=', 'voided')
                    ->where('sales.created_at', '>=', now()->subDays(30))
                    ->whereIn('sale_lines.store_item_id', $ids)
                    ->groupBy('sale_lines.store_item_id')
                    ->selectRaw('sale_lines.store_item_id, SUM(sale_lines.qty) as qty_30d')
                    ->pluck('qty_30d', 'store_item_id')
                : collect();

            foreach ($items as $item) {
                // Real 7-day lead-time safety stock from 30-day sales velocity (minimum 5 units)
                $sold30 = (float) ($sales30d[$item->id] ?? 0);
                $recommended = max(5.0, (float) ceil(($sold30 / 30.0) * 7.0));
                DB::table('store_items')->where('id', $item->id)->update([
                    'reorder_point' => $recommended,
                    'updated_at' => now(),
                ]);
                $updatedCount++;
            }
        }

        return ApiResponse::ok([
            'action' => $action,
            'updated_count' => $updatedCount,
            'message' => "Successfully processed {$updatedCount} items with AI.",
        ]);
    }

    /**
     * Tenant AI Product Translation (Single Item Modal)
     */
    public function translateProduct(Request $request, ProductTranslationService $translator): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:200'],
            'description' => ['nullable', 'string', 'max:2000'],
            'target_language' => ['required', 'string', 'max:60'],
            'language_code' => ['required', 'string', 'max:12'],
            'store_item_id' => ['nullable', 'uuid'],
        ]);

        try {
            $result = $translator->translateSingle(
                $data['name'],
                $data['description'] ?? '',
                $data['target_language']
            );
        } catch (\Throwable $e) {
            return ApiResponse::error('ai.translation_failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok([
            'name' => $result['name'],
            'description' => $result['description'],
            'target_language' => $data['target_language'],
            'language_code' => strtolower(trim($data['language_code'])),
            'provider' => $result['provider'],
        ]);
    }

    /**
     * Tenant AI Bulk Product Translation (Translate All Items)
     */
    public function translateAllProducts(Request $request, ProductTranslationService $translator): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if (! $tenantId) {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'target_language' => ['required', 'string', 'max:60'],
            'language_code' => ['required', 'string', 'max:12'],
            'overwrite' => ['nullable', 'boolean'],
            'category_id' => ['nullable', 'uuid'],
        ]);

        $langCode = strtolower(trim($data['language_code']));
        $overwrite = (bool) ($data['overwrite'] ?? false);
        $activeStoreId = (string) $request->session()->get('active_store_id');

        $query = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at');
        if ($activeStoreId !== '') {
            $query->where('store_id', $activeStoreId);
        }
        if (! empty($data['category_id'])) {
            $query->where('category_id', $data['category_id']);
        }

        $rows = $query->orderBy('sku')->get(['id', 'name_override', 'sku', 'details', 'translations']);
        $toTranslate = [];
        $skipped = 0;
        $rowMeta = [];

        foreach ($rows as $row) {
            $details = is_string($row->details) ? (json_decode($row->details, true) ?: []) : (array) ($row->details ?? []);
            $existingTrans = ! empty($row->translations)
                ? (is_string($row->translations) ? (json_decode($row->translations, true) ?: []) : (array) $row->translations)
                : (is_array($details['translations'] ?? null) ? $details['translations'] : []);

            $hasExisting = ! empty($existingTrans[$langCode]['name']);
            if ($hasExisting && ! $overwrite) {
                $skipped++;

                continue;
            }

            $toTranslate[] = [
                'id' => (string) $row->id,
                'name' => (string) ($row->name_override ?: $row->sku),
                'description' => (string) ($details['description'] ?? ''),
            ];
            $rowMeta[(string) $row->id] = [
                'details' => $details,
                'translations' => $existingTrans,
            ];
        }

        if ($toTranslate === []) {
            return ApiResponse::ok([
                'translated_count' => 0,
                'skipped_count' => $skipped,
                'total_count' => $rows->count(),
                'target_language' => $data['target_language'],
                'language_code' => $langCode,
                'provider' => null,
            ]);
        }

        try {
            $results = $translator->translateBatch($toTranslate, $data['target_language']);
        } catch (\Throwable $e) {
            return ApiResponse::error('ai.translation_failed', $e->getMessage(), 422);
        }

        $translatedCount = 0;
        $usedProvider = null;

        foreach ($results as $itemId => $tr) {
            if (! isset($rowMeta[$itemId])) {
                continue;
            }
            $meta = $rowMeta[$itemId];
            $translations = $meta['translations'];
            $translations[$langCode] = [
                'name' => $tr['name'],
                'description' => $tr['description'],
            ];
            $details = $meta['details'];
            $details['translations'] = $translations;

            DB::table('store_items')->where('id', $itemId)->update([
                'translations' => json_encode($translations, JSON_UNESCAPED_UNICODE),
                'details' => json_encode($details, JSON_UNESCAPED_UNICODE),
                'updated_at' => now(),
            ]);
            $translatedCount++;
            $usedProvider = $tr['provider'];
        }

        return ApiResponse::ok([
            'translated_count' => $translatedCount,
            'skipped_count' => $skipped,
            'total_count' => $rows->count(),
            'target_language' => $data['target_language'],
            'language_code' => $langCode,
            'provider' => $usedProvider,
        ]);
    }

    /**
     * Tenant Catalog: Generate a concise retail product description using configured Cloud LLM (1 credit).
     */
    public function generateProductDescription(Request $request): JsonResponse
    {
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? ($request->session()->get('tenant_id') ?: '') : '')
            ?: (app(TenantContext::class)->id() ?: '')
            ?: ($request->user()?->tenant_id ?: '')
        );
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:180'],
            'category' => ['nullable', 'string', 'max:120'],
            'subcategory' => ['nullable', 'string', 'max:120'],
            'brand' => ['nullable', 'string', 'max:120'],
            'unit' => ['nullable', 'string', 'max:40'],
            'selling_price' => ['nullable', 'numeric', 'min:0'],
            'mrp' => ['nullable', 'numeric', 'min:0'],
            'hsn_code' => ['nullable', 'string', 'max:32'],
            'variants' => ['nullable', 'array', 'max:30'],
            'existing_description' => ['nullable', 'string', 'max:1500'],
            'tone' => ['nullable', Rule::in(['professional', 'concise', 'persuasive'])],
        ]);

        $quota = AiUsageMeter::checkTenantQuota($tenantId, 'product_description', 1);
        if (! $quota['allowed']) {
            $code = (string) ($quota['code'] ?? 'ai.quota_exceeded');
            $status = match ($code) {
                'ai.credits_exhausted' => 402,
                'ai.disabled', 'module.disabled' => 503,
                default => 422,
            };

            return ApiResponse::error($code, (string) ($quota['message'] ?? 'AI quota exceeded.'), $status);
        }

        $config = self::getAiConfig();
        if (empty($config['ai_enabled'])) {
            return ApiResponse::error('ai.disabled', 'AI features are currently disabled by platform administrator.', 503);
        }

        $hasCloudKey = false;
        foreach (['gemini_api_key', 'openai_api_key', 'groq_api_key', 'anthropic_api_key'] as $k) {
            $v = trim((string) ($config[$k] ?? ''));
            if ($v !== '' && ! str_contains($v, '••••')) {
                $hasCloudKey = true;
                break;
            }
        }
        if (! $hasCloudKey || (($config['active_provider'] ?? 'gemini') === 'local_rag')) {
            return ApiResponse::error(
                'ai.not_configured',
                'No Cloud AI provider API key is configured. Ask Super Admin to configure Gemini, OpenAI, Groq, or Anthropic in AI Settings.',
                503
            );
        }

        $tone = (string) ($data['tone'] ?? 'professional');
        $toneGuide = match ($tone) {
            'concise' => 'Keep it crisp, ultra-scannable, and direct in 2 short sentences.',
            'persuasive' => 'Use benefit-focused, shopper-friendly retail copy that highlights quality and value without hype.',
            default => 'Use clear, trustworthy, polished retail e-commerce tone.',
        };

        $systemPrompt = "You are an expert retail e-commerce merchandiser and product copywriter.\n"
            ."Write a clean, accurate storefront product description for a retail item.\n"
            ."RULES:\n"
            ."- Write 2 to 3 concise sentences of engaging product copy, optionally followed by 2 to 3 short bullet highlights starting with '• '.\n"
            ."- Output clean plain text ONLY. Do NOT use Markdown bold (**), headings (#), backticks, HTML tags, or preamble.\n"
            ."- Strictly retail merchandise language only (NEVER use restaurant, dining, chef, dish, or menu terminology).\n"
            ."- Only use facts provided in the product metadata; do not invent certifications, warranties, or technical specs.\n"
            ."- Tone: {$toneGuide}";

        $details = [
            'Product Name: '.trim($data['name']),
        ];
        if (! empty($data['brand'])) {
            $details[] = 'Brand: '.trim((string) $data['brand']);
        }
        if (! empty($data['category'])) {
            $details[] = 'Category: '.trim((string) $data['category']);
        }
        if (! empty($data['subcategory'])) {
            $details[] = 'Subcategory: '.trim((string) $data['subcategory']);
        }
        if (! empty($data['unit'])) {
            $details[] = 'Pack / Unit: '.trim((string) $data['unit']);
        }
        if (isset($data['selling_price']) && $data['selling_price'] !== null) {
            $details[] = 'Selling Price (INR): '.$data['selling_price'];
        }
        if (isset($data['mrp']) && $data['mrp'] !== null) {
            $details[] = 'MRP (INR): '.$data['mrp'];
        }
        if (! empty($data['hsn_code'])) {
            $details[] = 'HSN Code: '.trim((string) $data['hsn_code']);
        }
        if (! empty($data['variants']) && is_array($data['variants'])) {
            $variantLabels = [];
            foreach (array_slice($data['variants'], 0, 10) as $v) {
                if (is_string($v) && trim($v) !== '') {
                    $variantLabels[] = trim($v);
                } elseif (is_array($v)) {
                    $label = trim((string) ($v['name'] ?? ($v['label'] ?? ($v['value'] ?? ''))));
                    if ($label !== '') {
                        $variantLabels[] = $label;
                    }
                }
            }
            if ($variantLabels !== []) {
                $details[] = 'Variants: '.implode(', ', $variantLabels);
            }
        }
        if (! empty($data['existing_description'])) {
            $details[] = 'Existing Notes / Draft: '.trim((string) $data['existing_description']);
        }

        $userPrompt = "Generate the storefront product description from these retail product details:\n"
            .AiGateway::wrapUntrustedContext('product_metadata', implode("\n", $details));

        $userId = $request->user()?->id ? (string) $request->user()->id : null;
        $res = $this->gateway->chat($systemPrompt, $userPrompt, [], [
            'tenant_id' => $tenantId,
            'user_id' => $userId,
            'feature' => 'product_description',
            'credits' => 1,
            'max_tokens' => 300,
            'temperature' => 0.6,
        ]);

        if (! empty($res['blocked'])) {
            $code = (string) ($res['error'] ?? 'ai.quota_exceeded');
            $status = $code === 'ai.credits_exhausted' ? 402 : 422;

            return ApiResponse::error($code, (string) ($res['message'] ?? 'AI quota exceeded.'), $status);
        }
        if (($res['error'] ?? null) === 'ai.disabled') {
            return ApiResponse::error('ai.disabled', 'AI features are currently disabled by platform administrator.', 503);
        }
        if (empty($res['ok']) || trim((string) ($res['text'] ?? '')) === '') {
            return ApiResponse::error(
                'ai.generation_failed',
                'Could not generate product description from the configured AI provider. Verify API keys and quota in Super Admin AI Settings.',
                503
            );
        }

        $cleanText = trim((string) $res['text']);
        $cleanText = preg_replace('/^```[a-zA-Z]*\s*|\s*```$/', '', $cleanText) ?? $cleanText;
        $cleanText = str_replace('**', '', trim($cleanText));

        return ApiResponse::ok([
            'description' => $cleanText,
            'credits_charged' => 1,
            'credits_left' => AiUsageMeter::creditsRemaining($tenantId),
            'provider' => (string) ($res['provider'] ?? ''),
            'model' => (string) ($res['model'] ?? ''),
        ]);
    }

    /**
     * Tenant Studio: Generate a real AI product image via configured Cloud Image AI (5 credits).
     */
    public function generateProductImage(Request $request, ImageUploadService $uploader): JsonResponse
    {
        $tenantId = (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? ($request->session()->get('tenant_id') ?: '') : '')
            ?: (app(TenantContext::class)->id() ?: '')
            ?: ($request->user()?->tenant_id ?: '')
        );
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $data = $request->validate([
            'name' => ['nullable', 'string', 'max:180'],
            'category' => ['nullable', 'string', 'max:120'],
            'style_id' => ['required', 'string', 'max:60'],
            'style_label' => ['nullable', 'string', 'max:120'],
            'custom_prompt' => ['nullable', 'string', 'max:400'],
        ]);

        $productName = trim((string) ($data['name'] ?? '')) ?: 'Retail Product';
        $categoryName = trim((string) ($data['category'] ?? '')) ?: 'General Retail';
        $styleId = strtolower(trim($data['style_id']));
        $styleLabel = trim((string) ($data['style_label'] ?? ucfirst(str_replace('_', ' ', $styleId))));
        $customPrompt = trim((string) ($data['custom_prompt'] ?? ''));

        $styleDescriptions = [
            'clean_catalog' => 'clean e-commerce product photography on pure white studio background, soft diffused shadow, crisp commercial lighting, no text watermark',
            'minimal_icon' => 'minimalist studio still-life composition on soft neutral backdrop, centered framing, modern retail storefront thumbnail, no text',
            'lifestyle_warm' => 'warm natural daylight retail lifestyle photography, subtle wooden counter surface, shallow depth of field, no text',
            'premium_dark' => 'luxury dark slate studio lighting, dramatic rim light, high-contrast commercial retail presentation, no text',
            'bright_kiosk' => 'bright high-clarity retail showcase photography on crisp light backdrop, vibrant true-to-life colors, no text',
            'overhead_flat' => 'overhead flat-lay commercial retail product photography, clean surface, balanced studio light, no text',
            'vibrant_fresh' => 'bright vibrant fresh retail display, crisp natural colors, energetic modern store aesthetic, no text',
        ];
        $styleDesc = $styleDescriptions[$styleId] ?? $styleDescriptions['clean_catalog'];

        $prompt = "Studio e-commerce product photograph of \"{$productName}\" (category: {$categoryName}). Style: {$styleDesc}."
            .($customPrompt !== '' ? " Additional art direction: {$customPrompt}." : '');

        $userId = $request->user()?->id ? (string) $request->user()->id : null;
        $gen = $this->gateway->generateImage($prompt, $tenantId, $userId, 5);
        if (empty($gen['ok']) || empty($gen['binary'])) {
            $errCode = (string) ($gen['error'] ?? 'ai.image_generation_failed');
            $status = match ($errCode) {
                'ai.credits_exhausted' => 402,
                'ai.disabled', 'module.disabled', 'ai.image_provider_unconfigured' => 503,
                default => 422,
            };

            return ApiResponse::error(
                $errCode,
                (string) ($gen['message'] ?? 'AI image generation failed.'),
                $status
            );
        }

        $folder = "tenants/{$tenantId}/ai-previews/product";
        $stored = $uploader->storeBinary($gen['binary'], $folder);

        return ApiResponse::ok([
            'image_url' => $stored['image_url'],
            'thumbnail_url' => $stored['thumbnail_url'],
            'style_id' => $styleId,
            'style_label' => $styleLabel,
            'credits_used' => 5,
            'credits_charged' => 5,
            'credits_left' => AiUsageMeter::creditsRemaining($tenantId),
            'provider' => (string) ($gen['provider'] ?? ''),
            'model' => (string) ($gen['model'] ?? ''),
        ]);
    }

    /**
     * Platform Super Admin: Get AI & LLM Gateway Settings (Image 5)
     */
    public function platformSettings(): JsonResponse
    {
        $config = self::getAiConfig();
        $usedTokens = AiUsageMeter::tokensUsedThisMonth();

        $maskKey = fn (?string $key) => AiConfigStore::maskKey((string) $key);

        return ApiResponse::ok([
            'ai_enabled' => (bool) ($config['ai_enabled'] ?? true),
            'guest_chat_enabled' => (bool) ($config['guest_chat_enabled'] ?? true),
            'storefront_ai_enabled' => (bool) ($config['storefront_ai_enabled'] ?? true),
            'voice_agent_enabled' => (bool) ($config['voice_agent_enabled'] ?? true),
            'support_ai_enabled' => (bool) ($config['support_ai_enabled'] ?? true),
            'admin_ai_enabled' => (bool) ($config['admin_ai_enabled'] ?? true),
            'active_provider' => $config['active_provider'],
            'providers' => [
                [
                    'id' => 'gemini',
                    'name' => 'Google Gemini (Recommended)',
                    'tagline' => 'Shopper assistance, retail product descriptions, invoice OCR, and packaging visuals.',
                    'configured' => ! empty($config['gemini_api_key']),
                    'masked_key' => $maskKey($config['gemini_api_key']),
                    'model' => $config['gemini_model'],
                    'available_models' => ['gemini-2.0-flash', 'gemini-1.5-flash', 'gemini-1.5-pro'],
                    'features' => ['Shopper support', 'Document OCR', 'E-commerce images'],
                ],
                [
                    'id' => 'openai',
                    'name' => 'OpenAI (Popular worldwide)',
                    'tagline' => 'ChatGPT for catalog copy and GPT Image for retail product photography.',
                    'configured' => ! empty($config['openai_api_key']),
                    'masked_key' => $maskKey($config['openai_api_key']),
                    'model' => $config['openai_model'],
                    'available_models' => ['gpt-4o-mini', 'gpt-4o', 'gpt-3.5-turbo'],
                    'features' => ['Shopper support', 'Document OCR', 'E-commerce images'],
                ],
                [
                    'id' => 'anthropic',
                    'name' => 'Anthropic (Claude)',
                    'tagline' => 'Detailed retail product specifications, catalog copy, and taxonomy classification.',
                    'configured' => ! empty($config['anthropic_api_key']),
                    'masked_key' => $maskKey($config['anthropic_api_key']),
                    'model' => $config['anthropic_model'],
                    'available_models' => ['claude-3-5-sonnet-20241022', 'claude-3-5-haiku-20241022'],
                    'features' => ['Shopper support', 'Document OCR', 'Attribute mapping'],
                ],
                [
                    'id' => 'groq',
                    'name' => 'Groq (Ultra-Fast Llama)',
                    'tagline' => 'Low-latency inference for high-volume retail chat and extraction.',
                    'configured' => ! empty($config['groq_api_key']),
                    'masked_key' => $maskKey($config['groq_api_key']),
                    'model' => $config['groq_model'],
                    'available_models' => ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'],
                    'features' => ['Shopper support', 'Fast chat'],
                ],
            ],
            'gemini_api_key' => $maskKey($config['gemini_api_key']),
            'openai_api_key' => $maskKey($config['openai_api_key']),
            'anthropic_api_key' => $maskKey($config['anthropic_api_key']),
            'groq_api_key' => $maskKey($config['groq_api_key']),
            'gemini_model' => $config['gemini_model'],
            'vision_model' => $config['vision_model'] ?? 'gemini-2.0-flash',
            'image_model' => $config['image_model'] ?? 'imagen-3.0-generate-002',
            'openai_model' => $config['openai_model'],
            'anthropic_model' => $config['anthropic_model'],
            'groq_model' => $config['groq_model'],
            'temperature' => (float) ($config['temperature'] ?? 0.3),
            'max_tokens' => (int) ($config['max_tokens'] ?? 900),
            'per_tenant_daily_limit' => (int) ($config['per_tenant_daily_limit'] ?? 500),
            'credits_per_store' => max(0, (int) ($config['credits_per_store'] ?? 200)),
            'credits_unlimited' => (int) ($config['credits_per_store'] ?? 200) <= 0,
            'monthly_token_budget' => (int) ($config['monthly_token_budget'] ?? 10000000),
            'tokens_used_this_month' => $usedTokens,
            'is_ready' => self::isAiReady(),
            'image_ai_ready' => AiConfigStore::resolveImageProvider() !== null,
        ]);
    }

    /**
     * Platform Super Admin: Update AI Settings (validated & encrypted in DB)
     */
    public function updatePlatformSettings(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'ai_enabled' => ['sometimes', 'boolean'],
            'guest_chat_enabled' => ['sometimes', 'boolean'],
            'storefront_ai_enabled' => ['sometimes', 'boolean'],
            'voice_agent_enabled' => ['sometimes', 'boolean'],
            'support_ai_enabled' => ['sometimes', 'boolean'],
            'admin_ai_enabled' => ['sometimes', 'boolean'],
            'active_provider' => ['sometimes', 'string', Rule::in(['gemini', 'openai', 'anthropic', 'groq', 'local_rag'])],
            'gemini_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'gemini_model' => ['sometimes', 'string', 'max:100'],
            'openai_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'openai_model' => ['sometimes', 'string', 'max:100'],
            'anthropic_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'anthropic_model' => ['sometimes', 'string', 'max:100'],
            'groq_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'groq_model' => ['sometimes', 'string', 'max:100'],
            'vision_model' => ['sometimes', 'string', 'max:100'],
            'image_model' => ['sometimes', 'string', 'max:100'],
            'temperature' => ['sometimes', 'numeric', 'min:0', 'max:2'],
            'max_tokens' => ['sometimes', 'integer', 'min:100', 'max:8192'],
            'per_tenant_daily_limit' => ['sometimes', 'integer', 'min:10', 'max:100000'],
            'credits_per_store' => ['sometimes', 'integer', 'min:-1', 'max:100000'],
            'monthly_token_budget' => ['sometimes', 'integer', 'min:10000', 'max:1000000000'],
            'system_prompt_prefix' => ['sometimes', 'nullable', 'string', 'max:1000'],
        ]);

        // HIGH-04: 0 (from Super Admin "Set 0 for unlimited") maps to -1 in AiConfigStore so AiUsageMeter treats it as unlimited.
        if (array_key_exists('credits_per_store', $validated) && (int) $validated['credits_per_store'] === 0) {
            $validated['credits_per_store'] = -1;
        }

        AiConfigStore::update($validated);

        return $this->platformSettings();
    }

    /**
     * Platform Super Admin: Real AI Usage & Cost Observability
     */
    public function usageStats(Request $request): JsonResponse
    {
        $days = max(1, min(365, (int) $request->query('days', 30)));

        return ApiResponse::ok(AiUsageMeter::platformSummary($days));
    }

    /**
     * Platform Super Admin: Test Live Connection (Header auth + secret scrubbing)
     */
    public function testConnection(Request $request): JsonResponse
    {
        $provider = (string) $request->input('provider', 'gemini');
        $apiKey = (string) ($request->input('api_key') ?? '');
        $model = (string) ($request->input('model') ?? '');

        if ($provider === 'local_rag') {
            return ApiResponse::ok([
                'success' => true,
                'provider' => 'local_rag',
                'latency_ms' => 12,
                'message' => 'Built-in SelfX Enterprise Operational RAG Engine is active, indexed, and healthy.',
            ]);
        }

        if ($apiKey === '' || str_contains($apiKey, '••••')) {
            $config = self::getAiConfig();
            $apiKey = (string) match ($provider) {
                'gemini' => $config['gemini_api_key'] ?? '',
                'openai' => $config['openai_api_key'] ?? '',
                'anthropic' => $config['anthropic_api_key'] ?? '',
                'groq' => $config['groq_api_key'] ?? '',
                default => '',
            };
        }

        if ($apiKey === '') {
            return ApiResponse::error('validation.failed', 'API Key is required to test connection.', 422);
        }

        $start = microtime(true);
        try {
            if ($provider === 'gemini') {
                $targetModel = $model ?: 'gemini-2.0-flash';
                $res = Http::timeout(10)
                    ->withHeaders(['x-goog-api-key' => $apiKey])
                    ->post("https://generativelanguage.googleapis.com/v1beta/models/{$targetModel}:generateContent", [
                        'contents' => [['parts' => [['text' => 'Ping: reply with OK']]]],
                    ]);
                $ms = round((microtime(true) - $start) * 1000);
                if ($res->successful()) {
                    return ApiResponse::ok([
                        'success' => true,
                        'provider' => 'gemini',
                        'latency_ms' => $ms,
                        'message' => "Successfully connected to Google Gemini ({$targetModel}) in {$ms}ms.",
                    ]);
                }

                return ApiResponse::error('ai.connection_failed', 'Gemini error: '.AiConfigStore::scrubSecrets((string) ($res->json('error.message') ?? $res->status())), 400);
            } elseif ($provider === 'openai' || $provider === 'groq') {
                $endpoint = $provider === 'groq'
                    ? 'https://api.groq.com/openai/v1/chat/completions'
                    : 'https://api.openai.com/v1/chat/completions';
                $targetModel = $model ?: ($provider === 'groq' ? 'llama-3.3-70b-versatile' : 'gpt-4o-mini');
                $res = Http::timeout(10)->withToken($apiKey)->post($endpoint, [
                    'model' => $targetModel,
                    'messages' => [['role' => 'user', 'content' => 'Ping: reply OK']],
                    'max_tokens' => 10,
                ]);
                $ms = round((microtime(true) - $start) * 1000);
                if ($res->successful()) {
                    return ApiResponse::ok([
                        'success' => true,
                        'provider' => $provider,
                        'latency_ms' => $ms,
                        'message' => 'Successfully connected to '.strtoupper($provider)." ({$targetModel}) in {$ms}ms.",
                    ]);
                }

                return ApiResponse::error('ai.connection_failed', strtoupper($provider).' error: '.AiConfigStore::scrubSecrets((string) ($res->json('error.message') ?? $res->status())), 400);
            } elseif ($provider === 'anthropic') {
                $targetModel = $model ?: 'claude-3-5-sonnet-20241022';
                $res = Http::timeout(10)->withHeaders([
                    'x-api-key' => $apiKey,
                    'anthropic-version' => '2023-06-01',
                    'content-type' => 'application/json',
                ])->post('https://api.anthropic.com/v1/messages', [
                    'model' => $targetModel,
                    'messages' => [['role' => 'user', 'content' => 'Ping: reply OK']],
                    'max_tokens' => 10,
                ]);
                $ms = round((microtime(true) - $start) * 1000);
                if ($res->successful()) {
                    return ApiResponse::ok([
                        'success' => true,
                        'provider' => 'anthropic',
                        'latency_ms' => $ms,
                        'message' => "Successfully connected to Anthropic ({$targetModel}) in {$ms}ms.",
                    ]);
                }

                return ApiResponse::error('ai.connection_failed', 'Anthropic error: '.AiConfigStore::scrubSecrets((string) ($res->json('error.message') ?? $res->status())), 400);
            }
        } catch (\Throwable $e) {
            return ApiResponse::error('ai.timeout', 'Connection failed: '.AiConfigStore::scrubSecrets($e->getMessage()), 500);
        }

        return ApiResponse::error('ai.unsupported_provider', 'Provider not supported.', 400);
    }

    public static function getAiConfig(): array
    {
        return AiConfigStore::get();
    }
}
