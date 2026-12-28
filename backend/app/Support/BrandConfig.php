<?php

namespace App\Support;

use App\Modules\Tenancy\Models\Tenant;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Shared Dynamic Brand & Domain Resolver (Subfolder + Subdomain + Custom Domain).
 *
 * Resolution priority:
 *  1. Verified Tenant Custom Domain (`tenants.custom_domain` + `custom_domain_verified_at IS NOT NULL` + `access_method = 'custom_domain'`)
 *     -> Returns pure white-label brand with ZERO "SelfX" / "retail.sirixo.com" leaks.
 *  2. Active Tenant Subdomain (`{subdomain}.{primary_domain}` + `access_method = 'subdomain'`)
 *     -> Resolves the store or organization directly from its platform subdomain.
 *  3. Licensed Single-Tenant Deployment (`APP_DEPLOYMENT_MODE=licensed`)
 *     -> Returns `platform_config_store('licensed_brand')` overlaid onto `config('brand')`.
 *  4. Default SaaS (`APP_DEPLOYMENT_MODE=saas`)
 *     -> Returns `config('brand')` preserving `retail.sirixo.com/{org|store}/{slug}`.
 */
class BrandConfig
{
    /** @var list<string> */
    public const UI_STYLES = ['classic', 'liquid_glass'];

    /** @var list<string> */
    public const FONT_PRESETS = ['inter', 'plus_jakarta', 'dm_sans', 'sf_pro_system'];

    private const RESERVED_SUBDOMAINS = [
        'www', 'admin', 'superadmin', 'console', 'app', 'api', 'shop', 'store', 'org',
        'mail', 'smtp', 'cdn', 'static', 'assets', 'media', 'docs', 'status', 'support',
        'help', 'billing', 'pay', 'auth', 'login', 'kiosk', 'pos', 'supplier', 'franchise',
        'welcome', 'track', 'account', 'cart', 'p', 'driver-app', 'customer-portal',
        'franchise-portal', 'staff-checkin', 'impersonate', 'reset-password', 'forgot-password',
        'register', 'signup',
    ];

