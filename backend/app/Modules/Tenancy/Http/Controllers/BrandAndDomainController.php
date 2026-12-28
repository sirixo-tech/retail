<?php

namespace App\Modules\Tenancy\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\BrandConfig;
use App\Support\ErrorCode;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Shared Brand, Subfolder / Subdomain / Custom-Domain Access Method Controller.
 *
 * Powers:
 *  - GET /api/v1/public/brand (?host=...) — dynamic host resolution for Storefront middleware & PWA
 *  - GET /api/v1/public/domains/allow?domain=... — Caddy On-Demand TLS authorization
 *  - GET/PUT /api/v1/tenant/domains (+ backward-compatible /tenant/custom-domain)
 *  - POST /api/v1/tenant/custom-domain/verify
 *  - PUT /api/v1/tenant/brand
 */
class BrandAndDomainController extends Controller
{
    public function __construct(
        private readonly BrandConfig $brand,
        private readonly Entitlement $entitlement,
    ) {}

    /**
     * GET /api/v1/public/brand
     */
    public function publicBrand(Request $request): JsonResponse
    {
        $hostOverride = $request->query('host');
        $resolved = $this->brand->resolve(
            $request,
            is_string($hostOverride) && trim($hostOverride) !== '' ? trim($hostOverride) : null,
        );

        return ApiResponse::ok($resolved);
    }

    /**
     * GET /api/v1/public/manifest.webmanifest
     */
    public function manifest(Request $request): Response
    {
        $hostOverride = $request->query('host');
        $resolved = $this->brand->resolve(
            $request,
            is_string($hostOverride) && trim($hostOverride) !== '' ? trim($hostOverride) : null,
        );

        $icons = [];
        if (! empty($resolved['favicon_url'])) {
            $icons[] = ['src' => $resolved['favicon_url'], 'sizes' => '192x192', 'type' => 'image/png'];
            $icons[] = ['src' => $resolved['favicon_url'], 'sizes' => '512x512', 'type' => 'image/png'];
        }

        $manifest = [
            'name' => $resolved['app_name'],
            'short_name' => $resolved['short_name'],
            'start_url' => '/',
            'display' => 'standalone',
            'background_color' => '#FFFFFF',
            'theme_color' => $resolved['accent_hex'],
            'icons' => $icons,
        ];

        return response(
            json_encode($manifest, JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT),
            200,
            ['Content-Type' => 'application/manifest+json; charset=utf-8'],
        );
    }

    /**
     * GET /api/v1/public/domains/allow?domain=shop.client.com
     */
    public function allowTlsDomain(Request $request): JsonResponse
    {
        $domain = trim((string) $request->query('domain', ''));
        if ($domain === '' || ! $this->brand->isDomainAllowedForTls($domain)) {
            return ApiResponse::error(
                ErrorCode::PERMISSION_DENIED,
                'Domain is not authorized for TLS certificate issuance.',
                403,
            );
        }

        return ApiResponse::ok([
            'allowed' => true,
            'domain' => $this->brand->normalizeHost($domain),
        ]);
    }

    /**
     * GET /api/v1/tenant/domains AND GET /api/v1/tenant/custom-domain
     */
    public function showCustomDomain(Request $request): JsonResponse
    {
        $tenantId = (string) app(TenantContext::class)->id();
        $tenant = Tenant::query()->findOrFail($tenantId);

        return ApiResponse::ok($this->buildDomainPayload($tenant));
    }

