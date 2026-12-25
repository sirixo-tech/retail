<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * Centralized environment-driven URL resolver (Wave P2 / CRIT-27).
 *
 * Resolves Console, Admin, Storefront, API, and tenant-branded URLs from
 * environment config (`APP_URL`, `CONSOLE_URL`, `ADMIN_URL`, `STOREFRONT_URL`,
 * `BRAND_PRIMARY_DOMAIN`, `BRAND_STOREFRONT_DOMAIN`) while respecting verified
 * tenant custom white-label domains and tenant subdomains. Never falls back to
 * hardcoded `localhost` or stale `selfx.in` domains in production.
 */
final class UrlResolver
{
    public static function primaryOrigin(): string
    {
        $configured = trim((string) config('app.url', ''));
        if ($configured !== '' && ! self::isLocalhostFallbackInProduction($configured)) {
            return rtrim($configured, '/');
        }

        return self::brandPrimaryOrigin();
    }

    /**
     * Canonical non-localhost public origin for exported specs, outbound User-Agents,
     * and documentation where local `http://localhost:8000` must never leak.
     */
    public static function canonicalPublicOrigin(): string
    {
        $primary = self::primaryOrigin();
        if (! self::isLocalUrl($primary)) {
            return $primary;
        }

        return self::brandPrimaryOrigin();
    }

    public static function apiOrigin(): string
    {
        $configured = trim((string) config('app.api_url', ''));
        if ($configured !== '' && ! self::isLocalhostFallbackInProduction($configured)) {
            return rtrim($configured, '/');
        }

        return self::primaryOrigin();
    }

    public static function apiUrl(string $path = ''): string
    {
        return self::join(self::apiOrigin(), $path);
    }

    public static function apiBaseUrl(): string
    {
        return self::apiOrigin().'/api/v1';
    }

    /**
     * Canonical public webhook callback URL anchored to `apiOrigin()` (never `request()->getHost()`).
     */
    public static function webhookUrl(string $path): string
    {
        return self::join(self::apiOrigin(), $path);
    }

    public static function consoleUrl(string $path = '', ?string $tenantId = null): string
    {
        $base = self::resolveTenantOrigin($tenantId, 'console');
        if ($base === null) {
            $configured = trim((string) config('app.console_url', config('app.frontend_url', '')));
            $base = ($configured !== '' && ! self::isLocalhostFallbackInProduction($configured))
                ? rtrim($configured, '/')
                : self::primaryOrigin();
        }

        return self::join($base, $path);
    }

    public static function adminUrl(string $path = ''): string
    {
        $configured = trim((string) config('app.admin_url', ''));
        $base = ($configured !== '' && ! self::isLocalhostFallbackInProduction($configured))
            ? rtrim($configured, '/')
            : self::primaryOrigin().'/superadmin';

        return self::join($base, $path);
    }

    public static function storefrontUrl(string $path = '', ?string $tenantId = null): string
    {
        $base = self::resolveTenantOrigin($tenantId, 'storefront');
        if ($base === null) {
            $configured = trim((string) config('app.storefront_url', ''));
            if ($configured !== '' && ! self::isLocalhostFallbackInProduction($configured)) {
                $base = rtrim($configured, '/');
            } else {
                $domain = self::normalizeHost((string) config('brand.storefront_domain', ''));
                $base = ($domain !== '' && ! (app()->environment('production') && self::isLocalHost($domain)))
                    ? 'https://'.$domain
                    : self::primaryOrigin();
            }
        }

        return self::join($base, $path);
    }

    public static function storePublicUrl(string $slug, ?string $tenantId = null, string $subPath = ''): string
    {
        $cleanSlug = trim($slug, '/');
        $suffix = '/store/'.rawurlencode($cleanSlug);
        if ($subPath !== '') {
            $suffix .= '/'.ltrim($subPath, '/');
        }

        return self::storefrontUrl($suffix, $tenantId);
    }

    public static function paymentLinkUrl(string $token, ?string $tenantId = null): string
    {
        return self::consoleUrl('/pay/'.rawurlencode(trim($token)), $tenantId);
    }

    public static function kioskUrl(string $path = '', ?string $tenantId = null): string
    {
        return self::storefrontUrl($path, $tenantId);
    }

    public static function customerDisplayUrl(string $terminalCode, string $storeSlugOrCode, ?string $tenantId = null): string
    {
        return self::consoleUrl('/customer-display', $tenantId).'?'.http_build_query([
            'terminal' => $terminalCode,
            'store' => $storeSlugOrCode,
        ]);
    }

    /**
     * Resolve the public host/domain for a tenant (verified custom domain -> subdomain -> `{slug}.{storefront_domain}`).
     */
    public static function tenantDomain(string $slug, ?string $tenantId = null): string
    {
        $tenantOrigin = self::resolveTenantOrigin($tenantId, 'storefront');
        if ($tenantOrigin !== null) {
            $host = parse_url($tenantOrigin, PHP_URL_HOST);
            if (is_string($host) && $host !== '') {
                return strtolower($host);
            }
        }

        $rootHost = self::normalizeHost((string) config('brand.storefront_domain', config('brand.primary_domain', 'retail.sirixo.com')));
        if ($rootHost === '' || self::isLocalHost($rootHost)) {
            $rootHost = self::primaryDomain();
        }
        if ($rootHost === '' || self::isLocalHost($rootHost)) {
            $rootHost = 'retail.sirixo.com';
        }

        $cleanSlug = strtolower(trim($slug));

        return $cleanSlug !== '' ? $cleanSlug.'.'.$rootHost : $rootHost;
    }

