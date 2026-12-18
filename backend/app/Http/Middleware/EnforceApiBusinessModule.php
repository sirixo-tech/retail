<?php

declare(strict_types=1);

namespace App\Http\Middleware;

use App\Support\ApiResponse;
use App\Support\BusinessModules;
use App\Support\Tenancy\TenantContext;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

/**
 * Automatic server-side Business Module enforcement across all authenticated tenant API routes.
 * Maps both store-scoped subpaths (`api/v1/stores/{store}/...`) and flat API prefixes
 * (longest-prefix-first, with segment-boundary matching) to canonical module keys in
 * config/modules_nav.php.
 */
final class EnforceApiBusinessModule
{
    /**
     * Store-scoped subpath segment => canonical module key.
     * Matches `api/v1/stores/{store}/{segment}` and `api/v1/stores/{store}/{segment}/...`.
     *
     * @var array<string, string>
     */
    private const STORE_SUBPATH_MAP = [
        // POS
        'sales' => 'pos',
        'shifts' => 'pos',
        'holds' => 'pos',
        'pos' => 'pos',
        'pos-bootstrap' => 'pos',
        'pos-sync-pulse' => 'pos',
        'pos-settings' => 'pos',
        'quick-keys' => 'pos',
        'number-blocks' => 'pos',
        'cash-drawer' => 'pos',
        // Warehouse
        'warehouse' => 'warehouse',
        'locations' => 'warehouse',
        'bins' => 'warehouse',
        'putaways' => 'warehouse',
        'condition-buckets' => 'warehouse',
        // Purchases
        'purchases' => 'purchases',
        'purchase-returns' => 'purchases',
        'supplier-payments' => 'purchases',
        // Delivery
        'delivery-zones' => 'delivery',
        // Online Store
        'online-store' => 'online_store',
        'sections' => 'online_store',
        'popular-items' => 'online_store',
        // Kiosks
        'kiosk-settings' => 'kiosks',
        'kiosk-login-session' => 'kiosks',
        // Inventory
        'transfers' => 'inventory',
        'transfer-requests' => 'inventory',
        'adjustments' => 'inventory',
        'counts' => 'inventory',
        'stock' => 'inventory',
        // Products
        'labels' => 'products',
        // Devices
        'printer-preview-orders' => 'devices',
        // HRM
        'staff-qr' => 'hrm',
    ];

    /**
     * Flat top-level API prefixes ordered longest-prefix-first so specific sub-prefixes
     * (e.g. `api/v1/reports/ai`, `api/v1/reports/dashboard`, `api/v1/tenant/hardware`,
     * `api/v1/catalog/own/products/opening`) match before broader prefixes.
     *
     * @var array<string, string>
     */
    private const API_PREFIX_MAP = [
        'api/v1/catalog/own/products/opening' => 'inventory',
        'api/v1/reports/dashboard' => 'dashboard',
        'api/v1/reports/ai' => 'ai_assistant',
        'api/v1/tenant/hardware' => 'hardware_store',
        'api/v1/store/org-supply' => 'organization',
        'api/v1/delivery-time-slots' => 'online_store',
        'api/v1/transfer-destinations' => 'inventory',
        'api/v1/supplier-workspace' => 'suppliers',
        'api/v1/purchase-orders' => 'purchases',
        'api/v1/order-returns' => 'orders',
        'api/v1/opening-stock' => 'inventory',
        'api/v1/print-profiles' => 'devices',
        'api/v1/store-display' => 'devices',
        'api/v1/organization' => 'organization',
        'api/v1/integrations' => 'integrations',
        'api/v1/online-store' => 'online_store',
        'api/v1/procurement' => 'purchases',
        'api/v1/print-jobs' => 'devices',
        'api/v1/time-slots' => 'products',
        'api/v1/warehouses' => 'warehouse',
        'api/v1/franchises' => 'franchise',
        'api/v1/attendance' => 'hrm',
        'api/v1/customers' => 'customers',
        'api/v1/inventory' => 'inventory',
        'api/v1/marketing' => 'marketing',
        'api/v1/purchases' => 'purchases',
        'api/v1/suppliers' => 'suppliers',
        'api/v1/transfers' => 'inventory',
        'api/v1/warehouse' => 'warehouse',
        'api/v1/activity' => 'activity',
        'api/v1/delivery' => 'delivery',
        'api/v1/hardware' => 'hardware_store',
        'api/v1/printers' => 'devices',
        'api/v1/catalog' => 'products',
        'api/v1/loyalty' => 'loyalty',
        'api/v1/reports' => 'reports',
        'api/v1/support' => 'support',
        'api/v1/kiosks' => 'kiosks',
        'api/v1/orders' => 'orders',
        'api/v1/kiosk' => 'kiosks',
        'api/v1/stock' => 'inventory',
        'api/v1/pos' => 'pos',
        'api/v1/hrm' => 'hrm',
        'api/v1/grn' => 'purchases',
        'api/v1/ai' => 'ai_assistant',
    ];

