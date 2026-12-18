<?php

namespace App\Modules\Orders\Support;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class OrderNumberGenerator
{
    /**
     * Next order number for this store's local day: {PREFIX}-YYYYMMDD-NNNNN (default ORD-YYYYMMDD-NNNNN).
     * The sequence is shared by every channel in the tenant so numbers never collide.
     */
    public function next(Store $store, string $kind = 'default'): string
    {
        $date = now($this->timezone($store))->format('Ymd');
        $prefix = $this->resolvePrefix($store, $kind);

        $row = DB::table('daily_order_numbers')
            ->where('tenant_id', $store->tenant_id)
            ->where('business_date', $date)
            ->lockForUpdate()
            ->first();

        if (! $row) {
            DB::table('daily_order_numbers')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'business_date' => $date,
                'last_number' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $row = DB::table('daily_order_numbers')
                ->where('tenant_id', $store->tenant_id)
                ->where('business_date', $date)
                ->lockForUpdate()
                ->first();
        }

        if (! $row) {
            throw new RuntimeException('The order number could not be reserved.');
        }

        $next = (int) $row->last_number + 1;
        if ($next > 99999) {
            throw new RuntimeException('Today\'s order numbers are full. Try again after midnight.');
        }

        DB::table('daily_order_numbers')->where('id', $row->id)->update([
            'last_number' => $next,
            'updated_at' => now(),
        ]);

        return sprintf('%s-%s-%05d', $prefix, $date, $next);
    }

    /**
     * Allocate the next concurrency-safe daily customer token number (1, 2, 3...)
     * scoped to the individual store and local business date (resetting daily at midnight).
     */
    public function nextToken(Store $store): int
    {
        $date = now($this->timezone($store))->format('Ymd');

        if (! Schema::hasTable('daily_token_numbers')) {
            return 1;
        }

        $row = DB::table('daily_token_numbers')
            ->where('store_id', $store->id)
            ->where('business_date', $date)
            ->lockForUpdate()
            ->first();

        if (! $row) {
            DB::table('daily_token_numbers')->insertOrIgnore([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $store->tenant_id,
                'store_id' => $store->id,
                'business_date' => $date,
                'last_token' => 0,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
            $row = DB::table('daily_token_numbers')
                ->where('store_id', $store->id)
                ->where('business_date', $date)
                ->lockForUpdate()
                ->first();
        }

        if (! $row) {
            throw new RuntimeException('The daily token number could not be reserved.');
        }

        $next = (int) $row->last_token + 1;

        DB::table('daily_token_numbers')->where('id', $row->id)->update([
            'last_token' => $next,
            'updated_at' => now(),
        ]);

        return $next;
    }

    /**
     * Allocate both the next order number and daily token number in one call.
     *
     * @return array{number: string, token_number: int, token_display: string}
     */
    public function nextWithToken(Store $store): array
    {
        $number = $this->next($store);
        $token = $this->nextToken($store);

        return [
            'number' => $number,
            'token_number' => $token,
            'token_display' => self::formatToken($token),
        ];
    }

    public static function formatToken(?int $token, ?string $fallbackNumber = null): string
    {
        if ($token !== null && $token > 0) {
            return (string) $token;
        }
        if ($fallbackNumber) {
            if (preg_match('/-(\d{1,5})$/', $fallbackNumber, $m)) {
                $val = (int) $m[1];
                if ($val > 0) {
                    return (string) $val;
                }
            }
        }

        return '';
    }

    public function resolvePrefix(Store $store, string $kind = 'default'): string
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $tenantSettings = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];

        $candidates = [];
        if ($kind === 'pos' && ! empty($tenantSettings['posBillPrefix'])) {
            $candidates[] = (string) $tenantSettings['posBillPrefix'];
        } elseif ($kind === 'online' && ! empty($tenantSettings['onlineOrderPrefix'])) {
            $candidates[] = (string) $tenantSettings['onlineOrderPrefix'];
        } elseif ($kind === 'invoice' && ! empty($tenantSettings['invoicePrefix'])) {
            $candidates[] = (string) $tenantSettings['invoicePrefix'];
        }

        $candidates[] = (string) ($store->order_prefix ?? '');
        $candidates[] = (string) ($tenantSettings['orderPrefix'] ?? '');
        $candidates[] = (string) ($tenantSettings['onlineOrderPrefix'] ?? '');

        if (Schema::hasColumn('tenants', 'order_prefix')) {
            $tenantPrefix = (string) (DB::table('tenants')->where('id', $store->tenant_id)->value('order_prefix') ?? '');
            if ($tenantPrefix !== '') {
                $candidates[] = $tenantPrefix;
            }
        }

        $tenantJsonRaw = DB::table('tenants')->where('id', $store->tenant_id)->value('settings');
        if (is_string($tenantJsonRaw) && $tenantJsonRaw !== '') {
            $decoded = json_decode($tenantJsonRaw, true);
            if (is_array($decoded) && ! empty($decoded['order_prefix'])) {
                $candidates[] = (string) $decoded['order_prefix'];
            }
        }

        foreach ($candidates as $raw) {
            $cleaned = preg_replace('/[^A-Z0-9]/', '', strtoupper(trim($raw))) ?? '';
            if ($cleaned !== '') {
                return substr($cleaned, 0, 10);
            }
        }

        return 'ORD';
    }

    public function timezone(Store $store): string
    {
        return self::resolveStoreTimezone($store);
    }

    /**
     * Sanitize timezone strings including UI display labels like "Asia/Kolkata (IST +05:30)"
     * by extracting the leading IANA identifier before validating with DateTimeZone.
     */
    public static function sanitizeTimezone(string $raw): ?string
    {
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return null;
        }

        $iana = rtrim(explode(' ', $trimmed)[0], ',;()');
        if ($iana === '') {
            return null;
        }

        try {
            new \DateTimeZone($iana);

            return $iana;
        } catch (\Throwable) {
            return null;
        }
    }

    public static function resolveStoreTimezone(object $store): string
    {
        $rawSettings = $store->settings ?? null;
        if (is_string($rawSettings)) {
            $settings = json_decode($rawSettings, true) ?: [];
        } elseif (is_array($rawSettings)) {
            $settings = $rawSettings;
        } else {
            $settings = [];
        }

        $tenantCfg = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
        $tenantId = (string) ($store->tenant_id ?? '');
        $tenantTz = $tenantId !== ''
            ? (string) (DB::table('tenants')->where('id', $tenantId)->value('timezone') ?? '')
            : '';

        $candidates = [
            (string) ($tenantCfg['timezone'] ?? ''),
            (string) ($store->timezone ?? ''),
            $tenantTz,
            'Asia/Kolkata',
        ];

        foreach ($candidates as $zone) {
            $valid = self::sanitizeTimezone($zone);
            if ($valid !== null) {
                return $valid;
            }
        }

        return 'Asia/Kolkata';
    }

    public static function formatStoreTimestamp(object $store, mixed $rawTimestamp = null, string $format = 'd M Y, h:i A'): string
    {
        $tz = self::resolveStoreTimezone($store);

        if ($rawTimestamp === null || $rawTimestamp === '') {
            return now($tz)->format($format);
        }

        try {
            if ($rawTimestamp instanceof \DateTimeInterface) {
                return Carbon::instance($rawTimestamp)->setTimezone($tz)->format($format);
            }

            $raw = trim((string) $rawTimestamp);
            if ($raw === '') {
                return now($tz)->format($format);
            }

            return Carbon::parse($raw, 'UTC')->setTimezone($tz)->format($format);
        } catch (\Throwable) {
            return now($tz)->format($format);
        }
    }
}
