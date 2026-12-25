<?php

declare(strict_types=1);

namespace App\Support;

use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class BusinessFeatures
{
    public const GLOBAL_TABLE = 'platform_feature_states';

    public const OVERRIDES_TABLE = 'tenant_business_feature_overrides';

    private const GLOBAL_CACHE_KEY = 'selfx_business_features_global_v1';

    private const OVERRIDE_CACHE_PREFIX = 'selfx_business_features_overrides_v1:';

    /**
     * Load canonical granular feature catalog from config/modules_nav.php.
     *
     * @return list<array{
     *   key: string,
     *   module: string,
     *   label: string,
     *   description: string,
     *   default_enabled: bool,
     *   caution?: string,
     *   routes: list<string>
     * }>
     */
    public static function catalog(): array
    {
        $configured = config('modules_nav.features');

        return is_array($configured) ? array_values($configured) : [];
    }

    /**
     * @return list<string>
     */
    public static function keys(): array
    {
        return array_map(static fn (array $item): string => (string) $item['key'], self::catalog());
    }

    /**
     * @return array<string, bool>
     */
    public static function defaults(): array
    {
        $map = [];
        foreach (self::catalog() as $item) {
            $map[(string) $item['key']] = (bool) ($item['default_enabled'] ?? true);
        }

        return $map;
    }

    public static function moduleFor(string $featureKey): ?string
    {
        foreach (self::catalog() as $item) {
            if ((string) $item['key'] === $featureKey) {
                $module = $item['module'] ?? null;

                return is_string($module) && $module !== '' ? $module : null;
            }
        }

        return null;
    }

    /**
     * Global platform feature switch states (raw saved feature toggles before parent module cascade).
     *
     * @return array<string, bool>
     */
    public static function globalStates(): array
    {
        return Cache::remember(self::GLOBAL_CACHE_KEY, 300, static function (): array {
            $states = self::defaults();
            if (! Schema::hasTable(self::GLOBAL_TABLE)) {
                return $states;
            }

            $rows = DB::table(self::GLOBAL_TABLE)->pluck('global_enabled', 'feature_key');
            foreach ($rows as $key => $enabled) {
                $k = (string) $key;
                if (array_key_exists($k, $states)) {
                    $states[$k] = (bool) $enabled;
                }
            }

            return $states;
        });
    }

    /**
     * Per-tenant granular feature overrides (wrapped in withoutTenantScope for PG16 FORCE RLS safety).
     *
     * @return array<string, bool>
     */
    public static function tenantOverrides(string $tenantId): array
    {
        if ($tenantId === '' || ! Schema::hasTable(self::OVERRIDES_TABLE)) {
            return [];
        }

        return Cache::remember(self::OVERRIDE_CACHE_PREFIX.$tenantId, 300, static function () use ($tenantId): array {
            return app(TenantContext::class)->withoutTenantScope(static function () use ($tenantId): array {
                $rows = DB::table(self::OVERRIDES_TABLE)
                    ->where('tenant_id', $tenantId)
                    ->pluck('enabled', 'feature_key');

                $overrides = [];
                $validKeys = array_flip(self::keys());
                foreach ($rows as $key => $enabled) {
                    $k = (string) $key;
                    if (isset($validKeys[$k])) {
                        $overrides[$k] = (bool) $enabled;
                    }
                }

                return $overrides;
            });
        });
    }

    /**
     * Effective state per granular feature for a tenant:
     *   1. Parent module OFF => child feature ALWAYS resolves to false.
     *   2. Otherwise: per-tenant feature override > global platform feature default.
     *
     * @return array<string, bool>
     */
    public static function effectiveForTenant(?string $tenantId): array
    {
        $states = self::globalStates();
        if ($tenantId !== null && $tenantId !== '') {
            $overrides = self::tenantOverrides($tenantId);
            foreach ($overrides as $key => $enabled) {
                if (array_key_exists($key, $states)) {
                    $states[$key] = $enabled;
                }
            }
        }

        $effectiveModules = BusinessModules::effectiveForTenant($tenantId);
        foreach (self::catalog() as $item) {
            $key = (string) $item['key'];
            $parentModule = isset($item['module']) ? (string) $item['module'] : '';
            if ($parentModule !== '' && ($effectiveModules[$parentModule] ?? true) === false) {
                $states[$key] = false;
            }
        }

        return $states;
    }

    public static function isEnabledForTenant(?string $tenantId, string $featureKey): bool
    {
        $parentModule = self::moduleFor($featureKey);
        if ($parentModule !== null && ! BusinessModules::isEnabledForTenant($tenantId, $parentModule)) {
            return false;
        }

        $effective = self::effectiveForTenant($tenantId);

        return $effective[$featureKey] ?? true;
    }

    public static function forgetCache(?string $tenantId = null): void
    {
        Cache::forget(self::GLOBAL_CACHE_KEY);
        if ($tenantId !== null && $tenantId !== '') {
            Cache::forget(self::OVERRIDE_CACHE_PREFIX.$tenantId);
        }
    }
}
