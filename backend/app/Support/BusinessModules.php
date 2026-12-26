<?php

namespace App\Support;

use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class BusinessModules
{
    private const GLOBAL_CACHE_KEY = 'selfx_business_modules_global_v2';

    /**
     * Load canonical module catalog from config/modules_nav.php (single source of truth).
     *
     * @return list<array{
     *   key: string,
     *   label: string,
     *   category: string,
     *   description: string,
     *   default_enabled: bool,
     *   core: bool,
     *   requires: list<string>,
     *   routes: list<string>
     * }>
     */
    public static function catalog(): array
    {
        $configured = config('modules_nav.modules');

        return is_array($configured) ? array_values($configured) : [];
    }

    /**
     * @return list<string>
     */
    public static function keys(): array
    {
        return array_map(fn (array $item): string => $item['key'], self::catalog());
    }

    /**
     * @return list<string>
     */
    public static function coreKeys(): array
    {
        return array_values(array_map(
            fn (array $item): string => $item['key'],
            array_filter(self::catalog(), fn (array $item): bool => ! empty($item['core']))
        ));
    }

    public static function isCore(string $moduleKey): bool
    {
        return in_array($moduleKey, self::coreKeys(), true);
    }

    /**
     * @return list<string>
     */
    public static function requires(string $moduleKey): array
    {
        foreach (self::catalog() as $item) {
            if ($item['key'] === $moduleKey) {
                return array_values($item['requires'] ?? []);
            }
        }

        return [];
    }

    /**
     * @return array<string, bool>
     */
    public static function defaults(): array
    {
        $map = [];
        foreach (self::catalog() as $item) {
            $map[$item['key']] = ! empty($item['core']) ? true : (bool) ($item['default_enabled'] ?? true);
        }

        return $map;
    }

    /**
     * @return array<string, bool>
     */
    public static function globalStates(): array
    {
        return Cache::remember(self::GLOBAL_CACHE_KEY, 300, function (): array {
            $states = self::defaults();
            if (! Schema::hasTable('platform_module_states')) {
                return $states;
            }

            $rows = DB::table('platform_module_states')->pluck('global_enabled', 'module_key');
            foreach ($rows as $key => $enabled) {
                $k = (string) $key;
                if (array_key_exists($k, $states) && ! self::isCore($k)) {
                    $states[$k] = (bool) $enabled;
                }
            }

            return $states;
        });
    }

    /**
     * @return array<string, bool>
     */
    public static function tenantOverrides(string $tenantId): array
    {
        if ($tenantId === '') {
            return [];
        }

        return Cache::remember("selfx_business_modules_overrides_v2:{$tenantId}", 300, function () use ($tenantId): array {
            if (! Schema::hasTable('tenant_module_overrides')) {
                return [];
            }

            return app(TenantContext::class)->withoutTenantScope(function () use ($tenantId): array {
                $rows = DB::table('tenant_module_overrides')
                    ->where('tenant_id', $tenantId)
                    ->pluck('enabled', 'module_key');
                $overrides = [];
                $validKeys = array_flip(self::keys());
                foreach ($rows as $key => $enabled) {
                    $k = (string) $key;
                    if (isset($validKeys[$k]) && ! self::isCore($k)) {
                        $overrides[$k] = (bool) $enabled;
                    }
                }

                return $overrides;
            });
        });
    }

    /**
     * Batch-warm per-tenant module overrides into cache in a single SQL query (zero N+1).
     *
     * @param  list<string>  $tenantIds
     */
    public static function warmTenantOverrides(array $tenantIds): void
    {
        $missing = [];
        foreach (array_unique(array_filter($tenantIds, static fn ($id): bool => is_string($id) && $id !== '')) as $tid) {
            if (! Cache::has("selfx_business_modules_overrides_v2:{$tid}")) {
                $missing[] = $tid;
            }
        }
        if ($missing === []) {
            return;
        }

        $grouped = [];
        foreach ($missing as $tid) {
            $grouped[$tid] = [];
        }

        try {
            $validKeys = array_flip(self::keys());
            $rows = app(TenantContext::class)->withoutTenantScope(static function () use ($missing) {
                return DB::table('tenant_module_overrides')
                    ->whereIn('tenant_id', $missing)
                    ->get(['tenant_id', 'module_key', 'enabled']);
            });
            foreach ($rows as $row) {
                $tid = (string) $row->tenant_id;
                $k = (string) $row->module_key;
                if (isset($validKeys[$k]) && ! self::isCore($k)) {
                    $grouped[$tid][$k] = (bool) $row->enabled;
                }
            }
        } catch (\Throwable) {
            // Table not yet migrated; cache empty overrides
        }

        foreach ($grouped as $tid => $overrides) {
            Cache::put("selfx_business_modules_overrides_v2:{$tid}", $overrides, 300);
        }
    }

    /**
     * Effective state per module for a tenant: core (always ON) > per-tenant override > global default.
     *
     * @return array<string, bool>
     */
    public static function effectiveForTenant(?string $tenantId): array
    {
        $global = self::globalStates();
        if ($tenantId === null || $tenantId === '') {
            return $global;
        }

        $overrides = self::tenantOverrides($tenantId);
        foreach ($overrides as $key => $enabled) {
            if (array_key_exists($key, $global) && ! self::isCore($key)) {
                $global[$key] = $enabled;
            }
        }

        return $global;
    }

    public static function isEnabledForTenant(?string $tenantId, string $moduleKey): bool
    {
        if (self::isCore($moduleKey)) {
            return true;
        }
        $effective = self::effectiveForTenant($tenantId);

        return $effective[$moduleKey] ?? true;
    }

    public static function forgetCache(?string $tenantId = null): void
    {
        Cache::forget(self::GLOBAL_CACHE_KEY);
        if ($tenantId !== null && $tenantId !== '') {
            Cache::forget("selfx_business_modules_overrides_v2:{$tenantId}");
        }
    }
}
