<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Field-level diff engine for Settings & Core Entity Activity Audit Logs.
 *
 * Flattens nested associative settings arrays cleanly (e.g. `online_store.delivery.requireOtp`),
 * detects exact added / changed / removed fields, generates human-readable labels,
 * and scrubs secrets using `ErrorTelemetry::scrubArray()` so sensitive credentials
 * never leak into `audit_logs`.
 */
final class SettingsDiffHelper
{
    private const int MAX_DEPTH = 6;

    /** @var list<string> */
    private const array ACRONYMS = [
        'GST',
        'GSTIN',
        'OTP',
        'POS',
        'UPI',
        'VPA',
        'URL',
        'URI',
        'API',
        'SMS',
        'QR',
        'SKU',
        'HSN',
        'SAC',
        'MRP',
        'ID',
        'IP',
        'COD',
        'PO',
        'GRN',
        'PIN',
        'PDF',
        'CSV',
        'SLA',
        'TTL',
        'SMTP',
        'SSL',
        'TLS',
        'AI',
        'SDS',
        'RMA',
        'FCM',
        'APNS',
        'PAN',
        'FSSAI',
        'CIN',
        'IFSC',
        'B2B',
        'B2C',
        'KOT',
        'BOT',
        'GPS',
        'ETA',
        'IST',
        'UTC',
        'HTML',
        'CSS',
        'JSON',
        'HTTP',
        'HTTPS',
        'ESC',
        'ZPL',
        'TSPL',
    ];

    /**
     * Compute a scrubbed field-level diff between `$before` and `$after`.
     *
     * @param  array<string, mixed>  $before
     * @param  array<string, mixed>  $after
     * @param  list<string>  $redactKeys
     * @return array{
     *     before: array<string, mixed>,
     *     after: array<string, mixed>,
     *     changes: list<array{
     *         field: string,
     *         label: string,
     *         before: mixed,
     *         after: mixed,
     *         change_type: 'added'|'changed'|'removed'
     *     }>
     * }
     */
    public static function diff(array $before, array $after, array $redactKeys = []): array
    {
        $flatBefore = self::flatten($before);
        $flatAfter = self::flatten($after);

        $allKeys = array_values(array_unique(array_merge(array_keys($flatBefore), array_keys($flatAfter))));

        $changedBefore = [];
        $changedAfter = [];
        $changes = [];

        foreach ($allKeys as $field) {
            $hasBefore = array_key_exists($field, $flatBefore);
            $hasAfter = array_key_exists($field, $flatAfter);
            $rawBefore = $hasBefore ? $flatBefore[$field] : null;
            $rawAfter = $hasAfter ? $flatAfter[$field] : null;

            if ($hasBefore && $hasAfter && self::valuesEqual($rawBefore, $rawAfter)) {
                continue;
            }

            if (! $hasBefore && self::isEmptyValue($rawAfter)) {
                continue;
            }

            if (! $hasAfter && self::isEmptyValue($rawBefore)) {
                continue;
            }

            $changeType = 'changed';
            if ((! $hasBefore || $rawBefore === null) && $hasAfter && $rawAfter !== null) {
                $changeType = 'added';
            } elseif ($hasBefore && $rawBefore !== null && (! $hasAfter || $rawAfter === null)) {
                $changeType = 'removed';
            }

            $safeBefore = $hasBefore ? self::scrubLeaf($field, $rawBefore, $redactKeys) : null;
            $safeAfter = $hasAfter ? self::scrubLeaf($field, $rawAfter, $redactKeys) : null;

            $changedBefore[$field] = $safeBefore;
            $changedAfter[$field] = $safeAfter;
            $changes[] = [
                'field' => $field,
                'label' => self::humanizeField($field),
                'before' => $safeBefore,
                'after' => $safeAfter,
                'change_type' => $changeType,
            ];
        }

        // Defense-in-depth scrub pass via ErrorTelemetry::scrubArray().
        $changedBefore = ErrorTelemetry::scrubArray($changedBefore, $redactKeys);
        $changedAfter = ErrorTelemetry::scrubArray($changedAfter, $redactKeys);

        return [
            'before' => $changedBefore,
            'after' => $changedAfter,
            'changes' => $changes,
        ];
    }

