<?php

namespace App\Modules\Customers\Services;

use App\Modules\Customers\Models\CustomerAddress;
use App\Modules\Tenancy\Models\Store;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\QueryException;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class StorefrontCustomerAuthService
{
    public const COOKIE_NAME = 'selfx_customer_session';

    public const SESSION_TTL_DAYS = 30;

    public const GLOBAL_SESSION_PREFIX = 'gss_';

    public const GLOBAL_SESSION_TTL_DAYS = 90;

    public function normalizePhone10(?string $phone): string
    {
        $digits = preg_replace('/\D+/', '', (string) $phone) ?? '';
        if (strlen($digits) >= 10) {
            return substr($digits, -10);
        }

        return $digits;
    }

    public function normalizePhoneE164(?string $phone): ?string
    {
        $raw = trim((string) ($phone ?? ''));
        if ($raw === '') {
            return null;
        }
        $digits = preg_replace('/\D+/', '', $raw) ?? '';
        if (strlen($digits) < 10 || strlen($digits) > 15) {
            return null;
        }
        if (strlen($digits) === 10 && ! str_starts_with($raw, '+')) {
            return '+91'.$digits;
        }

        return '+'.$digits;
    }

    /**
     * Build unique phone lookup variants covering 10-digit local, +91, 91, and international E.164 formats.
     *
     * @return list<string>
     */
    public function phoneVariants(?string $phone): array
    {
        $raw = trim((string) ($phone ?? ''));
        if ($raw === '') {
            return [];
        }

        $variants = [$raw];
        $digits = preg_replace('/\D+/', '', $raw) ?? '';
        if ($digits !== '') {
            $variants[] = $digits;
            $variants[] = '+'.$digits;

            $isIndian = (strlen($digits) === 10 && ! str_starts_with($raw, '+'))
                || (strlen($digits) === 12 && str_starts_with($digits, '91'));
            if ($isIndian) {
                $ten = substr($digits, -10);
                $variants[] = $ten;
                $variants[] = '+91'.$ten;
                $variants[] = '91'.$ten;
            }
        }

        return array_values(array_unique(array_filter($variants, static fn (string $v): bool => $v !== '')));
    }

    public function findCustomerByPhone(string $tenantId, string $phone): ?object
    {
        $ten = $this->normalizePhone10($phone);
        if (strlen($ten) < 10) {
            return null;
        }

        return DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where(function ($q) use ($ten): void {
                $q->where('phone_e164', $ten)
                    ->orWhere('phone_e164', '+91'.$ten)
                    ->orWhere('phone_e164', '91'.$ten)
                    ->orWhere('phone_e164', 'like', '%'.$ten);
            })
            ->orderByDesc('updated_at')
            ->first();
    }

    public function findOrCreateByPhone(string $tenantId, string $phone, ?string $name = null, ?string $email = null): object
    {
        $existing = $this->findCustomerByPhone($tenantId, $phone);
        $ten = $this->normalizePhone10($phone);
        if ($existing) {
            $updates = [];
            if ($name && trim($name) !== '' && (! $existing->name || $existing->name === 'Customer' || $existing->name === 'Store Guest')) {
                $updates['name'] = trim($name);
            }
            if ($email && trim($email) !== '' && empty($existing->email)) {
                $updates['email'] = strtolower(trim($email));
            }
            if ($updates !== []) {
                $updates['updated_at'] = now();
                DB::table('customers')->where('id', $existing->id)->update($updates);
                $existing = DB::table('customers')->where('id', $existing->id)->first();
            }

            return $existing;
        }

        $id = (string) Str::uuid7();
        DB::table('customers')->insert([
            'id' => $id,
            'tenant_id' => $tenantId,
            'name' => trim((string) ($name ?: 'Customer')),
            'phone_e164' => $ten,
            'email' => $email ? strtolower(trim($email)) : null,
            'loyalty_points' => 0,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        return DB::table('customers')->where('id', $id)->first();
    }

    public function issueSession(string $tenantId, ?string $storeId, string $customerId, string $provider = 'otp', ?Request $request = null): string
    {
        $rawToken = 'scs_'.bin2hex(random_bytes(32));
        $hash = hash('sha256', $rawToken);

        if (Schema::hasTable('customer_sessions')) {
            DB::table('customer_sessions')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'customer_id' => $customerId,
                'token_hash' => $hash,
                'auth_provider' => $provider,
                'user_agent' => $request ? Str::limit((string) $request->userAgent(), 250, '') : null,
                'ip_address' => $request ? $request->ip() : null,
                'last_used_at' => now(),
                'expires_at' => now()->addDays(self::SESSION_TTL_DAYS),
                'revoked_at' => null,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        return $rawToken;
    }

    public function issueGlobalSession(string $shopperId, string $provider = 'otp', ?Request $request = null): string
    {
        $rawToken = self::GLOBAL_SESSION_PREFIX.bin2hex(random_bytes(32));
        $hash = hash('sha256', $rawToken);
        $now = now();

        if (Schema::hasTable('global_shopper_sessions')) {
            DB::table('global_shopper_sessions')->insert([
                'id' => (string) Str::uuid7(),
                'shopper_id' => $shopperId,
                'token_hash' => $hash,
                'auth_provider' => $provider,
                'user_agent' => $request ? Str::limit((string) $request->userAgent(), 250, '') : null,
                'ip_address' => $request ? $request->ip() : null,
                'last_used_at' => $now,
                'expires_at' => $now->copy()->addDays(self::GLOBAL_SESSION_TTL_DAYS),
                'revoked_at' => null,
                'created_at' => $now,
                'updated_at' => $now,
            ]);
        }

        return $rawToken;
    }

    public function extractRawToken(Request $request): ?string
    {
        $header = trim((string) $request->header('X-Customer-Session-Token', ''));
        if ($header !== '') {
            return $header;
        }
        $bearer = trim((string) $request->bearerToken());
        if ($bearer !== '' && (str_starts_with($bearer, 'scs_') || str_starts_with($bearer, self::GLOBAL_SESSION_PREFIX))) {
            return $bearer;
        }
        $cookie = trim((string) $request->cookie(self::COOKIE_NAME, ''));
        if ($cookie !== '' && (str_starts_with($cookie, 'scs_') || str_starts_with($cookie, self::GLOBAL_SESSION_PREFIX))) {
            return $cookie;
        }

        return null;
    }

    /**
     * Resolve an active global multi-store shopper session (`gss_...`).
     *
     * @return array{session: object, shopper: object}|null
     */
    public function resolveGlobalShopper(Request $request): ?array
    {
        $raw = $this->extractRawToken($request);
        if (
            ! $raw
            || ! str_starts_with($raw, self::GLOBAL_SESSION_PREFIX)
            || ! Schema::hasTable('global_shopper_sessions')
            || ! Schema::hasTable('global_shoppers')
        ) {
            return null;
        }

        $hash = hash('sha256', $raw);
        $session = DB::table('global_shopper_sessions')
            ->where('token_hash', $hash)
            ->whereNull('revoked_at')
            ->where('expires_at', '>', now())
            ->first();

        if (! $session) {
            return null;
        }

        $shopper = DB::table('global_shoppers')
            ->where('id', $session->shopper_id)
            ->whereNull('deleted_at')
            ->first();

        if (! $shopper) {
            return null;
        }

        // Sliding 90-day touch at most every 5 minutes to avoid write amplification (Carbon 3 safe).
        if (! $session->last_used_at || Carbon::parse((string) $session->last_used_at)->lte(now()->subMinutes(5))) {
            $now = now();
            $nextExpiresAt = $now->copy()->addDays(self::GLOBAL_SESSION_TTL_DAYS);
            DB::table('global_shopper_sessions')->where('id', $session->id)->update([
                'last_used_at' => $now,
                'expires_at' => $nextExpiresAt,
                'updated_at' => $now,
            ]);
            $session->last_used_at = $now->toDateTimeString();
            $session->expires_at = $nextExpiresAt->toDateTimeString();
        }

        return [
            'session' => $session,
            'shopper' => $shopper,
        ];
    }

    public function revokeGlobalSession(Request $request, bool $all = false): bool
    {
        $resolved = $this->resolveGlobalShopper($request);
        if (! $resolved) {
            return false;
        }

        $now = now();
        if ($all) {
            DB::table('global_shopper_sessions')
                ->where('shopper_id', $resolved['shopper']->id)
                ->whereNull('revoked_at')
                ->update(['revoked_at' => $now, 'updated_at' => $now]);
        } else {
            DB::table('global_shopper_sessions')
                ->where('id', $resolved['session']->id)
                ->update(['revoked_at' => $now, 'updated_at' => $now]);
        }

        return true;
    }

    /**
     * Transparently JIT-resolve or create an isolated tenant `customers` row for a Global Shopper
     * safely inside TenantContext (PostgreSQL RLS compatible).
     *
     * SEC (F-01): NEVER auto-link to pre-existing tenant `customers` or guest orders using an
     * unverified email or phone number. Only verified phone OTP, verified email, Google sub,
     * Apple sub, or an explicit `customers.global_shopper_id` link may bind an existing customer row.
     */
    public function findOrCreateTenantCustomerForGlobalShopper(string $tenantId, object $shopper): object
    {
        return app(TenantContext::class)->actingAsTenant($tenantId, function () use ($tenantId, $shopper): object {
            $hasGlobalShopperCol = Schema::hasColumn('customers', 'global_shopper_id');
            $hasGoogleSubCol = Schema::hasColumn('customers', 'google_sub');
            $hasAppleSubCol = Schema::hasColumn('customers', 'apple_sub');

            $shopperId = (string) $shopper->id;
            $phoneVerified = property_exists($shopper, 'phone_verified_at') && ! empty($shopper->phone_verified_at);
            $googleSub = ! empty($shopper->google_sub) ? trim((string) $shopper->google_sub) : '';
            $appleSub = property_exists($shopper, 'apple_sub') && ! empty($shopper->apple_sub)
                ? trim((string) $shopper->apple_sub)
                : '';
            $emailVerified = (property_exists($shopper, 'email_verified_at') && ! empty($shopper->email_verified_at))
                || $googleSub !== '';

            $phoneVariants = $phoneVerified ? $this->phoneVariants($shopper->phone_e164 ?? null) : [];
            $email = ! empty($shopper->email) ? strtolower(trim((string) $shopper->email)) : '';

            $existing = null;
            if ($hasGlobalShopperCol) {
                $existing = DB::table('customers')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->where('global_shopper_id', $shopperId)
                    ->orderByDesc('updated_at')
                    ->first();
            }

            if (! $existing && $phoneVerified && $phoneVariants !== []) {
                $existing = DB::table('customers')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->whereIn('phone_e164', $phoneVariants)
                    ->when($hasGlobalShopperCol, fn ($q) => $q->where(function ($sub) use ($shopperId): void {
                        $sub->whereNull('global_shopper_id')->orWhere('global_shopper_id', $shopperId);
                    }))
                    ->orderByDesc('updated_at')
                    ->first();
            }

            if (! $existing && $hasGoogleSubCol && $googleSub !== '') {
                $existing = DB::table('customers')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->where('google_sub', $googleSub)
                    ->orderByDesc('updated_at')
                    ->first();
            }

            if (! $existing && $hasAppleSubCol && $appleSub !== '') {
                $existing = DB::table('customers')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->where('apple_sub', $appleSub)
                    ->orderByDesc('updated_at')
                    ->first();
            }

            if (! $existing && $emailVerified && $email !== '') {
                $existing = DB::table('customers')
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->whereRaw('LOWER(email) = ?', [$email])
                    ->when($hasGlobalShopperCol, fn ($q) => $q->where(function ($sub) use ($shopperId): void {
                        $sub->whereNull('global_shopper_id')->orWhere('global_shopper_id', $shopperId);
                    }))
                    ->orderByDesc('updated_at')
                    ->first();
            }

            // Compute preferred tenant phone representation (10-digit for Indian numbers to stay consistent with POS/storefront).
            $storedPhone = null;
            if ($phoneVerified && ! empty($shopper->phone_e164)) {
                $digits = preg_replace('/\D+/', '', (string) $shopper->phone_e164) ?? '';
                if (strlen($digits) === 12 && str_starts_with($digits, '91')) {
                    $storedPhone = substr($digits, -10);
                } elseif (strlen($digits) === 10) {
                    $storedPhone = $digits;
                } else {
                    $storedPhone = (string) $shopper->phone_e164;
                }
            }

            $shopperName = trim((string) ($shopper->name ?? ''));
            if ($shopperName === '' && $email !== '') {
                $shopperName = explode('@', $email)[0];
            }

            if ($existing) {
                $updates = [];
                if ($hasGlobalShopperCol && empty($existing->global_shopper_id)) {
                    $updates['global_shopper_id'] = $shopperId;
                }
                if (
                    $shopperName !== ''
                    && (empty($existing->name) || in_array($existing->name, ['Customer', 'Store Guest', 'Shopper'], true))
                ) {
                    $updates['name'] = $shopperName;
                }
                if ($emailVerified && $email !== '' && empty($existing->email)) {
                    $updates['email'] = $email;
                }
                if ($hasGoogleSubCol && $googleSub !== '' && empty($existing->google_sub)) {
                    $updates['google_sub'] = $googleSub;
                }
                if ($hasAppleSubCol && $appleSub !== '' && empty($existing->apple_sub)) {
                    $updates['apple_sub'] = $appleSub;
                }
                if ($phoneVerified && $storedPhone !== null && empty($existing->phone_e164)) {
                    $phoneConflict = DB::table('customers')
                        ->where('tenant_id', $tenantId)
                        ->where('id', '!=', $existing->id)
                        ->whereIn('phone_e164', $phoneVariants)
                        ->exists();
                    if (! $phoneConflict) {
                        $updates['phone_e164'] = $storedPhone;
                    }
                }

                if ($updates !== []) {
                    $updates['updated_at'] = now();
                    DB::table('customers')->where('id', $existing->id)->update($updates);
                    $existing = DB::table('customers')->where('id', $existing->id)->first();
                }

                if ($phoneVerified && ! empty($existing->phone_e164)) {
                    $this->linkGuestOrdersToCustomer($tenantId, $existing);
                }

                return $existing;
            }

            // Avoid stamping an unverified email onto a brand-new row if another customer already owns that email in this tenant.
            $safeEmail = null;
            if ($email !== '') {
                if ($emailVerified) {
                    $safeEmail = $email;
                } else {
                    $emailTakenInTenant = DB::table('customers')
                        ->where('tenant_id', $tenantId)
                        ->whereNull('deleted_at')
                        ->whereRaw('LOWER(email) = ?', [$email])
                        ->exists();
                    if (! $emailTakenInTenant) {
                        $safeEmail = $email;
                    }
                }
            }

            $id = (string) Str::uuid7();
            $now = now();
            $insert = [
                'id' => $id,
                'tenant_id' => $tenantId,
                'name' => $shopperName !== '' ? $shopperName : 'Shopper',
                'phone_e164' => $storedPhone,
                'email' => $safeEmail,
                'loyalty_points' => 0,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            if ($hasGlobalShopperCol) {
                $insert['global_shopper_id'] = $shopperId;
            }
            if ($hasGoogleSubCol && $googleSub !== '') {
                $insert['google_sub'] = $googleSub;
            }
            if ($hasAppleSubCol && $appleSub !== '') {
                $insert['apple_sub'] = $appleSub;
            }

            try {
                DB::table('customers')->insert($insert);
                $created = DB::table('customers')->where('id', $id)->first();
            } catch (QueryException) {
                // Handle rare concurrent JIT creation race gracefully by re-querying ONLY verified/owned keys
                $created = null;
                if ($hasGlobalShopperCol) {
                    $created = DB::table('customers')
                        ->where('tenant_id', $tenantId)
                        ->whereNull('deleted_at')
                        ->where('global_shopper_id', $shopperId)
                        ->first();
                }
                if (! $created && $phoneVerified && $phoneVariants !== []) {
                    $created = DB::table('customers')
                        ->where('tenant_id', $tenantId)
                        ->whereNull('deleted_at')
                        ->whereIn('phone_e164', $phoneVariants)
                        ->first();
                }
                if (! $created && $emailVerified && $email !== '') {
                    $created = DB::table('customers')
                        ->where('tenant_id', $tenantId)
                        ->whereNull('deleted_at')
                        ->whereRaw('LOWER(email) = ?', [$email])
                        ->first();
                }
                if (! $created) {
                    throw new \RuntimeException('Unable to resolve tenant customer profile for global shopper.');
                }
            }

            if ($created && $phoneVerified && ! empty($created->phone_e164)) {
                $this->linkGuestOrdersToCustomer($tenantId, $created);
            }

            return $created;
        });
    }

    /**
     * Find all linked non-deleted tenant `customers` rows across active tenants for a Global Shopper.
     *
     * SEC (F-01): Only matches by explicit `global_shopper_id`, verified `phone_e164`,
     * verified `email`, `google_sub`, or `apple_sub` — NEVER unverified email/phone!
     *
     * @return Collection<int, object>
     */
    public function findLinkedTenantCustomersForGlobalShopper(object $shopper): Collection
    {
        $shopperId = (string) ($shopper->id ?? '');
        $phoneVerified = property_exists($shopper, 'phone_verified_at') && ! empty($shopper->phone_verified_at);
        $googleSub = ! empty($shopper->google_sub) ? trim((string) $shopper->google_sub) : '';
        $appleSub = property_exists($shopper, 'apple_sub') && ! empty($shopper->apple_sub)
            ? trim((string) $shopper->apple_sub)
            : '';
        $emailVerified = (property_exists($shopper, 'email_verified_at') && ! empty($shopper->email_verified_at))
            || $googleSub !== '';

        $phoneVariants = $phoneVerified ? $this->phoneVariants($shopper->phone_e164 ?? null) : [];
        $email = ($emailVerified && ! empty($shopper->email)) ? strtolower(trim((string) $shopper->email)) : '';

        return app(TenantContext::class)->withoutTenantScope(function () use ($shopperId, $phoneVariants, $email, $googleSub, $appleSub): Collection {
            $hasGlobalShopperCol = Schema::hasColumn('customers', 'global_shopper_id');
            $hasGoogleSubCol = Schema::hasColumn('customers', 'google_sub');
            $hasAppleSubCol = Schema::hasColumn('customers', 'apple_sub');

            if (
                (! $hasGlobalShopperCol || $shopperId === '')
                && $phoneVariants === []
                && $email === ''
                && (! $hasGoogleSubCol || $googleSub === '')
                && (! $hasAppleSubCol || $appleSub === '')
            ) {
                return collect();
            }

            $rows = DB::table('customers')
                ->join('tenants', 'tenants.id', '=', 'customers.tenant_id')
                ->where('tenants.status', 'active')
                ->whereNull('tenants.deleted_at')
                ->whereNull('customers.deleted_at')
                ->where(function ($q) use ($shopperId, $phoneVariants, $email, $googleSub, $appleSub, $hasGlobalShopperCol, $hasGoogleSubCol, $hasAppleSubCol): void {
                    $added = false;
                    if ($hasGlobalShopperCol && $shopperId !== '') {
                        $q->where('customers.global_shopper_id', $shopperId);
                        $added = true;
                    }
                    if ($phoneVariants !== []) {
                        $added
                            ? $q->orWhereIn('customers.phone_e164', $phoneVariants)
                            : $q->whereIn('customers.phone_e164', $phoneVariants);
                        $added = true;
                    }
                    if ($hasGoogleSubCol && $googleSub !== '') {
                        $added
                            ? $q->orWhere('customers.google_sub', $googleSub)
                            : $q->where('customers.google_sub', $googleSub);
                        $added = true;
                    }
                    if ($hasAppleSubCol && $appleSub !== '') {
                        $added
                            ? $q->orWhere('customers.apple_sub', $appleSub)
                            : $q->where('customers.apple_sub', $appleSub);
                        $added = true;
                    }
                    if ($email !== '') {
                        $added
                            ? $q->orWhereRaw('LOWER(customers.email) = ?', [$email])
                            : $q->whereRaw('LOWER(customers.email) = ?', [$email]);
                    }
                })
                ->orderByDesc('customers.updated_at')
                ->select('customers.*')
                ->get();

            return $rows->unique('tenant_id')->values();
        });
    }

    /**
     * Resolve either a store-scoped `scs_...` session OR a global `gss_...` session JIT-bridged to `$tenantId`.
     *
     * @return array{session: object, customer: object, global_shopper?: object}|null
     */
    public function resolveForTenant(Request $request, string $tenantId, ?string $storeId = null): ?array
    {
        $raw = $this->extractRawToken($request);
        if (! $raw) {
            return null;
        }

        if (str_starts_with($raw, self::GLOBAL_SESSION_PREFIX)) {
            $global = $this->resolveGlobalShopper($request);
            if (! $global) {
                return null;
            }

            $customer = $this->findOrCreateTenantCustomerForGlobalShopper($tenantId, $global['shopper']);
            $globalSession = $global['session'];

            $bridgedSession = (object) [
                'id' => (string) $globalSession->id,
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'customer_id' => (string) $customer->id,
                'auth_provider' => (string) ($globalSession->auth_provider ?? 'otp'),
                'last_used_at' => $globalSession->last_used_at ?? null,
                'expires_at' => $globalSession->expires_at ?? null,
                'is_global_shopper' => true,
                'shopper_id' => (string) $global['shopper']->id,
            ];

            return [
                'session' => $bridgedSession,
                'customer' => $customer,
                'global_shopper' => $global['shopper'],
            ];
        }

        return $this->resolveStorefrontSession($raw, $tenantId);
    }

    /**
     * @return array{session: object, customer: object, global_shopper?: object}|null
     */
    public function resolve(Request $request, ?Store $store = null): ?array
    {
        $raw = $this->extractRawToken($request);
        if (! $raw) {
            return null;
        }

        if (str_starts_with($raw, self::GLOBAL_SESSION_PREFIX)) {
            if ($store) {
                return $this->resolveForTenant($request, (string) $store->tenant_id, (string) $store->id);
            }
            $contextTenantId = app(TenantContext::class)->id();
            if ($contextTenantId) {
                return $this->resolveForTenant($request, $contextTenantId, null);
            }

            return null;
        }

        return $this->resolveStorefrontSession($raw, $store ? (string) $store->tenant_id : null);
    }

    /**
     * @return array{session: object, customer: object}|null
     */
    private function resolveStorefrontSession(string $raw, ?string $tenantId = null): ?array
    {
        if (! Schema::hasTable('customer_sessions')) {
            return null;
        }

        $hash = hash('sha256', $raw);
        $query = DB::table('customer_sessions')
            ->where('token_hash', $hash)
            ->whereNull('revoked_at')
            ->where('expires_at', '>', now());

        if ($tenantId !== null) {
            $query->where('tenant_id', $tenantId);
        }

        $session = $query->first();
        if (! $session) {
            return null;
        }

        $customer = DB::table('customers')
            ->where('id', $session->customer_id)
            ->where('tenant_id', $session->tenant_id)
            ->whereNull('deleted_at')
            ->first();

        if (! $customer) {
            return null;
        }

        // Sliding 30-day touch at most every 5 minutes to avoid write amplification (Carbon 3 safe).
        if (! $session->last_used_at || Carbon::parse((string) $session->last_used_at)->lte(now()->subMinutes(5))) {
            $now = now();
            $nextExpiresAt = $now->copy()->addDays(self::SESSION_TTL_DAYS);
            DB::table('customer_sessions')->where('id', $session->id)->update([
                'last_used_at' => $now,
                'expires_at' => $nextExpiresAt,
                'updated_at' => $now,
            ]);
            $session->last_used_at = $now->toDateTimeString();
            $session->expires_at = $nextExpiresAt->toDateTimeString();
        }

        return [
            'session' => $session,
            'customer' => $customer,
        ];
    }

    public function revoke(Request $request, bool $all = false, ?Store $store = null): bool
    {
        $raw = $this->extractRawToken($request);
        if ($raw && str_starts_with($raw, self::GLOBAL_SESSION_PREFIX)) {
            return $this->revokeGlobalSession($request, $all);
        }

        $resolved = $this->resolve($request, $store);
        if (! $resolved) {
            return false;
        }

        if ($all) {
            DB::table('customer_sessions')
                ->where('tenant_id', $resolved['session']->tenant_id)
                ->where('customer_id', $resolved['session']->customer_id)
                ->whereNull('revoked_at')
                ->update(['revoked_at' => now(), 'updated_at' => now()]);
        } else {
            DB::table('customer_sessions')
                ->where('id', $resolved['session']->id)
                ->update(['revoked_at' => now(), 'updated_at' => now()]);
        }

        return true;
    }

    /**
     * Auto-link prior guest orders placed with the same verified phone number at this tenant (User Q2).
     */
    public function linkGuestOrdersToCustomer(string $tenantId, object $customer): int
    {
        if (! Schema::hasColumn('orders', 'customer_id')) {
            return 0;
        }
        $ten = $this->normalizePhone10((string) ($customer->phone_e164 ?? ''));
        if (strlen($ten) < 10) {
            return 0;
        }

        return DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNull('customer_id')
            ->where(function ($q) use ($ten): void {
                $q->where('customer_phone', $ten)
                    ->orWhere('customer_phone', '+91'.$ten)
                    ->orWhere('customer_phone', '91'.$ten)
                    ->orWhere('customer_phone', 'like', '%'.$ten);
            })
            ->update([
                'customer_id' => $customer->id,
                'updated_at' => now(),
            ]);
    }

    /**
     * @return array<string, mixed>
     */
    public function sanitizeCustomer(object $customer): array
    {
        return [
            'id' => (string) $customer->id,
            'name' => (string) ($customer->name ?? ''),
            'phone' => $this->normalizePhone10((string) ($customer->phone_e164 ?? '')),
            'phone_e164' => (string) ($customer->phone_e164 ?? ''),
            'email' => (string) ($customer->email ?? ''),
            'gstin' => (string) ($customer->gstin ?? ''),
            'loyalty_points' => (int) ($customer->loyalty_points ?? 0),
            'loyalty_enrolled_at' => $customer->loyalty_enrolled_at ?? null,
            'google_linked' => ! empty($customer->google_sub),
            'created_at' => $customer->created_at ?? null,
        ];
    }

    /**
     * @return list<array<string, mixed>>
     */
    public function listAddresses(string $tenantId, string $customerId): array
    {
        if (! Schema::hasTable('customer_addresses')) {
            return [];
        }

        return CustomerAddress::query()
            ->withoutGlobalScopes()
            ->where('tenant_id', $tenantId)
            ->where('customer_id', $customerId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->orderByDesc('updated_at')
            ->get()
            ->map(fn (CustomerAddress $a): array => $this->formatAddress($a))
            ->values()
            ->all();
    }

    /**
     * @return array<string, mixed>
     */
    public function formatAddress(CustomerAddress $address): array
    {
        return [
            'id' => (string) $address->id,
            'label' => (string) ($address->label ?: 'Home'),
            'recipient_name' => (string) ($address->recipient_name ?? ''),
            'recipient_phone' => (string) ($address->recipient_phone ?? ''),
            'line1' => (string) ($address->line1 ?? ''),
            'line2' => (string) ($address->line2 ?? ''),
            'landmark' => (string) ($address->landmark ?? ''),
            'city' => (string) ($address->city ?? ''),
            'state' => (string) ($address->state ?? ''),
            'pincode' => (string) ($address->pincode ?? ''),
            'latitude' => $address->latitude !== null ? (float) $address->latitude : null,
            'longitude' => $address->longitude !== null ? (float) $address->longitude : null,
            'is_default' => (bool) $address->is_default,
            'full_address' => implode(', ', array_values(array_filter([
                trim((string) ($address->line1 ?? '')),
                trim((string) ($address->line2 ?? '')),
                trim((string) ($address->landmark ?? '')),
                trim((string) ($address->city ?? '')),
                trim((string) ($address->state ?? '')),
                trim((string) ($address->pincode ?? '')),
            ]))),
        ];
    }

    public function makeOrderTrackingToken(string $orderId, string $tenantId): string
    {
        $payload = "{$orderId}|{$tenantId}";

        return hash_hmac('sha256', $payload, 'order-track:'.(string) config('app.key'));
    }

    public function verifyOrderTrackingToken(string $orderId, string $tenantId, ?string $token): bool
    {
        $token = trim((string) $token);
        if ($token === '') {
            return false;
        }

        return hash_equals($this->makeOrderTrackingToken($orderId, $tenantId), $token);
    }
}
