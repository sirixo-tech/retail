<?php

namespace App\Modules\Tenancy\Models;

use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Support\Tenancy\BelongsToTenant;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class Store extends Model
{
    use BelongsToTenant, HasUuids, SoftDeletes;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $fillable = [
        'tenant_id', 'name', 'code', 'public_slug', 'gstin', 'pan_number', 'cin_number',
        'fssai_number', 'drug_license_number', 'address_line', 'city',
        'state_code', 'pincode', 'lat', 'lng', 'service_radius_km', 'serviceable_pincodes',
        'max_concurrent_orders', 'online_routing_priority', 'timezone', 'gst_pricing_mode', 'round_to_rupee',
        'is_composition_dealer', 'default_gst_bps', 'reverse_charge_default',
        'eway_bill_threshold_paise', 'enable_einvoice', 'tcs_threshold_paise', 'tcs_rate_bps',
        'status', 'is_default', 'settings', 'order_prefix', 'location_role', 'warehouse_type', 'service_area_notes',
        'legal_entity_id', 'accepts_online_orders', 'auto_approve_transfers',
        'staff_qr_token', 'staff_qr_rotated_at', 'staff_qr_enabled',
    ];

    protected function casts(): array
    {
        return [
            'lat' => 'float',
            'lng' => 'float',
            'service_radius_km' => 'float',
            'serviceable_pincodes' => 'array',
            'max_concurrent_orders' => 'integer',
            'online_routing_priority' => 'integer',
            'round_to_rupee' => 'boolean',
            'is_composition_dealer' => 'boolean',
            'default_gst_bps' => 'integer',
            'reverse_charge_default' => 'boolean',
            'eway_bill_threshold_paise' => 'integer',
            'enable_einvoice' => 'boolean',
            'tcs_threshold_paise' => 'integer',
            'tcs_rate_bps' => 'integer',
            'is_default' => 'boolean',
            'accepts_online_orders' => 'boolean',
            'auto_approve_transfers' => 'boolean',
            'staff_qr_enabled' => 'boolean',
            'staff_qr_rotated_at' => 'datetime',
            'settings' => 'array',
        ];
    }

    protected static function booted(): void
    {
        static::creating(function (self $store): void {
            if (empty($store->staff_qr_token)) {
                $store->staff_qr_token = Str::random(32);
            }
            if ($store->staff_qr_enabled === null) {
                $store->staff_qr_enabled = true;
            }
        });

        static::saved(function (self $store): void {
            self::forgetPublicCache($store);
        });

        static::deleted(function (self $store): void {
            self::forgetPublicCache($store);
        });

        static::restored(function (self $store): void {
            self::forgetPublicCache($store);
        });
    }

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }

    public function uniqueIds(): array
    {
        return ['id'];
    }

    public static function forgetPublicCache(?self $store = null, ?string $slug = null): void
    {
        $slugs = [];
        if ($slug !== null && trim($slug) !== '') {
            $slugs[] = trim($slug);
        }
        if ($store !== null) {
            foreach ([$store->public_slug, $store->getOriginal('public_slug')] as $raw) {
                if (is_string($raw) && trim($raw) !== '') {
                    $slugs[] = trim($raw);
                }
            }
            $currentSettings = is_array($store->settings) ? $store->settings : [];
            $origRaw = $store->getOriginal('settings');
            $origSettings = is_array($origRaw)
                ? $origRaw
                : (is_string($origRaw) ? (json_decode($origRaw, true) ?: []) : []);

            foreach ([$currentSettings, $origSettings] as $cfg) {
                $custom = trim((string) ($cfg['online_store']['basics']['storeUrlPath'] ?? ''));
                if ($custom !== '') {
                    $slugs[] = $custom;
                }
            }
        }

        foreach (array_unique(array_map('mb_strtolower', $slugs)) as $lower) {
            try {
                Cache::forget('store:public_slug:'.$lower);
            } catch (\Throwable) {
                // Never fail writes if cache backend is temporarily unavailable
            }
        }
    }

    public static function resolvePublic(string $slug): ?self
    {
        $clean = trim($slug);
        if ($clean === '') {
            return null;
        }
        $lower = mb_strtolower($clean);
        $cacheKey = 'store:public_slug:'.$lower;

        $matched = app(TenantContext::class)->withoutTenantScope(function () use ($clean, $lower, $cacheKey): ?self {
            // Fast path: 60s read-through cache maps public slug -> store ID, hydrated by PK
            // so store settings stay fresh even on direct DB updates.
            try {
                $cachedId = Cache::get($cacheKey);
            } catch (\Throwable) {
                $cachedId = null;
            }

            if (is_string($cachedId) && $cachedId !== '') {
                $cached = self::query()->where('status', 'active')->find($cachedId);
                if ($cached && self::matchesPublicSlug($cached, $lower)) {
                    return $cached;
                }
                try {
                    Cache::forget($cacheKey);
                } catch (\Throwable) {
                }
            }

            // 1. Indexed lookup on public_slug (exact + case-insensitive) — zero full-table scan (DB-34)
            $direct = self::query()
                ->where('status', 'active')
                ->where(function ($q) use ($clean, $lower): void {
                    $q->where('public_slug', $clean)
                        ->orWhereRaw('LOWER(public_slug) = ?', [$lower]);
                })
                ->first();

            if ($direct && self::matchesPublicSlug($direct, $lower)) {
                try {
                    Cache::put($cacheKey, (string) $direct->id, 60);
                } catch (\Throwable) {
                }

                return $direct;
            }

            // 2. Targeted SQL JSON lookup for custom storeUrlPath (LIMIT 1 — never loads all stores into PHP)
            $driver = DB::getDriverName();
            $customCandidate = null;
            if ($driver === 'pgsql') {
                $customCandidate = self::query()
                    ->where('status', 'active')
                    ->whereRaw("LOWER(COALESCE(settings->'online_store'->'basics'->>'storeUrlPath', '')) = ?", [$lower])
                    ->first();
            } elseif ($driver === 'sqlite') {
                $customCandidate = self::query()
                    ->where('status', 'active')
                    ->whereRaw("LOWER(COALESCE(json_extract(settings, '$.online_store.basics.storeUrlPath'), '')) = ?", [$lower])
                    ->first();
            } else {
                $customCandidate = self::query()
                    ->where('status', 'active')
                    ->whereRaw("LOWER(COALESCE(JSON_UNQUOTE(JSON_EXTRACT(settings, '$.online_store.basics.storeUrlPath')), '')) = ?", [$lower])
                    ->first();
            }

            if ($customCandidate && self::matchesPublicSlug($customCandidate, $lower)) {
                try {
                    Cache::put($cacheKey, (string) $customCandidate->id, 60);
                } catch (\Throwable) {
                }

                return $customCandidate;
            }

            return null;
        });

        if ($matched) {
            app(TenantContext::class)->setTenantId((string) $matched->tenant_id);
        }

        return $matched;
    }

    private static function matchesPublicSlug(self $candidate, string $lower): bool
    {
        $customPath = trim((string) ($candidate->settings['online_store']['basics']['storeUrlPath'] ?? ''));
        $assigned = $customPath !== '' ? $customPath : (string) $candidate->public_slug;

        return $assigned !== '' && mb_strtolower($assigned) === $lower;
    }

    /**
     * Always persist a valid IANA timezone (UI labels like "Asia/Kolkata (IST +05:30)" crash Carbon).
     */
    public function setTimezoneAttribute($value): void
    {
        $raw = is_string($value) ? $value : '';
        $this->attributes['timezone'] = $raw === ''
            ? $value
            : (OrderNumberGenerator::sanitizeTimezone($raw) ?? 'Asia/Kolkata');
    }

    /**
     * Always read back a valid IANA timezone, even for legacy rows.
     */
    public function getTimezoneAttribute($value): ?string
    {
        if (! is_string($value) || trim($value) === '') {
            return $value;
        }

        return OrderNumberGenerator::sanitizeTimezone($value) ?? 'Asia/Kolkata';
    }
}