    /**
     * @return array{
     *   app_name: string,
     *   short_name: string,
     *   legal_name: string,
     *   domain: string,
     *   storefront_domain: string,
     *   support_email: string,
     *   support_url: string,
     *   accent_hex: string,
     *   admin_accent_hex: string,
     *   font_family: string,
     *   logo_light_url: ?string,
     *   logo_dark_url: ?string,
     *   favicon_url: ?string,
     *   invoice_footer: string,
     *   powered_by_visible: bool,
     *   white_label: bool,
     *   deployment_mode: string,
     *   custom_domain: ?string,
     *   subdomain: ?string,
     *   access_method: string,
     *   tenant_id: ?string,
     *   tenant_slug: ?string,
     *   tenant_kind: ?string,
     *   canonical_path: ?string,
     *   user_app_appearance: array{ui_style: string, font_preset: string, allow_user_override: bool}
     * }
     */
    public function resolve(?Request $request = null, ?string $hostOverride = null): array
    {
        $mode = (string) config('deployment.mode', 'saas');
        $rawHost = $hostOverride ?? ($request?->getHost() ?? '');
        $host = $this->normalizeHost($rawHost);
        $userAppAppearance = self::userAppAppearance();

        // 1. Verified Custom Domain OR Active Platform Subdomain match
        if ($host !== '' && ! $this->isPrimarySaasHost($host) && Schema::hasTable('tenants')) {
            $tenant = $this->findVerifiedTenantByDomain($host);
            $matchedVia = $tenant ? 'custom_domain' : null;

            if (! $tenant) {
                $tenant = $this->findActiveTenantBySubdomain($host);
                if ($tenant) {
                    $matchedVia = 'subdomain';
                }
            }

            if ($tenant && $matchedVia !== null) {
                $cfg = is_array($tenant->brand_config) ? $tenant->brand_config : [];
                $synced = $this->resolveTenantStoreIdentity($tenant);
                $appName = trim((string) ($cfg['app_name'] ?? '')) ?: $synced['store_name'];
                $shortName = trim((string) ($cfg['short_name'] ?? '')) ?: $appName;
                $legalName = trim((string) ($cfg['legal_name'] ?? '')) ?: $synced['legal_name'];
                $supportEmail = trim((string) ($cfg['support_email'] ?? ''))
                    ?: ($synced['support_email'] ?: ('support@'.$host));
                $syncedLogo = $synced['logo_url'];
                $isCustom = $matchedVia === 'custom_domain';
                $kind = (string) ($tenant->kind ?: 'single_store');

                return [
                    'app_name' => $appName,
                    'short_name' => $shortName,
                    'legal_name' => $legalName,
                    'domain' => $host,
                    'storefront_domain' => $host,
                    'cname_target' => $isCustom ? null : (string) config('brand.cname_target', config('brand.primary_domain', 'retail.sirixo.com')),
                    'support_email' => $supportEmail,
                    'support_url' => trim((string) ($cfg['support_url'] ?? '')) ?: ('https://'.$host.'/support'),
                    'accent_hex' => $this->safeHex($cfg['accent_hex'] ?? null, '#7C3AED'),
                    'admin_accent_hex' => $this->safeHex($cfg['admin_accent_hex'] ?? null, '#F26B21'),
                    'font_family' => trim((string) ($cfg['font_family'] ?? '')) ?: (string) config('brand.font_family', 'Plus Jakarta Sans'),
                    'logo_light_url' => trim((string) ($cfg['logo_light_url'] ?? '')) ?: $syncedLogo,
                    'logo_dark_url' => trim((string) ($cfg['logo_dark_url'] ?? '')) ?: $syncedLogo,
                    'favicon_url' => trim((string) ($cfg['favicon_url'] ?? '')) ?: $syncedLogo,
                    'invoice_footer' => trim((string) ($cfg['invoice_footer'] ?? ''))
                        ?: ($synced['invoice_footer'] ?: ('Thank you for shopping with '.$appName.'.')),
                    'powered_by_visible' => $isCustom
                        ? (bool) ($cfg['powered_by_visible'] ?? false)
                        : (bool) ($cfg['powered_by_visible'] ?? true),
                    'white_label' => $isCustom,
                    'deployment_mode' => $mode,
                    'custom_domain' => $isCustom ? $host : null,
                    'subdomain' => ! $isCustom ? (string) $tenant->subdomain : null,
                    'access_method' => $matchedVia,
                    'tenant_id' => (string) $tenant->id,
                    'tenant_slug' => (string) $tenant->slug,
                    'tenant_kind' => $kind,
                    'canonical_path' => ($kind === 'organization' ? '/org/' : '/store/').$tenant->slug,
                    'user_app_appearance' => $userAppAppearance,
                ];
            }
        }

        // 2. Licensed single-client edition overlay
        if ($mode === 'licensed') {
            $stored = $this->readPlatformBrandOverlay();
            $primaryDomain = trim((string) ($stored['domain'] ?? config('brand.primary_domain', $host ?: UrlResolver::primaryDomain())));
            if ($primaryDomain === '' || (app()->environment('production') && in_array(strtolower($primaryDomain), ['localhost', '127.0.0.1'], true))) {
                $primaryDomain = UrlResolver::primaryDomain();
            }
            $appName = trim((string) ($stored['app_name'] ?? config('brand.app_name', 'Retail Platform')));
            $shortName = trim((string) ($stored['short_name'] ?? config('brand.short_name', $appName)));

            return [
                'app_name' => $appName,
                'short_name' => $shortName,
                'legal_name' => trim((string) ($stored['legal_name'] ?? config('brand.legal_name', $appName))),
                'domain' => $primaryDomain,
                'storefront_domain' => trim((string) ($stored['storefront_domain'] ?? $primaryDomain)),
                'cname_target' => trim((string) ($stored['cname_target'] ?? config('brand.cname_target', $primaryDomain))),
                'support_email' => trim((string) ($stored['support_email'] ?? config('brand.support_email', 'support@'.$primaryDomain))),
                'support_url' => trim((string) ($stored['support_url'] ?? ('https://'.$primaryDomain.'/support'))),
                'accent_hex' => $this->safeHex($stored['accent_hex'] ?? config('brand.accent_hex'), '#7C3AED'),
                'admin_accent_hex' => $this->safeHex($stored['admin_accent_hex'] ?? config('brand.admin_accent_hex'), '#F26B21'),
                'font_family' => trim((string) ($stored['font_family'] ?? config('brand.font_family', 'Plus Jakarta Sans'))),
                'logo_light_url' => $stored['logo_light_url'] ?? config('brand.logo_light_url'),
                'logo_dark_url' => $stored['logo_dark_url'] ?? config('brand.logo_dark_url'),
                'favicon_url' => $stored['favicon_url'] ?? config('brand.favicon_url'),
                'invoice_footer' => trim((string) ($stored['invoice_footer'] ?? config('brand.invoice_footer', 'Thank you for shopping with us.'))),
                'powered_by_visible' => (bool) ($stored['powered_by_visible'] ?? false),
                'white_label' => true,
                'deployment_mode' => 'licensed',
                'custom_domain' => $primaryDomain,
                'subdomain' => null,
                'access_method' => 'subfolder',
                'tenant_id' => null,
                'tenant_slug' => null,
                'tenant_kind' => null,
                'canonical_path' => null,
                'user_app_appearance' => $userAppAppearance,
            ];
        }

        // 3. Default SelfX Retail SaaS (`retail.sirixo.com`)
        $primary = (string) config('brand.primary_domain', 'retail.sirixo.com');

        return [
            'app_name' => (string) config('brand.app_name', 'SelfX Retail'),
            'short_name' => (string) config('brand.short_name', 'SelfX'),
            'legal_name' => (string) config('brand.legal_name', 'SelfX Retail Technologies'),
            'domain' => $primary,
            'storefront_domain' => (string) config('brand.storefront_domain', $primary),
            'cname_target' => (string) config('brand.cname_target', $primary),
            'support_email' => (string) config('brand.support_email', 'support@sirixo.com'),
            'support_url' => (string) config('brand.support_url', 'https://'.$primary.'/support'),
            'accent_hex' => $this->safeHex(config('brand.accent_hex'), '#7C3AED'),
            'admin_accent_hex' => $this->safeHex(config('brand.admin_accent_hex'), '#F26B21'),
            'font_family' => (string) config('brand.font_family', 'Plus Jakarta Sans'),
            'logo_light_url' => config('brand.logo_light_url'),
            'logo_dark_url' => config('brand.logo_dark_url'),
            'favicon_url' => config('brand.favicon_url'),
            'invoice_footer' => (string) config('brand.invoice_footer', 'Thank you for shopping with us.'),
            'powered_by_visible' => (bool) config('brand.powered_by_visible', true),
            'white_label' => false,
            'deployment_mode' => $mode,
            'custom_domain' => null,
            'subdomain' => null,
            'access_method' => 'subfolder',
            'tenant_id' => null,
            'tenant_slug' => null,
            'tenant_kind' => null,
            'canonical_path' => null,
            'user_app_appearance' => $userAppAppearance,
        ];
    }

