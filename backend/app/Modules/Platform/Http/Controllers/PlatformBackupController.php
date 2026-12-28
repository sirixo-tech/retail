<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\IsoTime;
use App\Support\PlatformConfig;
use App\Support\PostgresToolResolver;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Facades\Schema;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\Process\Process;

class PlatformBackupController
{
    private const ALLOWED_EXTENSIONS = ['.sqlite', '.dump', '.dump.gz', '.sql.gz'];

    private const RPO_HOURS = 26;

    public function index(): JsonResponse
    {
        $backupDir = $this->backupDir();
        if (! File::isDirectory($backupDir)) {
            File::ensureDirectoryExists($backupDir);
        }

        $activeDriver = $this->activeDatabaseDriver();
        $scheduleCfg = $this->resolveScheduleConfig();

        $files = collect(File::files($backupDir))
            ->filter(fn ($f) => $this->isBackupFilename($f->getFilename()))
            ->sortByDesc(fn ($f) => $f->getMTime())
            ->values()
            ->map(function ($file) use ($activeDriver) {
                $filename = $file->getFilename();
                $sizeBytes = (int) $file->getSize();
                $path = $file->getPathname();
                $checksumMeta = $this->readOrComputeChecksum($path, $sizeBytes);
                $engine = $this->fileEngine($filename);
                $sizeHuman = $this->formatBytes($sizeBytes);

                return [
                    'filename' => $filename,
                    'engine' => $engine,
                    'compatible' => $engine === $activeDriver,
                    'is_safety_backup' => $this->isSafetyBackup($filename),
                    'size_bytes' => $sizeBytes,
                    'size_human' => $sizeHuman,
                    'size_formatted' => $sizeHuman,
                    'created_at' => IsoTime::toIso(Carbon::createFromTimestampUTC($file->getMTime())),
                    'checksum' => $checksumMeta['checksum'],
                    'checksum_verified' => $checksumMeta['verified'],
                ];
            });

        $sla = $this->resolveSlaStatus($backupDir, $files->all());
        $backupDisk = trim((string) config('backup.disk', '')) ?: 'local';

        return ApiResponse::ok([
            'backups' => $files,
            'total_count' => $files->count(),
            'database_driver' => $activeDriver,
            'auto_retention_days' => $scheduleCfg['retention_days'],
            'retention_days' => $scheduleCfg['retention_days'],
            'schedule_time_ist' => $scheduleCfg['time_ist'],
            'schedule_enabled' => $scheduleCfg['enabled'],
            'backup_disk' => $backupDisk,
            'rpo_hours' => self::RPO_HOURS,
            'last_backup_at' => $sla['last_backup_at'],
            'sla_healthy' => $sla['sla_healthy'],
            'schedule' => $scheduleCfg,
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $driver = $this->activeDatabaseDriver();
        if (! in_array($driver, ['sqlite', 'pgsql'], true)) {
            return ApiResponse::error(
                'backup.wrong_engine',
                'This server uses Postgres. A sqlite file was not a backup of this database.',
                422,
            );
        }

        $scheduleCfg = $this->resolveScheduleConfig();

        try {
            $exitCode = Artisan::call('db:backup', ['--retention' => $scheduleCfg['retention_days']]);
            $output = Artisan::output();

            if ($exitCode !== 0) {
                if (str_contains($output, 'backup.wrong_engine')) {
                    return ApiResponse::error(
                        'backup.wrong_engine',
                        'This server uses Postgres. A sqlite file was not a backup of this database.',
                        422,
                    );
                }

                return ApiResponse::error('backup.failed', 'Database backup failed: '.trim($output), 500);
            }

            $this->writeAudit($request, 'platform.backups.created', null, [
                'engine' => $driver,
                'retention_days' => $scheduleCfg['retention_days'],
            ]);

            return ApiResponse::ok([
                'message' => 'Database snapshot created successfully.',
                'output' => trim($output),
                'engine' => $driver,
                'created_at' => IsoTime::toIso(now()),
            ], 201);
        } catch (\Throwable $e) {
            return ApiResponse::error('backup.failed', $e->getMessage(), 500);
        }
    }

    public function download(Request $request, string $filename): BinaryFileResponse|JsonResponse
    {
        if (! $this->isBackupFilename($filename)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $safeName = basename($filename);
        $filePath = $this->backupDir()."/{$safeName}";

        if (! File::exists($filePath)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $this->writeAudit($request, 'platform.backups.downloaded', null, [
            'filename' => $safeName,
            'size_bytes' => (int) File::size($filePath),
            'engine' => $this->fileEngine($safeName),
        ]);

        $contentType = match (true) {
            str_ends_with($safeName, '.sqlite') => 'application/x-sqlite3',
            str_ends_with($safeName, '.gz') => 'application/gzip',
            default => 'application/octet-stream',
        };

        return response()->download($filePath, $safeName, [
            'Content-Type' => $contentType,
        ]);
    }

    public function restore(Request $request): JsonResponse
    {
        $data = $request->validate([
            'filename' => ['required', 'string'],
        ]);

        $rawName = trim((string) $data['filename']);
        if (! $this->isBackupFilename($rawName)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $safeName = basename($rawName);
        $filePath = $this->backupDir()."/{$safeName}";

        if (! File::exists($filePath)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $activeDriver = $this->activeDatabaseDriver();
        $fileEngine = $this->fileEngine($safeName);
        if ($fileEngine !== $activeDriver) {
            return ApiResponse::error(
                'backup.incompatible_engine',
                "Cannot restore {$fileEngine} backup '{$safeName}' onto active {$activeDriver} database.",
                422,
            );
        }

        try {
            $exitCode = Artisan::call('db:restore', [
                'file' => $safeName,
                '--force' => true,
            ]);
            $output = Artisan::output();

            if ($exitCode !== 0) {
                return ApiResponse::error('restore.failed', 'Database restore failed: '.trim($output), 500);
            }

            $this->writeAudit($request, 'platform.backups.restored', null, [
                'filename' => $safeName,
                'engine' => $fileEngine,
            ]);

            return ApiResponse::ok([
                'message' => 'Database successfully restored from snapshot.',
                'filename' => $safeName,
                'output' => trim($output),
                'restored_at' => IsoTime::toIso(now()),
            ]);
        } catch (\Throwable $e) {
            return ApiResponse::error('restore.failed', $e->getMessage(), 500);
        }
    }

    public function destroy(Request $request, string $filename): JsonResponse
    {
        if (! $this->isBackupFilename($filename)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $safeName = basename($filename);
        $filePath = $this->backupDir()."/{$safeName}";
        if (! File::exists($filePath)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $isSafety = $this->isSafetyBackup($safeName);
        $confirmed = $request->boolean('confirm_safety_delete')
            || $request->boolean('confirm')
            || $request->boolean('force');
        if ($isSafety && ! $confirmed) {
            return ApiResponse::error(
                'backup.safety_protected',
                'Pre-restore safety backups are protected from accidental deletion. Pass confirm_safety_delete=true to delete.',
                422,
            );
        }

        $sizeBytes = (int) File::size($filePath);
        File::delete($filePath);
        $sidecar = "{$filePath}.sha256";
        if (File::exists($sidecar)) {
            File::delete($sidecar);
        }

        $this->writeAudit($request, 'platform.backups.deleted', null, [
            'filename' => $safeName,
            'is_safety_backup' => $isSafety,
            'size_bytes' => $sizeBytes,
        ]);

        return ApiResponse::ok([
            'deleted' => true,
            'filename' => $safeName,
            'deleted_at' => IsoTime::toIso(now()),
        ]);
    }

    public function verify(Request $request, string $filename): JsonResponse
    {
        if (! $this->isBackupFilename($filename)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $safeName = basename($filename);
        $filePath = $this->backupDir()."/{$safeName}";
        if (! File::exists($filePath)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

        $fileEngine = $this->fileEngine($safeName);
        $actualChecksum = (string) hash_file('sha256', $filePath);
        $sidecarPath = "{$filePath}.sha256";
        $sidecarPresent = File::exists($sidecarPath);
        $checksumMatch = true;
        $detailsParts = [];

        if ($sidecarPresent) {
            $expected = trim(explode(' ', trim((string) File::get($sidecarPath)))[0] ?? '');
            if ($expected === '' || ! hash_equals(strtolower($expected), strtolower($actualChecksum))) {
                $checksumMatch = false;
                $detailsParts[] = 'SHA-256 sidecar mismatch (file may be tampered or corrupted).';
            } else {
                $detailsParts[] = 'SHA-256 sidecar verified.';
            }
        } else {
            $detailsParts[] = 'No .sha256 sidecar found; computed live SHA-256.';
        }

        $integrityOk = false;
        $tableCount = 0;

        if ($fileEngine === 'sqlite') {
            $sqliteResult = $this->verifySqliteFile($filePath);
            $integrityOk = $sqliteResult['ok'];
            $tableCount = $sqliteResult['table_count'];
            $detailsParts[] = $sqliteResult['detail'];
        } else {
            $pgResult = $this->verifyPostgresFile($filePath, $safeName);
            $integrityOk = $pgResult['ok'];
            $tableCount = $pgResult['table_count'];
            $detailsParts[] = $pgResult['detail'];
        }

        $verified = $checksumMatch && $integrityOk;
        $verifiedAt = IsoTime::toIso(now());
        $details = implode(' ', $detailsParts);

        $this->writeAudit($request, 'platform.backups.verified', null, [
            'filename' => $safeName,
            'engine' => $fileEngine,
            'verified' => $verified,
            'checksum_match' => $sidecarPresent ? $checksumMatch : null,
            'table_count' => $tableCount,
        ]);

        return ApiResponse::ok([
            'filename' => $safeName,
            'engine' => $fileEngine,
            'verified' => $verified,
            'checksum' => $actualChecksum,
            'checksum_match' => $sidecarPresent ? $checksumMatch : null,
            'sidecar_present' => $sidecarPresent,
            'integrity_ok' => $integrityOk,
            'table_count' => $tableCount,
            'details' => $details,
            'verified_at' => $verifiedAt,
        ]);
    }

    public function schedule(Request $request): JsonResponse
    {
        $backupDir = $this->backupDir();
        $scheduleCfg = $this->resolveScheduleConfig();
        $sla = $this->resolveSlaStatus($backupDir, []);
        $backupDisk = trim((string) config('backup.disk', '')) ?: 'local';

        return ApiResponse::ok([
            'time_ist' => $scheduleCfg['time_ist'],
            'retention_days' => $scheduleCfg['retention_days'],
            'enabled' => $scheduleCfg['enabled'],
            'updated_at' => $scheduleCfg['updated_at'],
            'backup_disk' => $backupDisk,
            'rpo_hours' => self::RPO_HOURS,
            'last_backup_at' => $sla['last_backup_at'],
            'sla_healthy' => $sla['sla_healthy'],
        ]);
    }

    public function updateSchedule(Request $request): JsonResponse
    {
        $data = $request->validate([
            'time_ist' => ['required', 'string', 'regex:/^(?:[01]\d|2[0-3]):[0-5]\d$/'],
            'retention_days' => ['required', 'integer', 'min:1', 'max:365'],
            'enabled' => ['required', 'boolean'],
        ]);

        $nowIso = IsoTime::toIso(now());
        $nextSchedule = [
            'time_ist' => trim((string) $data['time_ist']),
            'retention_days' => (int) $data['retention_days'],
            'enabled' => (bool) $data['enabled'],
            'updated_at' => $nowIso,
        ];

        $cfg = PlatformConfig::all();
        $cfg['backup_schedule'] = $nextSchedule;
        PlatformConfig::put($cfg);

        $this->writeAudit($request, 'platform.backups.schedule_updated', null, $nextSchedule);

        $backupDir = $this->backupDir();
        $sla = $this->resolveSlaStatus($backupDir, []);
        $backupDisk = trim((string) config('backup.disk', '')) ?: 'local';

        return ApiResponse::ok(array_merge($nextSchedule, [
            'backup_disk' => $backupDisk,
            'rpo_hours' => self::RPO_HOURS,
            'last_backup_at' => $sla['last_backup_at'],
            'sla_healthy' => $sla['sla_healthy'],
            'saved' => true,
        ]));
    }

    private function backupDir(): string
    {
        return rtrim((string) config('backup.dir', storage_path('app/backups')), '/');
    }

    private function activeDatabaseDriver(): string
    {
        $connection = (string) config('database.default');

        return (string) config("database.connections.{$connection}.driver", $connection);
    }

    private function fileEngine(string $filename): string
    {
        return str_ends_with($filename, '.sqlite') ? 'sqlite' : 'pgsql';
    }

    private function isSafetyBackup(string $filename): bool
    {
        return str_starts_with($filename, 'pre_restore_safety_');
    }

    private function isBackupFilename(string $filename): bool
    {
        if (
            $filename === ''
            || basename($filename) !== $filename
            || str_contains($filename, '..')
            || str_contains($filename, '/')
            || str_contains($filename, '\\')
        ) {
            return false;
        }

        if (! str_starts_with($filename, 'db_backup_') && ! str_starts_with($filename, 'pre_restore_safety_')) {
            return false;
        }

        foreach (self::ALLOWED_EXTENSIONS as $ext) {
            if (str_ends_with($filename, $ext)) {
                return true;
            }
        }

        return false;
    }

    /**
     * Always returns a string checksum (never null) plus a boolean `verified` indicator.
     *
     * @return array{checksum: string, verified: bool}
     */
    private function readOrComputeChecksum(string $filePath, int $sizeBytes): array
    {
        $sidecar = "{$filePath}.sha256";
        if (File::exists($sidecar)) {
            $content = trim((string) File::get($sidecar));
            $hash = trim(explode(' ', $content)[0] ?? '');
            if ($hash !== '') {
                return ['checksum' => $hash, 'verified' => true];
            }
        }

        // Avoid blocking HTTP list requests hashing multi-50MB dumps on the fly;
        // return empty string (never null) and mark checksum_verified=false until explicitly verified.
        if ($sizeBytes > 52_428_800) {
            return ['checksum' => '', 'verified' => false];
        }

        $hash = (string) hash_file('sha256', $filePath);
        @File::put($sidecar, "{$hash}  ".basename($filePath)."\n");

        return ['checksum' => $hash, 'verified' => $hash !== ''];
    }

    private function formatBytes(int $bytes): string
    {
        if ($bytes < 1024) {
            return $bytes.' B';
        }
        if ($bytes < 1048576) {
            return number_format($bytes / 1024, 1).' KB';
        }
        if ($bytes < 1073741824) {
            return number_format($bytes / 1048576, 1).' MB';
        }

        return number_format($bytes / 1073741824, 2).' GB';
    }

    /**
     * @return array{time_ist: string, retention_days: int, enabled: bool, updated_at: ?string}
     */
    private function resolveScheduleConfig(): array
    {
        $stored = PlatformConfig::all()['backup_schedule'] ?? [];
        $sched = is_array($stored) ? $stored : [];

        $timeIst = is_string($sched['time_ist'] ?? null) && preg_match('/^(?:[01]\d|2[0-3]):[0-5]\d$/', $sched['time_ist']) === 1
            ? $sched['time_ist']
            : '02:30';
        $retentionDays = isset($sched['retention_days'])
            ? max(1, min(365, (int) $sched['retention_days']))
            : max(1, (int) config('backup.retention_days', 30));
        $enabled = array_key_exists('enabled', $sched) ? (bool) $sched['enabled'] : true;
        $updatedAt = isset($sched['updated_at']) ? IsoTime::toIso($sched['updated_at']) : null;

        return [
            'time_ist' => $timeIst,
            'retention_days' => $retentionDays,
            'enabled' => $enabled,
            'updated_at' => $updatedAt,
        ];
    }

    /**
     * @param  array<int, array<string, mixed>>  $listedFiles
     * @return array{last_backup_at: ?string, sla_healthy: bool}
     */
    private function resolveSlaStatus(string $backupDir, array $listedFiles): array
    {
        $lastTs = null;
        $marker = "{$backupDir}/latest_backup_timestamp.txt";
        if (File::exists($marker)) {
            $raw = trim((string) File::get($marker));
            if (is_numeric($raw) && (int) $raw > 0) {
                $lastTs = (int) $raw;
            }
        }

        if ($lastTs === null && File::isDirectory($backupDir)) {
            foreach (File::files($backupDir) as $f) {
                if (str_starts_with($f->getFilename(), 'db_backup_') && $this->isBackupFilename($f->getFilename())) {
                    $mt = $f->getMTime();
                    if ($lastTs === null || $mt > $lastTs) {
                        $lastTs = $mt;
                    }
                }
            }
        }

        if ($lastTs === null) {
            return [
                'last_backup_at' => null,
                'sla_healthy' => false,
            ];
        }

        $maxAgeSeconds = self::RPO_HOURS * 3600;

        return [
            'last_backup_at' => IsoTime::toIso(Carbon::createFromTimestampUTC($lastTs)),
            'sla_healthy' => (time() - $lastTs) <= $maxAgeSeconds,
        ];
    }

    /**
     * @return array{ok: bool, table_count: int, detail: string}
     */
    private function verifySqliteFile(string $filePath): array
    {
        $handle = fopen($filePath, 'rb');
        $header = $handle ? (string) fread($handle, 16) : '';
        if (is_resource($handle)) {
            fclose($handle);
        }

        if (! str_starts_with($header, 'SQLite format 3')) {
            return [
                'ok' => false,
                'table_count' => 0,
                'detail' => 'Invalid SQLite file header.',
            ];
        }

        try {
            $pdo = new \PDO("sqlite:{$filePath}");
            $check = strtolower(trim((string) $pdo->query('PRAGMA integrity_check')->fetchColumn()));
            $tableCount = (int) $pdo->query("SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")->fetchColumn();
            unset($pdo);

            if ($check !== 'ok') {
                return [
                    'ok' => false,
                    'table_count' => $tableCount,
                    'detail' => "SQLite PRAGMA integrity_check failed: {$check}",
                ];
            }

            return [
                'ok' => true,
                'table_count' => $tableCount,
                'detail' => "SQLite PRAGMA integrity_check passed ({$tableCount} tables).",
            ];
        } catch (\Throwable $e) {
            return [
                'ok' => false,
                'table_count' => 0,
                'detail' => 'SQLite verification error: '.$e->getMessage(),
            ];
        }
    }

    /**
     * @return array{ok: bool, table_count: int, detail: string}
     */
    private function verifyPostgresFile(string $filePath, string $safeName): array
    {
        $isGzip = str_ends_with($safeName, '.gz');
        $isSqlGz = str_ends_with($safeName, '.sql.gz');

        $handle = fopen($filePath, 'rb');
        $header = $handle ? (string) fread($handle, 5) : '';
        if (is_resource($handle)) {
            fclose($handle);
        }

        if ($isGzip) {
            if (! str_starts_with($header, "\x1f\x8b")) {
                return ['ok' => false, 'table_count' => 0, 'detail' => 'Invalid gzip archive header.'];
            }
        } elseif (! str_starts_with($header, 'PGDMP')) {
            return ['ok' => false, 'table_count' => 0, 'detail' => 'Invalid PostgreSQL custom-format dump header (expected PGDMP).'];
        }

        if ($isSqlGz) {
            $gz = @gzopen($filePath, 'rb');
            if (! $gz) {
                return ['ok' => false, 'table_count' => 0, 'detail' => 'Unable to open .sql.gz stream.'];
            }
            $tableCount = 0;
            while (! gzeof($gz)) {
                $line = (string) gzgets($gz, 8192);
                if (preg_match('/^\s*CREATE\s+TABLE\b/i', $line) === 1) {
                    $tableCount++;
                }
            }
            gzclose($gz);

            return [
                'ok' => true,
                'table_count' => $tableCount,
                'detail' => "Gzip SQL stream readable ({$tableCount} CREATE TABLE statements).",
            ];
        }

        $pgRestore = PostgresToolResolver::resolve('pg_restore', PostgresToolResolver::detectServerMajor());
        if ($pgRestore === null || $pgRestore === '') {
            return [
                'ok' => false,
                'table_count' => 0,
                'detail' => 'pg_restore binary not found on server to inspect dump table of contents.',
            ];
        }

        $tempDecompressed = null;
        try {
            $targetFile = $filePath;
            if ($isGzip) {
                $tempDecompressed = tempnam(sys_get_temp_dir(), 'selfx_pgverify_');
                if ($tempDecompressed === false) {
                    return ['ok' => false, 'table_count' => 0, 'detail' => 'Unable to allocate temp file for verification.'];
                }
                $gz = gzopen($filePath, 'rb');
                $out = fopen($tempDecompressed, 'wb');
                if (! $gz || ! $out) {
                    return ['ok' => false, 'table_count' => 0, 'detail' => 'Failed to decompress .dump.gz archive.'];
                }
                while (! gzeof($gz)) {
                    fwrite($out, (string) gzread($gz, 65536));
                }
                gzclose($gz);
                fclose($out);
                $targetFile = $tempDecompressed;
            }

            $process = new Process([$pgRestore, '--list', $targetFile], null, null, null, 120);
            $process->run();
            if (! $process->isSuccessful()) {
                return [
                    'ok' => false,
                    'table_count' => 0,
                    'detail' => 'pg_restore --list failed: '.trim(mb_substr($process->getErrorOutput(), 0, 300)),
                ];
            }

            $listOutput = $process->getOutput();
            $tableCount = preg_match_all('/\bTABLE\s+DATA\b/', $listOutput);
            if ($tableCount === 0) {
                $tableCount = preg_match_all('/\bTABLE\s+public\b/', $listOutput);
            }

            return [
                'ok' => true,
                'table_count' => (int) $tableCount,
                'detail' => "pg_restore --list succeeded ({$tableCount} tables in archive).",
            ];
        } finally {
            if (is_string($tempDecompressed) && File::exists($tempDecompressed)) {
                @unlink($tempDecompressed);
            }
        }
    }

    /**
     * @param  array<string, mixed>  $meta
     */
    private function writeAudit(Request $request, string $action, ?string $subjectId, array $meta): void
    {
        if (! Schema::hasTable('audit_logs')) {
            return;
        }
        AuditLog::write(
            null,
            $request->user()?->id ? (string) $request->user()->id : null,
            $action,
            $subjectId,
            $meta
        );
    }
}
