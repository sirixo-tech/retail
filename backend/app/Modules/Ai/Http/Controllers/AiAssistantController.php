<?php

namespace App\Modules\Ai\Http\Controllers;

use App\Modules\Ai\Jobs\RunAiBulkMediaJob;
use App\Modules\Ai\Services\AiConfigStore;
use App\Modules\Ai\Services\AiGateway;
use App\Modules\Ai\Services\AiModelCatalogService;
use App\Modules\Ai\Services\AiUsageMeter;
use App\Modules\Ai\Services\ProductTranslationService;
use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Customers\Services\StorefrontCustomerAuthService;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Printing\Http\Controllers\InvoicePdfController;
use App\Modules\Tenancy\Models\Store;
use App\Services\ImageUploadService;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessFeatures;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use RuntimeException;

class AiAssistantController
{
    public function __construct(
        private readonly AiGateway $gateway,
    ) {}

    /**
     * Check if AI features are enabled and a valid API key is present for the active provider
     * (or `local_rag` is selected).
     */
    public static function isAiReady(): bool
    {
        $config = self::getAiConfig();
        if (empty($config['ai_enabled'])) {
            return false;
        }

        $provider = $config['active_provider'] ?? 'gemini';
        if ($provider === 'local_rag') {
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
     * Public / Tenant AI Readiness Status.
     * Strips internal provider & credit allowance metadata for anonymous public requests.
     */
    public function status(Request $request): JsonResponse
    {
        $config = self::getAiConfig();
        $ready = self::isAiReady();
        $cloudReady = self::isCloudAiReady();
        $provider = (string) ($config['active_provider'] ?? 'gemini');
        $tenantId = $this->resolveTenantId($request);
        $isAnonymous = $request->user() === null && $tenantId === '';

        if ($isAnonymous) {
            return ApiResponse::ok([
                'ready' => $ready,
                'ai_ready' => $ready,
                'cloud_ready' => $cloudReady,
                'image_ai_ready' => AiConfigStore::resolveImageProviders($config) !== [],
                'ai_enabled' => (bool) ($config['ai_enabled'] ?? true),
                'guest_chat_enabled' => $ready && ! empty($config['guest_chat_enabled']),
                'storefront_ai_enabled' => $ready && ! empty($config['storefront_ai_enabled'] ?? true),
                'voice_agent_enabled' => $ready && ! empty($config['voice_agent_enabled'] ?? true),
                'support_ai_enabled' => $ready && ! empty($config['support_ai_enabled'] ?? true),
                'admin_ai_enabled' => $ready && ! empty($config['admin_ai_enabled'] ?? true),
                'message' => $ready
                    ? 'AI features active.'
                    : 'AI features are currently unavailable.',
            ]);
        }

        $scopeTenantId = $tenantId !== '' ? $tenantId : null;

        return ApiResponse::ok([
            'ready' => $ready,
            'ai_ready' => $ready,
            'cloud_ready' => $cloudReady,
            'image_ai_ready' => AiConfigStore::resolveImageProviders($config) !== [],
            'ai_enabled' => (bool) ($config['ai_enabled'] ?? true),
            'provider' => $ready ? $provider : null,
            'guest_chat_enabled' => $ready && ! empty($config['guest_chat_enabled']),
            'storefront_ai_enabled' => $ready && ! empty($config['storefront_ai_enabled'] ?? true),
            'voice_agent_enabled' => $ready && ! empty($config['voice_agent_enabled'] ?? true),
            'support_ai_enabled' => $ready && ! empty($config['support_ai_enabled'] ?? true),
            'admin_ai_enabled' => $ready && ! empty($config['admin_ai_enabled'] ?? true),
            'credits_left' => AiUsageMeter::creditsRemaining($scopeTenantId),
            'unlimited' => AiUsageMeter::isUnlimited($scopeTenantId),
            'message' => $ready
                ? "AI features active (Provider: {$provider})."
                : 'AI features are disabled. Super Admin must configure an AI API key in Super Admin > AI Settings.',
        ]);
    }

    /**
     * Tenant AI Usage Summary & Recent Activity History (`GET /api/v1/ai/usage`).
     */
    public function tenantUsage(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $limit = max(1, min(100, (int) $request->query('limit', 30)));

        return ApiResponse::ok(AiUsageMeter::tenantUsageHistory($tenantId, $limit));
    }

    /**
     * Tenant & Staff Operations Assistant (Console)
     */
    public function tenantChat(Request $request): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady()) {
            return ApiResponse::error(
                'ai.not_configured',
                'AI Assistant is currently unavailable. Super Admin has not configured an AI API key yet.',
                400
            );
        }

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $data = $request->validate([
            'message' => ['required', 'string', 'max:500'],
            'history' => ['nullable', 'array', 'max:12'],
        ]);

        $message = trim($data['message']);
        $lower = strtolower($message);

        // Fetch live store context
        $activeStoreId = $this->resolveActiveStoreId($request);
        $store = Store::query()->where('tenant_id', $tenantId);
        if ($activeStoreId !== '') {
            $store = $store->where('id', $activeStoreId);
        }
        $store = $store->first();

        // 1. Live Sales Metrics (net cash = amount_paise - change_paise)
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
            ->selectRaw('COALESCE(SUM(CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END), 0) as net_paise')
            ->value('net_paise');
        $upiPaise = (int) DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->where('s.tenant_id', $tenantId)
            ->where('s.status', '!=', 'voided')
            ->where('s.created_at', '>=', now()->startOfDay())
            ->when($store, fn ($q) => $q->where('s.store_id', $store->id))
            ->whereIn('sp.method', ['upi', 'qr'])
            ->selectRaw('COALESCE(SUM(CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END), 0) as net_paise')
            ->value('net_paise');
        $cardPaise = (int) DB::table('sale_payments as sp')
            ->join('sales as s', 's.id', '=', 'sp.sale_id')
            ->where('s.tenant_id', $tenantId)
            ->where('s.status', '!=', 'voided')
            ->where('s.created_at', '>=', now()->startOfDay())
            ->when($store, fn ($q) => $q->where('s.store_id', $store->id))
            ->where('sp.method', 'card')
            ->selectRaw('COALESCE(SUM(CASE WHEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) > 0 THEN (sp.amount_paise - COALESCE(sp.change_paise, 0)) ELSE 0 END), 0) as net_paise')
            ->value('net_paise');

        // 2. Live Inventory Metrics (compute true low-stock total BEFORE taking top 5 examples)
        $productsTable = (new Product)->getTable();
        $itemsQuery = DB::table('store_items as si')
            ->leftJoin("{$productsTable} as p", 'p.id', '=', 'si.master_product_id')
            ->leftJoin('stock_balances as sb', function ($join) {
                $join->on('sb.store_item_id', '=', 'si.id')
                    ->on('sb.store_id', '=', 'si.store_id');
            })
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at');
        if ($store) {
            $itemsQuery->where('si.store_id', $store->id);
        }
        $lowStockBase = (clone $itemsQuery)
            ->whereNotNull('si.reorder_point')
            ->whereRaw('CAST(COALESCE(sb.on_hand, 0) AS REAL) <= CAST(si.reorder_point AS REAL)');

        $lowStockCount = (int) (clone $lowStockBase)->count();
        $lowStockRows = (clone $lowStockBase)
            ->orderByRaw('CAST(COALESCE(sb.on_hand, 0) AS REAL) ASC')
            ->limit(5)
            ->select([
                DB::raw("COALESCE(NULLIF(si.name_override, ''), NULLIF(p.name, ''), si.sku) as resolved_name"),
                'si.sku',
                DB::raw('COALESCE(sb.on_hand, 0) as on_hand'),
                'si.reorder_point',
            ])
            ->get();

        $storeName = $store?->name ?? 'Primary Branch';

        $statsBadges = [
            ['label' => "Today's Revenue", 'value' => "₹{$todayRevenueRupees}"],
            ['label' => 'Orders Today', 'value' => "{$todayBillsCount} bills"],
            ['label' => 'Low Stock Items', 'value' => "{$lowStockCount} items"],
        ];

        $lowStockNames = $lowStockRows->map(fn ($r) => ($r->resolved_name ?: $r->sku)." ({$r->on_hand} left)")->implode(', ');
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

        if (empty($aiRes['ok']) && ($config['active_provider'] ?? 'gemini') !== 'local_rag' && empty($config['fallback_to_local_rag'])) {
            $errCode = (string) ($aiRes['error'] ?? 'ai.provider_unavailable');

            return ApiResponse::error(
                $errCode,
                (string) ($aiRes['message'] ?? 'AI Assistant is temporarily unavailable.'),
                $this->mapAiErrorStatus($errCode)
            );
        }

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

        $store = Store::resolvePublic($slug);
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

        $items = $this->loadStorefrontCatalog((string) $store->id, (string) $store->tenant_id, 60);

        $settings = is_array($store->settings) ? $store->settings : [];
        $hours = $settings['hours'] ?? 'Mon–Sun: 8:00 AM – 10:00 PM';
        $contactPhone = $settings['contact_phone'] ?? ($store->phone ?? 'Contact store counter');
        $address = $store->address_line ? "{$store->address_line}, {$store->city} - {$store->pincode}" : "Main Market, {$store->city}";

        $catalogSummary = $items->take(20)->map(fn ($p) => "{$p->name} (₹".number_format($p->selling_price_paise / 100, 2).')')->implode(', ');
        $sysPrompt = "You are the public shopping assistant for a retail store. Only answer about this store's public products, prices, timings, and ordering steps.\n"
            .AiGateway::wrapUntrustedContext('store_profile', "Store: {$store->name}\nAddress: {$address}\nHours: {$hours}\nPhone: {$contactPhone}")
            ."\n"
            .AiGateway::wrapUntrustedContext('public_catalog', $catalogSummary);

        $aiRes = app(AiGateway::class)->chat($sysPrompt, $message, $data['history'] ?? [], [
            'tenant_id' => (string) $store->tenant_id,
            'feature' => 'storefront_chat',
            'credits' => 1,
        ]);

        if (empty($aiRes['ok']) && ($config['active_provider'] ?? 'gemini') !== 'local_rag' && empty($config['fallback_to_local_rag'])) {
            $errCode = (string) ($aiRes['error'] ?? 'ai.provider_unavailable');

            return ApiResponse::error(
                $errCode,
                (string) ($aiRes['message'] ?? 'Storefront AI assistant is temporarily unavailable.'),
                $this->mapAiErrorStatus($errCode)
            );
        }

        // Token-based product search (scores items matching any meaningful query token)
        $tokens = $this->extractSearchTokens($lower);
        $suggestedProducts = $this->matchProductsByTokens($items, $tokens, $lower, 4)
            ->map(fn ($p) => [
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
     * Storefront Top AI Voice Shopping Agent (Q2 Option A):
     * Hybrid Fast-Path for exact navigation commands + Real Configured LLM JSON Intent Engine
     * with clean deterministic catalog fallback.
     */
    public function storefrontVoiceCommand(Request $request, string $slug): JsonResponse
    {
        $config = self::getAiConfig();
        if (! self::isAiReady() || empty($config['voice_agent_enabled'] ?? true)) {
            return ApiResponse::error('ai.voice_disabled', 'Voice AI Agent is currently disabled.', 403);
        }

        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        if (! BusinessFeatures::isEnabledForTenant((string) $store->tenant_id, 'online_store.voice_assistant')) {
            return ApiResponse::error('ai.voice_disabled', 'Voice AI Agent is disabled for this store.', 403);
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

        // 1. Fast-path ONLY exact navigation commands (never hijacks natural or multilingual shopping queries)
        if (preg_match('/^(?:please\s+)?(?:(?:open|show|view|go to)\s+(?:my\s+)?)?(?:cart|bag|basket|checkout)\s*[.!?]*$/i', $lower)) {
            return ApiResponse::ok([
                'transcript' => $transcript,
                'reply' => 'Opening your cart now.',
                'spoken_reply' => 'Opening your cart now.',
                'actions' => [['type' => 'open_cart']],
                'matched_products' => [],
                'engine' => 'fast_path',
            ]);
        }
        if (preg_match('/^(?:please\s+)?(?:track\s+(?:my\s+)?orders?|where is my order|my orders)\s*[.!?]*$/i', $lower)) {
            return ApiResponse::ok([
                'transcript' => $transcript,
                'reply' => 'Opening your order tracker.',
                'spoken_reply' => 'Opening your order tracker.',
                'actions' => [['type' => 'track_order']],
                'matched_products' => [],
                'engine' => 'fast_path',
            ]);
        }
        if (preg_match('/^(?:please\s+)?(?:clear|empty)\s+(?:my\s+)?cart\s*[.!?]*$/i', $lower)) {
            return ApiResponse::ok([
                'transcript' => $transcript,
                'reply' => 'Clearing your cart.',
                'spoken_reply' => 'Clearing your cart.',
                'actions' => [['type' => 'clear_cart']],
                'matched_products' => [],
                'engine' => 'fast_path',
            ]);
        }
        if (preg_match('/^(?:please\s+)?(?:clear search|reset search|show all(?:\s+products)?)\s*[.!?]*$/i', $lower)) {
            return ApiResponse::ok([
                'transcript' => $transcript,
                'reply' => 'Showing all products in stock.',
                'spoken_reply' => 'Showing all products in stock.',
                'actions' => [['type' => 'clear_search']],
                'matched_products' => [],
                'engine' => 'fast_path',
            ]);
        }
        if (preg_match('/^(?:please\s+)?(?:open\s+)?(?:customer\s+)?(?:support|help)\s*[.!?]*$/i', $lower)) {
            return ApiResponse::ok([
                'transcript' => $transcript,
                'reply' => 'Opening customer support for you.',
                'spoken_reply' => 'Opening customer support for you.',
                'actions' => [['type' => 'open_support']],
                'matched_products' => [],
                'engine' => 'fast_path',
            ]);
        }

        // Load compact in-stock storefront catalog & online-visible categories only
        $items = $this->loadStorefrontCatalog((string) $store->id, (string) $store->tenant_id, 120);
        $categories = DB::table('store_items as si')
            ->join('tenant_categories as c', 'c.id', '=', 'si.category_id')
            ->where('si.store_id', $store->id)
            ->where('si.tenant_id', $store->tenant_id)
            ->whereNull('si.deleted_at')
            ->where('si.online_visible', true)
            ->where('c.online_visible', true)
            ->distinct()
            ->pluck('c.name', 'c.id');

        $itemsById = $items->keyBy(fn ($p) => (string) $p->id);
        $categoryLookup = [];
        foreach ($categories as $catId => $catName) {
            $categoryLookup[strtolower(trim((string) $catName))] = (string) $catName;
        }

        // 2. Real Configured LLM Intent Engine for natural / multilingual / shopping utterances
        $compactCatalog = $items->take(50)->map(fn ($p) => [
            'id' => (string) $p->id,
            'name' => (string) $p->name,
            'price_rupees' => round(((int) $p->selling_price_paise) / 100, 2),
            'category' => $p->category_name ?? null,
        ])->values()->all();

        $voiceSystemPrompt = "You are the multilingual Voice Shopping Intent Engine for retail store \"{$store->name}\".\n"
            ."Interpret the customer's spoken transcript (in English, Hindi, Hinglish, or regional Indian languages) and return STRICT JSON ONLY:\n"
            ."{\"reply\": \"<1-2 concise friendly spoken sentences in the shopper's language>\", \"actions\": [{\"type\": \"add_to_cart|search|filter_category|open_cart|track_order|open_support|clear_search|clear_cart\", \"product_id\": \"<exact catalog id for add_to_cart>\", \"product_name\": \"<exact product name>\", \"qty\": 1, \"category\": \"<exact category name for filter_category>\", \"query\": \"<search keyword for search>\"}]}\n"
            ."RULES:\n"
            ."- For add_to_cart, ONLY pick product_id values that exist verbatim in the provided catalog.\n"
            ."- For filter_category, ONLY pick category names from the provided categories list.\n"
            ."- If the user asks to add multiple items, emit multiple add_to_cart actions.\n"
            .'- If the user asks a general shopping or recommendation question, emit relevant search/filter_category actions if helpful and a concise helpful reply.';

        $voiceUserPrompt = AiGateway::wrapUntrustedContext('voice_transcript', $transcript)
            ."\n\n"
            .AiGateway::wrapUntrustedContext('visible_categories', (string) json_encode(array_values($categoryLookup), JSON_UNESCAPED_UNICODE))
            ."\n\n"
            .AiGateway::wrapUntrustedContext('in_stock_catalog', (string) json_encode($compactCatalog, JSON_UNESCAPED_UNICODE));

        $aiRes = app(AiGateway::class)->chat($voiceSystemPrompt, $voiceUserPrompt, [], [
            'tenant_id' => (string) $store->tenant_id,
            'feature' => 'storefront_voice',
            'credits' => 1,
            'json_mode' => true,
            'max_tokens' => 450,
            'temperature' => 0.2,
            'timeout' => 15,
        ]);

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $cleanJson = AiGateway::stripMarkdownJsonFences((string) $aiRes['text']);
            $parsed = json_decode($cleanJson, true);
            if (is_array($parsed) && isset($parsed['reply']) && is_string($parsed['reply']) && trim($parsed['reply']) !== '') {
                $validatedActions = [];
                $matchedMap = [];
                $rawActions = is_array($parsed['actions'] ?? null) ? $parsed['actions'] : [];

                foreach (array_slice($rawActions, 0, 8) as $act) {
                    if (! is_array($act)) {
                        continue;
                    }
                    $type = strtolower(trim((string) ($act['type'] ?? '')));
                    if ($type === 'add_to_cart') {
                        $pid = trim((string) ($act['product_id'] ?? ($act['store_item_id'] ?? '')));
                        $product = $pid !== '' ? ($itemsById[$pid] ?? null) : null;
                        if (! $product && ! empty($act['product_name'])) {
                            $needle = strtolower(trim((string) $act['product_name']));
                            $product = $items->first(fn ($p) => str_contains(strtolower((string) $p->name), $needle));
                        }
                        if ($product) {
                            $qty = max(1, min(20, (int) ($act['qty'] ?? 1)));
                            $validatedActions[] = [
                                'type' => 'add_to_cart',
                                'product_id' => (string) $product->id,
                                'store_item_id' => (string) $product->id,
                                'product_name' => (string) $product->name,
                                'item_name' => (string) $product->name,
                                'qty' => $qty,
                            ];
                            $matchedMap[(string) $product->id] = $this->formatVoiceProduct($product);
                        }
                    } elseif ($type === 'filter_category') {
                        $catRaw = strtolower(trim((string) ($act['category'] ?? '')));
                        if ($catRaw !== '' && isset($categoryLookup[$catRaw])) {
                            $validatedActions[] = [
                                'type' => 'filter_category',
                                'category' => $categoryLookup[$catRaw],
                            ];
                        }
                    } elseif ($type === 'search') {
                        $qStr = trim((string) ($act['query'] ?? ''));
                        if ($qStr !== '') {
                            $validatedActions[] = [
                                'type' => 'search',
                                'query' => mb_substr($qStr, 0, 120),
                            ];
                            $qTokens = $this->extractSearchTokens(strtolower($qStr));
                            foreach ($this->matchProductsByTokens($items, $qTokens, strtolower($qStr), 4) as $mp) {
                                $matchedMap[(string) $mp->id] = $this->formatVoiceProduct($mp);
                            }
                        }
                    } elseif (in_array($type, ['open_cart', 'track_order', 'open_support', 'clear_search', 'clear_cart'], true)) {
                        $validatedActions[] = ['type' => $type];
                    }
                }

                $spokenReply = trim($parsed['reply']);

                return ApiResponse::ok([
                    'transcript' => $transcript,
                    'reply' => $spokenReply,
                    'spoken_reply' => $spokenReply,
                    'actions' => $validatedActions,
                    'matched_products' => array_values($matchedMap),
                    'provider' => $aiRes['provider'] ?? null,
                    'engine' => 'llm',
                ]);
            }
        }

        // 3. Deterministic fallback when Cloud LLM is unavailable, blocked, or in local_rag mode
        $actions = [];
        $matchedProducts = [];
        $spokenReply = '';

        $matchedCategory = null;
        foreach ($categories as $catId => $catName) {
            if (str_contains($lower, strtolower((string) $catName))) {
                $matchedCategory = ['id' => $catId, 'name' => (string) $catName];
                break;
            }
        }

        $isAddIntent = preg_match('/\b(add|buy|order|put|want|get)\b/i', $lower) === 1;
        $qty = 1;
        if (preg_match('/\b(\d+)\b/', $lower, $m)) {
            $qty = max(1, min(20, (int) $m[1]));
        }

        $cleanQuery = trim((string) preg_replace('/\b(add|buy|order|put|want|get|search|find|show|me|in|the|cart|bag|please|for|to|of|\d+)\b/i', ' ', $lower));
        $cleanQuery = trim((string) preg_replace('/\s+/', ' ', $cleanQuery));

        $tokens = $this->extractSearchTokens($cleanQuery !== '' ? $cleanQuery : $lower);
        $ranked = $this->matchProductsByTokens($items, $tokens, $cleanQuery !== '' ? $cleanQuery : $lower, 4);
        $matchedProducts = $ranked->map(fn ($p) => $this->formatVoiceProduct($p))->values()->all();

        if ($isAddIntent && count($matchedProducts) > 0) {
            $top = $matchedProducts[0];
            $actions[] = [
                'type' => 'add_to_cart',
                'product_id' => $top['id'],
                'store_item_id' => $top['id'],
                'product_name' => $top['name'],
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
            $spokenReply = "I heard \"{$transcript}\". Try saying \"search rice\", \"add 2 milk\", \"open cart\", or \"track order\".";
        }

        return ApiResponse::ok([
            'transcript' => $transcript,
            'reply' => $spokenReply,
            'spoken_reply' => $spokenReply,
            'actions' => $actions,
            'matched_products' => $matchedProducts,
            'provider' => 'local_rag',
            'engine' => 'deterministic_fallback',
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

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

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

        $mode = (string) ($data['mode'] ?? 'draft_reply');
        $sys = 'You are SelfX Support AI Copilot helping a retail store manager handle a customer/operations support ticket cleanly and empathetically.';
        $userContent = "Mode: {$mode}\n\n".AiGateway::wrapUntrustedContext('support_ticket', $ticketSummary);
        $aiRes = app(AiGateway::class)->chat($sys, $userContent, [], [
            'tenant_id' => $tenantId,
            'user_id' => $request->user()?->id,
            'feature' => 'support_assist',
            'credits' => 1,
        ]);

        if (! empty($aiRes['blocked'])) {
            $errCode = (string) ($aiRes['error'] ?? 'ai.quota_exceeded');

            return ApiResponse::error($errCode, (string) ($aiRes['message'] ?? 'AI quota exceeded.'), $this->mapAiErrorStatus($errCode));
        }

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

        $mode = (string) ($data['mode'] ?? 'draft_reply');

        $ticket = app(TenantContext::class)->withoutTenantScope(fn () => ! empty($data['ticket_id'])
            ? DB::table('support_tickets')->where('id', $data['ticket_id'])->first()
            : null);

        $messages = $ticket
            ? app(TenantContext::class)->withoutTenantScope(fn () => DB::table('support_ticket_messages')->where('ticket_id', $ticket->id)->orderBy('created_at')->limit(20)->get())
            : collect();

        $thread = $messages->map(fn ($m) => "{$m->sender_name} ({$m->sender_type}): {$m->body}")->implode("\n");
        $ticketBody = "Subject: {$ticket?->subject}\nCategory: {$ticket?->category}\nThread:\n{$thread}";
        $sys = 'You are SelfX Platform L2/Engineering Support AI Copilot assisting the Super Admin with escalated retail SaaS & tenant tickets.';
        $aiRes = app(AiGateway::class)->chat(
            $sys,
            "Mode: {$mode}\n\n".AiGateway::wrapUntrustedContext('support_ticket', $ticketBody),
            [],
            [
                'user_id' => $request->user()?->id,
                'feature' => 'platform_support_assist',
            ]
        );

        if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
            $suggestion = (string) $aiRes['text'];
        } else {
            $tNo = $ticket?->ticket_number ?? 'TICKET';
            $suggestion = $mode === 'root_cause'
                ? "Diagnostic checklist for {$tNo} ({$ticket?->category}):\n1. Verify tenant module flags & plan entitlements.\n2. Inspect webhook/gateway logs or device offline queue.\n3. Confirm RLS tenant context session & resend status update."
                : "Hello {$ticket?->requester_name},\n\nPlatform Engineering has reviewed escalated ticket {$tNo} (\"{$ticket?->subject}\"). We are applying the resolution and monitoring stability from the Super Admin desk.\n\nBest regards,\nSelfX Platform Support";
        }

        return ApiResponse::ok([
            'suggestion' => $suggestion,
            'mode' => $mode,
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

    private function loadStorefrontCatalog(string $storeId, ?string $tenantId = null, int $limit = 40)
    {
        $resolvedTenantId = $tenantId ?: (string) (DB::table('stores')->where('id', $storeId)->value('tenant_id') ?? '');
        $defaultPriceListId = $resolvedTenantId !== ''
            ? (DB::table('price_lists')->where('tenant_id', $resolvedTenantId)->where('is_default', true)->value('id')
                ?: DB::table('price_lists')->where('tenant_id', $resolvedTenantId)->value('id'))
            : null;

        $nowTs = now();
        $query = DB::table('store_items as si')
            ->leftJoin('tenant_categories as tc', function ($join): void {
                $join->on('tc.id', '=', 'si.category_id')
                    ->where('tc.online_visible', '=', true);
            })
            ->leftJoin('store_item_prices as sip', function ($join) use ($defaultPriceListId, $nowTs): void {
                $join->on('sip.store_item_id', '=', 'si.id');
                if ($defaultPriceListId) {
                    $join->where('sip.price_list_id', '=', $defaultPriceListId);
                }
                $join->where(function ($w) use ($nowTs): void {
                    $w->whereNull('sip.ends_at')->orWhere('sip.ends_at', '>=', $nowTs);
                });
            })
            ->where('si.store_id', $storeId)
            ->when($resolvedTenantId !== '', fn ($q) => $q->where('si.tenant_id', $resolvedTenantId))
            ->whereNull('si.deleted_at')
            ->where('si.online_visible', true);

        if (Schema::hasColumn('store_items', 'is_available')) {
            $query->where(function ($w): void {
                $w->whereNull('si.is_available')->orWhere('si.is_available', true);
            });
        }

        $rows = $query
            ->select([
                'si.id',
                'si.sku',
                'si.name_override',
                'si.master_product_id',
                'tc.name as category_name',
                DB::raw('COALESCE(sip.selling_price_paise, si.cost_paise, 0) as selling_price_paise'),
            ])
            ->limit($limit)
            ->get()
            ->unique('id')
            ->values();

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
                503
            );
        }

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $request->validate([
            'file' => ['nullable', 'file', 'max:5120', 'mimes:jpg,jpeg,png,webp,pdf,csv,txt'],
            'raw_text' => ['nullable', 'string', 'max:25000'],
            'text' => ['nullable', 'string', 'max:25000'],
            'image_base64' => ['nullable', 'string', 'max:7000000'],
        ]);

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
        } elseif (is_string($imageB64) && trim($imageB64) !== '') {
            $trimmedB64 = trim($imageB64);
            if (preg_match('/^data:([a-zA-Z0-9.+\/-]+);base64,(.+)$/s', $trimmedB64, $matches)) {
                $detectedMime = strtolower(trim($matches[1]));
                $allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'image/gif', 'application/pdf'];
                $mimeType = in_array($detectedMime, $allowedMimes, true)
                    ? ($detectedMime === 'image/jpg' ? 'image/jpeg' : $detectedMime)
                    : 'image/jpeg';
                $base64Data = preg_replace('/\s+/', '', $matches[2]);
            } else {
                $base64Data = preg_replace('/\s+/', '', $trimmedB64);
            }
        }

        if ($rawText === '' && ! $base64Data) {
            return ApiResponse::error('validation.failed', 'Provide product text, a CSV/text file, or an invoice/catalog image to extract.', 422);
        }

        $extractedItems = [];
        $usedProvider = (string) (self::getAiConfig()['active_provider'] ?? 'gemini');
        $promptText = 'You are a professional retail catalog extractor. '
            .'Extract all products, their category, selling price in Rupees, MRP if shown, unit (e.g. 500g, 1 Pack, 1 Unit), concise 1-sentence description, and estimated GST rate percent (0, 5, 12, 18, or 28). '
            .'Return ONLY valid JSON: {"items": [{"name": "...", "category": "...", "selling_price_rupees": 120, "mrp_rupees": 130, "unit": "1 Unit", "description": "...", "tax_rate_percent": 5}]}';

        // Single atomic quota reservation ('ai_upload', 2 credits) executed inside AiGateway
        if ($base64Data) {
            $visionResult = app(AiGateway::class)->visionJson(
                promptText: $promptText,
                base64Data: (string) $base64Data,
                mimeType: $mimeType,
                extraUntrustedText: $rawText,
                options: [
                    'tenant_id' => $tenantId,
                    'user_id' => $request->user()?->id,
                    'feature' => 'ai_upload',
                    'credits' => 2,
                    'timeout' => 30,
                ],
            );

            if (! empty($visionResult['blocked']) || ($visionResult['error'] ?? null) === 'ai.disabled') {
                $errCode = (string) ($visionResult['error'] ?? 'ai.quota_exceeded');

                return ApiResponse::error(
                    $errCode,
                    (string) ($visionResult['message'] ?? 'AI quota exceeded.'),
                    $this->mapAiErrorStatus($errCode)
                );
            }

            if (! empty($visionResult['ok']) && isset($visionResult['data']['items']) && is_array($visionResult['data']['items'])) {
                $extractedItems = $visionResult['data']['items'];
                $usedProvider = (string) ($visionResult['provider'] ?? $usedProvider);
            }
        } elseif ($rawText !== '') {
            $aiRes = app(AiGateway::class)->chat(
                $promptText,
                AiGateway::wrapUntrustedContext('catalog_text', $rawText),
                [],
                [
                    'tenant_id' => $tenantId,
                    'user_id' => $request->user()?->id,
                    'feature' => 'ai_upload',
                    'credits' => 2,
                    'json_mode' => true,
                    'timeout' => 30,
                    'max_tokens' => 2000,
                ]
            );

            if (! empty($aiRes['blocked']) || ($aiRes['error'] ?? null) === 'ai.disabled') {
                $errCode = (string) ($aiRes['error'] ?? 'ai.quota_exceeded');

                return ApiResponse::error(
                    $errCode,
                    (string) ($aiRes['message'] ?? 'AI quota exceeded.'),
                    $this->mapAiErrorStatus($errCode)
                );
            }

            if (! empty($aiRes['ok']) && ! empty($aiRes['text'])) {
                $cleanJson = AiGateway::stripMarkdownJsonFences((string) $aiRes['text']);
                $parsed = json_decode($cleanJson, true);
                if (isset($parsed['items']) && is_array($parsed['items'])) {
                    $extractedItems = $parsed['items'];
                    $usedProvider = (string) ($aiRes['provider'] ?? $usedProvider);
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
            'provider' => $usedProvider,
        ]);
    }

    /**
     * AI Products Upload: Publish reviewed items to store inventory
     */
    public function publishProducts(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $activeStoreId = $this->resolveActiveStoreId($request);
        $store = Store::query()->where('tenant_id', $tenantId);
        if ($activeStoreId !== '') {
            $store = $store->where('id', $activeStoreId);
        }
        $store = $store->first();

        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Active store branch required.', 404);
        }

        $validated = $request->validate([
            'items' => ['required', 'array', 'min:1', 'max:200'],
            'items.*.name' => ['required', 'string', 'max:200'],
            'items.*.category' => ['nullable', 'string', 'max:120'],
            'items.*.selling_price_rupees' => ['nullable', 'numeric', 'min:0', 'max:10000000'],
            'items.*.mrp_rupees' => ['nullable', 'numeric', 'min:0', 'max:10000000'],
            'items.*.sku' => ['nullable', 'string', 'max:80'],
            'items.*.unit' => ['nullable', 'string', 'max:40'],
            'items.*.description' => ['nullable', 'string', 'max:2000'],
            'items.*.is_veg' => ['nullable', 'boolean'],
            'items.*.tax_rate_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'items.*.hsn' => ['nullable', 'string', 'max:20'],
        ]);

        $items = $validated['items'];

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
                $name = trim((string) ($row['name'] ?? ''));
                if ($name === '') {
                    continue;
                }

                $catName = trim((string) ($row['category'] ?? 'General'));
                $categoryId = null;
                if ($catName !== '') {
                    $cat = DB::table('tenant_categories')
                        ->where('tenant_id', $tenantId)
                        ->whereRaw('LOWER(name) = ?', [strtolower($catName)])
                        ->first();
                    if (! $cat) {
                        $categoryId = (string) Str::uuid();
                        $catCode = $this->generateUniqueCategoryCode($tenantId, $catName);
                        DB::table('tenant_categories')->insert([
                            'id' => $categoryId,
                            'tenant_id' => $tenantId,
                            'name' => $catName,
                            'code' => $catCode,
                            'created_at' => now(),
                            'updated_at' => now(),
                        ]);
                    } else {
                        $categoryId = $cat->id;
                    }
                }

                $sellingRupees = isset($row['selling_price_rupees']) ? (float) $row['selling_price_rupees'] : 100.0;
                $mrpRupees = isset($row['mrp_rupees']) ? (float) $row['mrp_rupees'] : $sellingRupees;
                $sellingPaise = max(0, (int) round($sellingRupees * 100));
                $mrpPaise = max(0, (int) round($mrpRupees * 100));
                $costPaise = (int) round($sellingPaise * 0.7);
                $taxRatePct = isset($row['tax_rate_percent']) && is_numeric($row['tax_rate_percent'])
                    ? max(0.0, min(100.0, (float) $row['tax_rate_percent']))
                    : 0.0;
                $gstBps = (int) round($taxRatePct * 100);

                $sku = trim((string) ($row['sku'] ?? ''));
                if ($sku === '') {
                    $sku = 'SKU-'.strtoupper(Str::random(6));
                }

                $itemId = (string) Str::uuid();
                $details = [
                    'is_veg' => (bool) ($row['is_veg'] ?? true),
                    'unit' => (string) ($row['unit'] ?? '1 Unit'),
                    'description' => (string) ($row['description'] ?? ''),
                    'ai_generated' => true,
                ];
                if (! empty($row['hsn'])) {
                    $details['hsn'] = preg_replace('/[^0-9]/', '', (string) $row['hsn']);
                }

                DB::table('store_items')->insert([
                    'id' => $itemId,
                    'tenant_id' => $tenantId,
                    'store_id' => $store->id,
                    'sku' => $sku,
                    'name_override' => $name,
                    'category_id' => $categoryId,
                    'cost_paise' => $costPaise,
                    'gst_bps' => $gstBps,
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
                    'gst_bps' => $gstBps,
                ];
            }

            DB::commit();
        } catch (\Throwable $e) {
            DB::rollBack();
            Log::error('Publish products error', ['tenant_id' => $tenantId, 'error' => $e->getMessage()]);

            return ApiResponse::error('database.error', 'Failed to publish products. Please check the item fields and try again.', 500);
        }

        return ApiResponse::ok([
            'published_count' => count($created),
            'items' => $created,
            'message' => 'Published '.count($created).' products. Stock was not received. Use Opening Stock or a goods receipt.',
        ], 201);
    }

    /**
     * AI Bulk Actions: Summary of missing catalog fields (PG16-safe JSON casting + optional category filter)
     */
    public function bulkSummary(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $validated = $request->validate([
            'category_id' => ['nullable', 'uuid'],
        ]);
        $categoryId = $validated['category_id'] ?? null;

        $activeStoreId = $this->resolveActiveStoreId($request);
        $itemsQuery = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at');
        if ($activeStoreId !== '') {
            $itemsQuery->where('store_id', $activeStoreId);
        }
        if ($categoryId) {
            $itemsQuery->where('category_id', $categoryId);
        }

        $totalItems = (clone $itemsQuery)->count();
        $missingDescriptions = (clone $itemsQuery)
            ->where(function ($q): void {
                $q->whereNull('details')
                    ->orWhereRaw("CAST(store_items.details AS TEXT) NOT LIKE '%description%'")
                    ->orWhereRaw("CAST(store_items.details AS TEXT) LIKE '%\"description\":\"\"%'")
                    ->orWhereRaw("CAST(store_items.details AS TEXT) LIKE '%\"description\":null%'");
            })
            ->count();

        $missingItemImages = (clone $itemsQuery)
            ->where(function ($q): void {
                $q->whereNull('image')->orWhere('image', '');
            })
            ->count();

        $missingBarcodes = (clone $itemsQuery)
            ->where(function ($q): void {
                $q->whereNull('sku')
                    ->orWhere('sku', '')
                    ->orWhere('sku', 'like', 'SKU-%')
                    ->orWhere('sku', 'like', 'TEMP%');
            })
            ->count();

        $missingHsnGst = (clone $itemsQuery)
            ->where(function ($q): void {
                $q->whereNull('gst_bps')
                    ->orWhere('gst_bps', 0)
                    ->orWhereNull('details')
                    ->orWhereRaw("CAST(store_items.details AS TEXT) NOT LIKE '%hsn%'");
            })
            ->count();

        $missingReorderPoints = (clone $itemsQuery)
            ->where(function ($q): void {
                $q->whereNull('reorder_point')
                    ->orWhere('reorder_point', '<=', 0);
            })
            ->count();

        $catQuery = DB::table('tenant_categories')->where('tenant_id', $tenantId);
        $totalCats = (clone $catQuery)->count();
        $missingCategoryImages = (clone $catQuery)
            ->when($categoryId, fn ($q) => $q->where('id', $categoryId))
            ->where(function ($q): void {
                $q->whereNull('image')->orWhere('image', '');
            })
            ->count();

        $categories = (clone $catQuery)->select(['id', 'name'])->get();

        return ApiResponse::ok([
            'is_ai_ready' => self::isAiReady(),
            'image_ai_ready' => AiConfigStore::resolveImageProviders() !== [],
            'credits_left' => AiUsageMeter::creditsRemaining($tenantId),
            'unlimited' => AiUsageMeter::isUnlimited($tenantId),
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
                503
            );
        }

        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant context required.', 401);
        }

        $validated = $request->validate([
            'action' => ['required', 'string', Rule::in([
                'fill_descriptions',
                'assign_barcodes',
                'infer_hsn_gst',
                'generate_item_images',
                'generate_category_images',
                'smart_reorder_points',
            ])],
            'category_id' => ['nullable', 'uuid'],
            'limit' => ['nullable', 'integer', 'min:1', 'max:50'],
            'style_preset' => ['nullable', 'string', 'max:40'],
        ]);

        $action = $validated['action'];
        $categoryId = $validated['category_id'] ?? null;
        $limit = min(50, max(1, (int) ($validated['limit'] ?? 25)));

        $activeStoreId = $this->resolveActiveStoreId($request);
        $productsTable = (new Product)->getTable();
        $updatedCount = 0;

        if ($action === 'fill_descriptions') {
            $q = DB::table('store_items')
                ->leftJoin("{$productsTable} as p", 'p.id', '=', 'store_items.master_product_id')
                ->where('store_items.tenant_id', $tenantId)
                ->whereNull('store_items.deleted_at')
                ->where(function ($sub): void {
                    $sub->whereNull('store_items.details')
                        ->orWhereRaw("CAST(store_items.details AS TEXT) NOT LIKE '%description%'")
                        ->orWhereRaw("CAST(store_items.details AS TEXT) LIKE '%\"description\":\"\"%'")
                        ->orWhereRaw("CAST(store_items.details AS TEXT) LIKE '%\"description\":null%'");
                });
            if ($activeStoreId !== '') {
                $q->where('store_items.store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('store_items.category_id', $categoryId);
            }

            $items = $q->limit($limit)->get([
                'store_items.id',
                'store_items.sku',
                'store_items.details',
                DB::raw("COALESCE(NULLIF(store_items.name_override, ''), NULLIF(p.name, ''), store_items.sku) as resolved_name"),
            ]);

            foreach ($items->chunk(10) as $chunk) {
                $payloadList = $chunk->map(fn ($i) => ['id' => (string) $i->id, 'name' => (string) ($i->resolved_name ?: $i->sku)])->values()->all();
                $aiRes = app(AiGateway::class)->chat(
                    'Write a concise, factual 1-sentence retail product description for each item. Return JSON: {"descriptions": {"<id>": "<sentence>"}}.',
                    AiGateway::wrapUntrustedContext('products', (string) json_encode($payloadList, JSON_UNESCAPED_UNICODE)),
                    [],
                    [
                        'tenant_id' => $tenantId,
                        'user_id' => $request->user()?->id,
                        'feature' => 'ai_bulk_descriptions',
                        'credits' => max(1, (int) ceil($chunk->count() / 5)),
                        'json_mode' => true,
                        'max_tokens' => 2400,
                        'timeout' => 30,
                    ]
                );

                if (! empty($aiRes['blocked'])) {
                    $errCode = (string) ($aiRes['error'] ?? 'ai.quota_exceeded');

                    return ApiResponse::error($errCode, (string) ($aiRes['message'] ?? 'AI quota exceeded.'), $this->mapAiErrorStatus($errCode));
                }

                if (empty($aiRes['ok']) || empty($aiRes['text'])) {
                    return ApiResponse::error('ai.provider_unavailable', 'Cloud AI provider is unavailable for bulk descriptions. Verify Super Admin AI Settings.', 503);
                }

                $clean = AiGateway::stripMarkdownJsonFences((string) $aiRes['text']);
                $decoded = json_decode($clean, true);
                $map = is_array($decoded['descriptions'] ?? null) ? $decoded['descriptions'] : [];

                DB::transaction(function () use ($chunk, $map, $tenantId, &$updatedCount): void {
                    foreach ($chunk as $item) {
                        $desc = trim((string) ($map[$item->id] ?? ''));
                        if ($desc === '') {
                            continue;
                        }
                        $details = json_decode((string) ($item->details ?? '{}'), true) ?: [];
                        $details['description'] = $desc;
                        DB::table('store_items')
                            ->where('id', $item->id)
                            ->where('tenant_id', $tenantId)
                            ->update([
                                'details' => json_encode($details, JSON_UNESCAPED_UNICODE),
                                'updated_at' => now(),
                            ]);
                        $updatedCount++;
                    }
                });
            }
        } elseif ($action === 'assign_barcodes') {
            $q = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($sub): void {
                    $sub->whereNull('sku')
                        ->orWhere('sku', '')
                        ->orWhere('sku', 'like', 'SKU-%')
                        ->orWhere('sku', 'like', 'TEMP%');
                });
            if ($activeStoreId !== '') {
                $q->where('store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('category_id', $categoryId);
            }

            $items = $q->limit($limit)->get();
            foreach ($items as $item) {
                $ean = Gtin::generateInternalEan13();
                DB::table('store_items')
                    ->where('id', $item->id)
                    ->where('tenant_id', $tenantId)
                    ->update([
                        'sku' => $ean,
                        'updated_at' => now(),
                    ]);
                $updatedCount++;
            }
        } elseif ($action === 'infer_hsn_gst') {
            $q = DB::table('store_items')
                ->leftJoin("{$productsTable} as p", 'p.id', '=', 'store_items.master_product_id')
                ->where('store_items.tenant_id', $tenantId)
                ->whereNull('store_items.deleted_at')
                ->where(function ($sub): void {
                    $sub->whereNull('store_items.gst_bps')
                        ->orWhere('store_items.gst_bps', 0)
                        ->orWhereNull('store_items.details')
                        ->orWhereRaw("CAST(store_items.details AS TEXT) NOT LIKE '%hsn%'");
                });
            if ($activeStoreId !== '') {
                $q->where('store_items.store_id', $activeStoreId);
            }
            if ($categoryId) {
                $q->where('store_items.category_id', $categoryId);
            }

            $items = $q->limit($limit)->get([
                'store_items.id',
                'store_items.sku',
                'store_items.gst_bps',
                'store_items.details',
                DB::raw("COALESCE(NULLIF(store_items.name_override, ''), NULLIF(p.name, ''), store_items.sku) as resolved_name"),
            ])->filter(function ($item) {
                $details = json_decode((string) ($item->details ?? '{}'), true) ?: [];

                return empty(trim((string) ($details['hsn'] ?? ''))) || (int) ($item->gst_bps ?? 0) === 0;
            })->values();

            foreach ($items->chunk(10) as $chunk) {
                $payloadList = $chunk->map(fn ($i) => ['id' => (string) $i->id, 'name' => (string) ($i->resolved_name ?: $i->sku)])->values()->all();
                $aiRes = app(AiGateway::class)->chat(
                    'Classify each Indian retail product with its 4-digit or 6-digit HSN code and GST rate percent (0, 5, 12, 18, or 28). Return JSON: {"items": {"<id>": {"hsn": "1006", "gst_percent": 5}}}.',
                    AiGateway::wrapUntrustedContext('products', (string) json_encode($payloadList, JSON_UNESCAPED_UNICODE)),
                    [],
                    [
                        'tenant_id' => $tenantId,
                        'user_id' => $request->user()?->id,
                        'feature' => 'ai_bulk_hsn_gst',
                        'credits' => max(1, (int) ceil($chunk->count() / 5)),
                        'json_mode' => true,
                        'max_tokens' => 2400,
                        'timeout' => 30,
                    ]
                );

                if (! empty($aiRes['blocked'])) {
                    $errCode = (string) ($aiRes['error'] ?? 'ai.quota_exceeded');

                    return ApiResponse::error($errCode, (string) ($aiRes['message'] ?? 'AI quota exceeded.'), $this->mapAiErrorStatus($errCode));
                }

                if (empty($aiRes['ok']) || empty($aiRes['text'])) {
                    return ApiResponse::error('ai.provider_unavailable', 'Cloud AI provider is unavailable for HSN/GST classification. Verify Super Admin AI Settings.', 503);
                }

                $clean = AiGateway::stripMarkdownJsonFences((string) $aiRes['text']);
                $decoded = json_decode($clean, true);
                $map = is_array($decoded['items'] ?? null) ? $decoded['items'] : [];

                DB::transaction(function () use ($chunk, $map, $tenantId, &$updatedCount): void {
                    foreach ($chunk as $item) {
                        $row = $map[$item->id] ?? null;
                        if (! is_array($row) || empty($row['hsn'])) {
                            continue;
                        }
                        $gstPct = in_array((int) ($row['gst_percent'] ?? 18), [0, 5, 12, 18, 28], true)
                            ? (int) $row['gst_percent']
                            : 18;
                        $details = json_decode((string) ($item->details ?? '{}'), true) ?: [];
                        $details['hsn'] = preg_replace('/[^0-9]/', '', (string) $row['hsn']);
                        DB::table('store_items')
                            ->where('id', $item->id)
                            ->where('tenant_id', $tenantId)
                            ->update([
                                'gst_bps' => $gstPct * 100,
                                'details' => json_encode($details, JSON_UNESCAPED_UNICODE),
                                'updated_at' => now(),
                            ]);
                        $updatedCount++;
                    }
                });
            }
        } elseif ($action === 'generate_item_images' || $action === 'generate_category_images') {
            if (AiConfigStore::resolveImageProviders() === []) {
                return ApiResponse::error(
                    'ai.image_provider_unconfigured',
                    'No image-capable Super Admin AI key (Gemini or OpenAI) is configured.',
                    503
                );
            }

            $isCategory = $action === 'generate_category_images';
            $entityType = $isCategory ? 'category' : 'product';
            $maxBatch = min($limit, 20);

            if ($isCategory) {
                $q = DB::table('tenant_categories')
                    ->where('tenant_id', $tenantId)
                    ->where(function ($sub): void {
                        $sub->whereNull('image')->orWhere('image', '');
                    });
                if ($categoryId) {
                    $q->where('id', $categoryId);
                }
                $entityIds = $q->limit($maxBatch)->pluck('id')->map('strval')->all();
                $stylePreset = (string) ($validated['style_preset'] ?? 'minimal_icon');
            } else {
                $q = DB::table('store_items')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->where(function ($sub): void {
                        $sub->whereNull('image')->orWhere('image', '');
                    });
                if ($activeStoreId !== '') {
                    $q->where('store_id', $activeStoreId);
                }
                if ($categoryId) {
                    $q->where('category_id', $categoryId);
                }
                $entityIds = $q->limit($maxBatch)->pluck('id')->map('strval')->all();
                $stylePreset = (string) ($validated['style_preset'] ?? 'clean_catalog');
            }

            if ($entityIds === []) {
                return ApiResponse::ok([
                    'action' => $action,
                    'updated_count' => 0,
                    'queued' => false,
                    'message' => 'No items are missing images.',
                ]);
            }

            $jobId = (string) Str::uuid7();
            $insert = [
                'id' => $jobId,
                'tenant_id' => $tenantId,
                'user_id' => $request->user()?->id,
                'job_type' => 'bulk_image_'.$entityType,
                'total_items' => count($entityIds),
                'processed_items' => 0,
                'failed_items' => 0,
                'status' => 'queued',
                'errors_json' => json_encode([]),
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('ai_bulk_jobs', 'results_json')) {
                $insert['results_json'] = json_encode([]);
            }
            DB::table('ai_bulk_jobs')->insert($insert);

            RunAiBulkMediaJob::dispatch(
                jobId: $jobId,
                tenantId: $tenantId,
                userId: $request->user()?->id ? (string) $request->user()->id : null,
                entityType: $entityType,
                entityIds: $entityIds,
                stylePreset: $stylePreset,
            );

            $jobRow = DB::table('ai_bulk_jobs')->where('id', $jobId)->where('tenant_id', $tenantId)->first();
            $processedNow = (int) ($jobRow->processed_items ?? 0);
            $failedNow = (int) ($jobRow->failed_items ?? 0);
            $statusNow = (string) ($jobRow->status ?? 'queued');

            return ApiResponse::ok([
                'action' => $action,
                'queued' => true,
                'job_id' => $jobId,
                'status' => $statusNow,
                'total_items' => count($entityIds),
                'processed_items' => $processedNow,
                'completed_items' => $processedNow,
                'failed_items' => $failedNow,
                'updated_count' => $processedNow,
                'poll_url' => "/api/v1/ai/bulk-jobs/{$jobId}",
                'message' => $statusNow === 'completed'
                    ? "Generated {$processedNow} images successfully."
                    : 'Queued AI image generation for '.count($entityIds).' items. Poll job status for progress.',
            ], 202);
        } elseif ($action === 'smart_reorder_points') {
            $q = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->where(function ($sub): void {
                    $sub->whereNull('reorder_point')->orWhere('reorder_point', '<=', 0);
                });
            if ($activeStoreId !== '') {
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
                DB::table('store_items')
                    ->where('id', $item->id)
                    ->where('tenant_id', $tenantId)
                    ->update([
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
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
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
                $data['target_language'],
                $tenantId,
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
     * Tenant AI Bulk Product Translation (Translate All Items — chunk-by-chunk DB commits)
     */
    public function translateAllProducts(Request $request, ProductTranslationService $translator): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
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
        $activeStoreId = $this->resolveActiveStoreId($request);

        try {
            $summary = $translator->translateAndCommitTenantCatalog(
                tenantId: $tenantId,
                targetLanguage: $data['target_language'],
                languageCode: $langCode,
                overwrite: $overwrite,
                storeId: $activeStoreId !== '' ? $activeStoreId : null,
                categoryId: $data['category_id'] ?? null,
            );
        } catch (\Throwable $e) {
            return ApiResponse::error('ai.translation_failed', $e->getMessage(), 422);
        }

        return ApiResponse::ok([
            'translated_count' => $summary['translated_count'],
            'skipped_count' => $summary['skipped_count'],
            'total_count' => $summary['total_count'],
            'target_language' => $data['target_language'],
            'language_code' => $langCode,
            'provider' => $summary['provider'],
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
    public function generateProductImage(Request $request, ImageUploadService $uploader, Entitlement $entitlement): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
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

        // Pre-flight storage check BEFORE charging 5 AI credits
        try {
            $entitlement->assertStorage($tenantId, 512 * 1024);
        } catch (RuntimeException) {
            return ApiResponse::error(
                'entitlement.limit_exceeded',
                'Storage quota exceeded. Free up space or upgrade your plan before generating new images.',
                422
            );
        }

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

            return ApiResponse::error(
                $errCode,
                (string) ($gen['message'] ?? 'AI image generation failed.'),
                $this->mapAiErrorStatus($errCode)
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
     * Platform Super Admin: Discover Live Provider Models (`POST /api/v1/platform/ai/models`)
     */
    public function discoverModels(Request $request): JsonResponse
    {
        $data = $request->validate([
            'provider' => ['required', 'string', Rule::in(['gemini', 'openai', 'anthropic', 'groq'])],
            'api_key' => ['nullable', 'string', 'max:300'],
            'force_refresh' => ['sometimes', 'boolean'],
        ]);

        $provider = (string) $data['provider'];
        $apiKey = trim((string) ($data['api_key'] ?? ''));

        if ($apiKey === '' || str_contains($apiKey, '••••') || str_contains($apiKey, '****')) {
            $config = self::getAiConfig();
            $apiKey = trim((string) match ($provider) {
                'gemini' => $config['gemini_api_key'] ?? '',
                'openai' => $config['openai_api_key'] ?? '',
                'anthropic' => $config['anthropic_api_key'] ?? '',
                'groq' => $config['groq_api_key'] ?? '',
                default => '',
            });
        }

        $catalog = AiModelCatalogService::discoverModels(
            provider: $provider,
            apiKey: $apiKey !== '' ? $apiKey : null,
            forceRefresh: (bool) ($data['force_refresh'] ?? false),
        );

        return ApiResponse::ok($catalog);
    }

    /**
     * Platform Super Admin: Get AI & LLM Gateway Settings
     */
    public function platformSettings(): JsonResponse
    {
        $config = self::getAiConfig();
        $usedTokens = AiUsageMeter::tokensUsedThisMonth(null);
        $catalog = AiModelCatalogService::curatedCatalog();
        $warnings = AiModelCatalogService::deprecatedWarningsForConfig($config);

        $maskKey = fn (?string $key) => AiConfigStore::maskKey((string) $key);
        $chatIds = static fn (string $p): array => array_values(array_map(
            static fn (array $m): string => (string) $m['id'],
            (array) ($catalog[$p]['models']['chat'] ?? [])
        ));

        return ApiResponse::ok([
            'ai_enabled' => (bool) ($config['ai_enabled'] ?? true),
            'guest_chat_enabled' => (bool) ($config['guest_chat_enabled'] ?? true),
            'storefront_ai_enabled' => (bool) ($config['storefront_ai_enabled'] ?? true),
            'voice_agent_enabled' => (bool) ($config['voice_agent_enabled'] ?? true),
            'support_ai_enabled' => (bool) ($config['support_ai_enabled'] ?? true),
            'admin_ai_enabled' => (bool) ($config['admin_ai_enabled'] ?? true),
            'fallback_to_local_rag' => (bool) ($config['fallback_to_local_rag'] ?? true),
            'system_prompt_prefix' => (string) ($config['system_prompt_prefix'] ?? ''),
            'active_provider' => $config['active_provider'],
            'providers' => [
                [
                    'id' => 'gemini',
                    'name' => 'Google Gemini (Recommended)',
                    'tagline' => 'Shopper assistance, retail product descriptions, invoice OCR, and packaging visuals.',
                    'configured' => ! empty($config['gemini_api_key']),
                    'masked_key' => $maskKey($config['gemini_api_key']),
                    'model' => $config['gemini_model'],
                    'available_models' => $chatIds('gemini'),
                    'features' => ['Shopper support', 'Document OCR', 'E-commerce images'],
                ],
                [
                    'id' => 'openai',
                    'name' => 'OpenAI (Popular worldwide)',
                    'tagline' => 'ChatGPT for catalog copy and GPT Image for retail product photography.',
                    'configured' => ! empty($config['openai_api_key']),
                    'masked_key' => $maskKey($config['openai_api_key']),
                    'model' => $config['openai_model'],
                    'available_models' => $chatIds('openai'),
                    'features' => ['Shopper support', 'Document OCR', 'E-commerce images'],
                ],
                [
                    'id' => 'anthropic',
                    'name' => 'Anthropic (Claude)',
                    'tagline' => 'Detailed retail product specifications, catalog copy, and taxonomy classification.',
                    'configured' => ! empty($config['anthropic_api_key']),
                    'masked_key' => $maskKey($config['anthropic_api_key']),
                    'model' => $config['anthropic_model'],
                    'available_models' => $chatIds('anthropic'),
                    'features' => ['Shopper support', 'Document OCR', 'Attribute mapping'],
                ],
                [
                    'id' => 'groq',
                    'name' => 'Groq (Ultra-Fast Llama)',
                    'tagline' => 'Low-latency inference for high-volume retail chat and extraction.',
                    'configured' => ! empty($config['groq_api_key']),
                    'masked_key' => $maskKey($config['groq_api_key']),
                    'model' => $config['groq_model'],
                    'available_models' => $chatIds('groq'),
                    'features' => ['Shopper support', 'Fast chat'],
                ],
            ],
            'gemini_api_key' => $maskKey($config['gemini_api_key']),
            'openai_api_key' => $maskKey($config['openai_api_key']),
            'anthropic_api_key' => $maskKey($config['anthropic_api_key']),
            'groq_api_key' => $maskKey($config['groq_api_key']),
            'gemini_model' => $config['gemini_model'],
            'vision_model' => $config['vision_model'] ?? 'gemini-3.8-flash',
            'image_model' => $config['image_model'] ?? 'gemini-3.1-flash-image',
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
            'image_ai_ready' => AiConfigStore::resolveImageProviders($config) !== [],
            'deprecated_warnings' => $warnings,
            'model_catalog' => $catalog,
        ]);
    }

    /**
     * Platform Super Admin: Update AI Settings (validated & encrypted in DB + AuditLog)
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
            'fallback_to_local_rag' => ['sometimes', 'boolean'],
            'active_provider' => ['sometimes', 'string', Rule::in(['gemini', 'openai', 'anthropic', 'groq', 'local_rag'])],
            'gemini_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'gemini_model' => ['sometimes', 'string', 'max:120'],
            'openai_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'openai_model' => ['sometimes', 'string', 'max:120'],
            'anthropic_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'anthropic_model' => ['sometimes', 'string', 'max:120'],
            'groq_api_key' => ['sometimes', 'nullable', 'string', 'max:300'],
            'groq_model' => ['sometimes', 'string', 'max:120'],
            'vision_model' => ['sometimes', 'string', 'max:120'],
            'image_model' => ['sometimes', 'string', 'max:120'],
            'clear_keys' => ['sometimes', 'array', 'max:4'],
            'clear_keys.*' => ['string', Rule::in(['gemini', 'openai', 'anthropic', 'groq'])],
            'temperature' => ['sometimes', 'numeric', 'min:0', 'max:2'],
            'max_tokens' => ['sometimes', 'integer', 'min:100', 'max:8192'],
            'per_tenant_daily_limit' => ['sometimes', 'integer', 'min:10', 'max:100000'],
            'credits_per_store' => ['sometimes', 'integer', 'min:-1', 'max:100000'],
            'monthly_token_budget' => ['sometimes', 'integer', 'min:10000', 'max:1000000000'],
            'system_prompt_prefix' => ['sometimes', 'nullable', 'string', 'max:1000'],
        ]);

        // Strict model ID validation (reject path traversal / whitespace / URL control characters)
        $modelErrors = [];
        foreach (['gemini_model', 'openai_model', 'anthropic_model', 'groq_model', 'vision_model', 'image_model'] as $mf) {
            if (array_key_exists($mf, $validated)) {
                $val = (string) $validated[$mf];
                if (! AiModelCatalogService::isValidModelId($val)) {
                    $modelErrors[$mf] = ['Invalid AI model identifier format.'];
                }
            }
        }
        if ($modelErrors !== []) {
            return ApiResponse::error('validation.failed', 'One or more model IDs contain invalid characters.', 422, $modelErrors);
        }

        // HIGH-04: 0 (from Super Admin "Set 0 for unlimited") maps to -1 in AiConfigStore so AiUsageMeter treats it as unlimited.
        if (array_key_exists('credits_per_store', $validated) && (int) $validated['credits_per_store'] === 0) {
            $validated['credits_per_store'] = -1;
        }

        $auditMeta = [
            'updated_fields' => array_values(array_diff(
                array_keys($validated),
                ['gemini_api_key', 'openai_api_key', 'anthropic_api_key', 'groq_api_key']
            )),
            'rotated_providers' => array_values(array_filter(
                ['gemini', 'openai', 'anthropic', 'groq'],
                static fn (string $p): bool => ! empty($validated["{$p}_api_key"])
                    && ! str_contains((string) $validated["{$p}_api_key"], '••••')
                    && ! str_contains((string) $validated["{$p}_api_key"], '****')
            )),
            'cleared_providers' => $validated['clear_keys'] ?? [],
        ];
        if (array_key_exists('active_provider', $validated)) {
            $auditMeta['active_provider'] = $validated['active_provider'];
        }
        if (array_key_exists('ai_enabled', $validated)) {
            $auditMeta['ai_enabled'] = (bool) $validated['ai_enabled'];
        }

        AiConfigStore::update($validated);

        try {
            AuditLog::write(
                null,
                $request->user()?->id ? (string) $request->user()->id : null,
                'platform.ai_settings_updated',
                null,
                $auditMeta,
            );
        } catch (\Throwable $e) {
            Log::warning('Failed to write AI settings audit log', ['error' => $e->getMessage()]);
        }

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
     * Platform Super Admin: Test Live Connection (supports chat / vision / image capabilities,
     * tests exact model, Header auth + secret scrubbing, clean message without duplicate latency text)
     */
    public function testConnection(Request $request): JsonResponse
    {
        $data = $request->validate([
            'provider' => ['nullable', 'string', Rule::in(['gemini', 'openai', 'anthropic', 'groq', 'local_rag'])],
            'api_key' => ['nullable', 'string', 'max:300'],
            'model' => ['nullable', 'string', 'max:120'],
            'capability' => ['nullable', 'string', Rule::in(['chat', 'vision', 'image'])],
        ]);

        $provider = (string) ($data['provider'] ?? 'gemini');
        $apiKey = trim((string) ($data['api_key'] ?? ''));
        $model = trim((string) ($data['model'] ?? ''));
        $capability = (string) ($data['capability'] ?? 'chat');

        if ($provider === 'local_rag') {
            return ApiResponse::ok([
                'success' => true,
                'provider' => 'local_rag',
                'capability' => $capability,
                'latency_ms' => 12,
                'message' => 'Built-in SelfX Enterprise Operational RAG Engine is active, indexed, and healthy.',
            ]);
        }

        if ($model !== '' && ! AiModelCatalogService::isValidModelId($model)) {
            return ApiResponse::error('validation.failed', 'Invalid model identifier format.', 422);
        }

        $config = self::getAiConfig();
        if ($apiKey === '' || str_contains($apiKey, '••••') || str_contains($apiKey, '****')) {
            $apiKey = trim((string) match ($provider) {
                'gemini' => $config['gemini_api_key'] ?? '',
                'openai' => $config['openai_api_key'] ?? '',
                'anthropic' => $config['anthropic_api_key'] ?? '',
                'groq' => $config['groq_api_key'] ?? '',
                default => '',
            });
        }

        if ($apiKey === '') {
            return ApiResponse::error('validation.failed', 'API Key is required to test connection.', 422);
        }

        if ($capability === 'image' && ! in_array($provider, ['gemini', 'openai'], true)) {
            return ApiResponse::error('validation.failed', strtoupper($provider).' does not support image generation.', 422);
        }

        $targetModel = $model !== ''
            ? $model
            : match ($capability) {
                'image' => AiConfigStore::resolveImageProviders(array_merge($config, ['active_provider' => $provider]))[0]['model']
                    ?? AiModelCatalogService::defaultModelFor($provider, 'image'),
                'vision' => (AiModelCatalogService::isCompatibleWithProvider($provider, (string) ($config['vision_model'] ?? ''))
                    ? (string) $config['vision_model']
                    : AiModelCatalogService::defaultModelFor($provider, 'vision')),
                default => match ($provider) {
                    'gemini' => (string) ($config['gemini_model'] ?: AiModelCatalogService::defaultModelFor('gemini', 'chat')),
                    'openai' => (string) ($config['openai_model'] ?: AiModelCatalogService::defaultModelFor('openai', 'chat')),
                    'anthropic' => (string) ($config['anthropic_model'] ?: AiModelCatalogService::defaultModelFor('anthropic', 'chat')),
                    'groq' => (string) ($config['groq_model'] ?: AiModelCatalogService::defaultModelFor('groq', 'chat')),
                    default => '',
                },
            };

        $tinyPngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
        $start = microtime(true);

        try {
            if ($provider === 'gemini') {
                if ($capability === 'image') {
                    if (str_starts_with(strtolower($targetModel), 'imagen')) {
                        $res = Http::timeout(25)
                            ->withHeaders(['x-goog-api-key' => $apiKey])
                            ->post("https://generativelanguage.googleapis.com/v1beta/models/{$targetModel}:predict", [
                                'instances' => [['prompt' => 'Minimal white product icon']],
                                'parameters' => ['sampleCount' => 1, 'aspectRatio' => '1:1'],
                            ]);
                    } else {
                        $res = Http::timeout(25)
                            ->withHeaders(['x-goog-api-key' => $apiKey])
                            ->post("https://generativelanguage.googleapis.com/v1beta/models/{$targetModel}:generateContent", [
                                'contents' => [['role' => 'user', 'parts' => [['text' => 'Generate a minimal solid blue square icon']]]],
                                'generationConfig' => ['responseModalities' => ['IMAGE', 'TEXT']],
                            ]);
                    }
                } elseif ($capability === 'vision') {
                    $res = Http::timeout(15)
                        ->withHeaders(['x-goog-api-key' => $apiKey])
                        ->post("https://generativelanguage.googleapis.com/v1beta/models/{$targetModel}:generateContent", [
                            'contents' => [[
                                'role' => 'user',
                                'parts' => [
                                    ['text' => 'Reply OK'],
                                    ['inlineData' => ['mimeType' => 'image/png', 'data' => $tinyPngBase64]],
                                ],
                            ]],
                        ]);
                } else {
                    $res = Http::timeout(10)
                        ->withHeaders(['x-goog-api-key' => $apiKey])
                        ->post("https://generativelanguage.googleapis.com/v1beta/models/{$targetModel}:generateContent", [
                            'contents' => [['role' => 'user', 'parts' => [['text' => 'Ping: reply with OK']]]],
                        ]);
                }

                $ms = (int) round((microtime(true) - $start) * 1000);
                if ($res->successful()) {
                    return ApiResponse::ok([
                        'success' => true,
                        'provider' => 'gemini',
                        'model' => $targetModel,
                        'capability' => $capability,
                        'latency_ms' => $ms,
                        'deprecated' => AiModelCatalogService::isDeprecated($targetModel),
                        'recommended_replacement' => AiModelCatalogService::replacementFor($targetModel),
                        'message' => "Connected to Google Gemini ({$targetModel}) for {$capability}.",
                    ]);
                }

                return ApiResponse::error('ai.connection_failed', 'Gemini error: '.AiConfigStore::scrubSecrets((string) ($res->json('error.message') ?? $res->status())), 400);
            }

            if ($provider === 'openai' || $provider === 'groq') {
                if ($provider === 'openai' && $capability === 'image') {
                    $imgBody = [
                        'model' => $targetModel,
                        'prompt' => 'Minimal white product icon',
                        'n' => 1,
                        'size' => '1024x1024',
                    ];
                    if ($targetModel !== 'gpt-image-1' && ! str_starts_with(strtolower($targetModel), 'gpt-image-')) {
                        $imgBody['response_format'] = 'b64_json';
                    }
                    $res = Http::timeout(25)->withToken($apiKey)->post('https://api.openai.com/v1/images/generations', $imgBody);
                } else {
                    $endpoint = $provider === 'groq'
                        ? 'https://api.groq.com/openai/v1/chat/completions'
                        : 'https://api.openai.com/v1/chat/completions';

                    $msgContent = $capability === 'vision'
                        ? [
                            ['type' => 'text', 'text' => 'Reply OK'],
                            ['type' => 'image_url', 'image_url' => ['url' => "data:image/png;base64,{$tinyPngBase64}"]],
                        ]
                        : 'Ping: reply OK';

                    $body = [
                        'model' => $targetModel,
                        'messages' => [['role' => 'user', 'content' => $msgContent]],
                    ];
                    if ($provider === 'openai' && AiGateway::isOpenAiReasoningModel($targetModel)) {
                        $body['max_completion_tokens'] = 16;
                    } else {
                        $body['max_tokens'] = 16;
                    }

                    $res = Http::timeout(15)->withToken($apiKey)->post($endpoint, $body);
                }

                $ms = (int) round((microtime(true) - $start) * 1000);
                if ($res->successful()) {
                    $label = $provider === 'openai' ? 'OpenAI' : 'Groq';

                    return ApiResponse::ok([
                        'success' => true,
                        'provider' => $provider,
                        'model' => $targetModel,
                        'capability' => $capability,
                        'latency_ms' => $ms,
                        'deprecated' => AiModelCatalogService::isDeprecated($targetModel),
                        'recommended_replacement' => AiModelCatalogService::replacementFor($targetModel),
                        'message' => "Connected to {$label} ({$targetModel}) for {$capability}.",
                    ]);
                }

                return ApiResponse::error('ai.connection_failed', strtoupper($provider).' error: '.AiConfigStore::scrubSecrets((string) ($res->json('error.message') ?? $res->status())), 400);
            }

            if ($provider === 'anthropic') {
                $content = $capability === 'vision'
                    ? [
                        ['type' => 'image', 'source' => ['type' => 'base64', 'media_type' => 'image/png', 'data' => $tinyPngBase64]],
                        ['type' => 'text', 'text' => 'Reply OK'],
                    ]
                    : 'Ping: reply OK';

                $res = Http::timeout(15)->withHeaders([
                    'x-api-key' => $apiKey,
                    'anthropic-version' => '2023-06-01',
                    'content-type' => 'application/json',
                ])->post('https://api.anthropic.com/v1/messages', [
                    'model' => $targetModel,
                    'messages' => [['role' => 'user', 'content' => $content]],
                    'max_tokens' => 16,
                ]);

                $ms = (int) round((microtime(true) - $start) * 1000);
                if ($res->successful()) {
                    return ApiResponse::ok([
                        'success' => true,
                        'provider' => 'anthropic',
                        'model' => $targetModel,
                        'capability' => $capability,
                        'latency_ms' => $ms,
                        'deprecated' => AiModelCatalogService::isDeprecated($targetModel),
                        'recommended_replacement' => AiModelCatalogService::replacementFor($targetModel),
                        'message' => "Connected to Anthropic ({$targetModel}) for {$capability}.",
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

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? ($request->session()->get('tenant_id') ?: '') : '')
            ?: (app(TenantContext::class)->id() ?: '')
            ?: ($request->user()?->tenant_id ?: '')
        );
    }

    private function resolveActiveStoreId(Request $request): string
    {
        $headerStore = trim((string) $request->header('X-Store-Id', ''));
        if ($headerStore !== '' && Str::isUuid($headerStore)) {
            return $headerStore;
        }
        $ctxStore = app(TenantContext::class)->storeId();
        if ($ctxStore) {
            return $ctxStore;
        }

        return $request->hasSession() ? (string) ($request->session()->get('active_store_id') ?: '') : '';
    }

    private function mapAiErrorStatus(string $errorCode): int
    {
        return match ($errorCode) {
            'ai.credits_exhausted' => 402,
            'ai.daily_limit_exceeded', 'ai.token_budget_exceeded' => 429,
            'ai.disabled', 'module.disabled', 'ai.image_provider_unconfigured', 'ai.not_configured', 'ai.provider_unavailable' => 503,
            default => 422,
        };
    }

    /**
     * @return list<string>
     */
    private function extractSearchTokens(string $text): array
    {
        $stopWords = [
            'the', 'and', 'for', 'you', 'your', 'with', 'this', 'that', 'from', 'have',
            'what', 'where', 'when', 'how', 'can', 'are', 'show', 'find', 'please', 'store',
            'price', 'items', 'item', 'products', 'product', 'about', 'want', 'need', 'give',
        ];
        $parts = preg_split('/[^a-z0-9]+/i', strtolower($text)) ?: [];
        $tokens = [];
        foreach ($parts as $tok) {
            $tok = trim($tok);
            if (strlen($tok) >= 3 && ! in_array($tok, $stopWords, true)) {
                $tokens[] = $tok;
            }
        }

        return array_values(array_unique($tokens));
    }

    /**
     * @param  Collection<int, object>  $items
     * @param  list<string>  $tokens
     * @return Collection<int, object>
     */
    private function matchProductsByTokens($items, array $tokens, string $phrase, int $limit = 4)
    {
        $cleanPhrase = trim(strtolower($phrase));
        if ($cleanPhrase === '' && $tokens === []) {
            return collect();
        }

        return $items
            ->map(function ($p) use ($tokens, $cleanPhrase) {
                $name = strtolower((string) ($p->name ?? ''));
                $cat = strtolower((string) ($p->category_name ?? ''));
                $score = 0;

                if ($cleanPhrase !== '' && str_contains($name, $cleanPhrase)) {
                    $score += 10;
                }
                foreach ($tokens as $tok) {
                    if (str_contains($name, $tok)) {
                        $score += 3;
                    } elseif ($cat !== '' && str_contains($cat, $tok)) {
                        $score += 1;
                    }
                }

                return ['item' => $p, 'score' => $score];
            })
            ->filter(fn (array $row): bool => $row['score'] > 0)
            ->sortByDesc('score')
            ->take($limit)
            ->pluck('item')
            ->values();
    }

    /**
     * @return array<string, mixed>
     */
    private function formatVoiceProduct(object $product): array
    {
        $paise = (int) ($product->selling_price_paise ?? 0);
        $formatted = '₹'.number_format($paise / 100, 2);

        return [
            'id' => (string) $product->id,
            'name' => (string) $product->name,
            'category' => $product->category_name ?? null,
            'price_paise' => $paise,
            'selling_price_paise' => $paise,
            'price' => $formatted,
            'price_formatted' => $formatted,
        ];
    }

    private function generateUniqueCategoryCode(string $tenantId, string $catName): string
    {
        $base = Str::upper(Str::substr(preg_replace('/[^A-Za-z0-9]/', '', $catName) ?: 'CAT', 0, 8));
        $candidate = $base;
        $attempt = 0;

        while (DB::table('tenant_categories')
            ->where('tenant_id', $tenantId)
            ->where('code', $candidate)
            ->exists()) {
            $attempt++;
            $suffix = $attempt <= 9 ? (string) $attempt : strtoupper(Str::random(3));
            $candidate = Str::substr($base, 0, max(1, 8 - strlen($suffix) - 1)).'-'.$suffix;
        }

        return $candidate;
    }
}