    /**
     * Resolve the single canonical module key governing an API request path,
     * or null when the route is core/unrestricted or governed by a multi-module any-of rule.
     */
    public static function resolveModuleForPath(string $path): ?string
    {
        $normalized = ltrim(explode('?', $path, 2)[0], '/');

        // 1. Store-scoped routes: api/v1/stores/{store}/{subpath...}
        if (preg_match('#^api/v1/stores/[^/]+/(.+)$#', $normalized, $matches) === 1) {
            $subpath = $matches[1];

            // Specific store item actions before shared /items fallback
            if (preg_match('#^items/(?:from-catalog|bulk-from-catalog)(?:/|$)#', $subpath) === 1) {
                return 'products';
            }
            if (preg_match('#^items/[^/]+/popular(?:/|$)#', $subpath) === 1) {
                return 'online_store';
            }
            if (preg_match('#^items/[^/]+/reorder(?:/|$)#', $subpath) === 1) {
                return 'inventory';
            }

            $firstSegment = explode('/', $subpath, 2)[0];
            if (isset(self::STORE_SUBPATH_MAP[$firstSegment])) {
                return self::STORE_SUBPATH_MAP[$firstSegment];
            }

            // Core store routes (receipt, hours, ordering-status, service-area, switch, restore)
            // and shared multi-module routes (items, terminals, price-check, returns/.../print)
            return null;
        }

        // 2. POS-specific sale mutation routes
        if (preg_match('#^api/v1/sales/[^/]+/(?:returns|exchange|void)(?:/|$)#', $normalized) === 1) {
            return 'pos';
        }

        // 3. Flat longest-prefix-first matching with segment boundary check
        foreach (self::API_PREFIX_MAP as $prefix => $moduleKey) {
            $cleanPrefix = rtrim($prefix, '/');
            if ($normalized === $cleanPrefix || str_starts_with($normalized, $cleanPrefix.'/')) {
                return $moduleKey;
            }
        }

        return null;
    }

    /**
     * Resolve shared multi-module endpoints where access is permitted as long as
     * ANY of the returned canonical modules is enabled for the tenant.
     *
     * @return list<string>
     */
    public static function resolveAnyOfModulesForPath(string $path): array
    {
        $normalized = ltrim(explode('?', $path, 2)[0], '/');

        if (preg_match('#^api/v1/stores/[^/]+/(.+)$#', $normalized, $matches) === 1) {
            $subpath = $matches[1];
            $firstSegment = explode('/', $subpath, 2)[0];

            return match ($firstSegment) {
                'items' => ['products', 'inventory', 'pos'],
                'terminals' => ['pos', 'kiosks', 'devices'],
                'price-check' => ['pos', 'products', 'inventory'],
                'returns' => ['pos', 'orders'],
                default => [],
            };
        }

        if (preg_match('#^api/v1/sales/[^/]+/(?:receipt|invoice-pdf|packing)(?:/|$)#', $normalized) === 1) {
            return ['pos', 'orders'];
        }

        if ($normalized === 'api/v1/coupons' || str_starts_with($normalized, 'api/v1/coupons/')) {
            return ['online_store', 'marketing', 'pos'];
        }

        if ($normalized === 'api/v1/segments' || str_starts_with($normalized, 'api/v1/segments/')) {
            return ['customers', 'marketing'];
        }

        return [];
    }

    public function handle(Request $request, Closure $next): Response
    {
        $tenantId = app(TenantContext::class)->id();
        if (! $tenantId && $request->hasSession()) {
            $tid = $request->session()->get('tenant_id');
            if (is_string($tid) && $tid !== '') {
                $tenantId = $tid;
            }
        }
        if (! $tenantId) {
            $user = $request->user();
            if ($user && ! empty($user->tenant_id)) {
                $tenantId = (string) $user->tenant_id;
            }
        }
        if (! $tenantId) {
            return $next($request);
        }

        $path = ltrim($request->path(), '/');

        $moduleKey = self::resolveModuleForPath($path);
        if ($moduleKey !== null) {
            if (! BusinessModules::isEnabledForTenant((string) $tenantId, $moduleKey)) {
                return ApiResponse::error(
                    'MODULE_DISABLED',
                    "The '{$moduleKey}' module is currently disabled for this workspace by platform administration.",
                    403,
                );
            }

            return $next($request);
        }

        $anyOfModules = self::resolveAnyOfModulesForPath($path);
        if ($anyOfModules !== []) {
            foreach ($anyOfModules as $candidate) {
                if (BusinessModules::isEnabledForTenant((string) $tenantId, $candidate)) {
                    return $next($request);
                }
            }

            return ApiResponse::error(
                'MODULE_DISABLED',
                'The required module ('.implode(' / ', $anyOfModules).') is currently disabled for this workspace by platform administration.',
                403,
            );
        }

        return $next($request);
    }
}