    /**
     * Validate and sanitize `user_app_appearance` settings.
     * Defaults strictly preserve the classic look (`ui_style: classic`, `font_preset: inter`, `allow_user_override: true`).
     *
     * @return array{ui_style: string, font_preset: string, allow_user_override: bool}
     */
    public static function sanitizeUserAppAppearance(mixed $raw): array
    {
        $cfg = is_array($raw) ? $raw : [];

        $uiStyle = is_string($cfg['ui_style'] ?? null)
            ? strtolower(trim($cfg['ui_style']))
            : 'classic';
        if (! in_array($uiStyle, self::UI_STYLES, true)) {
            $uiStyle = 'classic';
        }

        $fontPreset = is_string($cfg['font_preset'] ?? null)
            ? strtolower(trim($cfg['font_preset']))
            : 'inter';
        if (! in_array($fontPreset, self::FONT_PRESETS, true)) {
            $fontPreset = 'inter';
        }

        if (array_key_exists('allow_user_override', $cfg)) {
            $parsedBool = filter_var($cfg['allow_user_override'], FILTER_VALIDATE_BOOLEAN, FILTER_NULL_ON_FAILURE);
            $allowUserOverride = $parsedBool !== null ? $parsedBool : (bool) $cfg['allow_user_override'];
        } else {
            $allowUserOverride = true;
        }

        return [
            'ui_style' => $uiStyle,
            'font_preset' => $fontPreset,
            'allow_user_override' => $allowUserOverride,
        ];
    }

    /**
     * Resolve active platform `user_app_appearance` config from `PlatformConfig`.
     *
     * @return array{ui_style: string, font_preset: string, allow_user_override: bool}
     */
    public static function userAppAppearance(): array
    {
        try {
            $stored = PlatformConfig::all()['user_app_appearance'] ?? null;

            return self::sanitizeUserAppAppearance($stored);
        } catch (\Throwable) {
            return self::sanitizeUserAppAppearance(null);
        }
    }