    /**
     * PUT /api/v1/tenant/domains
     * Unified endpoint for choosing customer access method (App subfolder | Subdomain | Custom domain).
     * Only the selected option is active for customers; other options stay saved cleanly.
     */
    public function updateDomains(Request $request): JsonResponse
    {
        $tenantId = (string) app(TenantContext::class)->id();
        $tenant = Tenant::query()->findOrFail($tenantId);
        $primary = $this->brand->normalizeHost((string) config('brand.primary_domain', UrlResolver::primaryDomain()));

        $data = $request->validate([
            'access_method' => ['required', Rule::in(['subfolder', 'subdomain', 'custom_domain'])],
            'slug' => ['nullable', 'string', 'max:40'],
            'subdomain' => ['nullable', 'string', 'max:63'],
            'custom_domain' => ['nullable', 'string', 'max:190'],
        ]);

        $method = (string) $data['access_method'];
        $updates = ['access_method' => $method];
        $primaryStore = $this->resolvePrimaryStore($tenantId);
        $targetStoreSlug = null;

        // 1. Subfolder slug update (if provided and changed — atomically syncs tenants.slug + primary stores.public_slug)
        if (array_key_exists('slug', $data) && trim((string) $data['slug']) !== '') {
            $cleanSlug = strtolower(trim((string) $data['slug']));
            if (! preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $cleanSlug)) {
                return ApiResponse::error(
                    ErrorCode::VALIDATION_FAILED,
                    'Subfolder slug may only contain lowercase letters, numbers, and hyphens.',
                    422,
                    ['slug' => ['Invalid slug format.']],
                );
            }
            $primaryStoreCurrentSlug = $primaryStore ? strtolower(trim((string) ($primaryStore->public_slug ?? ''))) : '';
            $needsSlugSync = $cleanSlug !== strtolower((string) $tenant->slug)
                || ($primaryStore !== null && $cleanSlug !== $primaryStoreCurrentSlug);
            if ($needsSlugSync) {
                $slugTaken = app(TenantContext::class)->withoutTenantScope(function () use ($cleanSlug, $tenant, $primaryStore): bool {
                    if (Tenant::withTrashed()
                        ->whereRaw('LOWER(slug) = ?', [$cleanSlug])
                        ->where('id', '!=', $tenant->id)
                        ->exists()) {
                        return true;
                    }
                    $storeConflict = Store::query()
                        ->whereRaw('LOWER(public_slug) = ?', [$cleanSlug]);
                    if ($primaryStore) {
                        $storeConflict->where('id', '!=', $primaryStore->id);
                    }

                    return $storeConflict->exists();
                }) || DB::table('reserved_slugs')->whereRaw('LOWER(slug) = ?', [$cleanSlug])->exists();
                if ($slugTaken) {
                    return ApiResponse::error(
                        ErrorCode::CONFLICT,
                        "The storefront path '{$cleanSlug}' is already taken or reserved.",
                        409,
                    );
                }
                if ($cleanSlug !== strtolower((string) $tenant->slug)) {
                    $updates['slug'] = $cleanSlug;
                }
                $targetStoreSlug = $cleanSlug;
            }
        }

        // 2. Subdomain update
        $effectiveSubdomain = $tenant->subdomain;
        if (array_key_exists('subdomain', $data)) {
            $rawSub = strtolower(trim((string) ($data['subdomain'] ?? '')));
            if ($rawSub === '') {
                $updates['subdomain'] = null;
                $effectiveSubdomain = null;
            } else {
                if (! preg_match('/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/', $rawSub)) {
                    return ApiResponse::error(
                        ErrorCode::VALIDATION_FAILED,
                        'Subdomain must use lowercase letters, numbers, and hyphens only (no leading/trailing hyphen).',
                        422,
                        ['subdomain' => ['Invalid subdomain format.']],
                    );
                }
                if ($this->brand->isReservedSubdomain($rawSub)) {
                    return ApiResponse::error(
                        ErrorCode::VALIDATION_FAILED,
                        "The subdomain '{$rawSub}' is reserved by the platform.",
                        422,
                        ['subdomain' => ['Reserved subdomain.']],
                    );
                }
                $subConflict = app(TenantContext::class)->withoutTenantScope(fn () => Tenant::withTrashed()
                    ->whereRaw('LOWER(subdomain) = ?', [$rawSub])
                    ->where('id', '!=', $tenant->id)
                    ->exists());
                if ($subConflict) {
                    return ApiResponse::error(
                        ErrorCode::CONFLICT,
                        "The subdomain '{$rawSub}.{$primary}' is already claimed by another store or organization.",
                        409,
                    );
                }
                $updates['subdomain'] = $rawSub;
                $effectiveSubdomain = $rawSub;
            }
        }

