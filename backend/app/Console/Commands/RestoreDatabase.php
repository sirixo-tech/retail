<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Log;
use Symfony\Component\Process\Process;

class RestoreDatabase extends Command
{
    protected $signature = 'db:restore 
                            {file? : Specific path or filename of backup to restore} 
                            {--latest : Automatically restore the most recent backup} 
                            {--force : Force restore without interactive confirmation}';

    protected $description = 'Restores the database (PostgreSQL or SQLite) from a backup snapshot with integrity verification';

    public function handle(): int
    {
        $connection = (string) config('database.default');
        $driver = (string) config("database.connections.{$connection}.driver");
        $backupDir = rtrim((string) config('backup.dir', storage_path('app/backups')), '/');

        if (! File::isDirectory($backupDir)) {
            $this->error("Backups directory does not exist at: {$backupDir}");

            return Command::FAILURE;
        }

        if (app()->isProduction() && ! $this->option('force')) {
            $this->error('Refusing to run db:restore in production without explicit --force confirmation.');

            return Command::FAILURE;
        }

        $isMatch = static fn (\SplFileInfo $f): bool => str_starts_with($f->getFilename(), 'db_backup_')
            && ($driver === 'sqlite'
                ? str_ends_with($f->getFilename(), '.sqlite')
                : (str_ends_with($f->getFilename(), '.dump')
                    || str_ends_with($f->getFilename(), '.dump.gz')
                    || str_ends_with($f->getFilename(), '.sql.gz')));

        $allBackups = collect(File::files($backupDir))
            ->filter($isMatch)
            ->sortByDesc(fn ($f) => $f->getMTime())
            ->values();

        $selectedFile = null;
        $argumentFile = $this->argument('file');

        if ($argumentFile) {
            if (File::exists($argumentFile)) {
                $selectedFile = $argumentFile;
            } elseif (File::exists("{$backupDir}/".basename($argumentFile))) {
                $selectedFile = "{$backupDir}/".basename($argumentFile);
            } else {
                $this->error("Backup file not found: {$argumentFile}");

                return Command::FAILURE;
            }
        } elseif ($this->option('latest')) {
            if ($allBackups->isEmpty()) {
                $this->error("No {$driver} backup files found in {$backupDir}. Run 'php artisan db:backup' first.");

                return Command::FAILURE;
            }
            $selectedFile = $allBackups->first()->getPathname();
        } else {
            if ($allBackups->isEmpty()) {
                $this->error("No {$driver} backup files found in {$backupDir}. Run 'php artisan db:backup' first.");

                return Command::FAILURE;
            }
            $choices = [];
            foreach ($allBackups as $file) {
                $size = number_format($file->getSize() / 1024, 2).' KB';
                $date = date('Y-m-d H:i:s', $file->getMTime());
                $choices[$file->getFilename()] = "{$file->getFilename()} ({$size}, {$date})";
            }

            $chosenFilename = $this->choice(
                'Select a backup snapshot to restore:',
                array_keys($choices),
                0
            );

            $selectedFile = "{$backupDir}/{$chosenFilename}";
        }

        if (! File::exists($selectedFile) || File::size($selectedFile) < 64) {
            $this->error("Invalid or corrupted backup snapshot: {$selectedFile}");

            return Command::FAILURE;
        }

        // Verify SHA-256 sidecar if present
        $checksum = (string) hash_file('sha256', $selectedFile);
        $sidecar = "{$selectedFile}.sha256";
        if (File::exists($sidecar)) {
            $expected = trim(explode(' ', trim((string) File::get($sidecar)))[0] ?? '');
            if ($expected !== '' && ! hash_equals(strtolower($expected), strtolower($checksum))) {
                $this->error("Checksum verification failed for {$selectedFile}!");

                return Command::FAILURE;
            }
        }

        if ($driver === 'pgsql') {
            return $this->restorePostgres($connection, $selectedFile, $checksum);
        }

        if ($driver !== 'sqlite') {
            $this->error("Unsupported database driver for restore: {$driver}");

            return Command::FAILURE;
        }

        return $this->restoreSqlite($connection, $backupDir, $selectedFile, $checksum);
    }

