<?php

namespace App\Modules\Tenancy\Actions;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Identity\Models\User;
use App\Modules\Tenancy\Models\ProvisionStep;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\BrandConfig;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Throwable;

class ProvisionTenant
{
    /** @var list<string> */
    public const STEPS = [
        'owner_user',
        'default_store',
        'default_counter',
        'invoice_series',
        'roles',
        'owner_assignment',
        'storefront',
        'settings',
        'welcome_email',
        'mark_active',
    ];

    public function run(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password = null): void
    {
        app(TenantContext::class)->actingAsTenant((string) $tenant->id, function () use ($tenant, $ownerName, $ownerEmail, $password): void {
            $this->runSteps($tenant, $ownerName, $ownerEmail, $password);
        });
    }

    private function runSteps(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password = null): void
    {
        foreach (self::STEPS as $step) {
            if ($this->done($tenant, $step)) {
                continue;
            }

            $row = ProvisionStep::query()->firstOrCreate(
                ['tenant_id' => $tenant->id, 'step' => $step],
                ['status' => 'pending'],
            );
            $row->increment('attempts');

            try {
                DB::transaction(function () use ($tenant, $step, $ownerName, $ownerEmail, $password): void {
                    $this->{$this->method($step)}($tenant, $ownerName, $ownerEmail, $password);
                });
                $row->update([
                    'status' => 'completed',
                    'last_error' => null,
                    'completed_at' => now(),
                ]);
            } catch (Throwable $e) {
                $row->update(['status' => 'failed', 'last_error' => $e->getMessage()]);
                $tenant->update(['provision_status' => 'failed']);
                throw $e;
            }
        }
    }

    private function method(string $step): string
    {
        return Str::camel($step);
    }

    private function done(Tenant $tenant, string $step): bool
    {
        return ProvisionStep::query()
            ->where('tenant_id', $tenant->id)
            ->where('step', $step)
            ->where('status', 'completed')
            ->exists();
    }

    private function ownerUser(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        if (StaffProfile::query()->withoutTenancy()->where('tenant_id', $tenant->id)->exists()) {
            return;
        }

        $email = strtolower(trim($ownerEmail));
        $user = User::query()->whereRaw('lower(email) = ?', [$email])->first();

        if ($user) {
            if ($user->isPlatform()) {
                throw ValidationException::withMessages([
                    'email' => 'That email belongs to a platform admin. Use the store owner’s email.',
                ]);
            }
            $live = Tenant::query()
                ->whereIn('id', StaffProfile::query()->withoutTenancy()->where('user_id', $user->id)->pluck('tenant_id'))
                ->where('provision_status', 'completed')
                ->where('status', 'active')
                ->where('id', '!=', $tenant->id)
                ->first();
            if ($live) {
                throw ValidationException::withMessages([
                    'email' => "This owner email already runs {$live->name}. Use a different email for the new store.",
                ]);
            }
            $user->fill([
                'name' => $ownerName,
                'kind' => 'staff',
                'status' => 'active',
                'must_change_password' => true,
                'phone_e164' => $tenant->phone_e164 ?: $user->phone_e164,
            ]);
            if ($password) {
                $user->password = $password;
            }
            $user->save();
        } else {
            $user = User::query()->create([
                'kind' => 'staff',
                'name' => $ownerName,
                'email' => $email,
                'phone_e164' => $tenant->phone_e164,
                'password' => $password ?? Str::password(20),
                'must_change_password' => true,
                'status' => 'active',
            ]);
        }

        StaffProfile::query()->withoutTenancy()->firstOrCreate(
            ['tenant_id' => $tenant->id, 'user_id' => $user->id],
            ['display_name' => $ownerName, 'status' => 'active'],
        );
    }

    private function defaultStore(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        $slug = $tenant->slug;
        $suffix = 1;
        $slugTaken = static fn (string $candidate): bool => (bool) app(TenantContext::class)->withoutTenantScope(
            static fn () => Store::query()->withoutTenancy()->where('public_slug', $candidate)->where('tenant_id', '!=', $tenant->id)->exists()
        );
        while ($slugTaken($slug)) {
            $slug = $tenant->slug.'-'.$suffix;
            $suffix++;
        }

        Store::query()->firstOrCreate(
            ['tenant_id' => $tenant->id, 'code' => 'MAIN'],
            [
                'name' => $tenant->name,
                'public_slug' => $slug,
                'gstin' => $tenant->gstin,
                'timezone' => $tenant->timezone,
                'status' => 'active',
                'is_default' => true,
                'settings' => ['reservation_hours' => 24, 'global_marketplace' => ['listed' => true]],
            ],
        );
    }

