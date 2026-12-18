<?php

namespace App\Modules\Inventory\Models;

use App\Support\Tenancy\BelongsToTenant;
use Carbon\Carbon;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class TimeSlot extends Model
{
    use BelongsToTenant;

    protected $table = 'time_slots';

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = [
        'id',
        'tenant_id',
        'store_id',
        'name',
        'start_time',
        'end_time',
        'days_of_week',
        'channels',
        'category_ids',
        'sort_order',
        'is_active',
    ];

    protected $casts = [
        'days_of_week' => 'array',
        'channels' => 'array',
        'category_ids' => 'array',
        'is_active' => 'boolean',
        'sort_order' => 'integer',
    ];

    protected static function booted(): void
    {
        static::creating(function (Model $model) {
            if (empty($model->id)) {
                $model->id = (string) Str::uuid();
            }
        });
    }

    public static function normalizeChannel(?string $channel): string
    {
        $c = strtolower(trim((string) $channel));
        if ($c === 'storefront' || $c === 'web') {
            return 'online';
        }

        return $c !== '' ? $c : 'pos';
    }

    /**
     * Check if this time slot is currently active and within operating window for the given channel.
     */
    public function isAvailableNow(?string $channel = null, ?Carbon $now = null): bool
    {
        if (! $this->is_active) {
            return false;
        }

        $rawChannels = $this->channels ?? ['pos', 'kiosk', 'online'];
        $normalizedChannels = array_map(fn ($c) => self::normalizeChannel((string) $c), (array) $rawChannels);
        if ($channel && ! in_array(self::normalizeChannel($channel), $normalizedChannels, true)) {
            return false;
        }

        $now = $now ?: Carbon::now('Asia/Kolkata');
        $days = $this->days_of_week;
        $dayMap = [
            0 => 'Su', 1 => 'Mo', 2 => 'Tu', 3 => 'We', 4 => 'Th', 5 => 'Fr', 6 => 'Sa',
        ];
        $currentDayIndex = (int) $now->dayOfWeek;
        $currentDayCode = $dayMap[$currentDayIndex] ?? 'Su';
        $previousDayCode = $dayMap[($currentDayIndex + 6) % 7] ?? 'Su';

        $normalizedDays = null;
        if (is_array($days) && count($days) > 0) {
            $normalizedDays = array_map(function ($d) use ($dayMap) {
                if (is_int($d) || (is_string($d) && ctype_digit($d))) {
                    return $dayMap[(int) $d] ?? (string) $d;
                }

                return ucfirst(strtolower(substr(trim((string) $d), 0, 2)));
            }, $days);
        }

        $currentHhMm = $now->format('H:i');
        $start = $this->start_time ? str_pad($this->start_time, 5, '0', STR_PAD_LEFT) : '00:00';
        $end = $this->end_time ? str_pad($this->end_time, 5, '0', STR_PAD_LEFT) : '23:59';

        if ($start <= $end) {
            if ($normalizedDays !== null && ! in_array($currentDayCode, $normalizedDays, true)) {
                return false;
            }

            return $currentHhMm >= $start && $currentHhMm <= $end;
        }

        // Overnight window (e.g. 22:00 to 02:00):
        // - Pre-midnight (>= start): belongs to today's weekday.
        // - Post-midnight (<= end): belongs to yesterday's weekday.
        if ($currentHhMm >= $start) {
            return $normalizedDays === null || in_array($currentDayCode, $normalizedDays, true);
        }

        if ($currentHhMm <= $end) {
            return $normalizedDays === null || in_array($previousDayCode, $normalizedDays, true);
        }

        return false;
    }

    /**
     * Compute currently blocked category IDs for a store + channel using union-overlap semantics:
     * a category is allowed if ANY active time slot covering it is currently open.
     *
     * @return array{blocked_category_ids: array<int, string>, active_slot_names: array<int, string>}
     */
    public static function evaluateRestrictions(string $tenantId, ?string $storeId, string $channel, ?Carbon $now = null): array
    {
        $rawTz = (string) (DB::table('tenants')->where('id', $tenantId)->value('timezone') ?: 'Asia/Kolkata');
        $candidateTz = trim(explode(' ', trim($rawTz))[0] ?: 'Asia/Kolkata');
        try {
            new \DateTimeZone($candidateTz);
            $tz = $candidateTz;
        } catch (\Throwable) {
            $tz = 'Asia/Kolkata';
        }
        $now = $now ? $now->copy()->setTimezone($tz) : Carbon::now($tz);
        $normChannel = self::normalizeChannel($channel);

        $slots = self::withoutTenancy()
            ->where('tenant_id', $tenantId)
            ->where('is_active', true)
            ->where(function ($q) use ($storeId) {
                $q->whereNull('store_id');
                if ($storeId) {
                    $q->orWhere('store_id', $storeId);
                }
            })
            ->orderBy('sort_order')
            ->get();

        $allowedCategories = [];
        $restrictedCategories = [];
        $activeSlotNames = [];

        foreach ($slots as $slot) {
            $slotChannels = array_map(fn ($c) => self::normalizeChannel((string) $c), (array) ($slot->channels ?? ['pos', 'kiosk', 'online']));
            if (! in_array($normChannel, $slotChannels, true)) {
                continue;
            }
            $catIds = array_values(array_filter((array) ($slot->category_ids ?? [])));
            if ($slot->isAvailableNow($normChannel, $now)) {
                $activeSlotNames[] = $slot->name;
                foreach ($catIds as $cid) {
                    $allowedCategories[(string) $cid] = true;
                }
            } else {
                foreach ($catIds as $cid) {
                    $restrictedCategories[(string) $cid] = true;
                }
            }
        }

        $blocked = [];
        foreach (array_keys($restrictedCategories) as $cid) {
            if (! isset($allowedCategories[$cid])) {
                $blocked[] = $cid;
            }
        }

        return [
            'blocked_category_ids' => $blocked,
            'active_slot_names' => array_values(array_unique($activeSlotNames)),
        ];
    }
}
