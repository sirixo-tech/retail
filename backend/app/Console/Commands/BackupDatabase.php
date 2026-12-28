<?php

namespace App\Console\Commands;

use App\Support\PlatformConfig;
use App\Support\PostgresToolResolver;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Storage;
use Symfony\Component\Process\Process;

class BackupDatabase extends Command
{
    protected $signature = 'db:backup {--retention= : Days to retain backups (defaults to config backup.retention_days)}';

    protected $description = 'Creates a timestamped snapshot of the database (PostgreSQL or SQLite) with checksum sidecar, timestamp marker, optional remote offload, and retention pruning';

    public function handle(): int
    {
        $connection = (string) config('database.default');
        $driver = (string) config("database.connections.{$connection}.driver");
        if ($driver !== 'sqlite') {
            return $this->dumpPostgres($connection);
        }

        $dbPath = (string) config("database.connections.{$connection}.database", database_path('database.sqlite'));
        $isMemory = $dbPath === ':memory:';
        if (! $isMemory && ! File::exists($dbPath)) {
            $this->error("Database file not found at: {$dbPath}");

            return Command::FAILURE;
        }

        $backupDir = $this->backupDir();
        File::ensureDirectoryExists($backupDir);

        $timestamp = now()->format('Y-m-d_His');
        $backupFile = "{$backupDir}/db_backup_{$timestamp}.sqlite";

        $this->info('Creating database snapshot...');

        try {
            if ($isMemory) {
                $pdo = DB::connection($connection)->getPdo();
                if (! $pdo->inTransaction()) {
                    $quoted = $pdo->quote($backupFile);
                    $pdo->exec("VACUUM INTO {$quoted}");
                } elseif (File::exists(database_path('database.sqlite'))) {
                    copy(database_path('database.sqlite'), $backupFile);
                } else {
                    $snap = new \PDO("sqlite:{$backupFile}");
                    $snap->exec('CREATE TABLE IF NOT EXISTS _backup_meta (created_at TEXT);');
                    $snap->exec('INSERT INTO _backup_meta (created_at) VALUES ('.$snap->quote(now()->toIso8601String()).');');
                }
            } else {
                $db = new \PDO("sqlite:{$dbPath}");
                $db->exec('PRAGMA wal_checkpoint(TRUNCATE);');
                copy($dbPath, $backupFile);
            }
        } catch (\Throwable $e) {
            $this->error('Backup failed: '.$e->getMessage());
            Log::error('Database backup failed: '.$e->getMessage());

            return Command::FAILURE;
        }

        $size = File::size($backupFile);
        $sizeFormatted = number_format($size / 1024, 2).' KB';
        $hash = (string) hash_file('sha256', $backupFile);

        $this->writeSidecarAndTimestamp($backupDir, $backupFile, $hash);
        $this->offloadToRemoteDisk($backupFile, $hash);

        $this->info('engine: sqlite');
        $this->info("Backup successfully written to: {$backupFile} ({$sizeFormatted})");
        $this->line("SHA-256 Checksum: {$hash}");
        Log::info("Database backup created successfully: {$backupFile}", ['size_bytes' => $size, 'hash' => $hash]);

        $deletedCount = $this->pruneOldBackups($backupDir);
        if ($deletedCount > 0) {
            $this->line("Pruned {$deletedCount} backup(s) older than {$this->retentionDays()} days.");
        }

        return Command::SUCCESS;
    }

