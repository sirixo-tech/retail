<?php

namespace App\Modules\Orders\Services;

use App\Modules\Tenancy\Models\Store;
use Illuminate\Support\Carbon;

class DeliveryPromiseService
{
    /**
     * Normalized delivery promise configuration for a store.
     *
     * @return array{
     *   mode: 'minutes'|'days',
     *   min_minutes: int,
     *   max_minutes: int,
     *   min_days: int,
     *   max_days: int,
     *   cutoff_hour: int,
     *   exclude_weekends: bool,
     *   badge_label: string,
     *   summary_label: string
     * }
     */
    public function configForStore(Store $store): array
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $raw = is_array($settings['delivery_promise'] ?? null) ? $settings['delivery_promise'] : [];

        $mode = ($raw['mode'] ?? 'minutes') === 'days' ? 'days' : 'minutes';
        $minMinutes = max(5, min(720, (int) ($raw['min_minutes'] ?? 20)));
        $maxMinutes = max($minMinutes, min(720, (int) ($raw['max_minutes'] ?? 35)));
        $minDays = max(1, min(60, (int) ($raw['min_days'] ?? 2)));
        $maxDays = max($minDays, min(60, (int) ($raw['max_days'] ?? 4)));
        $cutoffHour = max(0, min(23, (int) ($raw['cutoff_hour'] ?? 18)));
        $excludeWeekends = (bool) ($raw['exclude_weekends'] ?? false);
        $badgeLabel = trim((string) ($raw['badge_label'] ?? ($mode === 'minutes' ? 'Express Delivery' : 'Standard Delivery')));
        if ($badgeLabel === '') {
            $badgeLabel = $mode === 'minutes' ? 'Express Delivery' : 'Standard Delivery';
        }

        $summaryLabel = $mode === 'minutes'
            ? ($minMinutes === $maxMinutes ? "{$minMinutes} mins" : "{$minMinutes}–{$maxMinutes} mins")
            : ($minDays === $maxDays
                ? ($minDays === 1 ? '1 day' : "{$minDays} days")
                : "{$minDays}–{$maxDays} days");

        return [
            'mode' => $mode,
            'min_minutes' => $minMinutes,
            'max_minutes' => $maxMinutes,
            'min_days' => $minDays,
            'max_days' => $maxDays,
            'cutoff_hour' => $cutoffHour,
            'exclude_weekends' => $excludeWeekends,
            'badge_label' => $badgeLabel,
            'summary_label' => $summaryLabel,
        ];
    }

    /**
     * Compute estimated delivery date(s) & human-readable label for a newly placed order.
     *
     * @return array{
     *   delivery_promise_mode: string,
     *   estimated_delivery_start_date: string,
     *   estimated_delivery_date: string,
     *   estimated_delivery_label: string
     * }
     */
    public function computeForOrder(Store $store, ?string $slotDate = null, ?string $slotLabel = null): array
    {
        $tz = $this->cleanTimezone((string) ($store->timezone ?: 'Asia/Kolkata'));
        $now = Carbon::now($tz);

        if ($slotDate && preg_match('/^\d{4}-\d{2}-\d{2}$/', $slotDate)) {
            $d = Carbon::createFromFormat('Y-m-d', $slotDate, $tz);
            $pretty = $d->format('D, M j');

            return [
                'delivery_promise_mode' => 'slot',
                'estimated_delivery_start_date' => $slotDate,
                'estimated_delivery_date' => $slotDate,
                'estimated_delivery_label' => $slotLabel ? "{$pretty} · {$slotLabel}" : "Scheduled for {$pretty}",
            ];
        }

        $cfg = $this->configForStore($store);

        if ($cfg['mode'] === 'days') {
            $base = $now->copy()->startOfDay();
            if ($now->hour >= $cfg['cutoff_hour']) {
                $base->addDay();
            }
            $start = $this->addDeliveryDays($base->copy(), $cfg['min_days'], $cfg['exclude_weekends']);
            $end = $this->addDeliveryDays($base->copy(), $cfg['max_days'], $cfg['exclude_weekends']);

            $label = $start->isSameDay($end)
                ? 'Est. delivery by '.$end->format('D, M j')
                : 'Est. delivery '.$start->format('M j').' – '.$end->format('M j');

            return [
                'delivery_promise_mode' => 'days',
                'estimated_delivery_start_date' => $start->toDateString(),
                'estimated_delivery_date' => $end->toDateString(),
                'estimated_delivery_label' => $label,
            ];
        }

        $etaDate = $now->copy()->addMinutes($cfg['max_minutes'])->toDateString();
        $label = $cfg['min_minutes'] === $cfg['max_minutes']
            ? "Delivery in {$cfg['min_minutes']} mins"
            : "Delivery in {$cfg['min_minutes']}–{$cfg['max_minutes']} mins";

        return [
            'delivery_promise_mode' => 'minutes',
            'estimated_delivery_start_date' => $etaDate,
            'estimated_delivery_date' => $etaDate,
            'estimated_delivery_label' => $label,
        ];
    }

    public function formatUpdatedDateLabel(string $isoDate, string $timezone = 'Asia/Kolkata'): string
    {
        $tz = $this->cleanTimezone($timezone);
        $d = Carbon::createFromFormat('Y-m-d', $isoDate, $tz);

        return 'Est. delivery by '.$d->format('D, M j, Y');
    }

    private function addDeliveryDays(Carbon $start, int $days, bool $excludeWeekends): Carbon
    {
        $cursor = $start->copy();
        $remaining = max(0, $days);
        while ($remaining > 0) {
            $cursor->addDay();
            if ($excludeWeekends && ($cursor->isSaturday() || $cursor->isSunday())) {
                continue;
            }
            $remaining--;
        }

        return $cursor;
    }

    private function cleanTimezone(string $tz): string
    {
        $candidate = trim(explode(' ', trim($tz))[0] ?: 'Asia/Kolkata');
        try {
            new \DateTimeZone($candidate);

            return $candidate;
        } catch (\Throwable) {
            return 'Asia/Kolkata';
        }
    }
}
