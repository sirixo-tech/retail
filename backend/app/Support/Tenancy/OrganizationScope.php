<?php

declare(strict_types=1);

namespace App\Support\Tenancy;

use App\Modules\Tenancy\Models\Tenant;
use InvalidArgumentException;

/**
 * Audited cross-tenant execution helper strictly scoped to a verified Organization
 * and its direct member store tenants.
 *
 * On PostgreSQL with FORCE ROW LEVEL SECURITY, all cross-store organization queries
 * and member provisioning actions MUST run through this wrapper so `app.bypass_rls`
 * is toggled safely inside `try/finally` and callers always receive the authoritative
 * list of verified member tenant IDs belonging strictly to `$org`.
 */
final class OrganizationScope
{
    /**
     * Execute a callback with RLS/TenantScope bypassed, supplying verified member tenant IDs.
     *
     * @template T
     *
     * @param  callable(list<string>): T  $callback
     * @return T
     */
    public static function run(Tenant $organization, callable $callback): mixed
    {
        if ($organization->kind !== 'organization') {
            throw new InvalidArgumentException('OrganizationScope::run requires a tenant with kind=organization.');
        }

        return app(TenantContext::class)->withoutTenantScope(function () use ($organization, $callback) {
            /** @var list<string> $memberIds */
            $memberIds = Tenant::query()
                ->where('organization_id', $organization->id)
                ->whereNull('deleted_at')
                ->pluck('id')
                ->map(fn ($id) => (string) $id)
                ->values()
                ->all();

            return $callback($memberIds);
        });
    }

    /**
     * Execute a callback without tenant scoping (for verified platform/cross-tenant reads).
     *
     * @template T
     *
     * @param  callable(): T  $callback
     * @return T
     */
    public static function withoutScope(callable $callback): mixed
    {
        return app(TenantContext::class)->withoutTenantScope($callback);
    }
}
