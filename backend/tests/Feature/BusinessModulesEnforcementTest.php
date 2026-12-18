<?php

namespace Tests\Feature;

use App\Http\Middleware\EnforceApiBusinessModule;
use App\Http\Middleware\RequireBusinessModule;
use App\Support\BusinessModules;
use App\Support\Tenancy\TenantContext;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\TestCase;

class BusinessModulesEnforcementTest extends TestCase
{
    use RefreshDatabase;

    public function test_core_modules_cannot_be_disabled_and_warehouse_is_separate_top_level(): void
    {
        $keys = BusinessModules::keys();
        $this->assertContains('dashboard', $keys);
        $this->assertContains('settings', $keys);
        $this->assertContains('warehouse', $keys);
        $this->assertContains('orders', $keys);
        $this->assertContains('products', $keys);
        $this->assertContains('suppliers', $keys);
        $this->assertContains('franchise', $keys);
        $this->assertContains('devices', $keys);
        $this->assertContains('activity', $keys);

        $this->assertTrue(BusinessModules::isCore('dashboard'));
        $this->assertTrue(BusinessModules::isCore('settings'));
        $this->assertFalse(BusinessModules::isCore('warehouse'));

        // Even if someone tampers with platform_module_states for a core module, it stays ON
        DB::table('platform_module_states')->updateOrInsert(
            ['module_key' => 'settings'],
            ['global_enabled' => false, 'created_at' => now(), 'updated_at' => now()]
        );
        BusinessModules::forgetCache();
        $this->assertTrue(BusinessModules::isEnabledForTenant('any-tenant', 'settings'));
    }

    public function test_tenant_override_beats_global_default_and_middleware_blocks_disabled_module(): void
    {
        $tenantId = (string) Str::uuid7();

        // Disable warehouse globally
        DB::table('platform_module_states')->updateOrInsert(
            ['module_key' => 'warehouse'],
            ['global_enabled' => false, 'created_at' => now(), 'updated_at' => now()]
        );
        BusinessModules::forgetCache($tenantId);
        $this->assertFalse(BusinessModules::isEnabledForTenant($tenantId, 'warehouse'));

        // Server-side middleware returns 403 MODULE_DISABLED using TenantContext
        app(TenantContext::class)->setTenantId($tenantId);
        $req = Request::create('/api/v1/warehouses', 'GET');
        $resp = (new EnforceApiBusinessModule)->handle($req, fn () => response()->json(['ok' => true]));
        $this->assertSame(403, $resp->getStatusCode());
        $this->assertStringContainsString('MODULE_DISABLED', (string) $resp->getContent());

        // Per-tenant override re-enables warehouse for this tenant
        DB::table('tenant_module_overrides')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'module_key' => 'warehouse',
            'enabled' => true,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
        BusinessModules::forgetCache($tenantId);
        $this->assertTrue(BusinessModules::isEnabledForTenant($tenantId, 'warehouse'));

        $resp2 = (new RequireBusinessModule)->handle($req, fn () => response()->json(['ok' => true]), 'warehouse');
        $this->assertSame(200, $resp2->getStatusCode());
    }
}