        if ($method === 'subdomain' && empty($effectiveSubdomain)) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                'Enter a subdomain name before activating Subdomain access.',
                422,
                ['subdomain' => ['Subdomain is required when Subdomain access is selected.']],
            );
        }

        // 3. Custom domain update
        $effectiveCustomDomain = $tenant->custom_domain;
        if (array_key_exists('custom_domain', $data)) {
            $rawCustom = trim((string) ($data['custom_domain'] ?? ''));
            if ($rawCustom === '') {
                $updates['custom_domain'] = null;
                $updates['custom_domain_verified_at'] = null;
                $updates['custom_domain_verification_token'] = null;
                $effectiveCustomDomain = null;
            } else {
                $normalized = $this->brand->normalizeHost($rawCustom);
                if (
                    ! preg_match('/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/', $normalized)
                    || filter_var($normalized, FILTER_VALIDATE_IP) !== false
                    || $normalized === $primary
                    || str_ends_with($normalized, '.'.$primary)
                ) {
                    return ApiResponse::error(
                        ErrorCode::VALIDATION_FAILED,
                        'Enter a valid external domain hostname (e.g. shop.yourbrand.com).',
                        422,
                        ['custom_domain' => ['Invalid or reserved custom domain hostname.']],
                    );
                }

                if ($normalized !== strtolower((string) $tenant->custom_domain)) {
                    if (! $this->entitlement->allows($tenantId, 'module.custom_domain')) {
                        return ApiResponse::error(
                            ErrorCode::PERMISSION_DENIED,
                            'Custom domain white-labeling requires a plan with Custom Domain enabled.',
                            403,
                        );
                    }
                    $conflict = app(TenantContext::class)->withoutTenantScope(fn () => Tenant::query()
                        ->whereRaw('LOWER(custom_domain) = ?', [$normalized])
                        ->where('id', '!=', $tenant->id)
                        ->exists());
                    if ($conflict) {
                        return ApiResponse::error(
                            ErrorCode::CONFLICT,
                            'This custom domain is already claimed by another tenant.',
                            409,
                        );
                    }
                    $updates['custom_domain'] = $normalized;
                    $updates['custom_domain_verified_at'] = null;
                    $updates['custom_domain_verification_token'] = Str::lower(Str::random(32));
                }
                $effectiveCustomDomain = $normalized;
            }
        }

        if ($method === 'custom_domain') {
            if (! $this->entitlement->allows($tenantId, 'module.custom_domain')) {
                return ApiResponse::error(
                    ErrorCode::PERMISSION_DENIED,
                    'Custom domain white-labeling requires a plan with Custom Domain enabled.',
                    403,
                );
            }
            if (empty($effectiveCustomDomain)) {
                return ApiResponse::error(
                    ErrorCode::VALIDATION_FAILED,
                    'Enter a custom domain hostname before activating Custom domain access.',
                    422,
                    ['custom_domain' => ['Custom domain is required when Custom domain access is selected.']],
                );
            }
        }

        $beforeDomains = [
            'access_method' => $tenant->access_method,
            'slug' => $tenant->slug,
            'subdomain' => $tenant->subdomain,
            'custom_domain' => $tenant->custom_domain,
        ];

        $oldTenantSlug = strtolower(trim((string) $tenant->slug));
        $oldStoreSlug = $primaryStore ? strtolower(trim((string) ($primaryStore->public_slug ?? ''))) : '';
        $oldCustomSlug = $primaryStore
            ? strtolower(trim((string) ($primaryStore->settings['online_store']['basics']['storeUrlPath'] ?? '')))
            : '';
        $oldBasicsSlug = $primaryStore
            ? strtolower(trim((string) ($primaryStore->settings['online_store']['basics']['slug'] ?? '')))
            : '';

        DB::transaction(function () use (
            $tenant,
            $updates,
            $primaryStore,
            $targetStoreSlug,
            $oldTenantSlug,
            $oldStoreSlug,
            $oldCustomSlug,
            $oldBasicsSlug
        ): void {
            $tenant->update($updates);

            if ($targetStoreSlug !== null) {
                $tenantSettings = is_array($tenant->settings) ? $tenant->settings : [];
                $tenantSettings['storefront'] = is_array($tenantSettings['storefront'] ?? null)
                    ? $tenantSettings['storefront']
                    : [];
                $tenantSettings['storefront']['slug'] = $targetStoreSlug;
                $tenant->settings = $tenantSettings;
                $tenant->save();

                if ($primaryStore) {
                    $storeSettings = is_array($primaryStore->settings) ? $primaryStore->settings : [];
                    $aliases = is_array($storeSettings['slug_aliases'] ?? null)
                        ? array_values(array_filter(array_map(
                            static fn ($a): string => is_string($a) ? strtolower(trim($a)) : '',
                            $storeSettings['slug_aliases']
                        )))
                        : [];

                    foreach ([$oldStoreSlug, $oldTenantSlug, $oldCustomSlug, $oldBasicsSlug] as $prev) {
                        if ($prev !== '' && $prev !== $targetStoreSlug) {
                            $aliases[] = $prev;
                        }
                    }
                    $aliases = array_values(array_unique(array_filter(
                        $aliases,
                        static fn (string $a): bool => $a !== '' && $a !== $targetStoreSlug
                    )));
                    if (count($aliases) > 10) {
                        $aliases = array_slice($aliases, -10);
                    }

                    $storeSettings['slug_aliases'] = $aliases;
                    $onlineStoreCfg = is_array($storeSettings['online_store'] ?? null)
                        ? $storeSettings['online_store']
                        : [];
                    $onlineBasics = is_array($onlineStoreCfg['basics'] ?? null)
                        ? $onlineStoreCfg['basics']
                        : [];
                    $onlineBasics['slug'] = $targetStoreSlug;
                    $onlineBasics['storeUrlPath'] = $targetStoreSlug;
                    $onlineStoreCfg['basics'] = $onlineBasics;
                    $storeSettings['online_store'] = $onlineStoreCfg;

                    $primaryStore->public_slug = $targetStoreSlug;
                    $primaryStore->settings = $storeSettings;
                    $primaryStore->save();
                }
            }
        });

        if ($primaryStore && $targetStoreSlug !== null) {
            foreach (array_unique(array_filter([$oldTenantSlug, $oldStoreSlug, $oldCustomSlug, $oldBasicsSlug, $targetStoreSlug])) as $cacheSlug) {
                Store::forgetPublicCache($primaryStore, $cacheSlug);
            }
        }

        $freshTenant = $tenant->fresh();
        $afterDomains = [
            'access_method' => $freshTenant->access_method,
            'slug' => $freshTenant->slug,
            'subdomain' => $freshTenant->subdomain,
            'custom_domain' => $freshTenant->custom_domain,
        ];
        $domainDiff = SettingsDiffHelper::diff($beforeDomains, $afterDomains);

        ActivityLogger::record(
            tenantId: (string) $tenant->id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'tenant.domains.updated',
            entityType: 'domain',
            entityId: (string) $tenant->id,
            entityLabel: (string) ($freshTenant->custom_domain ?: ($freshTenant->subdomain ?: $freshTenant->slug)),
            before: $domainDiff['before'],
            after: $domainDiff['after'],
            metadata: [
                'access_method' => $method,
                'subdomain' => $freshTenant->subdomain,
                'custom_domain' => $freshTenant->custom_domain,
            ],
            request: $request,
        );

        return ApiResponse::ok($this->buildDomainPayload($freshTenant));
    }

    /**
     * PUT /api/v1/tenant/custom-domain (backward-compatible wrapper)
     */
    public function updateCustomDomain(Request $request): JsonResponse
    {
        $tenantId = (string) app(TenantContext::class)->id();
        if (! $this->entitlement->allows($tenantId, 'module.custom_domain')) {
            return ApiResponse::error(
                ErrorCode::PERMISSION_DENIED,
                'Custom domain white-labeling requires a plan with module.custom_domain enabled.',
                403,
            );
        }

        $data = $request->validate([
            'custom_domain' => ['nullable', 'string', 'max:190'],
        ]);

        $tenant = Tenant::query()->findOrFail($tenantId);
        $beforeCustomDomain = [
            'custom_domain' => $tenant->custom_domain,
            'access_method' => $tenant->access_method,
        ];
        $raw = trim((string) ($data['custom_domain'] ?? ''));

        if ($raw === '') {
            $updates = [
                'custom_domain' => null,
                'custom_domain_verified_at' => null,
                'custom_domain_verification_token' => null,
            ];
            if ($tenant->access_method === 'custom_domain') {
                $updates['access_method'] = 'subfolder';
            }
            $tenant->update($updates);
            $freshTenant = $tenant->fresh();
            $diff = SettingsDiffHelper::diff($beforeCustomDomain, [
                'custom_domain' => $freshTenant->custom_domain,
                'access_method' => $freshTenant->access_method,
            ]);
            ActivityLogger::record(
                tenantId: (string) $tenant->id,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'settings',
                action: 'tenant.custom_domain.cleared',
                entityType: 'domain',
                entityId: (string) $tenant->id,
                entityLabel: (string) ($beforeCustomDomain['custom_domain'] ?? $tenant->slug),
                before: $diff['before'],
                after: $diff['after'],
                request: $request,
            );

            return ApiResponse::ok($this->buildDomainPayload($freshTenant));
        }

        $normalized = $this->brand->normalizeHost($raw);
        $primary = $this->brand->normalizeHost((string) config('brand.primary_domain', UrlResolver::primaryDomain()));

        if (
            ! preg_match('/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/', $normalized)
            || filter_var($normalized, FILTER_VALIDATE_IP) !== false
            || $normalized === $primary
            || str_ends_with($normalized, '.'.$primary)
        ) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                'Enter a valid external domain hostname (e.g. shop.yourbrand.com).',
                422,
                ['custom_domain' => ['Invalid or reserved custom domain hostname.']],
            );
        }

        $conflict = app(TenantContext::class)->withoutTenantScope(fn () => Tenant::query()
            ->whereRaw('LOWER(custom_domain) = ?', [$normalized])
            ->where('id', '!=', $tenant->id)
            ->exists());

        if ($conflict) {
            return ApiResponse::error(
                ErrorCode::CONFLICT,
                'This custom domain is already claimed by another tenant.',
                409,
            );
        }

        $token = Str::lower(Str::random(32));
        $tenant->update([
            'custom_domain' => $normalized,
            'custom_domain_verified_at' => null,
            'custom_domain_verification_token' => $token,
            'access_method' => 'custom_domain',
        ]);

        $freshTenant = $tenant->fresh();
        $diff = SettingsDiffHelper::diff($beforeCustomDomain, [
            'custom_domain' => $freshTenant->custom_domain,
            'access_method' => $freshTenant->access_method,
        ]);
        ActivityLogger::record(
            tenantId: (string) $tenant->id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'tenant.custom_domain.configured',
            entityType: 'domain',
            entityId: (string) $tenant->id,
            entityLabel: $normalized,
            before: $diff['before'],
            after: $diff['after'],
            metadata: ['custom_domain' => $normalized],
            request: $request,
        );

        return ApiResponse::ok($this->buildDomainPayload($freshTenant));
    }

    /**
     * POST /api/v1/tenant/custom-domain/verify
     */
    public function verifyCustomDomain(Request $request): JsonResponse
    {
        $tenantId = (string) app(TenantContext::class)->id();
        $tenant = Tenant::query()->findOrFail($tenantId);

        if (empty($tenant->custom_domain) || empty($tenant->custom_domain_verification_token)) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                'Configure a custom domain before running DNS verification.',
                422,
            );
        }

        $expectedTxt = 'selfx-domain-verify='.$tenant->custom_domain_verification_token;
        $verified = false;

        $submittedToken = trim((string) $request->input('verification_token', ''));
        if (app()->environment(['local', 'testing']) && $submittedToken !== '' && hash_equals((string) $tenant->custom_domain_verification_token, $submittedToken)) {
            $verified = true;
        } else {
            $records = @dns_get_record('_selfx-verify.'.$tenant->custom_domain, DNS_TXT) ?: [];
            foreach ($records as $rec) {
                $txt = (string) ($rec['txt'] ?? '');
                if (str_contains($txt, $expectedTxt)) {
                    $verified = true;
                    break;
                }
            }
        }

        if (! $verified) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                'DNS TXT record not found yet. Add TXT _selfx-verify.'.$tenant->custom_domain.' = '.$expectedTxt.' and retry.',
                422,
            );
        }

        $tenant->update(['custom_domain_verified_at' => now()]);
        ActivityLogger::record(
            tenantId: (string) $tenant->id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'tenant.custom_domain.verified',
            entityType: 'domain',
            entityId: (string) $tenant->id,
            entityLabel: (string) $tenant->custom_domain,
            before: ['verified' => false],
            after: ['verified' => true, 'custom_domain' => $tenant->custom_domain],
            metadata: ['custom_domain' => $tenant->custom_domain],
            request: $request,
        );

        return ApiResponse::ok($this->buildDomainPayload($tenant->fresh()));
    }

    /**
     * PUT /api/v1/tenant/brand
     */
    public function updateTenantBrand(Request $request): JsonResponse
    {
        $tenantId = (string) app(TenantContext::class)->id();
        $safeBrandAssetUrl = static function (string $attribute, mixed $value, \Closure $fail): void {
            if ($value === null || $value === '') {
                return;
            }
            $url = trim((string) $value);
            if (preg_match('/[\x00-\x1F\x7F]/', $url) === 1) {
                $fail("The {$attribute} contains invalid characters.");

                return;
            }
            if (str_starts_with($url, 'https://')) {
                if (filter_var($url, FILTER_VALIDATE_URL) === false) {
                    $fail("The {$attribute} must be a valid HTTPS URL.");
                }

                return;
            }
            if (str_starts_with($url, 'http://') && app()->environment(['local', 'testing'])) {
                if (filter_var($url, FILTER_VALIDATE_URL) === false) {
                    $fail("The {$attribute} must be a valid URL.");
                }

                return;
            }
            if (
                (str_starts_with($url, '/api/v1/public/asset/') || str_starts_with($url, '/branding/'))
                && ! str_contains($url, '..')
            ) {
                return;
            }
            $fail("The {$attribute} must use https:// or a relative /api/v1/public/asset/ or /branding/ path.");
        };

        $data = $request->validate([
            'app_name' => ['nullable', 'string', 'max:120'],
            'short_name' => ['nullable', 'string', 'max:40'],
            'legal_name' => ['nullable', 'string', 'max:160'],
            'support_email' => ['nullable', 'email', 'max:160'],
            'support_url' => ['nullable', 'url:http,https', 'max:255'],
            'accent_hex' => ['nullable', 'regex:/^#[0-9A-Fa-f]{6}$/'],
            'logo_light_url' => ['nullable', 'string', 'max:500', $safeBrandAssetUrl],
            'logo_dark_url' => ['nullable', 'string', 'max:500', $safeBrandAssetUrl],
            'favicon_url' => ['nullable', 'string', 'max:500', $safeBrandAssetUrl],
            'invoice_footer' => ['nullable', 'string', 'max:255'],
            'powered_by_visible' => ['nullable', 'boolean'],
        ]);

        $tenant = Tenant::query()->findOrFail($tenantId);
        $beforeBrand = is_array($tenant->brand_config) ? $tenant->brand_config : [];
        $merged = array_merge($beforeBrand, $data);
        $tenant->update(['brand_config' => $merged]);

        $brandDiff = SettingsDiffHelper::diff($beforeBrand, $merged);
        ActivityLogger::record(
            tenantId: (string) $tenant->id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'tenant.brand.updated',
            entityType: 'brand',
            entityId: (string) $tenant->id,
            entityLabel: (string) ($merged['app_name'] ?? $tenant->name ?? 'Brand'),
            before: $brandDiff['before'],
            after: $brandDiff['after'],
            metadata: ['fields' => array_keys($data)],
            request: $request,
        );

        return ApiResponse::ok([
            'brand_config' => $tenant->brand_config,
            'resolved_brand' => $this->brand->resolve($request, $tenant->custom_domain ?: null),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    private function buildDomainPayload(Tenant $tenant): array
    {
        $primaryDomain = $this->brand->normalizeHost((string) config('brand.storefront_domain', config('brand.primary_domain', UrlResolver::primaryDomain())));
        $kind = (string) ($tenant->kind ?: 'single_store');
        $accessMethod = (string) ($tenant->access_method ?: 'subfolder');
        $effectiveMethod = $this->brand->effectiveAccessMethod($tenant);
        $subfolderUrl = $this->brand->subfolderUrl((string) $tenant->slug, $kind);
        $subdomainUrl = ! empty($tenant->subdomain) ? $this->brand->subdomainUrl((string) $tenant->subdomain) : null;
        $customDomainUrl = ! empty($tenant->custom_domain) ? ('https://'.$this->brand->normalizeHost((string) $tenant->custom_domain).'/') : null;

        return [
            'entitled' => $this->entitlement->allows((string) $tenant->id, 'module.custom_domain'),
            'tenant_kind' => $kind,
            'slug' => (string) $tenant->slug,
            'access_method' => $accessMethod,
            'effective_access_method' => $effectiveMethod,
            'primary_domain' => $primaryDomain,
            'subdomain' => $tenant->subdomain,
            'custom_domain' => $tenant->custom_domain,
            'verified' => $tenant->custom_domain_verified_at !== null,
            'verified_at' => $tenant->custom_domain_verified_at?->toIso8601String(),
            'verification_token' => $tenant->custom_domain_verification_token,
            'dns_instructions' => $tenant->custom_domain ? [
                [
                    'type' => 'CNAME',
                    'host' => $tenant->custom_domain,
                    'value' => $primaryDomain,
                ],
                [
                    'type' => 'TXT',
                    'host' => '_selfx-verify.'.$tenant->custom_domain,
                    'value' => 'selfx-domain-verify='.$tenant->custom_domain_verification_token,
                ],
            ] : [],
            'subdomain_dns_hint' => "Point a wildcard DNS record (*.{$primaryDomain}) or this subdomain to {$primaryDomain}, or use your platform host if subdomains are already enabled.",
            'subfolder_url' => $subfolderUrl,
            'subdomain_url' => $subdomainUrl,
            'custom_domain_url' => $customDomainUrl,
            'default_storefront_url' => $subfolderUrl,
            'active_storefront_url' => $this->brand->storefrontUrl((string) $tenant->slug, $tenant),
            'brand_config' => $tenant->brand_config ?? [],
            'synced_identity' => $this->brand->resolveTenantStoreIdentity($tenant),
        ];
    }

    private function resolvePrimaryStore(string $tenantId): ?Store
    {
        $retailStore = Store::query()
            ->where('tenant_id', $tenantId)
            ->where(function ($q): void {
                $q->whereNull('location_role')->orWhere('location_role', 'store');
            })
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();

        if ($retailStore) {
            return $retailStore;
        }

        return Store::query()
            ->where('tenant_id', $tenantId)
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();
    }
}