    private function restoreSqlite(string $connection, string $backupDir, string $selectedFile, string $checksum): int
    {
        $dbPath = (string) config("database.connections.{$connection}.database", database_path('database.sqlite'));

        // Verify SQLite header magic bytes
        $handle = fopen($selectedFile, 'rb');
        $header = $handle ? (string) fread($handle, 16) : '';
        if (is_resource($handle)) {
            fclose($handle);
        }

        if (! str_starts_with($header, 'SQLite format 3')) {
            $this->error('The selected file is not a valid SQLite database format.');

            return Command::FAILURE;
        }

        $fileSizeFormatted = number_format(File::size($selectedFile) / 1024, 2).' KB';
        $this->warn('About to restore SQLite database from:');
        $this->line("  File: {$selectedFile}");
        $this->line("  Size: {$fileSizeFormatted}");
        $this->line("  SHA-256: {$checksum}");

        if (! $this->option('force') && ! $this->confirm('This will overwrite current live database tables. Do you want to proceed?', false)) {
            $this->info('Restore cancelled by user.');

            return Command::SUCCESS;
        }

        if (File::exists($dbPath)) {
            $safetySnapshot = "{$backupDir}/pre_restore_safety_".now()->format('Y-m-d_His').'.sqlite';
            $this->info("Creating safety pre-restore backup at: {$safetySnapshot}");
            try {
                copy($dbPath, $safetySnapshot);
            } catch (\Throwable $e) {
                $this->error('Could not create safety snapshot: '.$e->getMessage());

                return Command::FAILURE;
            }
        }

        $this->info('Applying backup snapshot to live database...');
        try {
            if (File::exists($dbPath)) {
                try {
                    $liveDb = new \PDO("sqlite:{$dbPath}");
                    $liveDb->exec('PRAGMA wal_checkpoint(TRUNCATE);');
                    unset($liveDb);
                } catch (\Throwable) {
                }
            }

            copy($selectedFile, $dbPath);
            @unlink("{$dbPath}-wal");
            @unlink("{$dbPath}-shm");

            $restoredDb = new \PDO("sqlite:{$dbPath}");
            $tableCount = (int) $restoredDb->query("SELECT count(*) FROM sqlite_master WHERE type='table'")->fetchColumn();
            unset($restoredDb);

            $this->info("Database restore completed successfully! ({$tableCount} tables restored)");
            Log::info("Database restored from backup: {$selectedFile}", ['tables' => $tableCount, 'checksum' => $checksum]);

            Artisan::call('optimize:clear');
            $this->line('Application cache and views refreshed.');

            return Command::SUCCESS;
        } catch (\Throwable $e) {
            $this->error('Database restore failed: '.$e->getMessage());
            Log::critical('Database restore failed: '.$e->getMessage(), ['exception' => $e]);

            return Command::FAILURE;
        }
    }