    private function defaultCounter(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        $store = $this->store($tenant);
        DB::table('counters')->insertOrIgnore([
            'id' => (string) Str::uuid7(),
            'store_id' => $store->id,
            'tenant_id' => $tenant->id,
            'name' => 'Counter 1',
            'code' => 'C1',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        if (! DB::table('warehouse_departments')->where('store_id', $store->id)->whereNull('deleted_at')->exists()) {
            DB::table('warehouse_departments')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'name' => 'Main Warehouse',
                'counter_name' => 'Main Dispatch',
                'code' => 'WH1',
                'sort_order' => 0,
                'is_active' => true,
                'is_default' => true,
                'accepts_pos' => true,
                'accepts_online' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function invoiceSeries(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        $store = $this->store($tenant);
        $counterId = DB::table('counters')->where('store_id', $store->id)->where('code', 'C1')->value('id');
        $fy = $this->fiscalYear();

        DB::table('invoice_series')->insertOrIgnore([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'counter_id' => $counterId,
            'fiscal_year' => $fy,
            'prefix' => $fy.'-'.$store->code.'-C1',
            'next_number' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function roles(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        foreach (['owner', 'manager', 'cashier', 'inventory', 'warehouse_manager', 'delivery'] as $name) {
            $exists = DB::table('roles')
                ->where('tenant_id', $tenant->id)
                ->where('name', $name)
                ->exists();
            if ($exists) {
                continue;
            }
            DB::table('roles')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'name' => $name,
                'guard_name' => 'web',
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function ownerAssignment(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        $profile = StaffProfile::query()->where('tenant_id', $tenant->id)->firstOrFail();
        $roleId = DB::table('roles')->where('tenant_id', $tenant->id)->where('name', 'owner')->value('id');
        $exists = DB::table('model_has_roles')
            ->where('role_id', $roleId)
            ->where('model_id', $profile->user_id)
            ->exists();
        if ($exists) {
            return;
        }
        DB::table('model_has_roles')->insert([
            'id' => (string) Str::uuid7(),
            'role_id' => $roleId,
            'model_id' => $profile->user_id,
            'model_type' => User::class,
            'tenant_id' => $tenant->id,
            'store_id' => null,
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function storefront(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        $store = $this->store($tenant);
        $exists = DB::table('storefronts')->where('store_id', $store->id)->exists();
        if ($exists) {
            return;
        }
        DB::table('storefronts')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenant->id,
            'store_id' => $store->id,
            'scope' => 'store',
            'name' => $tenant->name,
            'accent_token' => 'green',
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ]);
    }

    private function settings(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        $store = $this->store($tenant);
        $tenantSettings = is_array($tenant->settings) ? $tenant->settings : [];
        $profile = is_array($tenantSettings['profile'] ?? null) ? $tenantSettings['profile'] : [];
        if (! array_key_exists('ecommerce_enabled', $profile)) {
            $tenantSettings['profile'] = array_merge(TenantSettings::defaults(false), $profile);
            $tenant->update([
                'operating_profile' => $tenant->operating_profile ?: 'supermarket',
                'settings' => $tenantSettings,
            ]);
        }
        $settings = $store->settings ?? [];
        $settings['reservation_hours'] = $settings['reservation_hours'] ?? 24;
        $store->update(['settings' => $settings]);
        foreach (['cod'] as $provider) {
            $exists = DB::table('payment_gateways')
                ->where('store_id', $store->id)
                ->where('provider', $provider)
                ->where('mode', 'live')
                ->exists();
            if ($exists) {
                continue;
            }
            DB::table('payment_gateways')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenant->id,
                'store_id' => $store->id,
                'provider' => $provider,
                'mode' => 'live',
                'status' => 'active',
                'is_default' => true,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
    }

    private function welcomeEmail(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        try {
            $brand = app(BrandConfig::class);
            $resolved = $brand->resolve();
            $url = $brand->storefrontUrl((string) $tenant->slug, $tenant);
            Mail::raw(
                "Your store {$tenant->name} is ready. Sign in at {$url} and set a new password.",
                function ($message) use ($ownerEmail, $tenant, $resolved): void {
                    $message->to($ownerEmail)->subject("{$tenant->name} is ready on {$resolved['short_name']}");
                },
            );
        } catch (Throwable) {
            // A mail outage must not leave the new store half-created.
        }
    }

    private function markActive(Tenant $tenant, string $ownerName, string $ownerEmail, ?string $password): void
    {
        $tenant->update([
            'status' => 'active',
            'provision_status' => 'completed',
        ]);
    }

    private function store(Tenant $tenant): Store
    {
        return Store::query()->where('tenant_id', $tenant->id)->where('code', 'MAIN')->firstOrFail();
    }

    private function fiscalYear(): string
    {
        $now = now('Asia/Kolkata');
        $start = $now->month >= 4 ? $now->year : $now->year - 1;

        return substr((string) $start, -2).substr((string) ($start + 1), -2);
    }
}
