<?php

namespace App\Modules\Tenancy\Actions;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Plans\Models\Plan;
use App\Modules\Plans\Models\PlanFeature;
use App\Modules\Plans\Models\PlanPrice;
use App\Modules\Plans\Models\Subscription;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\BrandConfig;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\ValidationException;

class CreateTenant
{
    public function __construct(private ProvisionTenant $provision) {}

    /**
     * @param  array<string, mixed>  $input
     */
    public function handle(array $input, ?string $idempotencyKey): Tenant
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($input, $idempotencyKey): Tenant {
            if ($idempotencyKey) {
                $existing = Tenant::query()->where('idempotency_key', $idempotencyKey)->first();
                if ($existing) {
                    return $existing->load('subscription.plan', 'provisionSteps');
                }
            }

            $slug = strtolower((string) $input['slug']);
            $this->assertSlug($slug);
            $this->assertOwnerEmail((string) $input['email']);

            $plan = Plan::query()->where('code', $input['plan_code'])->firstOrFail();
            $wantedCycle = (string) ($input['cycle'] ?? 'monthly');
            $cycleCandidates = in_array($wantedCycle, ['annual', 'yearly'], true) ? ['annual', 'yearly'] : [$wantedCycle];
            $price = PlanPrice::query()
                ->where('plan_id', $plan->id)
                ->whereIn('cycle', $cycleCandidates)
                ->where('active', true)
                ->first();
            if (! $price) {
                throw ValidationException::withMessages([
                    'plan_code' => 'That plan has no active price for the selected billing cycle.',
                ]);
            }

            if ($input['kind'] === 'organization' && ! $this->allowsMultiStore($plan)) {
                throw ValidationException::withMessages([
                    'kind' => 'This plan does not include more than one store.',
                ]);
            }

            $rawGeneral = PlatformConfig::all()['general'] ?? [];
            $general = array_replace([
                'trial_days' => 14,
                'grace_period_days' => 7,
                'default_timezone' => 'Asia/Kolkata',
                'default_currency' => 'INR',
            ], $rawGeneral);
            $tenant = DB::transaction(function () use ($input, $slug, $plan, $price, $idempotencyKey, $general, $rawGeneral) {
                $billingMode = in_array($input['billing_mode'] ?? '', ['organization_pays', 'vendor_pays', 'hybrid'], true)
                    ? (string) $input['billing_mode']
                    : 'organization_pays';

                $tenant = Tenant::query()->create([
                    'kind' => $input['kind'],
                    'name' => $input['business_name'],
                    'legal_name' => $input['legal_name'] ?? $input['business_name'],
                    'slug' => $slug,
                    'email' => strtolower(trim((string) $input['email'])),
                    'phone_e164' => $input['phone'] ?? null,
                    'gstin' => $input['gstin'] ?? null,
                    'status' => 'provisioning',
                    'timezone' => is_string($general['default_timezone'] ?? null) && $general['default_timezone'] !== '' ? $general['default_timezone'] : 'Asia/Kolkata',
                    'currency' => is_string($general['default_currency'] ?? null) && $general['default_currency'] !== '' ? $general['default_currency'] : 'INR',
                    'provision_status' => 'running',
                    'idempotency_key' => $idempotencyKey,
                    'organization_id' => $input['organization_id'] ?? null,
                    'billing_mode' => $billingMode,
                ]);

                if (isset($input['trial_days'])) {
                    $trialDays = max(0, (int) $input['trial_days']);
                } elseif ((int) $price->trial_days > 0) {
                    $trialDays = (int) $price->trial_days;
                } elseif (array_key_exists('trial_days', $rawGeneral)) {
                    $trialDays = max(0, (int) $rawGeneral['trial_days']);
                } else {
                    $trialDays = max(0, (int) ($general['trial_days'] ?? 14));
                }
                $graceDays = max(0, (int) ($general['grace_period_days'] ?? 0));
                $trialEnds = $trialDays > 0 ? now()->addDays($trialDays) : null;
                $periodEnd = in_array($price->cycle, ['annual', 'yearly'], true) ? now()->addYear() : now()->addMonth();
                Subscription::query()->create([
                    'tenant_id' => $tenant->id,
                    'plan_id' => $plan->id,
                    'plan_price_id' => $price->id,
                    'status' => $trialDays > 0 ? 'trialing' : 'active',
                    'trial_ends_at' => $trialEnds,
                    'grace_ends_at' => ($trialEnds ?? now())->copy()->addDays($graceDays),
                    'current_period_start' => now(),
                    'current_period_end' => $periodEnd,
                ]);

                return $tenant;
            });

            $this->provision->run(
                $tenant,
                (string) $input['owner_name'],
                (string) $input['email'],
                (string) $input['password'],
            );

            return $tenant->fresh()->load('subscription.plan', 'provisionSteps');
        });
    }

    private function assertSlug(string $slug): void
    {
        $normalized = strtolower(trim($slug));
        if (app(BrandConfig::class)->isReservedSubdomain($normalized)
            || DB::table('reserved_slugs')->where('slug', $normalized)->exists()) {
            throw ValidationException::withMessages([
                'slug' => "“{$slug}” is reserved. Choose a different store address.",
            ]);
        }

        $existing = Tenant::withTrashed()->where('slug', $slug)->first();
        if (! $existing) {
            return;
        }
        if ($existing->trashed() || $existing->provision_status === 'failed') {
            $existing->slug = $slug.'-retired-'.substr((string) $existing->id, 0, 8);
            $existing->save();
            DB::table('stores')->where('tenant_id', $existing->id)->where('public_slug', $slug)->update([
                'public_slug' => $existing->slug,
                'updated_at' => now(),
            ]);

            return;
        }

        throw ValidationException::withMessages([
            'slug' => "“{$slug}” is already used by another store. Choose a different store address.",
        ]);
    }

    private function assertOwnerEmail(string $email): void
    {
        $email = strtolower(trim($email));
        $user = User::query()->whereRaw('lower(email) = ?', [$email])->first();
        if ($user?->isPlatform()) {
            throw ValidationException::withMessages([
                'email' => 'That email belongs to a platform admin. Use the store owner’s email.',
            ]);
        }
        $store = $user ? $this->liveStoreForUser($user->id) : null;
        if ($store) {
            throw ValidationException::withMessages([
                'email' => "This owner email already runs {$store->name}. Use a different email for the new store.",
            ]);
        }
    }

    private function liveStoreForUser(string $userId): ?Tenant
    {
        $tenantIds = StaffProfile::query()->withoutTenancy()->where('user_id', $userId)->pluck('tenant_id');

        return Tenant::query()
            ->whereIn('id', $tenantIds)
            ->where('provision_status', 'completed')
            ->where('status', 'active')
            ->first();
    }

    private function allowsMultiStore(Plan $plan): bool
    {
        if (($plan->target_kind ?? '') === 'organization') {
            return true;
        }

        return PlanFeature::query()
            ->where('plan_id', $plan->id)
            ->whereHas('feature', fn ($q) => $q->where('key', 'module.multi_store'))
            ->where('value', 1)
            ->exists();
    }
}
