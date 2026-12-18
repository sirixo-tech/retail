<?php

namespace App\Support;

use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;
use InvalidArgumentException;

final class SafeHttpClient
{
    /**
     * Validate that an outbound URL targets a public HTTP(S) host and cannot reach
     * loopback, link-local / cloud metadata (169.254.169.254), RFC1918 private ranges,
     * CGNAT (100.64.0.0/10), IPv6 ULA/link-local/loopback, IPv4-mapped IPv6, or
     * single-label internal hosts.
     *
     * @throws InvalidArgumentException
     */
    public static function assertSafeUrl(string $url, bool $requireHttps = false): string
    {
        return self::resolvePinned($url, $requireHttps)['url'];
    }

    /**
     * Build a hardened HTTP client for an outbound URL:
     * - validates URL & resolved public IPs (including IPv4-mapped IPv6 via inet_pton)
     * - disables HTTP redirects to prevent redirect-based SSRF
     * - pins resolved IP via CURLOPT_RESOLVE to mitigate DNS rebinding TOCTOU
     *
     * @throws InvalidArgumentException
     */
    public static function client(string $url, int $timeout = 12, bool $requireHttps = false): PendingRequest
    {
        $resolved = self::resolvePinned($url, $requireHttps);
        $client = Http::withoutRedirecting()->timeout($timeout);

        if (defined('CURLOPT_RESOLVE') && $resolved['ips'] !== [] && filter_var($resolved['host'], FILTER_VALIDATE_IP) === false) {
            $ip = $resolved['ips'][0];
            $formattedIp = str_contains($ip, ':') ? "[{$ip}]" : $ip;
            $client = $client->withOptions([
                'curl' => [
                    CURLOPT_RESOLVE => ["{$resolved['host']}:{$resolved['port']}:{$formattedIp}"],
                ],
            ]);
        }

        return $client;
    }

    /**
     * Validate an outbound URL and return its normalized host, port, and validated public IPs.
     *
     * @return array{url: string, host: string, port: int, ips: list<string>}
     *
     * @throws InvalidArgumentException
     */
    public static function resolvePinned(string $url, bool $requireHttps = false): array
    {
        $url = trim($url);
        if ($url === '' || strlen($url) > 2048) {
            throw new InvalidArgumentException('Invalid outbound URL.');
        }

        $parts = parse_url($url);
        if (! is_array($parts)) {
            throw new InvalidArgumentException('Malformed outbound URL.');
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $allowedSchemes = $requireHttps ? ['https'] : ['http', 'https'];
        if (! in_array($scheme, $allowedSchemes, true)) {
            throw new InvalidArgumentException('Outbound URL must use '.strtoupper(implode(' or ', $allowedSchemes)).'.');
        }

        if (isset($parts['user']) || isset($parts['pass'])) {
            throw new InvalidArgumentException('Outbound URL must not contain embedded credentials.');
        }

        $host = strtolower(trim((string) ($parts['host'] ?? ''), " \t\n\r\0\x0B[]"));
        if ($host === '') {
            throw new InvalidArgumentException('Outbound URL host is required.');
        }

        $port = isset($parts['port']) ? (int) $parts['port'] : ($scheme === 'https' ? 443 : 80);
        if ($port < 1 || $port > 65535) {
            throw new InvalidArgumentException('Outbound URL port is invalid.');
        }

        if (
            in_array($host, ['localhost', 'localhost.localdomain', 'metadata.google.internal', 'metadata', 'instance-data', 'ip6-localhost', 'ip6-loopback'], true)
            || str_ends_with($host, '.localhost')
            || str_ends_with($host, '.local')
            || str_ends_with($host, '.internal')
            || str_ends_with($host, '.home.arpa')
        ) {
            throw new InvalidArgumentException('Outbound URL host is not allowed.');
        }

        if (filter_var($host, FILTER_VALIDATE_IP) !== false) {
            if (! self::isPublicIp($host)) {
                throw new InvalidArgumentException('Outbound URL cannot target a private or reserved IP address.');
            }

            return [
                'url' => $url,
                'host' => $host,
                'port' => $port,
                'ips' => [$host],
            ];
        }

        // Reject single-label internal names (e.g. redis, postgres) and decimal/hex IP literals (e.g. 2130706433)
        if (! str_contains($host, '.')) {
            throw new InvalidArgumentException('Outbound URL must use a public fully-qualified domain name.');
        }

        $ips = self::resolveHostIps($host);
        if ($ips === []) {
            if (! app()->environment('testing')) {
                throw new InvalidArgumentException('Outbound URL host could not be resolved.');
            }

            return [
                'url' => $url,
                'host' => $host,
                'port' => $port,
                'ips' => [],
            ];
        }

        foreach ($ips as $ip) {
            if (! self::isPublicIp($ip)) {
                throw new InvalidArgumentException('Outbound URL resolves to a private or reserved IP address.');
            }
        }

        return [
            'url' => $url,
            'host' => $host,
            'port' => $port,
            'ips' => $ips,
        ];
    }

    public static function isSafeUrl(string $url, bool $requireHttps = false): bool
    {
        try {
            self::assertSafeUrl($url, $requireHttps);

            return true;
        } catch (InvalidArgumentException) {
            return false;
        }
    }

    /**
     * @return list<string>
     */
    private static function resolveHostIps(string $host): array
    {
        $ips = [];

        $v4 = @gethostbynamel($host);
        if (is_array($v4)) {
            foreach ($v4 as $ip) {
                if (is_string($ip) && filter_var($ip, FILTER_VALIDATE_IP)) {
                    $ips[] = $ip;
                }
            }
        }

        if (function_exists('dns_get_record')) {
            $aaaa = @dns_get_record($host, DNS_AAAA);
            if (is_array($aaaa)) {
                foreach ($aaaa as $rec) {
                    $ip = $rec['ipv6'] ?? null;
                    if (is_string($ip) && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6)) {
                        $ips[] = $ip;
                    }
                }
            }
        }

        return array_values(array_unique($ips));
    }

