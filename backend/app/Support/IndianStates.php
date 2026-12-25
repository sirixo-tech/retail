<?php

declare(strict_types=1);

namespace App\Support;

/**
 * Single canonical registry of all 36 Indian States & Union Territories
 * plus GST code `97` (Other Territory), with legacy pre-merger code handling,
 * alias normalization, and GSTIN prefix extraction.
 */
final class IndianStates
{
    /**
     * All 36 current Indian States (28) & Union Territories (8) + `97` Other Territory (37 total).
     *
     * @var array<string, string>
     */
    public const STATES = [
        '01' => 'Jammu and Kashmir',
        '02' => 'Himachal Pradesh',
        '03' => 'Punjab',
        '04' => 'Chandigarh',
        '05' => 'Uttarakhand',
        '06' => 'Haryana',
        '07' => 'Delhi',
        '08' => 'Rajasthan',
        '09' => 'Uttar Pradesh',
        '10' => 'Bihar',
        '11' => 'Sikkim',
        '12' => 'Arunachal Pradesh',
        '13' => 'Nagaland',
        '14' => 'Manipur',
        '15' => 'Mizoram',
        '16' => 'Tripura',
        '17' => 'Meghalaya',
        '18' => 'Assam',
        '19' => 'West Bengal',
        '20' => 'Jharkhand',
        '21' => 'Odisha',
        '22' => 'Chhattisgarh',
        '23' => 'Madhya Pradesh',
        '24' => 'Gujarat',
        '26' => 'Dadra and Nagar Haveli and Daman and Diu',
        '27' => 'Maharashtra',
        '29' => 'Karnataka',
        '30' => 'Goa',
        '31' => 'Lakshadweep',
        '32' => 'Kerala',
        '33' => 'Tamil Nadu',
        '34' => 'Puducherry',
        '35' => 'Andaman and Nicobar Islands',
        '36' => 'Telangana',
        '37' => 'Andhra Pradesh',
        '38' => 'Ladakh',
        '97' => 'Other Territory',
    ];

    /**
     * Legacy GST state codes still found on older GSTINs (pre-2020 UT merger / pre-bifurcation).
     *
     * @var array<string, string>
     */
    public const LEGACY_CODES = [
        '25' => 'Daman and Diu',
        '28' => 'Andhra Pradesh (Old)',
        '99' => 'Centre Jurisdiction',
    ];

    /**
     * Uppercased & whitespace-normalized name / postal abbreviation aliases -> canonical 2-digit GST code.
     *
     * @var array<string, string>
     */
    private const ALIASES = [
        'JK' => '01',
        'J K' => '01',
        'J AND K' => '01',
        'JAMMU AND KASHMIR' => '01',
        'JAMMU KASHMIR' => '01',
        'HP' => '02',
        'HIMACHAL PRADESH' => '02',
        'HIMACHAL' => '02',
        'PB' => '03',
        'PUNJAB' => '03',
        'CH' => '04',
        'CGH' => '04',
        'CHANDIGARH' => '04',
        'UK' => '05',
        'UA' => '05',
        'UT' => '05',
        'UTTARAKHAND' => '05',
        'UTTARANCHAL' => '05',
        'HR' => '06',
        'HARYANA' => '06',
        'DL' => '07',
        'DELHI' => '07',
        'NEW DELHI' => '07',
        'NCT OF DELHI' => '07',
        'NATIONAL CAPITAL TERRITORY OF DELHI' => '07',
        'RJ' => '08',
        'RAJASTHAN' => '08',
        'UP' => '09',
        'UTTAR PRADESH' => '09',
        'BR' => '10',
        'BIHAR' => '10',
        'SK' => '11',
        'SIKKIM' => '11',
        'AR' => '12',
        'ARUNACHAL PRADESH' => '12',
        'ARUNACHAL' => '12',
        'NL' => '13',
        'NAGALAND' => '13',
        'MN' => '14',
        'MANIPUR' => '14',
        'MZ' => '15',
        'MIZORAM' => '15',
        'TR' => '16',
        'TRIPURA' => '16',
        'ML' => '17',
        'MEGHALAYA' => '17',
        'AS' => '18',
        'ASSAM' => '18',
        'WB' => '19',
        'WEST BENGAL' => '19',
        'JH' => '20',
        'JHARKHAND' => '20',
        'OD' => '21',
        'OR' => '21',
        'ODISHA' => '21',
        'ORISSA' => '21',
        'CG' => '22',
        'CT' => '22',
        'CHHATTISGARH' => '22',
        'CHATTISGARH' => '22',
        'MP' => '23',
        'MADHYA PRADESH' => '23',
        'GJ' => '24',
        'GUJARAT' => '24',
        'DN' => '26',
        'DD' => '26',
        'DH' => '26',
        'DNH' => '26',
        'DNHDD' => '26',
        'DADRA AND NAGAR HAVELI' => '26',
        'DAMAN AND DIU' => '26',
        'DADRA AND NAGAR HAVELI AND DAMAN AND DIU' => '26',
        'DADRA NAGAR HAVELI AND DAMAN DIU' => '26',
        'DADRA NAGAR HAVELI DAMAN DIU' => '26',
        'MH' => '27',
        'MAHARASHTRA' => '27',
        'KA' => '29',
        'KARNATAKA' => '29',
        'GA' => '30',
        'GOA' => '30',
        'LD' => '31',
        'LAKSHADWEEP' => '31',
        'KL' => '32',
        'KERALA' => '32',
        'TN' => '33',
        'TAMIL NADU' => '33',
        'TAMILNADU' => '33',
        'PY' => '34',
        'PUDUCHERRY' => '34',
        'PONDICHERRY' => '34',
        'AN' => '35',
        'ANDAMAN AND NICOBAR' => '35',
        'ANDAMAN AND NICOBAR ISLANDS' => '35',
        'ANDAMAN NICOBAR' => '35',
        'ANDAMAN NICOBAR ISLANDS' => '35',
        'TS' => '36',
        'TG' => '36',
        'TELANGANA' => '36',
        'AP' => '37',
        'AD' => '37',
        'ANDHRA PRADESH' => '37',
        'LA' => '38',
        'LADAKH' => '38',
        'OT' => '97',
        'OTHER TERRITORY' => '97',
    ];

