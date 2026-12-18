<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\File;
use Symfony\Component\HttpFoundation\BinaryFileResponse;

class PlatformBackupController
{
    private const ALLOWED_EXTENSIONS = ['.sqlite', '.dump', '.dump.gz', '.sql.gz'];

    public function index(): JsonResponse
    {
        $backupDir = $this->backupDir();
        if (! File::isDirectory($backupDir)) {
            File::ensureDirectoryExists($backupDir);
        }

        $files = collect(File::files($backupDir))
            ->filter(fn ($f) => $this->isBackupFilename($f->getFilename()))
            ->sortByDesc(fn ($f) => $f->getMTime())
            ->values()
            ->map(function ($file) {
                $sizeBytes = $file->getSize();
                $path = $file->getPathname();
                $checksum = $this->readOrComputeChecksum($path, $sizeBytes);

                return [
                    'filename' => $file->getFilename(),
                    'engine' => str_ends_with($file->getFilename(), '.sqlite') ? 'sqlite' : 'pgsql',
                    'size_bytes' => $sizeBytes,
                    'size_formatted' => number_format($sizeBytes / 1024, 2).' KB',
                    'created_at' => date('c', $file->getMTime()),
                    'checksum' => $checksum,
                ];
            });

        return ApiResponse::ok([
            'backups' => $files,
            'total_count' => $files->count(),
            'database_driver' => config('database.default'),
            'auto_retention_days' => (int) config('backup.retention_days', 30),
        ]);
    }

    public function store(): JsonResponse
    {
        $connection = (string) config('database.default');
        $driver = (string) config("database.connections.{$connection}.driver");
        if (! in_array($driver, ['sqlite', 'pgsql'], true)) {
            return ApiResponse::error(
                'backup.wrong_engine',
                'This server uses Postgres. A sqlite file was not a backup of this database.',
                422,
            );
        }

        try {
            $exitCode = Artisan::call('db:backup', ['--retention' => (int) config('backup.retention_days', 30)]);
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

            return ApiResponse::ok([
                'message' => 'Database snapshot created successfully.',
                'output' => trim($output),
                'engine' => $driver,
            ], 201);
        } catch (\Throwable $e) {
            return ApiResponse::error('backup.failed', $e->getMessage(), 500);
        }
    }

    public function download(string $filename): BinaryFileResponse|JsonResponse
    {
        $safeName = basename($filename);
        $filePath = $this->backupDir()."/{$safeName}";

        if (! File::exists($filePath) || ! $this->isBackupFilename($safeName)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
        }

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

        $safeName = basename($data['filename']);
        $filePath = $this->backupDir()."/{$safeName}";

        if (! File::exists($filePath) || ! $this->isBackupFilename($safeName)) {
            return ApiResponse::error('resource.not_found', 'Backup snapshot not found.', 404);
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

            return ApiResponse::ok([
                'message' => 'Database successfully restored from snapshot.',
                'output' => trim($output),
            ]);
        } catch (\Throwable $e) {
            return ApiResponse::error('restore.failed', $e->getMessage(), 500);
        }
    }

    private function backupDir(): string
    {
        return rtrim((string) config('backup.dir', storage_path('app/backups')), '/');
    }

    private function isBackupFilename(string $filename): bool
    {
        if (! str_starts_with($filename, 'db_backup_')) {
            return false;
        }
        foreach (self::ALLOWED_EXTENSIONS as $ext) {
            if (str_ends_with($filename, $ext)) {
                return true;
            }
        }

        return false;
    }

    private function readOrComputeChecksum(string $filePath, int $sizeBytes): ?string
    {
        $sidecar = "{$filePath}.sha256";
        if (File::exists($sidecar)) {
            $content = trim((string) File::get($sidecar));
            $hash = trim(explode(' ', $content)[0] ?? '');
            if ($hash !== '') {
                return $hash;
            }
        }

        // Avoid blocking HTTP requests hashing multi-GB dumps on the fly
        if ($sizeBytes > 52_428_800) {
            return null;
        }

        $hash = (string) hash_file('sha256', $filePath);
        @File::put($sidecar, "{$hash}  ".basename($filePath)."\n");

        return $hash;
    }
}
