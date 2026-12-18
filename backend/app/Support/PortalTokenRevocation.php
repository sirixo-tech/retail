<?php

namespace App\Support;

use App\Support\Tenancy\TenantContext;
use Carbon\CarbonInterface;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Persistent write-through revocation store for stateless HMAC portal tokens
 * (Customer Portal, Franchise Portal, Driver PWA, Staff QR).
 *
 * Writes to both Cache (fast hot-path lookup) and PostgreSQL `revoked_portal_tokens`
 * (durable fallback so a Redis restart/flush never un-revokes logged-out tokens).
 */
class PortalTokenRevocation
{
    private static ?bool $tableExists = null;

    public static function revoke(string $portalType, string $rawToken, ?CarbonInterface $expiresAt = null): void
    {
        if ($rawToken === '') {
            return;
        }

        $hash = hash('sha256', $rawToken);
        $cacheKey = self::cacheKey($portalType, $hash);
        if ($expiresAt !== null) {
            Cache::put($cacheKey, true, $expiresAt);
        } else {
            Cache::forever($cacheKey, true);
        }

        if (! self::hasTable()) {
            return;
        }

        app(TenantContext::class)->withoutTenantScope(function () use ($hash, $portalType, $expiresAt): void {
            DB::table('revoked_portal_tokens')->upsert(
                [[
                    'token_hash' => $hash,
                    'portal_type' => $portalType,
                    'revoked_at' => now(),
                    'expires_at' => $expiresAt,
                ]],
                ['token_hash'],
                ['portal_type', 'revoked_at', 'expires_at'],
            );
        });
    }

    public static function isRevoked(string $portalType, string $rawToken): bool
    {
        if ($rawToken === '') {
            return false;
        }

        $hash = hash('sha256', $rawToken);
        $cacheKey = self::cacheKey($portalType, $hash);
        if (Cache::get($cacheKey)) {
            return true;
        }

        if (! self::hasTable()) {
            return false;
        }

        $exists = app(TenantContext::class)->withoutTenantScope(function () use ($hash, $portalType): bool {
            return DB::table('revoked_portal_tokens')
                ->where('token_hash', $hash)
                ->where('portal_type', $portalType)
                ->where(function ($q): void {
                    $q->whereNull('expires_at')->orWhere('expires_at', '>', now());
                })
                ->exists();
        });

        if ($exists) {
            Cache::put($cacheKey, true, now()->addHours(24));
        }

        return $exists;
    }

    public static function pruneExpired(): int
    {
        if (! self::hasTable()) {
            return 0;
        }

        return (int) app(TenantContext::class)->withoutTenantScope(
            fn () => DB::table('revoked_portal_tokens')
                ->whereNotNull('expires_at')
                ->where('expires_at', '<', now())
                ->delete()
        );
    }

    private static function cacheKey(string $portalType, string $hash): string
    {
        return "{$portalType}_token_revoked:{$hash}";
    }

    private static function hasTable(): bool
    {
        if (self::$tableExists !== null) {
            return self::$tableExists;
        }

        try {
            $exists = Schema::hasTable('revoked_portal_tokens');
            if ($exists) {
                self::$tableExists = true;
            }

            return $exists;
        } catch (\Throwable) {
            return false;
        }
    }
}