    /**
     * Extract store/organization identity already configured in Settings so domains stay synced automatically.
     *
     * @return array{store_name: string, legal_name: string, support_email: string, logo_url: ?string, invoice_footer: ?string}
     */
    public function resolveTenantStoreIdentity(Tenant $tenant): array
    {
        $rawSettings = $tenant->settings ?? [];
        $settings = is_array($rawSettings) ? $rawSettings : (is_string($rawSettings) ? (json_decode($rawSettings, true) ?: []) : []);
        $storefront = is_array($settings['storefront'] ?? null) ? $settings['storefront'] : [];
        $storeProfile = is_array($settings['store_profile'] ?? null) ? $settings['store_profile'] : [];
        $receipt = is_array($settings['receipt'] ?? null) ? $settings['receipt'] : [];
        $branding = is_array($settings['branding'] ?? null) ? $settings['branding'] : [];

        $storeName = trim((string) ($storeProfile['name'] ?? ($storefront['name'] ?? $tenant->name ?? 'Store')));
        $legalName = trim((string) ($tenant->legal_name ?: $storeName));
        $supportEmail = trim((string) ($storeProfile['email'] ?? $storefront['contact_email'] ?? $settings['support_email'] ?? $tenant->email ?? ''));
        $logoUrl = trim((string) (
            $branding['organization_logo_url']
            ?? $branding['storefront_logo_url']
            ?? $storefront['logo_url']
            ?? $settings['logo_url']
            ?? $storeProfile['logo_url']
            ?? $branding['logo_url']
            ?? ''
        )) ?: null;
        $invoiceFooter = trim((string) ($receipt['footer'] ?? $receipt['footer_text'] ?? '')) ?: null;

        return [
            'store_name' => $storeName,
            'legal_name' => $legalName,
            'support_email' => $supportEmail,
            'logo_url' => $logoUrl,
            'invoice_footer' => $invoiceFooter,
        ];
    }

    /**
     * Effective access method for a tenant (`subfolder` | `subdomain` | `custom_domain`).
     */
    public function effectiveAccessMethod(Tenant $tenant): string
    {
        $raw = strtolower(trim((string) ($tenant->access_method ?? 'subfolder')));
        if ($raw === 'custom_domain' && ! empty($tenant->custom_domain)) {
            return 'custom_domain';
        }
        if ($raw === 'subdomain' && ! empty($tenant->subdomain)) {
            return 'subdomain';
        }

        // Legacy fallback: tenants that verified a custom domain before access_method was added
        if (! Schema::hasColumn('tenants', 'access_method') && ! empty($tenant->custom_domain) && $tenant->custom_domain_verified_at !== null) {
            return 'custom_domain';
        }

        return 'subfolder';
    }

    /**
     * Build canonical Storefront / Directory URL respecting the active access_method:
     * - `custom_domain` (verified) -> `https://{custom_domain}/`
     * - `subdomain` -> `https://{subdomain}.{primary_domain}/`
     * - `subfolder` (default) -> `https://{primary_domain}/org/{slug}` (orgs) or `https://{primary_domain}/store/{slug}` (stores)
     */
    public function storefrontUrl(string $slug, ?Tenant $tenant = null): string
    {
        $primary = rtrim($this->normalizeHost((string) config('brand.storefront_domain', config('brand.primary_domain', 'retail.sirixo.com'))), '/');
        $mode = $tenant ? $this->effectiveAccessMethod($tenant) : 'subfolder';

        if ($tenant && $mode === 'custom_domain' && ! empty($tenant->custom_domain) && $tenant->custom_domain_verified_at !== null) {
            return 'https://'.$this->normalizeHost((string) $tenant->custom_domain).'/';
        }

        if ($tenant && $mode === 'subdomain' && ! empty($tenant->subdomain)) {
            return 'https://'.strtolower(trim((string) $tenant->subdomain)).'.'.$primary.'/';
        }

        $prefix = ($tenant && $tenant->kind === 'organization') ? 'org/' : 'store/';

        return 'https://'.$primary.'/'.$prefix.ltrim($slug, '/');
    }