    /**
     * Return allowlisted redirect hosts for a tenant (never includes localhost in production).
     *
     * @return list<string>
     */
    public static function allowedRedirectHosts(?string $tenantId = null): array
    {
        $hosts = [
            self::primaryDomain(),
            self::normalizeHost((string) config('brand.primary_domain', 'retail.sirixo.com')),
            self::normalizeHost((string) config('brand.storefront_domain', '')),
        ];

        $tenantOrigin = self::resolveTenantOrigin($tenantId, 'storefront');
        if ($tenantOrigin !== null) {
            $tenantHost = parse_url($tenantOrigin, PHP_URL_HOST);
            if (is_string($tenantHost) && $tenantHost !== '') {
                $hosts[] = strtolower($tenantHost);
            }
        }

        if (! app()->environment('production')) {
            $hosts[] = 'localhost';
            $hosts[] = '127.0.0.1';
        }

        return array_values(array_unique(array_filter(
            $hosts,
            static fn (string $h): bool => $h !== '' && (! app()->environment('production') || ! self::isLocalHost($h))
        )));
    }

    public static function isLocalUrl(string $url): bool
    {
        $host = parse_url($url, PHP_URL_HOST);

        return is_string($host) && self::isLocalHost($host);
    }

    public static function trackOrderUrl(
        string $orderNumber,
        ?string $trackingToken = null,
        ?string $tenantId = null,
        ?string $storeSlug = null,
    ): string {
        $query = ['order' => $orderNumber];
        if ($trackingToken !== null && trim($trackingToken) !== '') {
            $query['token'] = trim($trackingToken);
        }
        if ($storeSlug !== null && trim($storeSlug) !== '') {
            $query['store'] = trim($storeSlug);
        }

        return self::storefrontUrl('/track', $tenantId).'?'.http_build_query($query);
    }

    /**
     * Resolve a verified custom white-label domain (or configured subdomain) for a tenant.
     * Returns null when the tenant uses the default platform origin.
     */
    public static function resolveTenantOrigin(?string $tenantId, string $surface = 'storefront'): ?string
    {
        if ($tenantId === null || trim($tenantId) === '') {
            return null;
        }

        try {
            $tenant = DB::table('tenants')
                ->where('id', $tenantId)
                ->first(['custom_domain', 'custom_domain_verified_at', 'subdomain', 'settings']);
        } catch (\Throwable) {
            return null;
        }

        if (! $tenant) {
            return null;
        }

        $customDomain = self::normalizeHost((string) ($tenant->custom_domain ?? ''));
        $isVerified = ! empty($tenant->custom_domain_verified_at);
        if ($customDomain !== '' && $isVerified && ! self::isLocalHost($customDomain)) {
            return 'https://'.$customDomain;
        }

        $subdomain = strtolower(trim((string) ($tenant->subdomain ?? '')));
        if ($subdomain !== '' && preg_match('/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/', $subdomain) === 1) {
            $rootHost = self::normalizeHost((string) config(
                $surface === 'storefront' ? 'brand.storefront_domain' : 'brand.primary_domain',
                'retail.sirixo.com'
            ));
            if ($rootHost !== '' && ! self::isLocalHost($rootHost)) {
                return 'https://'.$subdomain.'.'.$rootHost;
            }
        }

        return null;
    }

    public static function primaryDomain(): string
    {
        $host = parse_url(self::primaryOrigin(), PHP_URL_HOST);

        return is_string($host) && $host !== '' ? strtolower($host) : 'retail.sirixo.com';
    }

    public static function normalizeHost(string $raw): string
    {
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return '';
        }
        if (str_contains($trimmed, '://')) {
            $host = parse_url($trimmed, PHP_URL_HOST);

            return is_string($host) ? strtolower(trim($host, '.')) : '';
        }
        $host = preg_replace('/[:\/?#].*$/', '', $trimmed) ?? '';

        return strtolower(trim($host, '.'));
    }

    private static function brandPrimaryOrigin(): string
    {
        $domain = self::normalizeHost((string) config('brand.primary_domain', 'retail.sirixo.com'));
        if ($domain === '' || self::isLocalHost($domain)) {
            $domain = 'retail.sirixo.com';
        }

        return 'https://'.$domain;
    }

    private static function join(string $base, string $path): string
    {
        $base = rtrim($base, '/');
        if ($path === '' || $path === '/') {
            return $path === '/' ? $base.'/' : $base;
        }

        return $base.'/'.ltrim($path, '/');
    }

    private static function isLocalHost(string $host): bool
    {
        $h = strtolower(trim($host));

        return $h === 'localhost'
            || $h === '127.0.0.1'
            || $h === '::1'
            || str_ends_with($h, '.localhost');
    }

    private static function isLocalhostFallbackInProduction(string $url): bool
    {
        if (! app()->environment('production')) {
            return false;
        }
        $host = parse_url($url, PHP_URL_HOST);

        return is_string($host) && self::isLocalHost($host);
    }
}