    private function dumpPostgres(string $connection): int
    {
        $pg = PostgresToolResolver::resolvePostgresConfig($connection);
        if ($pg['database'] === '' || $pg['database'] === ':memory:') {
            $this->error('backup.wrong_engine');
            $this->error('This server uses Postgres. A sqlite file was not a backup of this database.');

            return Command::FAILURE;
        }

        $serverMajor = PostgresToolResolver::detectServerMajor($connection);
        $binary = PostgresToolResolver::resolve('pg_dump', $serverMajor);
        if ($binary === null || $binary === '') {
            $this->error('backup.wrong_engine');
            $this->error('Compatible pg_dump binary not found (server major: '.($serverMajor ?? 'unknown').').');

            return Command::FAILURE;
        }

        $backupDir = $this->backupDir();
        File::ensureDirectoryExists($backupDir);
        $backupFile = $backupDir.'/db_backup_'.now()->format('Y-m-d_His').'.dump';

        $args = [
            $binary,
            '--format=custom',
            '--no-owner',
            '--no-acl',
        ];
        if ($pg['host'] !== '') {
            $args[] = '-h';
            $args[] = $pg['host'];
        }
        if ($pg['port'] !== '') {
            $args[] = '-p';
            $args[] = $pg['port'];
        }
        if ($pg['username'] !== '') {
            $args[] = '-U';
            $args[] = $pg['username'];
        }
        $args[] = '-f';
        $args[] = $backupFile;
        $args[] = $pg['database'];

        $env = [];
        if ($pg['password'] !== '') {
            $env['PGPASSWORD'] = $pg['password'];
        }
        if ($pg['sslmode'] !== '') {
            $env['PGSSLMODE'] = $pg['sslmode'];
        }

        $process = new Process($args, null, $env !== [] ? $env : null, null, 3600);
        $process->run();

        if (! $process->isSuccessful() || ! File::exists($backupFile) || File::size($backupFile) < 1) {
            if (File::exists($backupFile)) {
                File::delete($backupFile);
            }
            $this->error('backup.pg_dump_failed');
            Log::error('Postgres backup failed', [
                'binary' => $binary,
                'exit_code' => $process->getExitCode(),
                'stderr' => mb_substr($process->getErrorOutput(), 0, 500),
            ]);

            return Command::FAILURE;
        }

        $hash = (string) hash_file('sha256', $backupFile);
        $this->writeSidecarAndTimestamp($backupDir, $backupFile, $hash);
        $this->offloadToRemoteDisk($backupFile, $hash);
        $this->pruneOldBackups($backupDir);

        $this->info('engine: pgsql');
        $this->info("Backup successfully written to: {$backupFile}");
        $this->line("SHA-256 Checksum: {$hash}");
        Log::info("Postgres backup created successfully: {$backupFile}", [
            'binary' => $binary,
            'size_bytes' => File::size($backupFile),
            'hash' => $hash,
        ]);

        return Command::SUCCESS;
    }

    private function backupDir(): string
    {
        return rtrim((string) config('backup.dir', storage_path('app/backups')), '/');
    }

    private function retentionDays(): int
    {
        $opt = $this->option('retention');
        if ($opt !== null && $opt !== '') {
            return max(1, (int) $opt);
        }

        try {
            $sched = PlatformConfig::all()['backup_schedule'] ?? null;
            if (is_array($sched) && isset($sched['retention_days'])) {
                return max(1, (int) $sched['retention_days']);
            }
        } catch (\Throwable) {
            // Fall back to static config when DB/cache is unavailable
        }

        return max(1, (int) config('backup.retention_days', 30));
    }

    private function writeSidecarAndTimestamp(string $backupDir, string $backupFile, string $hash): void
    {
        File::put("{$backupFile}.sha256", "{$hash}  ".basename($backupFile)."\n");
        File::put("{$backupDir}/latest_backup_timestamp.txt", (string) time());
    }

    private function offloadToRemoteDisk(string $backupFile, string $hash): void
    {
        $remoteDisk = trim((string) config('backup.disk', ''));
        if ($remoteDisk === '') {
            return;
        }

        try {
            $basename = basename($backupFile);
            $stream = fopen($backupFile, 'rb');
            if (is_resource($stream)) {
                try {
                    Storage::disk($remoteDisk)->put("backups/{$basename}", $stream);
                } finally {
                    fclose($stream);
                }
            }
            Storage::disk($remoteDisk)->put("backups/{$basename}.sha256", "{$hash}  {$basename}\n");
            $this->info("Uploaded backup to remote disk '{$remoteDisk}': backups/{$basename}");
        } catch (\Throwable $e) {
            Log::error("Failed to offload backup to remote disk '{$remoteDisk}': ".$e->getMessage());
            $this->warn("Remote backup upload failed ({$remoteDisk}): ".$e->getMessage());
        }
    }

    private function pruneOldBackups(string $backupDir): int
    {
        $cutoff = now()->subDays($this->retentionDays())->getTimestamp();
        $deletedCount = 0;

        foreach (File::files($backupDir) as $file) {
            if ($file->getMTime() < $cutoff && str_starts_with($file->getFilename(), 'db_backup_')) {
                File::delete($file->getPathname());
                $deletedCount++;
            }
        }

        return $deletedCount;
    }
}