    /**
     * Return all 36 Indian States/UTs plus `97` Other Territory (code => name).
     *
     * @return array<string, string>
     */
    public static function all(): array
    {
        return self::STATES;
    }

    /**
     * Check whether a 2-digit code is a valid Indian GST jurisdiction code.
     */
    public static function isValidCode(string $code): bool
    {
        return isset(self::STATES[$code]) || isset(self::LEGACY_CODES[$code]);
    }

    /**
     * Extract a valid 2-digit GST state code from a 15-character (or prefix) GSTIN.
     */
    public static function fromGstin(?string $gstin): string
    {
        $clean = strtoupper(trim((string) $gstin));
        if (strlen($clean) < 2) {
            return '';
        }

        $prefix = substr($clean, 0, 2);
        if (! ctype_digit($prefix)) {
            return '';
        }

        return self::isValidCode($prefix) ? $prefix : '';
    }

    /**
     * Normalize any state code, formatted label ("29 - Karnataka"), postal abbreviation ("KA"),
     * full/aliased state name ("Jammu & Kashmir", "Pondicherry", "Lakshadweep"), or GSTIN
     * into its canonical 2-digit GST state code (or '' if unrecognized).
     */
    public static function normalizeCode(?string $rawState, ?string $gstin = null): string
    {
        $fromGstin = self::fromGstin($gstin);
        if ($fromGstin !== '') {
            return $fromGstin;
        }

        $clean = strtoupper(trim((string) $rawState));
        if ($clean === '') {
            return '';
        }

        // Pure numeric code (supports "4" -> "04" as well as "04", "29", "97")
        if (ctype_digit($clean)) {
            $padded = strlen($clean) === 1 ? '0'.$clean : substr($clean, 0, 2);

            return self::isValidCode($padded) ? $padded : '';
        }

        // Embedded 2-digit GST prefix/code such as "29 - Karnataka" or "Karnataka (29)"
        if (preg_match('/(?:^|\D)(\d{2})(?:\D|$)/', $clean, $m) === 1) {
            $candidate = $m[1];
            if (self::isValidCode($candidate)) {
                return $candidate;
            }
        }

        // Normalize punctuation & ampersands for alias lookup
        $normalized = str_replace('&', ' AND ', $clean);
        $normalized = preg_replace('/[^A-Z0-9]+/', ' ', $normalized) ?? $normalized;
        $normalized = trim(preg_replace('/\s+/', ' ', $normalized) ?? $normalized);

        if (isset(self::ALIASES[$normalized])) {
            return self::ALIASES[$normalized];
        }

        return '';
    }

    /**
     * Return canonical display name for a state code, alias, or GSTIN (null if unrecognized).
     */
    public static function nameForCode(?string $rawStateOrCode, ?string $gstin = null): ?string
    {
        $code = self::normalizeCode($rawStateOrCode, $gstin);
        if ($code === '') {
            return null;
        }

        return self::STATES[$code] ?? self::LEGACY_CODES[$code] ?? null;
    }

    /**
     * Format canonical Place of Supply string for Indian GST Rule 46 invoices, e.g. "27 - Maharashtra".
     */
    public static function formatPlaceOfSupply(?string $rawState, ?string $gstin = null): string
    {
        $code = self::normalizeCode($rawState, $gstin);
        if ($code === '') {
            return trim((string) $rawState);
        }

        $name = self::nameForCode($code);

        return $name !== null ? "{$code} - {$name}" : $code;
    }
}
