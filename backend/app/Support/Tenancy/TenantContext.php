<?php

namespace App\Support\Tenancy;

use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Session;

class TenantContext
{
    private ?string $explicitTenantId = null;

    private ?string $storeId = null;

    private bool $bypassed = false;

    private bool $strict = false;

    private bool $isResolving = false;

    private ?string $cachedUserId = null;

    private ?string $cachedTenantId = null;

    public function id(): ?string
    {
        if ($this->bypassed) {
            return null;
        }

        if ($this->explicitTenantId !== null) {
            return $this->explicitTenantId;
        }

        $fromSession = Session::get('tenant_id');
        if (! empty($fromSession)) {
            return (string) $fromSession;
        }

        if ($this->isResolving) {
            return null;
        }

        $user = Auth::user();
        if ($user) {
            if (isset($user->tenant_id) && ! empty($user->tenant_id)) {
                return (string) $user->tenant_id;
            }

            if ($this->cachedUserId === $user->id) {
                return $this->cachedTenantId;
            }

            if (isset($user->kind) && $user->kind === 'staff') {
                $this->isResolving = true;
                try {
                    $tenantId = $this->withoutTenantScope(fn () => DB::table('staff_profiles')
                        ->where('user_id', $user->id)
                        ->where('status', 'active')
                        ->value('tenant_id'));

                    $this->cachedUserId = $user->id;
                    $this->cachedTenantId = $tenantId ? (string) $tenantId : null;

                    return $this->cachedTenantId;
                } finally {
                    $this->isResolving = false;
                }
            }
        }

        return null;
    }

    public function getTenantId(): ?string
    {
        return $this->id();
    }

    public function storeId(): ?string
    {
        return $this->storeId;
    }

    public function setStoreId(?string $storeId): void
    {
        $trimmed = $storeId !== null ? trim($storeId) : null;
        $this->storeId = ($trimmed !== null && $trimmed !== '') ? $trimmed : null;
    }

    public function setTenantId(?string $id): void
    {
        $this->explicitTenantId = $id;
        if ($id !== null) {
            $this->bypassed = false;
        }

        if (DB::getDriverName() === 'pgsql') {
            $isLocal = DB::transactionLevel() > 0;
            if ($id !== null) {
                $this->safeSetConfig('app.current_tenant_id', $id, $isLocal);
                $this->safeSetConfig('app.bypass_rls', 'off', $isLocal);
            } else {
                $this->safeSetConfig('app.current_tenant_id', '', $isLocal);
            }
        }
    }

    public function bypass(bool $bypassed = true): void
    {
        $this->bypassed = $bypassed;

        if (DB::getDriverName() === 'pgsql') {
            $isLocal = DB::transactionLevel() > 0;
            $this->safeSetConfig('app.bypass_rls', $bypassed ? 'on' : 'off', $isLocal);
        }
    }

    /**
     * Reset all in-memory and PostgreSQL connection-level tenant context.
     * Safe for pooled connections (PgBouncer / Octane / PHP-FPM).
     */
    public function reset(): void
    {
        $this->explicitTenantId = null;
        $this->storeId = null;
        $this->bypassed = false;
        $this->strict = false;
        $this->cachedUserId = null;
        $this->cachedTenantId = null;

        if (DB::getDriverName() === 'pgsql') {
            $this->safeSetConfig('app.current_tenant_id', '', false);
            $this->safeSetConfig('app.bypass_rls', 'off', false);
        }
    }

    /**
     * Execute PostgreSQL set_config safely: ignore SQLSTATE[25P02] when the current
     * PG transaction is already aborted (rolling back automatically clears local config
     * and avoids masking the original exception inside finally / terminate blocks).
     */
    private function safeSetConfig(string $key, string $value, bool $isLocal): void
    {
        try {
            DB::statement('SELECT set_config(?, ?, ?)', [$key, $value, $isLocal]);
        } catch (\Throwable $e) {
            $code = (string) $e->getCode();
            $msg = $e->getMessage();
            if ($code === '25P02' || str_contains($msg, '25P02') || str_contains($msg, 'current transaction is aborted')) {
                return;
            }
            throw $e;
        }
    }

    public function clear(): void
    {
        $this->reset();
    }

    public function isBypassed(): bool
    {
        return $this->bypassed;
    }

    public function setStrict(bool $strict = true): void
    {
        $this->strict = $strict;
    }

    public function isStrict(): bool
    {
        return $this->strict;
    }

    /**
     * Run a callback under a temporary tenant context.
     * Restores the previous context once finished.
     */
    public function actingAsTenant(string $tenantId, callable $callback): mixed
    {
        $previousTenantId = $this->explicitTenantId;
        $previousStoreId = $this->storeId;
        $previousBypassed = $this->bypassed;

        $this->bypassed = false;
        if ($previousTenantId !== $tenantId) {
            $this->storeId = null;
        }
        $this->setTenantId($tenantId);

        try {
            return $callback();
        } finally {
            $this->setTenantId($previousTenantId);
            $this->setStoreId($previousStoreId);
            $this->bypass($previousBypassed);
        }
    }

    /**
     * Run a callback without any tenant scoping applied.
     */
    public function withoutTenantScope(callable $callback): mixed
    {
        $previousBypassed = $this->bypassed;
        $this->bypass(true);

        try {
            return $callback();
        } finally {
            $this->bypass($previousBypassed);
        }
    }

    /**
     * Iterate safely through all active tenants with per-tenant exception isolation.
     * Always restores the previous tenant context (or clears context when previously unset) in `finally`.
     *
     * @param  callable(Tenant): void  $callback
     * @param  bool  $stopOnError  When false (default), logs failures with tenant_id and continues remaining tenants.
     */
    public function eachTenant(callable $callback, bool $stopOnError = false): void
    {
        $previousTenantId = $this->explicitTenantId;
        $previousStoreId = $this->storeId;
        $previousBypassed = $this->bypassed;

        $tenants = $this->withoutTenantScope(function () {
            return Tenant::query()
                ->whereNull('deleted_at')
                ->where('status', 'active')
                ->get();
        });

        try {
            foreach ($tenants as $tenant) {
                $tenantId = (string) $tenant->id;
                try {
                    $this->actingAsTenant($tenantId, fn () => $callback($tenant));
                } catch (\Throwable $e) {
                    Log::error('TenantContext::eachTenant callback failed for tenant', [
                        'tenant_id' => $tenantId,
                        'tenant_slug' => $tenant->slug ?? null,
                        'exception' => $e::class,
                        'error' => $e->getMessage(),
                    ]);

                    if ($stopOnError) {
                        throw $e;
                    }
                } finally {
                    $this->setStoreId(null);
                }
            }
        } finally {
            if ($previousTenantId === null && $previousStoreId === null && ! $previousBypassed) {
                $this->clear();
            } else {
                $this->setTenantId($previousTenantId);
                $this->setStoreId($previousStoreId);
                $this->bypass($previousBypassed);
            }
        }
    }

    /**
     * Static alias for actingAsTenant.
     */
    public static function acting(string $tenantId, callable $callback): mixed
    {
        return app(self::class)->actingAsTenant($tenantId, $callback);
    }

    /**
     * Static helper to get the current tenant ID.
     */
    public static function currentId(): ?string
    {
        return app(self::class)->id();
    }
}
