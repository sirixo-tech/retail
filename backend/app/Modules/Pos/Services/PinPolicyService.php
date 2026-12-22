<?php

namespace App\Modules\Pos\Services;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;

/**
 * Verifies the Web POS PIN (configured in POS General Settings — separate from
 * the POS Terminal pairing PIN in `counters.pin_hash`).
 *
 * Used for:
 *  - Voiding / cancelling a completed bill (when `requirePinForVoid` is enabled)
 *  - Applying a manual bill discount (when `requirePinForDiscount` is enabled)
 *  - Unlocking the Web POS after inactivity auto-lock
 */
class PinPolicyService
{
    private const MAX_ATTEMPTS = 5;

    private const DECAY_SECONDS = 900;

    public function isLocked(Store $store): bool
    {
        return RateLimiter::tooManyAttempts($this->rateLimitKey($store), self::MAX_ATTEMPTS);
    }

    public function lockoutSeconds(Store $store): int
    {
        return RateLimiter::availableIn($this->rateLimitKey($store));
    }

    private function rateLimitKey(Store $store): string
    {
        return 'pos_supervisor_pin:'.$store->tenant_id.':'.$store->id;
    }

    public function verify(Store $store, ?string $pin, ?string $actorUserId = null): bool
    {
        $lockKey = $this->rateLimitKey($store);
        // SEC (F-49): Enforce 5-attempt supervisor PIN lockout (15 min) to prevent 4-digit PIN brute-force
        if (RateLimiter::tooManyAttempts($lockKey, self::MAX_ATTEMPTS)) {
            return false;
        }

        $clean = trim((string) $pin);
        if ($clean === '' || ! preg_match('/^\d{4}$/', $clean)) {
            RateLimiter::hit($lockKey, self::DECAY_SECONDS);

            return false;
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $posPinHash = (string) ($settings['pos']['supervisor_pin_hash'] ?? '');

        if ($posPinHash !== '' && Hash::check($clean, $posPinHash)) {
            RateLimiter::clear($lockKey);

            return true;
        }

        // Restrict supervisor PIN verification strictly to active staff in the tenant holding
        // owner, manager, or pos.approve_override permission, and disallow self-approval unless
        // the actor themselves is an owner or manager (FLOW-16).
        $candidates = DB::table('staff_profiles as sp')
            ->join('users as u', 'u.id', '=', 'sp.user_id')
            ->where('sp.tenant_id', $store->tenant_id)
            ->where('sp.status', 'active')
            ->where('u.status', 'active')
            ->whereNotNull('sp.pin_hash')
            ->where('sp.pin_hash', '!=', '')
            ->get(['sp.user_id', 'sp.pin_hash']);

        $resolver = app(PermissionResolver::class);
        $tenantId = (string) $store->tenant_id;
        $storeId = (string) $store->id;

        foreach ($candidates as $candidate) {
            $candidateUserId = (string) $candidate->user_id;
            $role = $resolver->roleForUser($candidateUserId, $tenantId);
            $isOwnerOrManager = in_array($role, ['owner', 'manager', 'platform'], true);
            $canApprove = $isOwnerOrManager
                || $resolver->hasAny($candidateUserId, $tenantId, ['pos.approve_override'], $storeId);

            if (! $canApprove) {
                continue;
            }

            if ($actorUserId !== null && $actorUserId !== '' && $candidateUserId === $actorUserId && ! $isOwnerOrManager) {
                continue;
            }

            if (Hash::check($clean, (string) $candidate->pin_hash)) {
                RateLimiter::clear($lockKey);

                return true;
            }
        }

        RateLimiter::hit($lockKey, self::DECAY_SECONDS);

        return false;
    }

    public function hasConfiguredPin(Store $store): bool
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        if (! empty($settings['pos']['supervisor_pin_hash'])) {
            return true;
        }

        $candidates = DB::table('staff_profiles as sp')
            ->join('users as u', 'u.id', '=', 'sp.user_id')
            ->where('sp.tenant_id', $store->tenant_id)
            ->where('sp.status', 'active')
            ->where('u.status', 'active')
            ->whereNotNull('sp.pin_hash')
            ->where('sp.pin_hash', '!=', '')
            ->pluck('sp.user_id');

        if ($candidates->isEmpty()) {
            return false;
        }

        $resolver = app(PermissionResolver::class);
        $tenantId = (string) $store->tenant_id;
        $storeId = (string) $store->id;

        foreach ($candidates as $candidateUserId) {
            $uid = (string) $candidateUserId;
            $role = $resolver->roleForUser($uid, $tenantId);
            if (in_array($role, ['owner', 'manager', 'platform'], true)) {
                return true;
            }
            if ($resolver->hasAny($uid, $tenantId, ['pos.approve_override'], $storeId)) {
                return true;
            }
        }

        return false;
    }
}
