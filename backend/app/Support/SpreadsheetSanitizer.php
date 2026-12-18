<?php

namespace App\Support;

/**
 * Neutralizes CSV / Excel formula injection (DDE / spreadsheet macro formulas)
 * by prefixing cells beginning with =, +, -, @, tab, or CR (including after
 * optional leading whitespace) with a single quote.
 */
final class SpreadsheetSanitizer
{
    public static function cell(mixed $v): string
    {
        if ($v === null) {
            return '';
        }

        if (is_bool($v)) {
            return $v ? 'true' : 'false';
        }

        $str = (string) $v;
        if ($str === '') {
            return '';
        }

        if (preg_match('/^[\x20\x09\x0A\x0D\x0B\x0C]*[=+\-@\t\r]/', $str) === 1) {
            return "'".$str;
        }

        return $str;
    }

    /**
     * @param  array<int|string, mixed>  $values
     * @return list<string>
     */
    public static function row(array $values): array
    {
        return array_values(array_map(static fn ($v): string => self::cell($v), $values));
    }
}
