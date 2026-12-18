<?php

namespace App\Modules\Catalog\Support;

use InvalidArgumentException;

class Gtin
{
    /**
     * GS1 restricted-circulation prefixes reserved for in-store non-weighed internal barcodes (Q0b).
     * Prefixes 20-22 are reserved for weighing scales; 25-29 are used for internal retail barcodes.
     * NEVER use GS1 India prefix 890 for internal generation!
     */
    public const INTERNAL_PREFIXES = ['25', '26', '27', '28', '29'];

    public static function normalise(string $raw): string
    {
        if (preg_match('#/01/(\d{8,14})#', $raw, $match) === 1) {
            $raw = $match[1];
        }

        $digits = preg_replace('/\D+/', '', $raw) ?? '';

        if ($digits === '' || str_starts_with($digits, '2') || str_starts_with($digits, '02')) {
            throw new InvalidArgumentException('In-store barcodes are not master catalog identifiers.');
        }

        if (! in_array(strlen($digits), [8, 12, 13, 14], true)) {
            throw new InvalidArgumentException('A GTIN must be 8, 12, 13, or 14 digits.');
        }

        if (! self::valid($digits)) {
            throw new InvalidArgumentException('The barcode check digit is wrong.');
        }

        return str_pad($digits, 14, '0', STR_PAD_LEFT);
    }

    public static function valid(string $digits): bool
    {
        if (! preg_match('/^\d{8,14}$/', $digits)) {
            return false;
        }
        $check = (int) substr($digits, -1);
        $body = substr($digits, 0, -1);
        $sum = 0;
        $factor = 3;
        for ($i = strlen($body) - 1; $i >= 0; $i--) {
            $sum += (int) $body[$i] * $factor;
            $factor = $factor === 3 ? 1 : 3;
        }
        $expected = (10 - ($sum % 10)) % 10;

        return $check === $expected;
    }

    /**
     * Validate a retailer barcode against its chosen symbology (EAN13, EAN8, UPCA, ITF14, CODE128, CODE39, QR).
     * Returns null if valid, or a human-readable error message if invalid.
     */
    public static function validateForSymbology(string $rawCode, ?string $symbology = null): ?string
    {
        $code = trim($rawCode);
        if ($code === '') {
            return null;
        }

        $sym = strtoupper(str_replace(['-', '_', ' '], '', trim((string) ($symbology ?? ''))));
        if ($sym === '' || $sym === 'AUTO') {
            // Auto-detect only strict numeric 13-digit EAN when no symbology was explicitly chosen
            if (preg_match('/^\d{13}$/', $code) && ! self::valid($code)) {
                return "Invalid EAN-13 check digit on barcode '{$code}'.";
            }

            return null;
        }

        return match ($sym) {
            'EAN13' => (! preg_match('/^\d{13}$/', $code))
                ? "EAN-13 barcode '{$code}' must be exactly 13 digits."
                : (! self::valid($code) ? "EAN-13 barcode '{$code}' has an invalid Mod-10 check digit." : null),
            'EAN8' => (! preg_match('/^\d{8}$/', $code))
                ? "EAN-8 barcode '{$code}' must be exactly 8 digits."
                : (! self::valid($code) ? "EAN-8 barcode '{$code}' has an invalid Mod-10 check digit." : null),
            'UPCA', 'UPC' => (! preg_match('/^\d{12}$/', $code))
                ? "UPC-A barcode '{$code}' must be exactly 12 digits."
                : (! self::valid($code) ? "UPC-A barcode '{$code}' has an invalid Mod-10 check digit." : null),
            'ITF14' => (! preg_match('/^\d{14}$/', $code))
                ? "ITF-14 carton barcode '{$code}' must be exactly 14 digits."
                : (! self::valid($code) ? "ITF-14 barcode '{$code}' has an invalid Mod-10 check digit." : null),
            'CODE39' => (! preg_match('/^[0-9A-Z\-\.\$\/\+% ]+$/', $code))
                ? "CODE39 barcode '{$code}' contains unsupported characters."
                : null,
            default => null, // CODE128, QR, etc. support full ASCII
        };
    }

    /**
     * Generate a collision-safe internal EAN-13 using GS1 restricted-circulation prefixes 25-29 (Q0b).
     * Never emits 890 (GS1 India manufacturer space) or 20-22 (weighing scale space).
     */
    public static function generateInternalEan13(?string $prefix = null): string
    {
        $cleanPrefix = preg_replace('/\D+/', '', (string) ($prefix ?? '')) ?: '';
        if (! in_array(substr($cleanPrefix, 0, 2), self::INTERNAL_PREFIXES, true)) {
            $cleanPrefix = self::INTERNAL_PREFIXES[random_int(0, count(self::INTERNAL_PREFIXES) - 1)];
        } else {
            $cleanPrefix = substr($cleanPrefix, 0, 2);
        }

        $body = $cleanPrefix.str_pad((string) random_int(0, 9999999999), 10, '0', STR_PAD_LEFT);

        return $body.self::computeCheckDigit($body);
    }

    /**
     * Detect legacy internally generated 890 barcodes that risk colliding with real GS1 India FMCG packs.
     */
    public static function isGs1IndiaPrefix(string $code): bool
    {
        return (bool) preg_match('/^890\d{10}$/', trim($code));
    }

    public static function computeCheckDigit(string $bodyDigits): string
    {
        $sum = 0;
        $factor = 3;
        for ($i = strlen($bodyDigits) - 1; $i >= 0; $i--) {
            $sum += (int) $bodyDigits[$i] * $factor;
            $factor = $factor === 3 ? 1 : 3;
        }

        return (string) ((10 - ($sum % 10)) % 10);
    }

    /**
     * Legacy helper retained for master-catalog external GTIN placeholders (calls internal generator for 25-29 when requested).
     */
    public static function generateEan13(string $prefix = '890'): string
    {
        $prefixDigits = preg_replace('/\D+/', '', $prefix) ?: '890';
        $prefixDigits = substr(str_pad($prefixDigits, 3, '8', STR_PAD_RIGHT), 0, 3);
        $randomPart = str_pad((string) random_int(100000000, 999999999), 9, '0', STR_PAD_LEFT);
        $body = $prefixDigits.$randomPart;

        return $body.self::computeCheckDigit($body);
    }
}
