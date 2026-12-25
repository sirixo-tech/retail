<?php

declare(strict_types=1);

namespace App\Modules\Platform\Http\Controllers;

use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessFeatures;
use App\Support\BusinessModules;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class PlatformModuleController
{
    public function index(): JsonResponse
    {
        $payload = app(TenantContext::class)->withoutTenantScope(function (): array {
            $global = BusinessModules::globalStates();

            $overrideRows = DB::table('tenant_module_overrides')->get();
            $overridesByTenant = [];
            $overrideCounts = [];
            foreach (BusinessModules::keys() as $key) {
                $overrideCounts[$key] = ['enabled' => 0, 'disabled' => 0, 'total' => 0];
            }

            foreach ($overrideRows as $row) {
                $tId = (string) $row->tenant_id;
                $mKey = (string) $row->module_key;
                if (! array_key_exists($mKey, $global)) {
                    continue;
                }
                $val = (bool) $row->enabled;
                $overridesByTenant[$tId][$mKey] = $val;
                $overrideCounts[$mKey]['total']++;
                if ($val) {
                    $overrideCounts[$mKey]['enabled']++;
                } else {
                    $overrideCounts[$mKey]['disabled']++;
                }
            }

            $featureOverrideCountsByTenant = [];
            if (Schema::hasTable(BusinessFeatures::OVERRIDES_TABLE)) {
                $validFeatureKeys = array_flip(BusinessFeatures::keys());
                foreach (DB::table(BusinessFeatures::OVERRIDES_TABLE)->get(['tenant_id', 'feature_key']) as $fRow) {
                    if (! isset($validFeatureKeys[(string) $fRow->feature_key])) {
                        continue;
                    }
                    $tid = (string) $fRow->tenant_id;
                    $featureOverrideCountsByTenant[$tid] = ($featureOverrideCountsByTenant[$tid] ?? 0) + 1;
                }
            }

            $tenants = DB::table('tenants')
                ->whereNull('deleted_at')
                ->where('kind', '!=', 'platform')
                ->orderBy('name')
                ->get(['id', 'name', 'slug', 'status', 'kind']);

            $plansByTenant = DB::table('subscriptions')
                ->leftJoin('plans', 'plans.id', '=', 'subscriptions.plan_id')
                ->pluck('plans.name', 'subscriptions.tenant_id');

            $tenantSummaries = $tenants->map(function ($tenant) use ($global, $overridesByTenant, $featureOverrideCountsByTenant, $plansByTenant): array {
                $tId = (string) $tenant->id;
                $tOverrides = $overridesByTenant[$tId] ?? [];
                $effective = $global;
                foreach ($tOverrides as $k => $v) {
                    $effective[$k] = $v;
                }

                return [
                    'id' => $tId,
                    'name' => $tenant->name,
                    'slug' => $tenant->slug,
                    'status' => $tenant->status,
                    'kind' => $tenant->kind ?? 'single_store',
                    'plan_name' => $plansByTenant[$tId] ?? 'Standard',
                    'overrides' => $tOverrides,
                    'effective' => $effective,
                    'custom_overrides_count' => count($tOverrides),
                    'feature_overrides_count' => $featureOverrideCountsByTenant[$tId] ?? 0,
                ];
            })->values()->all();

            return [
                'catalog' => BusinessModules::catalog(),
                'global_states' => $global,
                'override_counts' => $overrideCounts,
                'tenants' => $tenantSummaries,
            ];
        });

        return ApiResponse::ok($payload);
    }

    public function updateGlobal(Request $request): JsonResponse
    {
        $validKeys = BusinessModules::keys();
        $data = $request->validate([
            'modules' => ['required', 'array', 'min:1'],
            'modules.*' => ['boolean'],
            'clear_overrides' => ['nullable', 'boolean'],
        ]);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $now = now();
        $clearOverrides = ! empty($data['clear_overrides']);
        $updatedKeys = [];
        $affectedTenantIds = [];

        app(TenantContext::class)->withoutTenantScope(function () use ($data, $validKeys, $actorId, $now, $clearOverrides, &$updatedKeys, &$affectedTenantIds): void {
            foreach ($data['modules'] as $key => $enabled) {
                if (! in_array((string) $key, $validKeys, true)) {
                    continue;
                }
                $keyStr = (string) $key;
                if (BusinessModules::isCore($keyStr) && ! $enabled) {
                    continue;
                }
                $updatedKeys[] = $keyStr;
                $exists = DB::table('platform_module_states')->where('module_key', $keyStr)->exists();
                if ($exists) {
                    DB::table('platform_module_states')->where('module_key', $keyStr)->update([
                        'global_enabled' => (bool) $enabled,
                        'updated_by' => $actorId,
                        'updated_at' => $now,
                    ]);
                } else {
                    DB::table('platform_module_states')->insert([
                        'module_key' => $keyStr,
                        'global_enabled' => (bool) $enabled,
                        'updated_by' => $actorId,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }

            if ($clearOverrides && $updatedKeys !== []) {
                $affectedTenantIds = DB::table('tenant_module_overrides')
                    ->whereIn('module_key', $updatedKeys)
                    ->distinct()
                    ->pluck('tenant_id')
                    ->map(static fn ($id): string => (string) $id)
                    ->all();
                DB::table('tenant_module_overrides')->whereIn('module_key', $updatedKeys)->delete();
            }
        });

        BusinessModules::forgetCache();
        BusinessFeatures::forgetCache();
        foreach ($affectedTenantIds as $affectedTenantId) {
            BusinessModules::forgetCache($affectedTenantId);
            BusinessFeatures::forgetCache($affectedTenantId);
        }
        AuditLog::write(null, $actorId, 'module.global_updated', implode(',', $updatedKeys));

        return $this->index();
    }

    public function tenantModules(Tenant $tenant): JsonResponse
    {
        $payload = app(TenantContext::class)->withoutTenantScope(function () use ($tenant): array {
            $global = BusinessModules::globalStates();
            $overrides = BusinessModules::tenantOverrides((string) $tenant->id);

            $modules = [];
            foreach (BusinessModules::catalog() as $item) {
                $key = $item['key'];
                $isCore = ! empty($item['core']);
                $g = $isCore ? true : ($global[$key] ?? true);
                $hasOverride = ! $isCore && array_key_exists($key, $overrides);
                $ov = $hasOverride
                    ? ($overrides[$key] ? 'enabled' : 'disabled')
                    : 'inherit';
                $eff = $isCore ? true : ($hasOverride ? $overrides[$key] : $g);
                $source = $isCore ? 'core' : ($hasOverride ? 'tenant_override' : 'global_default');

                $modules[] = [
                    'key' => $key,
                    'label' => $item['label'],
                    'category' => $item['category'],
                    'description' => $item['description'],
                    'core' => $isCore,
                    'requires' => $item['requires'] ?? [],
                    'global_enabled' => $g,
                    'override' => $ov,
                    'source' => $source,
                    'effective_enabled' => $eff,
                ];
            }

            return [
                'tenant' => [
                    'id' => (string) $tenant->id,
                    'name' => $tenant->name,
                    'slug' => $tenant->slug,
                    'status' => $tenant->status,
                ],
                'modules' => $modules,
                'effective_map' => BusinessModules::effectiveForTenant((string) $tenant->id),
            ];
        });

        return ApiResponse::ok($payload);
    }

    public function updateTenantModules(Request $request, Tenant $tenant): JsonResponse
    {
        $validKeys = BusinessModules::keys();
        $data = $request->validate([
            'overrides' => ['required', 'array'],
            'overrides.*' => ['required', 'in:inherit,enabled,disabled'],
        ]);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $now = now();
        $tenantId = (string) $tenant->id;

        app(TenantContext::class)->withoutTenantScope(function () use ($data, $validKeys, $tenantId, $actorId, $now): void {
            foreach ($data['overrides'] as $key => $mode) {
                if (! in_array((string) $key, $validKeys, true)) {
                    continue;
                }
                $keyStr = (string) $key;
                if (BusinessModules::isCore($keyStr)) {
                    continue;
                }
                if ($mode === 'inherit') {
                    DB::table('tenant_module_overrides')
                        ->where('tenant_id', $tenantId)
                        ->where('module_key', $keyStr)
                        ->delete();

                    continue;
                }

                $enabled = $mode === 'enabled';
                $existing = DB::table('tenant_module_overrides')
                    ->where('tenant_id', $tenantId)
                    ->where('module_key', $keyStr)
                    ->first();

                if ($existing) {
                    DB::table('tenant_module_overrides')->where('id', $existing->id)->update([
                        'enabled' => $enabled,
                        'updated_by' => $actorId,
                        'updated_at' => $now,
                    ]);
                } else {
                    DB::table('tenant_module_overrides')->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'module_key' => $keyStr,
                        'enabled' => $enabled,
                        'updated_by' => $actorId,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }
        });

        BusinessModules::forgetCache($tenantId);
        BusinessFeatures::forgetCache($tenantId);
        AuditLog::write($tenantId, $actorId, 'module.tenant_overridden', implode(',', array_keys($data['overrides'])));

        return $this->tenantModules($tenant);
    }

    public function featuresIndex(): JsonResponse
    {
        $payload = app(TenantContext::class)->withoutTenantScope(function (): array {
            $globalFeatures = BusinessFeatures::globalStates();
            $globalModules = BusinessModules::globalStates();
            $modulesCatalog = BusinessModules::catalog();
            $featuresCatalog = BusinessFeatures::catalog();

            $moduleLabels = [];
            $modulesSummary = [];
            foreach ($modulesCatalog as $mod) {
                $mKey = (string) $mod['key'];
                $moduleLabels[$mKey] = (string) $mod['label'];
                $modulesSummary[] = [
                    'key' => $mKey,
                    'label' => (string) $mod['label'],
                    'category' => (string) ($mod['category'] ?? ''),
                    'core' => ! empty($mod['core']),
                    'global_enabled' => ! empty($mod['core']) ? true : (bool) ($globalModules[$mKey] ?? true),
                ];
            }

            $catalogPayload = array_map(static function (array $item) use ($moduleLabels, $globalModules): array {
                $parentKey = (string) $item['module'];

                return [
                    'key' => (string) $item['key'],
                    'module' => $parentKey,
                    'module_label' => $moduleLabels[$parentKey] ?? $parentKey,
                    'parent_module_enabled' => (bool) ($globalModules[$parentKey] ?? true),
                    'label' => (string) $item['label'],
                    'description' => (string) $item['description'],
                    'default_enabled' => (bool) ($item['default_enabled'] ?? true),
                    'caution' => isset($item['caution']) && is_string($item['caution']) ? $item['caution'] : null,
                    'routes' => array_values($item['routes'] ?? []),
                ];
            }, $featuresCatalog);

            $overrideCounts = [];
            foreach (BusinessFeatures::keys() as $key) {
                $overrideCounts[$key] = ['enabled' => 0, 'disabled' => 0, 'total' => 0];
            }

            $overridesByTenant = [];
            if (Schema::hasTable(BusinessFeatures::OVERRIDES_TABLE)) {
                $overrideRows = DB::table(BusinessFeatures::OVERRIDES_TABLE)->get();
                foreach ($overrideRows as $row) {
                    $tId = (string) $row->tenant_id;
                    $fKey = (string) $row->feature_key;
                    if (! array_key_exists($fKey, $globalFeatures)) {
                        continue;
                    }
                    $val = (bool) $row->enabled;
                    $overridesByTenant[$tId][$fKey] = $val;
                    $overrideCounts[$fKey]['total']++;
                    if ($val) {
                        $overrideCounts[$fKey]['enabled']++;
                    } else {
                        $overrideCounts[$fKey]['disabled']++;
                    }
                }
            }

            $moduleOverridesByTenant = [];
            if (Schema::hasTable('tenant_module_overrides')) {
                foreach (DB::table('tenant_module_overrides')->get(['tenant_id', 'module_key', 'enabled']) as $mRow) {
                    $moduleOverridesByTenant[(string) $mRow->tenant_id][(string) $mRow->module_key] = (bool) $mRow->enabled;
                }
            }

            $tenants = DB::table('tenants')
                ->whereNull('deleted_at')
                ->where('kind', '!=', 'platform')
                ->orderBy('name')
                ->get(['id', 'name', 'slug', 'status', 'kind']);

            $plansByTenant = DB::table('subscriptions')
                ->leftJoin('plans', 'plans.id', '=', 'subscriptions.plan_id')
                ->pluck('plans.name', 'subscriptions.tenant_id');

            $tenantSummaries = $tenants->map(function ($tenant) use ($globalFeatures, $globalModules, $featuresCatalog, $overridesByTenant, $moduleOverridesByTenant, $plansByTenant): array {
                $tId = (string) $tenant->id;
                $tOverrides = $overridesByTenant[$tId] ?? [];
                $tModOverrides = $moduleOverridesByTenant[$tId] ?? [];

                $effModules = $globalModules;
                foreach ($tModOverrides as $mk => $mv) {
                    if (array_key_exists($mk, $effModules) && ! BusinessModules::isCore($mk)) {
                        $effModules[$mk] = $mv;
                    }
                }

                $effective = $globalFeatures;
                foreach ($tOverrides as $fk => $fv) {
                    $effective[$fk] = $fv;
                }
                foreach ($featuresCatalog as $fItem) {
                    $fk = (string) $fItem['key'];
                    $pm = (string) $fItem['module'];
                    if (($effModules[$pm] ?? true) === false) {
                        $effective[$fk] = false;
                    }
                }

                return [
                    'id' => $tId,
                    'name' => $tenant->name,
                    'slug' => $tenant->slug,
                    'status' => $tenant->status,
                    'kind' => $tenant->kind ?? 'single_store',
                    'plan_name' => $plansByTenant[$tId] ?? 'Standard',
                    'overrides' => $tOverrides,
                    'effective' => $effective,
                    'custom_overrides_count' => count($tOverrides),
                ];
            })->values()->all();

            return [
                'catalog' => $catalogPayload,
                'modules' => $modulesSummary,
                'global_states' => $globalFeatures,
                'override_counts' => $overrideCounts,
                'tenants' => $tenantSummaries,
            ];
        });

        return ApiResponse::ok($payload);
    }

    public function updateGlobalFeatures(Request $request): JsonResponse
    {
        $validKeys = BusinessFeatures::keys();
        $data = $request->validate([
            'features' => ['required', 'array', 'min:1'],
            'features.*' => ['boolean'],
            'clear_overrides' => ['nullable', 'boolean'],
        ]);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $now = now();
        $clearOverrides = ! empty($data['clear_overrides']);
        $updatedKeys = [];
        $affectedTenantIds = [];

        app(TenantContext::class)->withoutTenantScope(function () use ($data, $validKeys, $actorId, $now, $clearOverrides, &$updatedKeys, &$affectedTenantIds): void {
            foreach ($data['features'] as $key => $enabled) {
                $keyStr = (string) $key;
                if (! in_array($keyStr, $validKeys, true)) {
                    continue;
                }
                $updatedKeys[] = $keyStr;
                $exists = DB::table(BusinessFeatures::GLOBAL_TABLE)->where('feature_key', $keyStr)->exists();
                if ($exists) {
                    DB::table(BusinessFeatures::GLOBAL_TABLE)->where('feature_key', $keyStr)->update([
                        'global_enabled' => (bool) $enabled,
                        'updated_by' => $actorId,
                        'updated_at' => $now,
                    ]);
                } else {
                    DB::table(BusinessFeatures::GLOBAL_TABLE)->insert([
                        'feature_key' => $keyStr,
                        'global_enabled' => (bool) $enabled,
                        'updated_by' => $actorId,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }

            if ($clearOverrides && $updatedKeys !== [] && Schema::hasTable(BusinessFeatures::OVERRIDES_TABLE)) {
                $affectedTenantIds = DB::table(BusinessFeatures::OVERRIDES_TABLE)
                    ->whereIn('feature_key', $updatedKeys)
                    ->distinct()
                    ->pluck('tenant_id')
                    ->map(static fn ($id): string => (string) $id)
                    ->all();
                DB::table(BusinessFeatures::OVERRIDES_TABLE)->whereIn('feature_key', $updatedKeys)->delete();
            }
        });

        BusinessFeatures::forgetCache();
        foreach ($affectedTenantIds as $affectedTenantId) {
            BusinessFeatures::forgetCache($affectedTenantId);
        }
        AuditLog::write(null, $actorId, 'feature.global_updated', implode(',', $updatedKeys));

        return $this->featuresIndex();
    }

    public function tenantFeatures(Tenant $tenant): JsonResponse
    {
        $payload = app(TenantContext::class)->withoutTenantScope(function () use ($tenant): array {
            $tenantId = (string) $tenant->id;
            $global = BusinessFeatures::globalStates();
            $overrides = BusinessFeatures::tenantOverrides($tenantId);
            $effectiveModules = BusinessModules::effectiveForTenant($tenantId);

            $moduleLabels = [];
            $modulesSummary = [];
            foreach (BusinessModules::catalog() as $mod) {
                $mKey = (string) $mod['key'];
                $moduleLabels[$mKey] = (string) $mod['label'];
                $modulesSummary[] = [
                    'key' => $mKey,
                    'label' => (string) $mod['label'],
                    'effective_enabled' => (bool) ($effectiveModules[$mKey] ?? true),
                ];
            }

            $features = [];
            foreach (BusinessFeatures::catalog() as $item) {
                $key = (string) $item['key'];
                $parentModule = (string) $item['module'];
                $parentEnabled = (bool) ($effectiveModules[$parentModule] ?? true);
                $g = (bool) ($global[$key] ?? true);
                $hasOverride = array_key_exists($key, $overrides);
                $ov = $hasOverride
                    ? ($overrides[$key] ? 'enabled' : 'disabled')
                    : 'inherit';
                $rawEff = $hasOverride ? $overrides[$key] : $g;
                $eff = $parentEnabled ? $rawEff : false;
                $source = ! $parentEnabled
                    ? 'parent_module_disabled'
                    : ($hasOverride ? 'tenant_override' : 'global_default');

                $features[] = [
                    'key' => $key,
                    'module' => $parentModule,
                    'module_label' => $moduleLabels[$parentModule] ?? $parentModule,
                    'label' => (string) $item['label'],
                    'description' => (string) $item['description'],
                    'caution' => isset($item['caution']) && is_string($item['caution']) ? $item['caution'] : null,
                    'global_enabled' => $g,
                    'parent_module_enabled' => $parentEnabled,
                    'override' => $ov,
                    'source' => $source,
                    'effective_enabled' => $eff,
                ];
            }

            return [
                'tenant' => [
                    'id' => $tenantId,
                    'name' => $tenant->name,
                    'slug' => $tenant->slug,
                    'status' => $tenant->status,
                ],
                'modules' => $modulesSummary,
                'features' => $features,
                'effective_map' => BusinessFeatures::effectiveForTenant($tenantId),
            ];
        });

        return ApiResponse::ok($payload);
    }

    public function updateTenantFeatures(Request $request, Tenant $tenant): JsonResponse
    {
        $validKeys = BusinessFeatures::keys();
        $data = $request->validate([
            'overrides' => ['required', 'array'],
            'overrides.*' => ['required', 'in:inherit,enabled,disabled'],
        ]);

        $actorId = $request->user()?->id ? (string) $request->user()->id : null;
        $now = now();
        $tenantId = (string) $tenant->id;

        app(TenantContext::class)->withoutTenantScope(function () use ($data, $validKeys, $tenantId, $actorId, $now): void {
            foreach ($data['overrides'] as $key => $mode) {
                $keyStr = (string) $key;
                if (! in_array($keyStr, $validKeys, true)) {
                    continue;
                }
                if ($mode === 'inherit') {
                    DB::table(BusinessFeatures::OVERRIDES_TABLE)
                        ->where('tenant_id', $tenantId)
                        ->where('feature_key', $keyStr)
                        ->delete();

                    continue;
                }

                $enabled = $mode === 'enabled';
                $existing = DB::table(BusinessFeatures::OVERRIDES_TABLE)
                    ->where('tenant_id', $tenantId)
                    ->where('feature_key', $keyStr)
                    ->first();

                if ($existing) {
                    DB::table(BusinessFeatures::OVERRIDES_TABLE)->where('id', $existing->id)->update([
                        'enabled' => $enabled,
                        'updated_by' => $actorId,
                        'updated_at' => $now,
                    ]);
                } else {
                    DB::table(BusinessFeatures::OVERRIDES_TABLE)->insert([
                        'id' => (string) Str::uuid7(),
                        'tenant_id' => $tenantId,
                        'feature_key' => $keyStr,
                        'enabled' => $enabled,
                        'updated_by' => $actorId,
                        'created_at' => $now,
                        'updated_at' => $now,
                    ]);
                }
            }
        });

        BusinessFeatures::forgetCache($tenantId);
        AuditLog::write($tenantId, $actorId, 'feature.tenant_overridden', implode(',', array_keys($data['overrides'])));

        return $this->tenantFeatures($tenant);
    }
}