    public function subfolderUrl(string $slug, string $kind = 'single_store'): string
    {
        $primary = rtrim($this->normalizeHost((string) config('brand.storefront_domain', config('brand.primary_domain', 'retail.sirixo.com'))), '/');
        $prefix = $kind === 'organization' ? 'org/' : 'store/';

        return 'https://'.$primary.'/'.$prefix.ltrim($slug, '/');
    }

    public function subdomainUrl(string $subdomain): string
    {
        $primary = rtrim($this->normalizeHost((string) config('brand.storefront_domain', config('brand.primary_domain', 'retail.sirixo.com'))), '/');

        return 'https://'.strtolower(trim($subdomain)).'.'.$primary.'/';
    }

    public function isDomainAllowedForTls(string $domain): bool
    {
        $host = $this->normalizeHost($domain);
        if ($host === '') {
            return false;
        }

        if ($this->isPrimarySaasHost($host)) {
            return true;
        }

        if ($this->findVerifiedTenantByDomain($host) !== null) {
            return true;
        }

        return $this->findActiveTenantBySubdomain($host) !== null;
    }

    public static function isReservedSubdomain(string $subdomain): bool
    {
        $clean = strtolower(trim($subdomain));
        if ($clean === '' || in_array($clean, self::RESERVED_SUBDOMAINS, true)) {
            return true;
        }

        return Schema::hasTable('reserved_slugs')
            && DB::table('reserved_slugs')->whereRaw('LOWER(slug) = ?', [$clean])->exists();
    }

    public function normalizeHost(string $host): string
    {
        $clean = strtolower(trim($host));
        $clean = preg_replace('#^https?://#', '', $clean) ?? $clean;
        $clean = explode('/', $clean)[0] ?? $clean;
        $clean = explode(':', $clean)[0] ?? $clean;

        return rtrim($clean, '.');
    }

    private function isPrimarySaasHost(string $host): bool
    {
        $primary = $this->normalizeHost((string) config('brand.primary_domain', 'retail.sirixo.com'));

        return in_array($host, [
            $primary,
            'www.'.$primary,
            'admin.'.$primary,
            'shop.'.$primary,
            'localhost',
            '127.0.0.1',
        ], true);
    }

    private function findVerifiedTenantByDomain(string $host): ?Tenant
    {
        if (! Schema::hasColumn('tenants', 'custom_domain_verified_at')) {
            return null;
        }

        return app(TenantContext::class)->withoutTenantScope(function () use ($host): ?Tenant {
            $query = Tenant::query()
                ->whereRaw('LOWER(custom_domain) = ?', [$host])
                ->whereNotNull('custom_domain_verified_at')
                ->where('status', 'active');

            if (Schema::hasColumn('tenants', 'access_method')) {
                $query->where('access_method', 'custom_domain');
            }

            return $query->first();
        });
    }

    private function findActiveTenantBySubdomain(string $host): ?Tenant
    {
        if (! Schema::hasColumn('tenants', 'subdomain') || ! Schema::hasColumn('tenants', 'access_method')) {
            return null;
        }

        $primary = $this->normalizeHost((string) config('brand.storefront_domain', config('brand.primary_domain', 'retail.sirixo.com')));
        $suffix = '.'.$primary;

        if (! str_ends_with($host, $suffix)) {
            return null;
        }

        $sub = substr($host, 0, -strlen($suffix));
        if ($sub === '' || str_contains($sub, '.') || in_array($sub, self::RESERVED_SUBDOMAINS, true)) {
            return null;
        }

        return app(TenantContext::class)->withoutTenantScope(function () use ($sub): ?Tenant {
            return Tenant::query()
                ->whereRaw('LOWER(subdomain) = ?', [$sub])
                ->where('access_method', 'subdomain')
                ->where('status', 'active')
                ->first();
        });
    }

    /**
     * @return array<string, mixed>
     */
    private function readPlatformBrandOverlay(): array
    {
        if (! Schema::hasTable('platform_config_store')) {
            return [];
        }

        $row = DB::table('platform_config_store')->where('key', 'licensed_brand')->value('value');
        if (! is_string($row) || $row === '') {
            return [];
        }

        $decoded = json_decode($row, true);

        return is_array($decoded) ? $decoded : [];
    }

    private function safeHex(mixed $value, string $fallback): string
    {
        if (is_string($value) && preg_match('/^#[0-9A-Fa-f]{6}$/', trim($value))) {
            return strtoupper(trim($value));
        }

        return $fallback;
    }
}
