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
        if ($tenantId === '') {
            return [];
        }

        return Cache::remember(self::OVERRIDE_CACHE_PREFIX.$tenantId, 300, static function () use ($tenantId): array {
            if (! Schema::hasTable(self::OVERRIDES_TABLE)) {
                return [];
            }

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
     * Batch-resolve a single feature flag for many tenants with zero N+1 queries.
     *
     * @param  list<string>  $tenantIds
     * @return array<string, bool>
     */
    public static function isEnabledForTenants(array $tenantIds, string $featureKey): array
    {
        $uniqueIds = array_values(array_unique(array_filter(
            $tenantIds,
            static fn ($id): bool => is_string($id) && $id !== ''
        )));
        if ($uniqueIds === []) {
            return [];
        }

        $parentModule = self::moduleFor($featureKey);
        if ($parentModule !== null) {
            BusinessModules::warmTenantOverrides($uniqueIds);
        }

        $missing = [];
        foreach ($uniqueIds as $tid) {
            if (! Cache::has(self::OVERRIDE_CACHE_PREFIX.$tid)) {
                $missing[] = $tid;
            }
        }

        if ($missing !== []) {
            $grouped = [];
            foreach ($missing as $tid) {
                $grouped[$tid] = [];
            }

            try {
                $validKeys = array_flip(self::keys());
                $rows = app(TenantContext::class)->withoutTenantScope(static function () use ($missing) {
                    return DB::table(self::OVERRIDES_TABLE)
                        ->whereIn('tenant_id', $missing)
                        ->get(['tenant_id', 'feature_key', 'enabled']);
                });
                foreach ($rows as $row) {
                    $tid = (string) $row->tenant_id;
                    $k = (string) $row->feature_key;
                    if (isset($validKeys[$k])) {
                        $grouped[$tid][$k] = (bool) $row->enabled;
                    }
                }
            } catch (\Throwable) {
                // Table not yet migrated; cache empty overrides
            }

            foreach ($grouped as $tid => $overrides) {
                Cache::put(self::OVERRIDE_CACHE_PREFIX.$tid, $overrides, 300);
            }
        }

        $globalStates = self::globalStates();
        $globalFeatureDefault = $globalStates[$featureKey] ?? true;
        $globalModules = $parentModule !== null ? BusinessModules::globalStates() : [];
        $globalParentDefault = $parentModule !== null ? ($globalModules[$parentModule] ?? true) : true;
        $parentIsCore = $parentModule !== null && BusinessModules::isCore($parentModule);

        $result = [];
        foreach ($uniqueIds as $tid) {
            if ($parentModule !== null && ! $parentIsCore) {
                $modOverrides = BusinessModules::tenantOverrides($tid);
                $parentEnabled = array_key_exists($parentModule, $modOverrides)
                    ? (bool) $modOverrides[$parentModule]
                    : $globalParentDefault;
                if (! $parentEnabled) {
                    $result[$tid] = false;

                    continue;
                }
            }

            $featOverrides = self::tenantOverrides($tid);
            $result[$tid] = array_key_exists($featureKey, $featOverrides)
                ? (bool) $featOverrides[$featureKey]
                : $globalFeatureDefault;
        }

        return $result;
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
