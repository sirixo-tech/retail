<?php

declare(strict_types=1);

namespace App\Support;

use Carbon\Carbon;
use Carbon\CarbonInterface;

/**
 * Canonical timezone utility for the SelfX Retail Platform.
 *
 * All database timestamps remain canonical UTC (`timestamp without time zone`),
 * while every API response serializes explicit ISO-8601 Zulu (`...Z`) strings
 * so browsers and mobile apps never misparse naive UTC strings as local time.
 * Date filters and local wall-clock inputs default to IST (`Asia/Kolkata`).
 */
final class IsoTime
{
    public const DEFAULT_TZ = 'Asia/Kolkata';

    /**
     * Resolve a valid IANA timezone string, falling back to `Asia/Kolkata`.
     */
    public static function resolveTimezone(?string $tz = null): string
    {
        $candidate = is_string($tz) ? trim($tz) : '';
        if ($candidate !== '' && in_array($candidate, \DateTimeZone::listIdentifiers(), true)) {
            return $candidate;
        }

        return self::DEFAULT_TZ;
    }

    /**
     * Serialize any DB timestamp / Carbon / DateTimeInterface / string to explicit UTC ISO-8601 `...Z`.
     * Never returns naive offset-less strings like `"2026-12-27 09:36:40"`.
     */
    public static function toIso(mixed $value): ?string
    {
        if ($value === null || $value === '') {
            return null;
        }

        if ($value instanceof CarbonInterface) {
            return $value->copy()->utc()->toIso8601ZuluString();
        }

        if ($value instanceof \DateTimeInterface) {
            return Carbon::instance($value)->utc()->toIso8601ZuluString();
        }

        $raw = trim((string) $value);
        if ($raw === '') {
            return null;
        }

        try {
            // If raw already carries Z or an explicit timezone offset (+05:30, -04:00, etc.), parse as-is then normalize to UTC.
            if (preg_match('/(?:Z|[+-]\d{2}:?\d{2})$/i', $raw) === 1) {
                return Carbon::parse($raw)->utc()->toIso8601ZuluString();
            }

            // Naive DB timestamp string -> interpret strictly as canonical UTC.
            return Carbon::parse($raw, 'UTC')->utc()->toIso8601ZuluString();
        } catch (\Throwable) {
            return $raw;
        }
    }

    /**
     * Format a UTC DB timestamp in IST (or the store's timezone) for printable labels / CSV exports.
     */
    public static function formatLocal(mixed $value, string $format = 'd M Y, h:i A', ?string $tz = null): string
    {
        if ($value === null || $value === '') {
            return '';
        }

        $iso = self::toIso($value);
        if ($iso === null) {
            return '';
        }

        try {
            return Carbon::parse($iso)->setTimezone(self::resolveTimezone($tz))->format($format);
        } catch (\Throwable) {
            return (string) $value;
        }
    }

    /**
     * Convert local YYYY-MM-DD `from` / `to` date filters (default IST) into exact UTC bounds
     * for querying UTC `timestamp` columns.
     *
     * @return array{from: ?Carbon, to: ?Carbon}
     */
    public static function dateRangeToUtc(?string $fromDate, ?string $toDate, ?string $tz = null): array
    {
        $zone = self::resolveTimezone($tz);
        $from = null;
        $to = null;

        $cleanFrom = is_string($fromDate) ? trim($fromDate) : '';
        if ($cleanFrom !== '') {
            try {
                $from = strlen($cleanFrom) <= 10
                    ? Carbon::parse($cleanFrom.' 00:00:00', $zone)->utc()
                    : Carbon::parse($cleanFrom, $zone)->utc();
            } catch (\Throwable) {
                $from = null;
            }
        }

        $cleanTo = is_string($toDate) ? trim($toDate) : '';
        if ($cleanTo !== '') {
            try {
                $to = strlen($cleanTo) <= 10
                    ? Carbon::parse($cleanTo.' 23:59:59', $zone)->utc()
                    : Carbon::parse($cleanTo, $zone)->utc();
            } catch (\Throwable) {
                $to = null;
            }
        }

        return ['from' => $from, 'to' => $to];
    }

    /**
     * Parse an admin-entered local date (`YYYY-MM-DD`) + wall-clock time (`HH:mm` or `HH:mm:ss`)
     * in store/IST timezone and convert to canonical UTC Carbon.
     */
    public static function localTimeToUtc(string $workDate, string $timeStr, ?string $tz = null): Carbon
    {
        $zone = self::resolveTimezone($tz);
        $cleanTime = trim($timeStr);
        if (preg_match('/^\d{2}:\d{2}$/', $cleanTime) === 1) {
            $cleanTime .= ':00';
        }

        return Carbon::parse(trim($workDate).' '.$cleanTime, $zone)->utc();
    }

    /**
     * Return today's YYYY-MM-DD string in IST (or specified store timezone).
     */
    public static function todayLocal(?string $tz = null): string
    {
        return Carbon::now(self::resolveTimezone($tz))->toDateString();
    }

    /**
     * Return current Carbon instance in IST (or specified store timezone).
     */
    public static function nowLocal(?string $tz = null): Carbon
    {
        return Carbon::now(self::resolveTimezone($tz));
    }
}
