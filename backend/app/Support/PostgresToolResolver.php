<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Symfony\Component\Process\Process;

/**
 * Resolves version-compatible PostgreSQL CLI binaries (`pg_dump`, `pg_restore`, `psql`)
 * across macOS Homebrew (Apple Silicon & Intel), Debian/Ubuntu, RHEL/Alma/Rocky, and PATH.
 */
final class PostgresToolResolver
{
    /**
     * Detect the connected PostgreSQL server's major version (e.g., 16 for 16.4),
     * or null when unavailable / non-Postgres.
     */
    public static function detectServerMajor(?string $connection = null): ?int
    {
        try {
            $conn = $connection ?? (string) config('database.default');
            $driver = (string) config("database.connections.{$conn}.driver");
            if ($driver !== 'pgsql') {
                return null;
            }

            $row = DB::connection($conn)->selectOne('SHOW server_version_num');
            $num = (int) ($row->server_version_num ?? 0);
            if ($num >= 100000) {
                return intdiv($num, 10000);
            }
        } catch (\Throwable) {
            // Fall through
        }

        return null;
    }

    /**
     * Resolve an executable path for a PostgreSQL client binary (`pg_dump`, `pg_restore`, `psql`),
     * optionally verifying its major version is >= `$serverMajor`.
     */
    public static function resolve(string $binary, ?int $serverMajor = null): ?string
    {
        $cleanBinary = trim($binary);
        if ($cleanBinary === '' || preg_match('/^[a-zA-Z0-9_-]+$/', $cleanBinary) !== 1) {
            return null;
        }

        $candidates = [];

        // 1. Exact server-major installation directories first
        if ($serverMajor !== null && $serverMajor > 0) {
            $candidates[] = "/opt/homebrew/opt/postgresql@{$serverMajor}/bin/{$cleanBinary}";
            $candidates[] = "/usr/local/opt/postgresql@{$serverMajor}/bin/{$cleanBinary}";
            $candidates[] = "/usr/lib/postgresql/{$serverMajor}/bin/{$cleanBinary}";
            $candidates[] = "/usr/pgsql-{$serverMajor}/bin/{$cleanBinary}";
        }

        // 2. Standard PostgreSQL 16 + libpq Homebrew paths
        $candidates[] = "/opt/homebrew/opt/postgresql@16/bin/{$cleanBinary}";
        $candidates[] = "/usr/local/opt/postgresql@16/bin/{$cleanBinary}";
        $candidates[] = "/opt/homebrew/opt/libpq/bin/{$cleanBinary}";
        $candidates[] = "/usr/local/opt/libpq/bin/{$cleanBinary}";

        // 3. Versioned directories across Homebrew, Debian/Ubuntu, RHEL/Alma/Rocky (newest version first)
        foreach (self::globVersionedBinaries($cleanBinary) as $globbed) {
            $candidates[] = $globbed;
        }

        // 4. Active PATH and standard Unix bin directories
        $pathBinary = trim((string) shell_exec('command -v '.escapeshellarg($cleanBinary).' 2>/dev/null'));
        if ($pathBinary !== '') {
            $candidates[] = $pathBinary;
        }
        $candidates[] = "/opt/homebrew/bin/{$cleanBinary}";
        $candidates[] = "/usr/local/bin/{$cleanBinary}";
        $candidates[] = "/usr/bin/{$cleanBinary}";

        $unverifiedFallback = null;

        foreach (array_values(array_unique($candidates)) as $candidate) {
            if ($candidate === '' || ! is_file($candidate) || ! is_executable($candidate)) {
                continue;
            }

            if ($serverMajor === null || $serverMajor <= 0) {
                return $candidate;
            }

            $binMajor = self::binaryMajorVersion($candidate);
            if ($binMajor !== null && $binMajor >= $serverMajor) {
                return $candidate;
            }

            if ($binMajor === null && $unverifiedFallback === null) {
                $unverifiedFallback = $candidate;
            }
        }

        return $unverifiedFallback;
    }

    /**
     * Parse the major version number reported by `<binary> --version`.
     */
    public static function binaryMajorVersion(string $binaryPath): ?int
    {
        if ($binaryPath === '' || ! is_executable($binaryPath)) {
            return null;
        }

        try {
            $process = new Process([$binaryPath, '--version'], null, null, null, 5);
            $process->run();
            $out = trim($process->getOutput().' '.$process->getErrorOutput());
            if (preg_match('/(\d+)\.\d+/', $out, $m) === 1) {
                return (int) $m[1];
            }
            if (preg_match('/\)\s+(\d+)\b/', $out, $m) === 1) {
                return (int) $m[1];
            }
        } catch (\Throwable) {
            // Fall through
        }

        return null;
    }

    /**
     * Resolve PostgreSQL connection parameters, honoring `connections.<conn>.url` (`DATABASE_URL` / `DB_URL`).
     *
     * @return array{host: string, port: string, database: string, username: string, password: string, sslmode: string}
     */
    public static function resolvePostgresConfig(string $connection): array
    {
        $url = (string) config("database.connections.{$connection}.url", '');
        $host = (string) config("database.connections.{$connection}.host", '127.0.0.1');
        $port = (string) config("database.connections.{$connection}.port", '5432');
        $database = (string) config("database.connections.{$connection}.database", '');
        $username = (string) config("database.connections.{$connection}.username", '');
        $password = (string) config("database.connections.{$connection}.password", '');
        $sslmode = (string) config("database.connections.{$connection}.sslmode", '');

        if ($url !== '') {
            $parsed = parse_url($url);
            if (is_array($parsed)) {
                $host = (string) ($parsed['host'] ?? $host);
                $port = isset($parsed['port']) ? (string) $parsed['port'] : $port;
                $database = isset($parsed['path']) ? ltrim((string) $parsed['path'], '/') : $database;
                $username = isset($parsed['user']) ? rawurldecode((string) $parsed['user']) : $username;
                $password = isset($parsed['pass']) ? rawurldecode((string) $parsed['pass']) : $password;
                if (! empty($parsed['query'])) {
                    parse_str((string) $parsed['query'], $q);
                    if (! empty($q['sslmode']) && is_string($q['sslmode'])) {
                        $sslmode = $q['sslmode'];
                    }
                }
            }
        }

        return [
            'host' => $host,
            'port' => $port,
            'database' => $database,
            'username' => $username,
            'password' => $password,
            'sslmode' => $sslmode,
        ];
    }

    /**
     * Discover versioned PostgreSQL install directories sorted by descending version.
     *
     * @return list<string>
     */
    private static function globVersionedBinaries(string $binary): array
    {
        $patterns = [
            "/opt/homebrew/opt/postgresql@*/bin/{$binary}",
            "/usr/local/opt/postgresql@*/bin/{$binary}",
            "/usr/lib/postgresql/*/bin/{$binary}",
            "/usr/pgsql-*/bin/{$binary}",
        ];

        $found = [];
        foreach ($patterns as $pattern) {
            $matches = glob($pattern);
            if (! is_array($matches)) {
                continue;
            }
            foreach ($matches as $path) {
                $version = 0;
                if (preg_match('/(?:postgresql@|postgresql\/|pgsql-)(\d+)/', $path, $m) === 1) {
                    $version = (int) $m[1];
                }
                $found[] = ['path' => $path, 'version' => $version];
            }
        }

        usort($found, static fn (array $a, array $b): int => $b['version'] <=> $a['version']);

        return array_values(array_map(static fn (array $item): string => $item['path'], $found));
    }
}