    public static function isPublicIp(string $ip): bool
    {
        $packed = @inet_pton($ip);
        if ($packed === false) {
            return false;
        }

        // Normalize IPv6 binary representation to catch all IPv4-mapped / IPv4-compatible / tunneling encodings
        if (strlen($packed) === 16) {
            // IPv4-mapped IPv6 (::ffff:0:0/96) — covers ::ffff:127.0.0.1, ::ffff:7f00:1, 0:0:0:0:0:ffff:7f00:0001, etc.
            if (substr($packed, 0, 12) === "\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\xff\xff") {
                $mappedV4 = @inet_ntop(substr($packed, 12, 4));

                return is_string($mappedV4) && self::isPublicIpv4($mappedV4);
            }

            // IPv4-compatible IPv6 (::/96) — includes ::, ::1, ::127.0.0.1
            if (substr($packed, 0, 12) === str_repeat("\x00", 12)) {
                return false;
            }

            // NAT64 well-known prefix (64:ff9b::/96)
            if (substr($packed, 0, 12) === "\x00\x64\xff\x9b\x00\x00\x00\x00\x00\x00\x00\x00") {
                $mappedV4 = @inet_ntop(substr($packed, 12, 4));

                return is_string($mappedV4) && self::isPublicIpv4($mappedV4);
            }

            // 6to4 (2002::/16) — embeds an IPv4 address in bytes 2..5
            if (substr($packed, 0, 2) === "\x20\x02") {
                $embeddedV4 = @inet_ntop(substr($packed, 2, 4));

                return is_string($embeddedV4) && self::isPublicIpv4($embeddedV4);
            }

            // Teredo (2001:0000::/32)
            if (substr($packed, 0, 4) === "\x20\x01\x00\x00") {
                return false;
            }

            // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
            $firstByte = ord($packed[0]);
            $secondByte = ord($packed[1]);
            if (($firstByte & 0xFE) === 0xFC) {
                return false;
            }
            if ($firstByte === 0xFE && ($secondByte & 0xC0) === 0x80) {
                return false;
            }
            if ($firstByte === 0xFF) {
                return false;
            }

            $normalized = @inet_ntop($packed);
            if (! is_string($normalized)) {
                return false;
            }

            return filter_var($normalized, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) !== false;
        }

        if (strlen($packed) === 4) {
            $normalizedV4 = @inet_ntop($packed);

            return is_string($normalizedV4) && self::isPublicIpv4($normalizedV4);
        }

        return false;
    }

    private static function isPublicIpv4(string $ip): bool
    {
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            return false;
        }

        $long = ip2long($ip);
        if ($long === false) {
            return false;
        }

        $blockedRanges = [
            [ip2long('0.0.0.0'), ip2long('0.255.255.255')],
            [ip2long('10.0.0.0'), ip2long('10.255.255.255')],
            [ip2long('100.64.0.0'), ip2long('100.127.255.255')],
            [ip2long('127.0.0.0'), ip2long('127.255.255.255')],
            [ip2long('169.254.0.0'), ip2long('169.254.255.255')],
            [ip2long('172.16.0.0'), ip2long('172.31.255.255')],
            [ip2long('192.168.0.0'), ip2long('192.168.255.255')],
            [ip2long('224.0.0.0'), ip2long('255.255.255.255')],
        ];
        foreach ($blockedRanges as [$start, $end]) {
            if ($long >= $start && $long <= $end) {
                return false;
            }
        }

        return true;
    }
}
