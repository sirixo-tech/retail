<?php

declare(strict_types=1);

namespace App\Modules\Tenancy\Services;

use App\Modules\Tenancy\Models\Store;
use Carbon\CarbonImmutable;
use Carbon\CarbonInterface;
use Illuminate\Validation\ValidationException;

class StoreAvailabilityService
{
    public const DEFAULT_OUTSIDE_HOURS_MESSAGE = 'Store is closed for now — browse the catalog and check back when we reopen.';

    public const DEFAULT_MANUALLY_CLOSED_MESSAGE = 'We are temporarily closed for online and kiosk orders. Please check back shortly.';

    private const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];

    private const DAY_LABELS = [
        'mon' => 'Mon',
        'tue' => 'Tue',
        'wed' => 'Wed',
        'thu' => 'Thu',
        'fri' => 'Fri',
        'sat' => 'Sat',
        'sun' => 'Sun',
    ];

    /**
     * @return array<string, array{enabled: bool, shifts: list<array{open: string, close: string}>}>
     */
    public static function defaultWeeklySchedule(): array
    {
        $schedule = [];
        foreach (self::DAY_ORDER as $day) {
            $schedule[$day] = [
                'enabled' => true,
                'shifts' => [['open' => '09:00', 'close' => '21:00']],
            ];
        }

        return $schedule;
    }

    /**
     * @return array<string, mixed>
     */
    public function evaluate(Store $store, ?CarbonInterface $at = null): array
    {
        $settings = is_array($store->settings) ? $store->settings : [];
        $rich = is_array($settings['hours_availability'] ?? null) ? $settings['hours_availability'] : null;
        $legacy = is_array($settings['hours'] ?? null) ? $settings['hours'] : null;

        $timezone = $this->resolveTimezone(
            $rich['timezone'] ?? ($store->timezone ?: 'Asia/Kolkata'),
            $store->timezone ?: 'Asia/Kolkata',
        );

        $weeklySchedule = $this->normalizeSchedule($rich['weekly_schedule'] ?? null);
        $outsideMessage = $this->nullableMessage($rich['outside_hours_message'] ?? null);
        $manualMessage = $this->nullableMessage($rich['manually_closed_message'] ?? null);
        $allowScheduledWhenClosed = is_array($rich) && array_key_exists('allow_scheduled_orders_when_closed', $rich)
            ? (bool) $rich['allow_scheduled_orders_when_closed']
            : false;

        // Legacy fallback: stores using simple { open, close } or warehouse { open_time, close_time } without rich hours_availability config
        if ($rich === null) {
            $wh = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : null;
            $open = is_string($legacy['open'] ?? null) && $this->isValidTime(trim($legacy['open']))
                ? trim($legacy['open'])
                : (is_string($wh['open_time'] ?? null) && $this->isValidTime(trim($wh['open_time'])) ? trim($wh['open_time']) : null);
            $close = is_string($legacy['close'] ?? null) && $this->isValidTime(trim($legacy['close']))
                ? trim($legacy['close'])
                : (is_string($wh['close_time'] ?? null) && $this->isValidTime(trim($wh['close_time'])) ? trim($wh['close_time']) : null);
            $openNow = true;
            $statusReason = 'open';
            $closedMessage = null;
            $nextOpenAt = null;
            $nextOpenLabel = null;

            $displayOpen = $open
                ?? (is_string($settings['opening_time'] ?? null) && $this->isValidTime(trim($settings['opening_time'])) ? trim($settings['opening_time']) : null);
            $displayClose = $close
                ?? (is_string($settings['closing_time'] ?? null) && $this->isValidTime(trim($settings['closing_time'])) ? trim($settings['closing_time']) : null);
            $hoursLabel = $this->formatHoursRange($displayOpen, $displayClose);

            if ($open !== null && $close !== null) {
                $nowLocal = $this->nowIn($timezone, $at);
                $clock = $nowLocal->format('H:i');
                if ($open === $close) {
                    $openNow = true;
                } elseif ($open < $close) {
                    $openNow = $clock >= $open && $clock < $close;
                } else {
                    // Overnight span (e.g. 20:00..04:00)
                    $openNow = $clock >= $open || $clock < $close;
                }
                if (! $openNow) {
                    $statusReason = 'outside_hours';
                    $closedMessage = self::DEFAULT_OUTSIDE_HOURS_MESSAGE;
                    [$h, $m] = array_map('intval', explode(':', $open));
                    $candidate = $nowLocal->setTime($h, $m, 0);
                    if ($candidate->lessThanOrEqualTo($nowLocal)) {
                        $candidate = $candidate->addDay();
                    }
                    $nextOpenAt = $candidate->toIso8601String();
                    $dayPrefix = $candidate->isSameDay($nowLocal) ? 'today' : 'tomorrow';
                    $nextOpenLabel = 'Opens '.$dayPrefix.' at '.$candidate->format('g:i A');
                }
            }

            return [
                'open' => $open,
                'close' => $close,
                'open_now' => $openNow,
                'is_open' => true,
                'enforce_weekly_schedule' => false,
                'allow_scheduled_orders_when_closed' => false,
                'timezone' => $timezone,
                'weekly_schedule' => $weeklySchedule,
                'outside_hours_message' => $outsideMessage,
                'manually_closed_message' => $manualMessage,
                'status_reason' => $statusReason,
                'closed_message' => $closedMessage,
                'hours_label' => $hoursLabel,
                'next_open_at' => $nextOpenAt,
                'next_open_label' => $nextOpenLabel,
            ];
        }

        $isOpen = array_key_exists('is_open', $rich) ? (bool) $rich['is_open'] : true;
        $enforceWeekly = array_key_exists('enforce_weekly_schedule', $rich) ? (bool) $rich['enforce_weekly_schedule'] : false;

        $nowLocal = $this->nowIn($timezone, $at);
        $todayKey = $this->dayKeyFor($nowLocal);
        $todayConfig = $weeklySchedule[$todayKey];
        $todayShifts = $todayConfig['shifts'] ?? [];
        $legacyOpen = is_string($legacy['open'] ?? null) ? $legacy['open'] : ($todayShifts[0]['open'] ?? null);
        $legacyClose = is_string($legacy['close'] ?? null) ? $legacy['close'] : ($todayShifts[0]['close'] ?? null);
        $hoursLabel = $this->formatShiftsLabel(
            $todayConfig['enabled'] ? $todayShifts : [],
            $legacyOpen,
            $legacyClose,
        );

        if (! $isOpen) {
            return [
                'open' => $legacyOpen,
                'close' => $legacyClose,
                'open_now' => false,
                'is_open' => false,
                'enforce_weekly_schedule' => $enforceWeekly,
                'allow_scheduled_orders_when_closed' => $allowScheduledWhenClosed,
                'timezone' => $timezone,
                'weekly_schedule' => $weeklySchedule,
                'outside_hours_message' => $outsideMessage,
                'manually_closed_message' => $manualMessage,
                'status_reason' => 'manually_closed',
                'closed_message' => $manualMessage ?: self::DEFAULT_MANUALLY_CLOSED_MESSAGE,
                'hours_label' => $hoursLabel,
                'next_open_at' => null,
                'next_open_label' => null,
            ];
        }

        if (! $enforceWeekly) {
            return [
                'open' => $legacyOpen,
                'close' => $legacyClose,
                'open_now' => true,
                'is_open' => true,
                'enforce_weekly_schedule' => false,
                'allow_scheduled_orders_when_closed' => $allowScheduledWhenClosed,
                'timezone' => $timezone,
                'weekly_schedule' => $weeklySchedule,
                'outside_hours_message' => $outsideMessage,
                'manually_closed_message' => $manualMessage,
                'status_reason' => 'open',
                'closed_message' => null,
                'hours_label' => $hoursLabel,
                'next_open_at' => null,
                'next_open_label' => null,
            ];
        }

        $clock = $nowLocal->format('H:i');
        if ($todayConfig['enabled']) {
            foreach ($todayConfig['shifts'] as $shift) {
                if ($clock >= $shift['open'] && $clock < $shift['close']) {
                    return [
                        'open' => $shift['open'],
                        'close' => $shift['close'],
                        'open_now' => true,
                        'is_open' => true,
                        'enforce_weekly_schedule' => true,
                        'allow_scheduled_orders_when_closed' => $allowScheduledWhenClosed,
                        'timezone' => $timezone,
                        'weekly_schedule' => $weeklySchedule,
                        'outside_hours_message' => $outsideMessage,
                        'manually_closed_message' => $manualMessage,
                        'status_reason' => 'open',
                        'closed_message' => null,
                        'hours_label' => $this->formatHoursRange($shift['open'], $shift['close']) ?? $hoursLabel,
                        'next_open_at' => null,
                        'next_open_label' => null,
                    ];
                }
            }
        }

        [$nextOpenAt, $nextOpenLabel] = $this->findNextOpening($nowLocal, $weeklySchedule);

        return [
            'open' => $legacyOpen,
            'close' => $legacyClose,
            'open_now' => false,
            'is_open' => true,
            'enforce_weekly_schedule' => true,
            'allow_scheduled_orders_when_closed' => $allowScheduledWhenClosed,
            'timezone' => $timezone,
            'weekly_schedule' => $weeklySchedule,
            'outside_hours_message' => $outsideMessage,
            'manually_closed_message' => $manualMessage,
            'status_reason' => 'outside_hours',
            'closed_message' => $outsideMessage ?: self::DEFAULT_OUTSIDE_HOURS_MESSAGE,
            'hours_label' => $hoursLabel,
            'next_open_at' => $nextOpenAt,
            'next_open_label' => $nextOpenLabel,
        ];
    }

    /**
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    public function update(Store $store, array $data): array
    {
        $settings = is_array($store->settings) ? $store->settings : [];

        // Legacy simple { open, close } payload support
        $isLegacyOnly = array_key_exists('open', $data)
            && array_key_exists('close', $data)
            && ! array_key_exists('is_open', $data)
            && ! array_key_exists('enforce_weekly_schedule', $data)
            && ! array_key_exists('allow_scheduled_orders_when_closed', $data)
            && ! array_key_exists('weekly_schedule', $data);

        if ($isLegacyOnly) {
            if ($data['open'] >= $data['close']) {
                throw ValidationException::withMessages([
                    'close' => ['Closing time must be after opening time.'],
                ]);
            }
            $settings['hours'] = [
                'open' => (string) $data['open'],
                'close' => (string) $data['close'],
            ];
            unset($settings['hours_availability']);
            $store->settings = $settings;
            $store->save();

            return $this->evaluate($store->fresh() ?? $store);
        }

        $existing = is_array($settings['hours_availability'] ?? null) ? $settings['hours_availability'] : [];
        $timezone = $this->resolveTimezone(
            $data['timezone'] ?? ($existing['timezone'] ?? ($store->timezone ?: 'Asia/Kolkata')),
            $store->timezone ?: 'Asia/Kolkata',
        );

        $isOpen = array_key_exists('is_open', $data)
            ? (bool) $data['is_open']
            : (array_key_exists('is_open', $existing) ? (bool) $existing['is_open'] : true);

        $enforceWeekly = array_key_exists('enforce_weekly_schedule', $data)
            ? (bool) $data['enforce_weekly_schedule']
            : (bool) ($existing['enforce_weekly_schedule'] ?? false);

        $allowScheduledWhenClosed = array_key_exists('allow_scheduled_orders_when_closed', $data)
            ? (bool) $data['allow_scheduled_orders_when_closed']
            : (bool) ($existing['allow_scheduled_orders_when_closed'] ?? false);

        $weeklySchedule = array_key_exists('weekly_schedule', $data)
            ? $this->validateAndNormalizeSchedule($data['weekly_schedule'])
            : $this->normalizeSchedule($existing['weekly_schedule'] ?? null);

        $outsideMessage = array_key_exists('outside_hours_message', $data)
            ? $this->nullableMessage($data['outside_hours_message'])
            : $this->nullableMessage($existing['outside_hours_message'] ?? null);

        $manualMessage = array_key_exists('manually_closed_message', $data)
            ? $this->nullableMessage($data['manually_closed_message'])
            : $this->nullableMessage($existing['manually_closed_message'] ?? null);

        $settings['hours_availability'] = [
            'is_open' => $isOpen,
            'enforce_weekly_schedule' => $enforceWeekly,
            'allow_scheduled_orders_when_closed' => $allowScheduledWhenClosed,
            'timezone' => $timezone,
            'weekly_schedule' => $weeklySchedule,
            'outside_hours_message' => $outsideMessage,
            'manually_closed_message' => $manualMessage,
        ];

        // Keep store timezone & legacy summary synced nicely
        if ($enforceWeekly) {
            $firstShift = null;
            foreach (self::DAY_ORDER as $day) {
                if (! empty($weeklySchedule[$day]['enabled']) && ! empty($weeklySchedule[$day]['shifts'])) {
                    $firstShift = $weeklySchedule[$day]['shifts'][0];
                    break;
                }
            }
            if ($firstShift) {
                $settings['hours'] = $firstShift;
            }
        }

        $store->timezone = $timezone;
        $store->settings = $settings;
        $store->save();

        return $this->evaluate($store->fresh() ?? $store);
    }

    /**
     * @return array<string, mixed>
     */
    public function setManualOpen(Store $store, bool $isOpen): array
    {
        return $this->update($store, ['is_open' => $isOpen]);
    }

    private function resolveTimezone(mixed $candidate, string $fallback): string
    {
        if (is_string($candidate) && trim($candidate) !== '') {
            try {
                new \DateTimeZone(trim($candidate));

                return trim($candidate);
            } catch (\Throwable) {
                // ignore invalid timezone
            }
        }

        return $fallback ?: 'Asia/Kolkata';
    }

    private function nowIn(string $timezone, ?CarbonInterface $at): CarbonImmutable
    {
        $base = $at ? CarbonImmutable::instance($at) : CarbonImmutable::now();

        return $base->setTimezone($timezone);
    }

    private function dayKeyFor(CarbonInterface $dt): string
    {
        $idx = ((int) $dt->dayOfWeekIso) - 1;

        return self::DAY_ORDER[$idx] ?? 'mon';
    }

    /**
     * @return array<string, array{enabled: bool, shifts: list<array{open: string, close: string}>}>
     */
    private function normalizeSchedule(mixed $raw): array
    {
        $defaults = self::defaultWeeklySchedule();
        if (! is_array($raw)) {
            return $defaults;
        }

        $out = [];
        foreach (self::DAY_ORDER as $day) {
            $dayRaw = $raw[$day] ?? null;
            if (! is_array($dayRaw)) {
                $out[$day] = $defaults[$day];

                continue;
            }
            $enabled = array_key_exists('enabled', $dayRaw) ? (bool) $dayRaw['enabled'] : true;
            $shifts = [];
            if (is_array($dayRaw['shifts'] ?? null)) {
                foreach ($dayRaw['shifts'] as $shift) {
                    if (! is_array($shift)) {
                        continue;
                    }
                    $open = trim((string) ($shift['open'] ?? ''));
                    $close = trim((string) ($shift['close'] ?? ''));
                    if ($this->isValidTime($open) && $this->isValidTime($close) && $open < $close) {
                        $shifts[] = ['open' => $open, 'close' => $close];
                    }
                }
            }
            if ($enabled && $shifts === []) {
                $shifts = $defaults[$day]['shifts'];
            }
            usort($shifts, fn (array $a, array $b) => strcmp($a['open'], $b['open']));
            $out[$day] = [
                'enabled' => $enabled,
                'shifts' => $shifts,
            ];
        }

        return $out;
    }

    /**
     * @return array<string, array{enabled: bool, shifts: list<array{open: string, close: string}>}>
     */
    private function validateAndNormalizeSchedule(mixed $raw): array
    {
        if (! is_array($raw)) {
            throw ValidationException::withMessages([
                'weekly_schedule' => ['Weekly schedule must be a valid object.'],
            ]);
        }

        $defaults = self::defaultWeeklySchedule();
        $out = [];

        foreach (self::DAY_ORDER as $day) {
            $dayRaw = $raw[$day] ?? $defaults[$day];
            if (! is_array($dayRaw)) {
                throw ValidationException::withMessages([
                    "weekly_schedule.{$day}" => ['Invalid schedule format for '.$day.'.'],
                ]);
            }

            $enabled = (bool) ($dayRaw['enabled'] ?? false);
            $shiftsRaw = $dayRaw['shifts'] ?? [];
            if (! is_array($shiftsRaw)) {
                throw ValidationException::withMessages([
                    "weekly_schedule.{$day}.shifts" => ['Shifts must be a list.'],
                ]);
            }

            $shifts = [];
            foreach ($shiftsRaw as $idx => $shift) {
                if (! is_array($shift)) {
                    continue;
                }
                $open = trim((string) ($shift['open'] ?? ''));
                $close = trim((string) ($shift['close'] ?? ''));
                if (! $this->isValidTime($open) || ! $this->isValidTime($close)) {
                    throw ValidationException::withMessages([
                        "weekly_schedule.{$day}.shifts.{$idx}" => ['Each shift must use HH:MM 24-hour times.'],
                    ]);
                }
                if ($open >= $close) {
                    throw ValidationException::withMessages([
                        "weekly_schedule.{$day}.shifts.{$idx}" => ['Closing time must be after opening time.'],
                    ]);
                }
                $shifts[] = ['open' => $open, 'close' => $close];
            }

            if ($enabled && $shifts === []) {
                throw ValidationException::withMessages([
                    "weekly_schedule.{$day}.shifts" => ['Add at least one shift when the day is enabled.'],
                ]);
            }

            usort($shifts, fn (array $a, array $b) => strcmp($a['open'], $b['open']));
            $out[$day] = [
                'enabled' => $enabled,
                'shifts' => $shifts,
            ];
        }

        return $out;
    }

    private function isValidTime(string $value): bool
    {
        return (bool) preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/', $value);
    }

    public function formatHoursRange(?string $open, ?string $close): ?string
    {
        if (! is_string($open) || ! is_string($close)) {
            return null;
        }
        $o = trim($open);
        $c = trim($close);
        if (! $this->isValidTime($o) || ! $this->isValidTime($c)) {
            return null;
        }

        return $this->formatClock12h($o).' – '.$this->formatClock12h($c);
    }

    /**
     * @param  list<array{open: string, close: string}>  $shifts
     */
    private function formatShiftsLabel(array $shifts, ?string $fallbackOpen, ?string $fallbackClose): ?string
    {
        $parts = [];
        foreach ($shifts as $shift) {
            $range = $this->formatHoursRange($shift['open'] ?? null, $shift['close'] ?? null);
            if ($range !== null) {
                $parts[] = $range;
            }
        }
        if ($parts !== []) {
            return implode(', ', $parts);
        }

        return $this->formatHoursRange($fallbackOpen, $fallbackClose);
    }

    private function formatClock12h(string $hhmm): string
    {
        [$h, $m] = array_map('intval', explode(':', $hhmm));
        $suffix = $h >= 12 ? 'PM' : 'AM';
        $hour12 = $h % 12;
        if ($hour12 === 0) {
            $hour12 = 12;
        }

        return sprintf('%d:%02d %s', $hour12, $m, $suffix);
    }

    private function nullableMessage(mixed $value): ?string
    {
        if (! is_string($value)) {
            return null;
        }
        $trimmed = trim($value);

        return $trimmed === '' ? null : mb_substr($trimmed, 0, 500);
    }

    /**
     * @param  array<string, array{enabled: bool, shifts: list<array{open: string, close: string}>}>  $schedule
     * @return array{0: string|null, 1: string|null}
     */
    private function findNextOpening(CarbonImmutable $nowLocal, array $schedule): array
    {
        $clock = $nowLocal->format('H:i');

        for ($offset = 0; $offset < 8; $offset++) {
            $dayDt = $nowLocal->addDays($offset);
            $dayKey = $this->dayKeyFor($dayDt);
            $dayConfig = $schedule[$dayKey] ?? null;
            if (! is_array($dayConfig) || ! $dayConfig['enabled']) {
                continue;
            }

            foreach ($dayConfig['shifts'] as $shift) {
                if ($offset === 0 && $shift['open'] <= $clock) {
                    continue;
                }
                [$h, $m] = array_map('intval', explode(':', $shift['open']));
                $openDt = $dayDt->setTime($h, $m, 0);
                $timeText = $openDt->format('g:i A');
                if ($offset === 0) {
                    $label = 'Opens today at '.$timeText;
                } elseif ($offset === 1) {
                    $label = 'Opens tomorrow at '.$timeText;
                } else {
                    $label = 'Opens '.(self::DAY_LABELS[$dayKey] ?? ucfirst($dayKey)).' at '.$timeText;
                }

                return [$openDt->toIso8601String(), $label];
            }
        }

        return [null, null];
    }
}