    private function restorePostgres(string $connection, string $selectedFile, string $checksum): int
    {
        $pg = $this->resolvePostgresConfig($connection);
        if ($pg['database'] === '') {
            $this->error('PostgreSQL database name is not configured.');

            return Command::FAILURE;
        }

        $isGzip = str_ends_with($selectedFile, '.gz');
        $isSqlGz = str_ends_with($selectedFile, '.sql.gz');

        $handle = fopen($selectedFile, 'rb');
        $header = $handle ? (string) fread($handle, 5) : '';
        if (is_resource($handle)) {
            fclose($handle);
        }

        if ($isGzip) {
            if (! str_starts_with($header, "\x1f\x8b")) {
                $this->error('The selected file is not a valid gzip archive.');

                return Command::FAILURE;
            }
        } elseif (! str_starts_with($header, 'PGDMP')) {
            $this->error('The selected file is not a valid PostgreSQL custom-format dump (PGDMP).');

            return Command::FAILURE;
        }

        $fileSizeFormatted = number_format(File::size($selectedFile) / 1024, 2).' KB';
        $this->warn("About to restore PostgreSQL database '{$pg['database']}' from:");
        $this->line("  File: {$selectedFile}");
        $this->line("  Size: {$fileSizeFormatted}");
        $this->line("  SHA-256: {$checksum}");

        if (! $this->option('force') && ! $this->confirm('This will overwrite current database tables. Do you want to proceed?', false)) {
            $this->info('Restore cancelled by user.');

            return Command::SUCCESS;
        }

        $env = [];
        if ($pg['password'] !== '') {
            $env['PGPASSWORD'] = $pg['password'];
        }
        if ($pg['sslmode'] !== '') {
            $env['PGSSLMODE'] = $pg['sslmode'];
        }

        $tempDecompressed = null;
        try {
            $targetFile = $selectedFile;
            if ($isGzip) {
                $tempDecompressed = tempnam(sys_get_temp_dir(), 'selfx_pgrestore_');
                if ($tempDecompressed === false) {
                    $this->error('Unable to allocate temporary file for decompression.');

                    return Command::FAILURE;
                }
                $gz = gzopen($selectedFile, 'rb');
                $out = fopen($tempDecompressed, 'wb');
                if (! $gz || ! $out) {
                    $this->error('Failed to decompress gzip backup.');

                    return Command::FAILURE;
                }
                while (! gzeof($gz)) {
                    fwrite($out, (string) gzread($gz, 65536));
                }
                gzclose($gz);
                fclose($out);
                $targetFile = $tempDecompressed;
            }

            if ($isSqlGz) {
                $binary = trim((string) shell_exec('command -v psql'));
                if ($binary === '') {
                    $this->error('psql binary not found on PATH.');

                    return Command::FAILURE;
                }
                $args = [$binary, '-v', 'ON_ERROR_STOP=1'];
                if ($pg['host'] !== '') {
                    array_push($args, '-h', $pg['host']);
                }
                if ($pg['port'] !== '') {
                    array_push($args, '-p', $pg['port']);
                }
                if ($pg['username'] !== '') {
                    array_push($args, '-U', $pg['username']);
                }
                array_push($args, '-d', $pg['database'], '-f', $targetFile);
            } else {
                $binary = trim((string) shell_exec('command -v pg_restore'));
                if ($binary === '') {
                    $this->error('pg_restore binary not found on PATH.');

                    return Command::FAILURE;
                }
                $args = [$binary, '--clean', '--if-exists', '--no-owner', '--no-acl'];
                if ($pg['host'] !== '') {
                    array_push($args, '-h', $pg['host']);
                }
                if ($pg['port'] !== '') {
                    array_push($args, '-p', $pg['port']);
                }
                if ($pg['username'] !== '') {
                    array_push($args, '-U', $pg['username']);
                }
                array_push($args, '-d', $pg['database'], $targetFile);
            }

            $process = new Process($args, null, $env !== [] ? $env : null, null, 3600);
            $process->run();

            if (! $process->isSuccessful()) {
                $this->error('PostgreSQL restore failed: '.trim($process->getErrorOutput()));
                Log::critical('PostgreSQL restore failed', [
                    'file' => $selectedFile,
                    'exit_code' => $process->getExitCode(),
                    'stderr' => mb_substr($process->getErrorOutput(), 0, 500),
                ]);

                return Command::FAILURE;
            }

            $tableCount = (int) DB::connection($connection)
                ->selectOne("SELECT COUNT(*) AS c FROM information_schema.tables WHERE table_schema = 'public'")
                ->c;

            $this->info("PostgreSQL restore completed successfully! ({$tableCount} public tables verified)");
            Log::info("PostgreSQL database restored from backup: {$selectedFile}", [
                'tables' => $tableCount,
                'checksum' => $checksum,
            ]);

            Artisan::call('optimize:clear');

            return Command::SUCCESS;
        } finally {
            if (is_string($tempDecompressed) && File::exists($tempDecompressed)) {
                @unlink($tempDecompressed);
            }
        }
    }

    /**
     * @return array{host: string, port: string, database: string, username: string, password: string, sslmode: string}
     */
    private function resolvePostgresConfig(string $connection): array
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
}