    /**
     * Build structured diff rows from stored `before_values` and `after_values`
     * (handles created events where `$before` is null, deleted events where `$after` is null,
     * and already-redacted secret mutations where both sides equal `[REDACTED]`).
     *
     * @param  array<string, mixed>|null  $before
     * @param  array<string, mixed>|null  $after
     * @param  list<string>  $redactKeys
     * @return list<array{
     *     field: string,
     *     label: string,
     *     before: mixed,
     *     after: mixed,
     *     change_type: 'added'|'changed'|'removed'
     * }>
     */
    public static function buildDiffRows(?array $before, ?array $after, array $redactKeys = []): array
    {
        $flatBefore = is_array($before) ? self::flatten($before) : [];
        $flatAfter = is_array($after) ? self::flatten($after) : [];

        if ($flatBefore === [] && $flatAfter === []) {
            return [];
        }

        $allKeys = array_values(array_unique(array_merge(array_keys($flatBefore), array_keys($flatAfter))));
        $rows = [];

        foreach ($allKeys as $field) {
            $hasBefore = array_key_exists($field, $flatBefore);
            $hasAfter = array_key_exists($field, $flatAfter);
            $rawBefore = $hasBefore ? $flatBefore[$field] : null;
            $rawAfter = $hasAfter ? $flatAfter[$field] : null;

            $bothRedacted = $hasBefore && $hasAfter && $rawBefore === '[REDACTED]' && $rawAfter === '[REDACTED]';

            if (! $bothRedacted && $hasBefore && $hasAfter && self::valuesEqual($rawBefore, $rawAfter)) {
                continue;
            }

            if (! $hasBefore && self::isEmptyValue($rawAfter)) {
                continue;
            }

            if (! $hasAfter && self::isEmptyValue($rawBefore)) {
                continue;
            }

            $changeType = 'changed';
            if ((! $hasBefore || $rawBefore === null) && $hasAfter && $rawAfter !== null) {
                $changeType = 'added';
            } elseif ($hasBefore && $rawBefore !== null && (! $hasAfter || $rawAfter === null)) {
                $changeType = 'removed';
            }

            $rows[] = [
                'field' => $field,
                'label' => self::humanizeField($field),
                'before' => $hasBefore ? self::scrubLeaf($field, $rawBefore, $redactKeys) : null,
                'after' => $hasAfter ? self::scrubLeaf($field, $rawAfter, $redactKeys) : null,
                'change_type' => $changeType,
            ];
        }

        return $rows;
    }

    /**
     * Convert a dot-notated field key (e.g. `online_store.delivery.requireOtp`) into a clean label.
     */
    public static function humanizeField(string $field): string
    {
        $segments = explode('.', $field);
        $acronymMap = array_fill_keys(array_map('strtolower', self::ACRONYMS), true);
        $formatted = [];

        foreach ($segments as $segment) {
            $spaced = (string) preg_replace('/([a-z0-9])([A-Z])/', '$1 $2', $segment);
            $spaced = str_replace(['_', '-'], ' ', $spaced);
            $spaced = trim((string) preg_replace('/\s+/', ' ', $spaced));
            if ($spaced === '') {
                continue;
            }

            $words = explode(' ', $spaced);
            $prettyWords = [];
            foreach ($words as $word) {
                $lower = strtolower($word);
                if (isset($acronymMap[$lower])) {
                    $prettyWords[] = strtoupper($word);
                } else {
                    $prettyWords[] = ucfirst($lower);
                }
            }
            $formatted[] = implode(' ', $prettyWords);
        }

        return implode(' › ', $formatted);
    }

    /**
     * Flatten nested associative arrays using dot notation while preserving sequential lists as leaf values.
     *
     * @param  array<string, mixed>  $data
     * @return array<string, mixed>
     */
    private static function flatten(array $data, string $prefix = '', int $depth = 0): array
    {
        $result = [];
        foreach ($data as $key => $value) {
            $fullKey = $prefix === '' ? (string) $key : $prefix.'.'.$key;
            if (is_array($value) && $value !== [] && ! array_is_list($value) && $depth < self::MAX_DEPTH) {
                $result += self::flatten($value, $fullKey, $depth + 1);
            } else {
                $result[$fullKey] = $value;
            }
        }

        return $result;
    }

    /**
     * @param  list<string>  $redactKeys
     */
    private static function scrubLeaf(string $field, mixed $value, array $redactKeys): mixed
    {
        if ($value === null) {
            return null;
        }

        if ($value === '[REDACTED]') {
            return '[REDACTED]';
        }

        if (ErrorTelemetry::isSensitiveKey($field, $value, [], array_map('strtolower', $redactKeys))) {
            return '[REDACTED]';
        }

        if (is_array($value)) {
            return ErrorTelemetry::scrubArray($value, $redactKeys);
        }

        if (is_string($value)) {
            return ErrorTelemetry::scrubText($value);
        }

        return $value;
    }

    private static function valuesEqual(mixed $a, mixed $b): bool
    {
        if ($a === $b) {
            return true;
        }

        if (is_bool($a) || is_bool($b)) {
            return $a === $b;
        }

        if ($a === null || $b === null) {
            return false;
        }

        if (is_numeric($a) && is_numeric($b)) {
            return (float) $a === (float) $b;
        }

        if (is_array($a) && is_array($b)) {
            return json_encode(self::canonicalize($a)) === json_encode(self::canonicalize($b));
        }

        return false;
    }

    private static function canonicalize(mixed $value): mixed
    {
        if (! is_array($value)) {
            return $value;
        }

        if (! array_is_list($value)) {
            ksort($value);
        }

        foreach ($value as $k => $v) {
            $value[$k] = self::canonicalize($v);
        }

        return $value;
    }

    private static function isEmptyValue(mixed $value): bool
    {
        return $value === null || $value === '' || $value === [];
    }
}
