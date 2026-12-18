<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Modules\Tenancy\Models\Tenant;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\BusinessModules;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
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

            $tenants = DB::table('tenants')
                ->whereNull('deleted_at')
                ->where('kind', '!=', 'platform')
                ->orderBy('name')
                ->get(['id', 'name', 'slug', 'status', 'kind']);

            $plansByTenant = DB::table('subscriptions')
                ->leftJoin('plans', 'plans.id', '=', 'subscriptions.plan_id')
                ->pluck('plans.name', 'subscriptions.tenant_id');

            $tenantSummaries = $tenants->map(function ($tenant) use ($global, $overridesByTenant, $plansByTenant): array {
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

        app(TenantContext::class)->withoutTenantScope(function () use ($data, $validKeys, $actorId, $now, $clearOverrides, &$updatedKeys): void {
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
                DB::table('tenant_module_overrides')->whereIn('module_key', $updatedKeys)->delete();
            }
        });

        BusinessModules::forgetCache();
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
        AuditLog::write($tenantId, $actorId, 'module.tenant_overridden', implode(',', array_keys($data['overrides'])));

        return $this->tenantModules($tenant);
    }
}
