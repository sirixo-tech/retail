<?php

namespace App\Modules\Tenancy\Models;

use App\Modules\Identity\Models\StaffProfile;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Plans\Models\Subscription;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\Relations\HasOne;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class Tenant extends Model
{
    use HasUuids, SoftDeletes;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = [
        'kind', 'name', 'legal_name', 'slug', 'email', 'phone_e164', 'gstin', 'pan',
        'status', 'timezone', 'currency', 'db_target', 'provision_status', 'idempotency_key',
        'organization_id', 'access_method', 'subdomain', 'custom_domain', 'custom_domain_verified_at', 'custom_domain_verification_token',
        'brand_config', 'settings', 'billing_mode', 'order_prefix', 'operating_profile',
    ];

    protected $casts = [
        'settings' => 'array',
        'brand_config' => 'array',
        'custom_domain_verified_at' => 'datetime',
    ];

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    public function uniqueIds(): array
    {
        return ['id'];
    }

    public function organization(): BelongsTo
    {
        return $this->belongsTo(self::class, 'organization_id');
    }

    public function memberTenants(): HasMany
    {
        return $this->hasMany(self::class, 'organization_id');
    }

    public function staffProfiles(): HasMany
    {
        return $this->hasMany(StaffProfile::class, 'tenant_id');
    }

    public function stores(): HasMany
    {
        return $this->hasMany(Store::class);
    }

    public function subscription(): HasOne
    {
        return $this->hasOne(Subscription::class);
    }

    public function provisionSteps(): HasMany
    {
        return $this->hasMany(ProvisionStep::class);
    }

    /**
     * Run a callback under this tenant's context.
     */
    public static function acting(string $tenantId, callable $callback): mixed
    {
        return app(TenantContext::class)->actingAsTenant($tenantId, $callback);
    }

    /**
     * Iterate safely through all active tenants.
     */
    public static function eachTenant(callable $callback): void
    {
        app(TenantContext::class)->eachTenant($callback);
    }

    public function setTimezoneAttribute($value): void
    {
        $raw = is_string($value) ? $value : '';
        $this->attributes['timezone'] = $raw === ''
            ? $value
            : (OrderNumberGenerator::sanitizeTimezone($raw) ?? 'Asia/Kolkata');
    }

    public function getTimezoneAttribute($value): ?string
    {
        if (! is_string($value) || trim($value) === '') {
            return $value;
        }

        return OrderNumberGenerator::sanitizeTimezone($value) ?? 'Asia/Kolkata';
    }
}
