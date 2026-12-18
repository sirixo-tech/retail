<?php

namespace App\Support;

class PhoneNumber
{
    public static function digits(string $phone): string
    {
        $digits = preg_replace('/\D+/', '', $phone) ?? '';
        if (strlen($digits) > 10) {
            $digits = substr($digits, -10);
        }

        return $digits;
    }

    public static function e164(string $phone): string
    {
        $digits = self::digits($phone);
        if ($digits === '') {
            return '';
        }

        return '+91'.$digits;
    }

    /**
     * Preserve full international E.164 calling code when supplied with a leading '+',
     * falling back to the default country code (+91) only for bare 10-digit domestic numbers (SEC-11).
     */
    public static function normalizeE164(string $phone, string $defaultCountryCode = '+91'): string
    {
        $trimmed = trim($phone);
        if ($trimmed === '') {
            return '';
        }
        $hasPlus = str_starts_with($trimmed, '+');
        $digits = preg_replace('/\D+/', '', $trimmed) ?? '';
        if ($digits === '') {
            return '';
        }
        if ($hasPlus) {
            return '+'.$digits;
        }
        if (strlen($digits) === 10) {
            return $defaultCountryCode.$digits;
        }
        if (strlen($digits) === 12 && str_starts_with($digits, '91')) {
            return '+'.$digits;
        }

        return '+'.$digits;
    }

    /**
     * Verify full E.164 country prefix + subscriber number match so foreign numbers (e.g. +1...)
     * cannot collide with +91 / legacy 10-digit accounts via last-10 truncation (SEC-11).
     */
    public static function matchesE164(string $verifiedRaw, ?string $storedRaw, string $defaultCountryCode = '+91'): bool
    {
        if ($storedRaw === null || trim($storedRaw) === '') {
            return false;
        }
        $verified = self::normalizeE164($verifiedRaw, $defaultCountryCode);
        $stored = self::normalizeE164($storedRaw, $defaultCountryCode);
        if ($verified === '' || $stored === '') {
            return false;
        }

        return hash_equals($verified, $stored);
    }

    public static function isAllowedCountryPrefix(string $rawPhone, string $prefix = '+91'): bool
    {
        $normalized = self::normalizeE164($rawPhone, $prefix);

        return $normalized !== '' && str_starts_with($normalized, $prefix);
    }
}
