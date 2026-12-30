<?php

namespace App\Modules\Platform\Http\Controllers;

use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\ErrorCode;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\Response;

class PlatformAppController
{
    public const CHUNK_SIZE_BYTES = 1572864; // 1.5 MB

    public const MAX_UPLOAD_BYTES = 536870912; // 512 MB

    public const MAX_CHUNKS = 512;

    public const UPLOAD_EXPIRES_SECONDS = 3600;

    private const STALE_UPLOAD_MAX_AGE_SECONDS = 7200;

    /** @var array<string, list<string>> */
    public const PLATFORM_EXTENSIONS = [
        'android' => ['apk', 'aab'],
        'windows' => ['exe', 'msi', 'msix', 'msixbundle', 'zip'],
        'macos' => ['dmg', 'pkg', 'zip'],
        'linux' => ['appimage', 'deb', 'rpm', 'tar.gz', 'tgz', 'zip'],
        'ios' => ['ipa', 'zip'],
        'web' => ['zip'],
    ];

    /**
     * @return list<array<string, mixed>>
     */
    private function defaultApps(): array
    {
        return [
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-desktop-pos',
                'name' => 'SelfX Desktop POS Terminal',
                'tag' => 'System',
                'category' => 'Retail POS',
                'description' => 'High-speed Windows & macOS checkout terminal with offline SQLite sync, laser barcode scanner, weighing scale COM port, and thermal receipt printing.',
                'is_active' => true,
                'platforms' => ['windows', 'macos'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 1,
                'icon' => 'monitor',
                'color' => '#ea580c',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-android-pos',
                'name' => 'SelfX Android Handheld POS',
                'tag' => 'System',
                'category' => 'Mobile Billing',
                'description' => 'Mobile billing and counter companion for Android handheld terminals (Sunmi, PAX, iMin) with camera barcode scanner and thermal printing.',
                'is_active' => true,
                'platforms' => ['android'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 2,
                'icon' => 'smartphone',
                'color' => '#10b981',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-warehouse-scanner',
                'name' => 'SelfX Warehouse & Stock Scanner',
                'tag' => 'System',
                'category' => 'Inventory & Warehouse',
                'description' => 'Rugged barcode, QR, and batch-expiry handheld scanner for Goods Received Notes (GRN), inter-branch stock transfers, and store counts.',
                'is_active' => true,
                'platforms' => ['android', 'windows'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 3,
                'icon' => 'package',
                'color' => '#f59e0b',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-store-manager',
                'name' => 'SelfX Store Manager Mobile',
                'tag' => 'System',
                'category' => 'Executive Analytics',
                'description' => 'Real-time executive store dashboard, live register cash counts, low-stock warnings, and staff shift oversight.',
                'is_active' => true,
                'platforms' => ['android'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 4,
                'icon' => 'analytics',
                'color' => '#ec4899',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-kiosk',
                'name' => 'SelfX Customer Self-Checkout Kiosk',
                'tag' => 'System',
                'category' => 'Self-Checkout',
                'description' => 'Touchscreen retail kiosk enabling customers to scan item barcodes, apply loyalty discounts, and pay via dynamic UPI / card.',
                'is_active' => true,
                'platforms' => ['android', 'windows'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 5,
                'icon' => 'tablet',
                'color' => '#6366f1',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-customer',
                'name' => 'SelfX Customer App',
                'tag' => 'System',
                'category' => 'Online Storefront',
                'description' => 'Native Android & iOS shopping app for browse-and-order storefronts, live delivery tracking, loyalty wallet, and digital receipts.',
                'is_active' => true,
                'platforms' => ['android', 'ios'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 6,
                'icon' => 'shopping-bag',
                'color' => '#0ea5e9',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-driver',
                'name' => 'SelfX Delivery Driver App',
                'tag' => 'System',
                'category' => 'Delivery & Logistics',
                'description' => 'Turn-by-turn dispatch companion for delivery riders with proof-of-delivery capture, live GPS tracking, and COD settlement.',
                'is_active' => true,
                'platforms' => ['android', 'ios'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 7,
                'icon' => 'truck',
                'color' => '#8b5cf6',
                'created_at' => now(),
                'updated_at' => now(),
            ],
            [
                'id' => (string) Str::uuid(),
                'key' => 'selfx-print-agent',
                'name' => 'SelfX Local Print Agent',
                'tag' => 'System',
                'category' => 'Hardware Bridge',
                'description' => 'Lightweight Windows, macOS & Linux background bridge for silent USB, LAN, and Bluetooth ESC/POS thermal receipt and KOT printing.',
                'is_active' => true,
                'platforms' => ['windows', 'macos', 'linux'],
                'download_links' => [],
                'in_app_updates' => [],
                'sort_order' => 8,
                'icon' => 'printer',
                'color' => '#14b8a6',
                'created_at' => now(),
                'updated_at' => now(),
            ],
        ];
    }

    public function index(): JsonResponse
    {
        $this->ensureDefaultsIfEmpty();

        $apps = DB::table('platform_apps')
            ->orderBy('sort_order')
            ->get()
            ->map(fn (object $row): array => $this->formatAppRow($row));

        return ApiResponse::ok([
            'apps' => $apps,
            'summary' => [
                'total_apps' => $apps->count(),
                'live_links' => $apps->reduce(fn ($acc, $app) => $acc + count($app['download_links']), 0),
                'updates_ready' => $apps->reduce(fn ($acc, $app) => $acc + count($app['in_app_updates']), 0),
            ],
            'page_copy' => [
                'title' => 'Download Companion Apps',
                'description' => 'Download official native apps, desktop bridges, and tablet kiosk installers for your retail store counters.',
            ],
        ]);
    }

    public function publicIndex(Request $request): Response
    {
        $this->ensureDefaultsIfEmpty();

        $apps = DB::table('platform_apps')
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->get()
            ->map(fn (object $row): array => $this->formatPublicAppRow($row, $request))
            ->values();

        $payload = [
            'apps' => $apps->all(),
            'summary' => [
                'total_apps' => $apps->count(),
                'live_links' => $apps->reduce(fn ($acc, $app) => $acc + count($app['download_links']), 0),
                'updates_ready' => $apps->reduce(fn ($acc, $app) => $acc + count($app['in_app_updates']), 0),
            ],
            'page_copy' => [
                'title' => 'Download Companion Apps',
                'description' => 'Download official native apps, desktop bridges, and tablet kiosk installers for your retail store counters.',
            ],
        ];

        $etag = '"'.sha1(json_encode($payload) ?: '').'"';
        if ($this->etagMatches($request, $etag)) {
            return response('', 304)
                ->header('Cache-Control', 'no-cache, must-revalidate')
                ->header('ETag', $etag);
        }

        return ApiResponse::ok($payload)
            ->header('Cache-Control', 'no-cache, must-revalidate')
            ->header('ETag', $etag);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate($this->appValidationRules(isUpdate: false));

        $id = (string) Str::uuid();
        $baseKey = ! empty($data['key']) ? Str::slug($data['key']) : Str::slug($data['name']);
        if (empty($baseKey)) {
            $baseKey = 'app-'.time();
        }
        $key = $baseKey;
        $counter = 1;
        while (DB::table('platform_apps')->where('key', $key)->exists()) {
            $key = $baseKey.'-'.$counter;
            $counter++;
        }

        $platforms = $this->normalizePlatformList($data['platforms'] ?? ['android']);
        $downloadLinks = $this->normalizeDownloadLinks($data['download_links'] ?? []);
        $inAppUpdates = $this->normalizeInAppUpdates($data['in_app_updates'] ?? []);

        DB::table('platform_apps')->insert([
            'id' => $id,
            'key' => $key,
            'name' => $data['name'],
            'tag' => $data['tag'] ?? 'Custom',
            'category' => $data['category'] ?? 'app-'.time(),
            'description' => $data['description'] ?? 'Custom retail companion app',
            'is_active' => isset($data['is_active']) ? (bool) $data['is_active'] : true,
            'platforms' => json_encode($platforms),
            'download_links' => json_encode($downloadLinks),
            'in_app_updates' => json_encode($inAppUpdates),
            'icon' => $data['icon'] ?? 'monitor',
            'color' => $data['color'] ?? null,
            'sort_order' => (DB::table('platform_apps')->max('sort_order') ?? 0) + 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        AuditLog::write(null, $request->user()?->id ? (string) $request->user()->id : null, 'platform.app_created', $id, [
            'key' => $key,
            'name' => $data['name'],
            'platforms' => $platforms,
        ]);

        return ApiResponse::ok(['id' => $id, 'key' => $key], 201);
    }

    public function destroy(Request $request, string $id): JsonResponse
    {
        $app = $this->findApp($id);
        if ($app) {
            $oldManagedPaths = $this->collectManagedPathsFromAppRow($app);
            DB::table('platform_apps')->where('id', $app->id)->delete();
            $this->deleteUnreferencedManagedPaths($oldManagedPaths);

            AuditLog::write(null, $request->user()?->id ? (string) $request->user()->id : null, 'platform.app_deleted', (string) $app->id, [
                'key' => (string) $app->key,
                'name' => (string) $app->name,
            ]);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    public function update(Request $request, string $id): JsonResponse
    {
        $app = $this->findApp($id);
        if (! $app) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'App not found', 404);
        }

        $data = $request->validate($this->appValidationRules(isUpdate: true));

        $oldManagedPaths = $this->collectManagedPathsFromAppRow($app);

        $update = ['updated_at' => now()];
        if (isset($data['name'])) {
            $update['name'] = $data['name'];
        }
        if (isset($data['category'])) {
            $update['category'] = $data['category'];
        }
        if (isset($data['description'])) {
            $update['description'] = $data['description'];
        }
        if (isset($data['is_active'])) {
            $update['is_active'] = $data['is_active'];
        }
        if (array_key_exists('platforms', $data) && is_array($data['platforms'])) {
            $update['platforms'] = json_encode($this->normalizePlatformList($data['platforms']));
        }
        if (array_key_exists('download_links', $data) && is_array($data['download_links'])) {
            $update['download_links'] = json_encode($this->normalizeDownloadLinks($data['download_links']));
        }
        if (array_key_exists('in_app_updates', $data) && is_array($data['in_app_updates'])) {
            $update['in_app_updates'] = json_encode($this->normalizeInAppUpdates($data['in_app_updates']));
        }
        if (isset($data['sort_order'])) {
            $update['sort_order'] = $data['sort_order'];
        }
        if (array_key_exists('icon', $data)) {
            $update['icon'] = $data['icon'];
        }
        if (array_key_exists('color', $data)) {
            $update['color'] = $data['color'];
        }

        DB::table('platform_apps')->where('id', $app->id)->update($update);

        if (isset($update['download_links']) || isset($update['in_app_updates'])) {
            $updatedRow = $this->findApp((string) $app->id);
            $newManagedPaths = $updatedRow ? $this->collectManagedPathsFromAppRow($updatedRow) : [];
            $orphans = array_values(array_diff($oldManagedPaths, $newManagedPaths));
            $this->deleteUnreferencedManagedPaths($orphans);
        }

        AuditLog::write(null, $request->user()?->id ? (string) $request->user()->id : null, 'platform.app_updated', (string) $app->id, [
            'key' => (string) $app->key,
            'name' => (string) ($update['name'] ?? $app->name),
            'updated_fields' => array_values(array_diff(array_keys($update), ['updated_at'])),
        ]);

        return ApiResponse::ok(['updated' => true]);
    }

    public function toggle(Request $request, string $id): JsonResponse
    {
        $app = $this->findApp($id);
        if (! $app) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'App not found', 404);
        }

        $nextState = ! $app->is_active;
        DB::table('platform_apps')->where('id', $app->id)->update([
            'is_active' => $nextState,
            'updated_at' => now(),
        ]);

        AuditLog::write(null, $request->user()?->id ? (string) $request->user()->id : null, 'platform.app_toggled', (string) $app->id, [
            'key' => (string) $app->key,
            'is_active' => $nextState,
        ]);

        return ApiResponse::ok(['is_active' => $nextState]);
    }

    public function restoreDefaults(Request $request): JsonResponse
    {
        $orphanedPaths = DB::transaction(function (): array {
            $existingRows = DB::table('platform_apps')->get(['download_links', 'in_app_updates']);
            $paths = [];
            foreach ($existingRows as $row) {
                $paths = array_merge($paths, $this->collectManagedPathsFromAppRow($row));
            }
            DB::table('platform_apps')->delete();
            $this->seedDefaults();

            return array_values(array_unique($paths));
        });

        $this->deleteUnreferencedManagedPaths($orphanedPaths);

        AuditLog::write(null, $request->user()?->id ? (string) $request->user()->id : null, 'platform.apps_restored_defaults', null, [
            'restored_count' => count($this->defaultApps()),
        ]);

        return ApiResponse::ok(['restored' => true]);
    }

    public function checkUpdate(Request $request): Response
    {
        $appKey = trim((string) $request->query('app', ''));
        $platform = strtolower(trim((string) $request->query('platform', 'android')));
        $currentVersion = trim((string) $request->query('version', '1.0.0')) ?: '1.0.0';

        if ($appKey === '') {
            return ApiResponse::ok(['update_available' => false]);
        }

        $app = DB::table('platform_apps')
            ->where('is_active', true)
            ->where(function ($q) use ($appKey) {
                $q->where('key', $appKey)->orWhere('name', $appKey);
            })
            ->first();

        if (! $app) {
            return ApiResponse::ok(['update_available' => false]);
        }

        if (! $this->isPlatformEnabledOnApp($app, $platform)) {
            return ApiResponse::ok(['update_available' => false]);
        }

        $updates = json_decode($app->in_app_updates ?? '[]', true) ?: [];
        $target = null;
        foreach ($updates as $up) {
            if (is_array($up) && strtolower(trim((string) ($up['platform'] ?? ''))) === $platform) {
                $target = $up;
                break;
            }
        }

        if (! $target || ($target['enabled'] ?? true) === false || empty($target['version'])) {
            return ApiResponse::ok(['update_available' => false]);
        }

        $downloadLinks = json_decode($app->download_links ?? '[]', true) ?: [];
        $downloadUrl = null;
        $storeUrl = null;
        $sha256 = null;
        foreach ($downloadLinks as $dl) {
            if (is_array($dl) && strtolower(trim((string) ($dl['platform'] ?? ''))) === $platform) {
                if (($dl['enabled'] ?? true) === false) {
                    return ApiResponse::ok(['update_available' => false]);
                }
                $downloadUrl = self::resolveAbsoluteDownloadUrl(
                    isset($dl['url']) && is_string($dl['url']) ? $dl['url'] : null,
                    $request
                );
                $storeUrl = isset($dl['store_url']) && is_string($dl['store_url']) && trim($dl['store_url']) !== ''
                    ? trim($dl['store_url'])
                    : null;
                $sha256 = isset($dl['sha256']) && is_string($dl['sha256']) && trim($dl['sha256']) !== ''
                    ? trim($dl['sha256'])
                    : null;
                break;
            }
        }

        if ($downloadUrl === null && ! empty($target['download_url']) && is_string($target['download_url'])) {
            $downloadUrl = self::resolveAbsoluteDownloadUrl($target['download_url'], $request);
        }
        if ($sha256 === null && ! empty($target['sha256']) && is_string($target['sha256'])) {
            $sha256 = trim($target['sha256']);
        }

        $latestVersion = trim((string) $target['version']);
        $minVersion = trim((string) ($target['min_version'] ?? ''));
        $cmpCurrent = ltrim($currentVersion, 'vV');
        $cmpLatest = ltrim($latestVersion, 'vV');
        $cmpMin = ltrim($minVersion, 'vV');
        $belowMin = $cmpMin !== '' && version_compare($cmpCurrent, $cmpMin, '<');
        $hasUpdate = $belowMin || version_compare($cmpLatest, $cmpCurrent, '>');
        $forceUpdate = $hasUpdate && ($belowMin || (bool) ($target['force'] ?? $target['force_update'] ?? false));

        $payload = [
            'update_available' => $hasUpdate,
            'current_version' => $currentVersion,
            'latest_version' => $latestVersion,
            'min_version' => $minVersion !== '' ? $minVersion : null,
            'force_update' => $forceUpdate,
            'rollout_pct' => (int) ($target['rollout_pct'] ?? 100),
            'notes' => (string) ($target['notes'] ?? $target['release_notes'] ?? ''),
            'download_url' => $downloadUrl,
            'store_url' => $storeUrl,
            'sha256' => $sha256,
        ];
        $etag = '"'.sha1(json_encode($payload) ?: '').'"';

        if ($this->etagMatches($request, $etag)) {
            return response('', 304)
                ->header('Cache-Control', 'public, max-age=120')
                ->header('ETag', $etag);
        }

        return ApiResponse::ok($payload)
            ->header('Cache-Control', 'public, max-age=120')
            ->header('ETag', $etag);
    }

    public function uploadInit(Request $request, string $id): JsonResponse
    {
        $app = $this->findApp($id);
        if (! $app) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'App not found', 404);
        }

        $data = $request->validate([
            'platform' => ['required', 'string', 'in:android,windows,macos,ios,linux,web'],
            'filename' => ['required', 'string', 'max:255'],
            'total_size' => ['required', 'integer', 'min:1', 'max:'.self::MAX_UPLOAD_BYTES],
            'total_chunks' => ['required', 'integer', 'min:1', 'max:'.self::MAX_CHUNKS],
            'mime_type' => ['nullable', 'string', 'max:120'],
        ]);

        $platform = strtolower(trim((string) $data['platform']));
        $originalName = basename((string) $data['filename']);
        $ext = $this->extractInstallerExtension($originalName);
        $allowedForPlatform = self::PLATFORM_EXTENSIONS[$platform] ?? [];

        if ($ext === '' || ! in_array($ext, $allowedForPlatform, true)) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                "Unsupported installer file type for {$platform}. Allowed extensions: ".implode(', ', $allowedForPlatform).'.',
                422
            );
        }

        $this->sweepStaleUploadSessions();

        $uploadId = (string) Str::uuid();
        $sessionDir = $this->uploadSessionDir($uploadId);
        if (! is_dir($sessionDir) && ! @mkdir($sessionDir, 0775, true) && ! is_dir($sessionDir)) {
            return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Could not initialize temporary upload directory.', 500);
        }

        $safeFilename = $this->buildSafeInstallerFilename($originalName, $ext);
        $meta = [
            'upload_id' => $uploadId,
            'app_id' => (string) $app->id,
            'platform' => $platform,
            'filename' => $originalName,
            'safe_filename' => $safeFilename,
            'extension' => $ext,
            'total_size' => (int) $data['total_size'],
            'total_chunks' => (int) $data['total_chunks'],
            'mime_type' => $data['mime_type'] ?? null,
            'created_at' => now()->toIso8601String(),
            'created_ts' => time(),
        ];

        file_put_contents(
            $sessionDir.DIRECTORY_SEPARATOR.'meta.json',
            json_encode($meta, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES)
        );

        return ApiResponse::ok([
            'upload_id' => $uploadId,
            'chunk_size' => self::CHUNK_SIZE_BYTES,
            'total_chunks' => (int) $data['total_chunks'],
            'expires_in_seconds' => self::UPLOAD_EXPIRES_SECONDS,
        ], 201);
    }

    public function uploadChunk(Request $request, string $id): JsonResponse
    {
        $app = $this->findApp($id);
        if (! $app) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'App not found', 404);
        }

        $data = $request->validate([
            'upload_id' => ['required', 'uuid'],
            'chunk_index' => ['required', 'integer', 'min:0', 'max:'.(self::MAX_CHUNKS - 1)],
            'chunk' => ['required', 'file', 'max:4096'],
        ]);

        $uploadId = (string) $data['upload_id'];
        $chunkIndex = (int) $data['chunk_index'];
        $meta = $this->readUploadSessionMeta($uploadId);

        if (! $meta || ($meta['app_id'] ?? null) !== (string) $app->id) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'Upload session not found or expired.', 404);
        }

        $totalChunks = (int) ($meta['total_chunks'] ?? 0);
        if ($chunkIndex < 0 || $chunkIndex >= $totalChunks) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                "Invalid chunk_index {$chunkIndex}; expected 0..".max(0, $totalChunks - 1).'.',
                422
            );
        }

        $sessionDir = $this->uploadSessionDir($uploadId);
        $chunkFile = $request->file('chunk');
        $partName = "chunk_{$chunkIndex}.part";
        $chunkFile->move($sessionDir, $partName);

        $partPath = $sessionDir.DIRECTORY_SEPARATOR.$partName;
        $receivedBytes = is_file($partPath) ? (int) filesize($partPath) : 0;

        return ApiResponse::ok([
            'upload_id' => $uploadId,
            'chunk_index' => $chunkIndex,
            'received_bytes' => $receivedBytes,
        ]);
    }

    public function uploadComplete(Request $request, string $id): JsonResponse
    {
        $app = $this->findApp($id);
        if (! $app) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'App not found', 404);
        }

        $data = $request->validate([
            'upload_id' => ['required', 'uuid'],
            'version' => ['nullable', 'string', 'max:40'],
            'min_version' => ['nullable', 'string', 'max:40'],
            'release_notes' => ['nullable', 'string', 'max:4000'],
        ]);

        $uploadId = (string) $data['upload_id'];
        $meta = $this->readUploadSessionMeta($uploadId);

        if (! $meta || ($meta['app_id'] ?? null) !== (string) $app->id) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'Upload session not found or expired.', 404);
        }

        $sessionDir = $this->uploadSessionDir($uploadId);
        $totalChunks = (int) ($meta['total_chunks'] ?? 0);
        $expectedSize = (int) ($meta['total_size'] ?? 0);
        $platform = strtolower(trim((string) ($meta['platform'] ?? '')));
        $ext = strtolower(trim((string) ($meta['extension'] ?? '')));
        $safeFilename = (string) ($meta['safe_filename'] ?? 'installer.bin');

        $missingChunks = [];
        for ($i = 0; $i < $totalChunks; $i++) {
            if (! is_file($sessionDir.DIRECTORY_SEPARATOR."chunk_{$i}.part")) {
                $missingChunks[] = $i;
            }
        }
        if ($missingChunks !== []) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                'Upload is incomplete; missing chunk(s): '.implode(', ', array_slice($missingChunks, 0, 10)).'.',
                422,
                ['missing_chunks' => $missingChunks]
            );
        }

        $assembledPath = $sessionDir.DIRECTORY_SEPARATOR.'assembled.bin';

        try {
            $outStream = fopen($assembledPath, 'wb');
            if ($outStream === false) {
                return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Could not assemble uploaded installer file.', 500);
            }

            $hashCtx = hash_init('sha256');
            $assembledBytes = 0;

            try {
                for ($i = 0; $i < $totalChunks; $i++) {
                    $chunkPath = $sessionDir.DIRECTORY_SEPARATOR."chunk_{$i}.part";
                    $inStream = fopen($chunkPath, 'rb');
                    if ($inStream === false) {
                        return ApiResponse::error(ErrorCode::SERVER_ERROR, "Could not read chunk {$i}.", 500);
                    }
                    try {
                        while (! feof($inStream)) {
                            $buf = fread($inStream, 1048576);
                            if ($buf === false) {
                                return ApiResponse::error(ErrorCode::SERVER_ERROR, "Error reading chunk {$i}.", 500);
                            }
                            if ($buf !== '') {
                                fwrite($outStream, $buf);
                                hash_update($hashCtx, $buf);
                                $assembledBytes += strlen($buf);
                            }
                        }
                    } finally {
                        fclose($inStream);
                    }
                }
            } finally {
                fclose($outStream);
            }

            if ($assembledBytes !== $expectedSize) {
                return ApiResponse::error(
                    ErrorCode::VALIDATION_FAILED,
                    "Assembled file size ({$assembledBytes} bytes) does not match declared total_size ({$expectedSize} bytes).",
                    422
                );
            }

            $magicError = $this->validateInstallerMagicBytes($assembledPath, $ext);
            if ($magicError !== null) {
                return ApiResponse::error(ErrorCode::VALIDATION_FAILED, $magicError, 422);
            }

            $sha256 = hash_final($hashCtx);
            $appKey = Str::slug((string) $app->key) ?: 'app-'.time();
            $targetPath = "app-downloads/{$appKey}/{$platform}/{$safeFilename}";

            $disk = Storage::disk('public');
            $readStream = fopen($assembledPath, 'rb');
            if ($readStream === false) {
                return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Could not stream assembled installer to storage.', 500);
            }

            try {
                $stored = $disk->writeStream($targetPath, $readStream, ['visibility' => 'public']);
            } finally {
                fclose($readStream);
            }

            if (! $stored || ! $disk->exists($targetPath)) {
                return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Could not store assembled installer file.', 500);
            }

            $url = '/api/v1/public/asset/storage/'.$targetPath;
            $sizeFormatted = $this->formatBytes($assembledBytes);

            $result = $this->persistUploadedInstaller(
                $app,
                $platform,
                $url,
                $targetPath,
                $safeFilename,
                $assembledBytes,
                $sizeFormatted,
                $sha256,
                $data['version'] ?? null,
                $data['min_version'] ?? null,
                $data['release_notes'] ?? null,
                $request,
                chunked: true,
            );

            $freshApp = $this->findApp((string) $app->id);

            return ApiResponse::ok([
                'url' => $url,
                'download_url' => self::resolveAbsoluteDownloadUrl($url, $request),
                'file_name' => $safeFilename,
                'filename' => $safeFilename,
                'file_size_bytes' => $assembledBytes,
                'size' => $sizeFormatted,
                'sha256' => $sha256,
                'platform' => $platform,
                'download_links' => $result['download_links'],
                'app' => $freshApp ? $this->formatAppRow($freshApp) : null,
            ]);
        } finally {
            $this->deleteDirectory($sessionDir);
        }
    }

    public function uploadAbort(Request $request, string $id, string $uploadId): JsonResponse
    {
        $app = $this->findApp($id);
        if (! $app) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'App not found', 404);
        }

        if (! Str::isUuid($uploadId)) {
            return ApiResponse::error(ErrorCode::VALIDATION_FAILED, 'Invalid upload_id.', 422);
        }

        $sessionDir = $this->uploadSessionDir($uploadId);
        if (is_dir($sessionDir)) {
            $meta = $this->readUploadSessionMeta($uploadId);
            if ($meta && ($meta['app_id'] ?? null) !== (string) $app->id) {
                return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'Upload session not found.', 404);
            }
            $this->deleteDirectory($sessionDir);
        }

        return ApiResponse::ok([
            'aborted' => true,
            'upload_id' => $uploadId,
        ]);
    }

    public function uploadInstaller(Request $request, string $id): JsonResponse
    {
        $request->validate([
            'file' => ['required', 'file', 'max:512000'],
            'platform' => ['required', 'string', 'in:android,windows,macos,ios,linux,web'],
        ]);

        $file = $request->file('file');
        $originalName = basename((string) $file->getClientOriginalName());
        $platform = strtolower(trim((string) $request->input('platform', 'android')));
        $ext = $this->extractInstallerExtension($originalName);
        $allowedForPlatform = self::PLATFORM_EXTENSIONS[$platform] ?? [];

        if ($ext === '' || ! in_array($ext, $allowedForPlatform, true)) {
            return ApiResponse::error(
                ErrorCode::VALIDATION_FAILED,
                "Unsupported installer file type for {$platform}. Allowed extensions: ".implode(', ', $allowedForPlatform).'.',
                422
            );
        }

        $app = $this->findApp($id);
        if (! $app) {
            return ApiResponse::error(ErrorCode::RESOURCE_NOT_FOUND, 'App not found', 404);
        }

        $realPath = $file->getRealPath();
        if (! $realPath || ! is_file($realPath)) {
            return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Uploaded file could not be read.', 500);
        }

        $magicError = $this->validateInstallerMagicBytes($realPath, $ext);
        if ($magicError !== null) {
            return ApiResponse::error(ErrorCode::VALIDATION_FAILED, $magicError, 422);
        }

        $appKey = Str::slug((string) $app->key) ?: 'app-'.time();
        $safeFilename = $this->buildSafeInstallerFilename($originalName, $ext);
        $sizeBytes = (int) ($file->getSize() ?: @filesize($realPath) ?: 0);
        $sizeFormatted = $this->formatBytes($sizeBytes);

        // Compute streaming SHA-256 directly from the temp file without loading into PHP memory.
        $sha256 = $this->computeStreamingSha256($realPath);
        if ($sha256 === null) {
            return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Could not hash uploaded installer file.', 500);
        }

        $disk = Storage::disk('public');
        $targetPath = "media/app-downloads/{$appKey}/{$platform}/{$safeFilename}";
        $readStream = fopen($realPath, 'rb');
        if ($readStream === false) {
            return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Could not read uploaded installer stream.', 500);
        }

        try {
            $stored = $disk->writeStream($targetPath, $readStream, ['visibility' => 'public']);
        } finally {
            fclose($readStream);
        }

        if (! $stored || ! $disk->exists($targetPath)) {
            return ApiResponse::error(ErrorCode::SERVER_ERROR, 'Could not store uploaded installer file.', 500);
        }

        $url = '/api/v1/public/asset/storage/'.$targetPath;
        $result = $this->persistUploadedInstaller(
            $app,
            $platform,
            $url,
            $targetPath,
            $safeFilename,
            $sizeBytes,
            $sizeFormatted,
            $sha256,
            null,
            null,
            null,
            $request,
            chunked: false,
        );

        return ApiResponse::ok([
            'url' => $url,
            'download_url' => self::resolveAbsoluteDownloadUrl($url, $request),
            'filename' => $safeFilename,
            'file_name' => $safeFilename,
            'file_size_bytes' => $sizeBytes,
            'size' => $sizeFormatted,
            'sha256' => $sha256,
            'platform' => $platform,
            'download_links' => $result['download_links'],
        ]);
    }

    /**
     * Normalize any stored download URL (including legacy `/storage/...`) to an absolute URL
     * suitable for Flutter OTA clients (`pos_app` / `kiosk`), upgrading non-local HTTP to HTTPS
     * and avoiding `localhost` whenever the request host or production config is non-local.
     */
    public static function resolveAbsoluteDownloadUrl(?string $url, ?Request $request = null): ?string
    {
        $normalized = self::normalizeRelativeDownloadUrl($url);
        if ($normalized === null) {
            return null;
        }

        if (preg_match('/^https?:\/\//i', $normalized) === 1) {
            return $normalized;
        }

        $origin = self::resolvePublicAssetOrigin($request);

        return rtrim($origin, '/').'/'.ltrim($normalized, '/');
    }

    public static function normalizeRelativeDownloadUrl(?string $url): ?string
    {
        if ($url === null) {
            return null;
        }

        $trimmed = trim($url);
        if ($trimmed === '') {
            return null;
        }

        if (str_starts_with($trimmed, '/storage/')) {
            return '/api/v1/public/asset'.$trimmed;
        }

        if (str_starts_with($trimmed, 'storage/media/') || str_starts_with($trimmed, 'storage/app-downloads/')) {
            return '/api/v1/public/asset/'.$trimmed;
        }

        return $trimmed;
    }

    private static function resolvePublicAssetOrigin(?Request $request = null): string
    {
        if ($request !== null) {
            $reqHost = UrlResolver::normalizeHost($request->getHost());
            if ($reqHost !== '' && ! UrlResolver::isLocalUrl('http://'.$reqHost)) {
                $port = $request->getPort();
                $portSuffix = ($port !== null && ! in_array((int) $port, [80, 443], true)) ? ':'.$port : '';

                return 'https://'.$reqHost.$portSuffix;
            }
        }

        $configured = UrlResolver::apiOrigin();
        if (! UrlResolver::isLocalUrl($configured)) {
            if (str_starts_with(strtolower($configured), 'http://')) {
                return 'https://'.substr($configured, 7);
            }

            return $configured;
        }

        return $configured;
    }

    /**
     * @return array<string, mixed>
     */
    private function persistUploadedInstaller(
        object $app,
        string $platform,
        string $url,
        string $storedRelativePath,
        string $safeFilename,
        int $sizeBytes,
        string $sizeFormatted,
        string $sha256,
        ?string $version,
        ?string $minVersion,
        ?string $releaseNotes,
        Request $request,
        bool $chunked,
    ): array {
        $downloadLinks = $this->normalizeDownloadLinks(
            json_decode($app->download_links ?? '[]', true) ?: []
        );

        $oldManagedPathToDelete = null;
        $replaced = false;
        foreach ($downloadLinks as $index => $entry) {
            if (is_array($entry) && strtolower(trim((string) ($entry['platform'] ?? ''))) === $platform) {
                $previousManaged = $this->extractManagedStoragePath(
                    isset($entry['url']) && is_string($entry['url']) ? $entry['url'] : null
                );
                if ($previousManaged !== null && $previousManaged !== $storedRelativePath) {
                    $oldManagedPathToDelete = $previousManaged;
                }

                $updatedEntry = [
                    'platform' => $platform,
                    'url' => $url,
                    'filename' => $safeFilename,
                    'file_name' => $safeFilename,
                    'file_size_bytes' => $sizeBytes,
                    'size' => $sizeFormatted,
                    'sha256' => $sha256,
                ];
                if (! empty($entry['store_url']) && is_string($entry['store_url'])) {
                    $updatedEntry['store_url'] = trim($entry['store_url']);
                }
                // Uploading a fresh installer binary activates this platform link immediately.
                $updatedEntry['enabled'] = true;

                $downloadLinks[$index] = $updatedEntry;
                $replaced = true;
                break;
            }
        }

        if (! $replaced) {
            $downloadLinks[] = [
                'platform' => $platform,
                'url' => $url,
                'filename' => $safeFilename,
                'file_name' => $safeFilename,
                'file_size_bytes' => $sizeBytes,
                'size' => $sizeFormatted,
                'sha256' => $sha256,
                'enabled' => true,
            ];
        }
        $downloadLinks = array_values($downloadLinks);

        $inAppUpdates = json_decode($app->in_app_updates ?? '[]', true) ?: [];
        $hasVersionMeta = ($version !== null && trim($version) !== '')
            || ($minVersion !== null && trim($minVersion) !== '')
            || ($releaseNotes !== null);

        if ($hasVersionMeta) {
            $foundUpdate = false;
            foreach ($inAppUpdates as $idx => $up) {
                if (is_array($up) && strtolower(trim((string) ($up['platform'] ?? ''))) === $platform) {
                    if ($version !== null && trim($version) !== '') {
                        $up['version'] = trim($version);
                    }
                    if ($minVersion !== null && trim($minVersion) !== '') {
                        $up['min_version'] = trim($minVersion);
                    }
                    if ($releaseNotes !== null) {
                        $up['notes'] = $releaseNotes;
                        $up['release_notes'] = $releaseNotes;
                    }
                    $inAppUpdates[$idx] = $up;
                    $foundUpdate = true;
                    break;
                }
            }
            if (! $foundUpdate) {
                $newUpdate = ['platform' => $platform];
                if ($version !== null && trim($version) !== '') {
                    $newUpdate['version'] = trim($version);
                }
                if ($minVersion !== null && trim($minVersion) !== '') {
                    $newUpdate['min_version'] = trim($minVersion);
                }
                if ($releaseNotes !== null) {
                    $newUpdate['notes'] = $releaseNotes;
                    $newUpdate['release_notes'] = $releaseNotes;
                }
                $inAppUpdates[] = $newUpdate;
            }
        }

        $platforms = $this->normalizePlatformList(json_decode($app->platforms ?? '[]', true) ?: []);
        if (! in_array($platform, $platforms, true)) {
            $platforms[] = $platform;
        }

        DB::table('platform_apps')->where('id', $app->id)->update([
            'platforms' => json_encode($platforms),
            'download_links' => json_encode($downloadLinks),
            'in_app_updates' => json_encode(array_values($inAppUpdates)),
            'updated_at' => now(),
        ]);

        if ($oldManagedPathToDelete !== null) {
            $this->deleteUnreferencedManagedPaths([$oldManagedPathToDelete]);
        }

        AuditLog::write(
            null,
            $request->user()?->id ? (string) $request->user()->id : null,
            'platform.app_installer_uploaded',
            (string) $app->id,
            [
                'key' => (string) $app->key,
                'platform' => $platform,
                'filename' => $safeFilename,
                'size_bytes' => $sizeBytes,
                'sha256' => $sha256,
                'chunked' => $chunked,
                'version' => $version !== null && trim($version) !== '' ? trim($version) : null,
            ]
        );

        return ['download_links' => $downloadLinks];
    }

    /**
     * @return array<string, mixed>
     */
    private function appValidationRules(bool $isUpdate): array
    {
        $urlRule = $this->safeDownloadUrlRule();

        return [
            'name' => [$isUpdate ? 'nullable' : 'required', 'string', 'max:120'],
            'key' => ['nullable', 'string', 'max:80'],
            'tag' => ['nullable', 'string', 'max:30'],
            'category' => ['nullable', 'string', 'max:60'],
            'description' => ['nullable', 'string', 'max:500'],
            'is_active' => ['nullable', 'boolean'],
            'platforms' => ['nullable', 'array'],
            'platforms.*' => ['string', 'in:android,windows,macos,ios,linux,web'],
            'download_links' => ['nullable', 'array'],
            'download_links.*.platform' => ['required', 'string', 'in:android,windows,macos,ios,linux,web'],
            'download_links.*.url' => ['nullable', 'string', 'max:1000', $urlRule],
            'download_links.*.store_url' => ['nullable', 'string', 'max:1000', $urlRule],
            'download_links.*.filename' => ['nullable', 'string', 'max:255'],
            'download_links.*.file_name' => ['nullable', 'string', 'max:255'],
            'download_links.*.file_size_bytes' => ['nullable', 'integer', 'min:0'],
            'download_links.*.size' => ['nullable', 'string', 'max:64'],
            'download_links.*.sha256' => ['nullable', 'string', 'regex:/^[a-fA-F0-9]{64}$/'],
            'download_links.*.enabled' => ['nullable', 'boolean'],
            'in_app_updates' => ['nullable', 'array'],
            'in_app_updates.*.platform' => ['required', 'string', 'in:android,windows,macos,ios,linux,web'],
            'in_app_updates.*.version' => ['nullable', 'string', 'max:40'],
            'in_app_updates.*.min_version' => ['nullable', 'string', 'max:40'],
            'in_app_updates.*.rollout_pct' => ['nullable', 'integer', 'min:0', 'max:100'],
            'in_app_updates.*.force' => ['nullable', 'boolean'],
            'in_app_updates.*.force_update' => ['nullable', 'boolean'],
            'in_app_updates.*.enabled' => ['nullable', 'boolean'],
            'in_app_updates.*.notes' => ['nullable', 'string', 'max:4000'],
            'in_app_updates.*.release_notes' => ['nullable', 'string', 'max:4000'],
            'in_app_updates.*.download_url' => ['nullable', 'string', 'max:1000', $urlRule],
            'in_app_updates.*.sha256' => ['nullable', 'string', 'regex:/^[a-fA-F0-9]{64}$/'],
            'sort_order' => ['nullable', 'integer'],
            'icon' => ['nullable', 'string', 'max:50'],
            'color' => ['nullable', 'string', 'max:50'],
        ];
    }

    private function safeDownloadUrlRule(): \Closure
    {
        return static function (string $attribute, mixed $value, \Closure $fail): void {
            if ($value === null || ! is_string($value)) {
                return;
            }
            $trimmed = trim($value);
            if ($trimmed === '') {
                return;
            }

            if (preg_match('/[\x00-\x1F\x7F]/', $trimmed) === 1) {
                $fail("The {$attribute} contains invalid control characters.");

                return;
            }

            // Allow safe app-managed relative asset paths (no traversal, no protocol-relative //)
            if (
                str_starts_with($trimmed, '/api/v1/public/asset/')
                || str_starts_with($trimmed, '/storage/')
                || str_starts_with($trimmed, 'storage/media/')
                || str_starts_with($trimmed, 'storage/app-downloads/')
            ) {
                if (str_contains($trimmed, '..') || str_starts_with($trimmed, '//')) {
                    $fail("The {$attribute} contains an invalid relative path.");
                }

                return;
            }

            $parts = parse_url($trimmed);
            $scheme = is_array($parts) && isset($parts['scheme']) ? strtolower((string) $parts['scheme']) : '';
            $host = is_array($parts) && isset($parts['host']) ? strtolower((string) $parts['host']) : '';

            if ($scheme === 'https' && $host !== '') {
                return;
            }

            if (
                $scheme === 'http'
                && ! app()->environment('production')
                && in_array($host, ['localhost', '127.0.0.1'], true)
            ) {
                return;
            }

            $fail("The {$attribute} must be an https:// URL or a valid /api/v1/public/asset/ path.");
        };
    }

    private function ensureDefaultsIfEmpty(): void
    {
        if (DB::table('platform_apps')->exists()) {
            return;
        }

        try {
            Cache::lock('platform_apps:seed_defaults', 10)->block(3, function (): void {
                if (! DB::table('platform_apps')->exists()) {
                    $this->seedDefaults();
                }
            });
        } catch (\Throwable) {
            if (! DB::table('platform_apps')->exists()) {
                $this->seedDefaults();
            }
        }
    }

    private function seedDefaults(): void
    {
        $defaults = $this->defaultApps();
        foreach ($defaults as $app) {
            DB::table('platform_apps')->insertOrIgnore([
                'id' => $app['id'],
                'key' => $app['key'],
                'name' => $app['name'],
                'tag' => $app['tag'],
                'category' => $app['category'],
                'description' => $app['description'],
                'is_active' => $app['is_active'],
                'platforms' => json_encode($app['platforms']),
                'download_links' => json_encode($app['download_links']),
                'in_app_updates' => json_encode($app['in_app_updates']),
                'sort_order' => $app['sort_order'],
                'icon' => $app['icon'] ?? 'monitor',
                'color' => $app['color'] ?? null,
                'created_at' => $app['created_at'],
                'updated_at' => $app['updated_at'],
            ]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function formatAppRow(object $row): array
    {
        return [
            'id' => $row->id,
            'key' => $row->key,
            'name' => $row->name,
            'tag' => $row->tag,
            'category' => $row->category,
            'description' => $row->description,
            'is_active' => (bool) $row->is_active,
            'platforms' => json_decode($row->platforms ?? '[]', true) ?: [],
            'download_links' => $this->normalizeDownloadLinks(json_decode($row->download_links ?? '[]', true) ?: []),
            'in_app_updates' => json_decode($row->in_app_updates ?? '[]', true) ?: [],
            'sort_order' => (int) $row->sort_order,
            'icon' => $row->icon ?? 'monitor',
            'color' => $row->color ?? null,
            'page_copy' => $row->page_copy,
            'created_at' => $row->created_at,
            'updated_at' => $row->updated_at,
        ];
    }

    /**
     * @return array<string, mixed>
     */
    private function formatPublicAppRow(object $row, Request $request): array
    {
        $hasPlatformsList = $row->platforms !== null;
        $enabledPlatforms = $this->normalizePlatformList(json_decode($row->platforms ?? '[]', true) ?: []);

        $rawLinks = $this->normalizeDownloadLinks(json_decode($row->download_links ?? '[]', true) ?: []);
        $publicLinks = [];
        foreach ($rawLinks as $entry) {
            if (! is_array($entry)) {
                continue;
            }
            if (($entry['enabled'] ?? true) === false) {
                continue;
            }
            $plat = strtolower(trim((string) ($entry['platform'] ?? '')));
            if ($hasPlatformsList && $plat !== '' && ! in_array($plat, $enabledPlatforms, true)) {
                continue;
            }
            if (! empty($entry['url']) && is_string($entry['url'])) {
                $entry['download_url'] = self::resolveAbsoluteDownloadUrl($entry['url'], $request);
            }
            $publicLinks[] = $entry;
        }

        $rawUpdates = json_decode($row->in_app_updates ?? '[]', true) ?: [];
        $publicUpdates = [];
        foreach ($rawUpdates as $entry) {
            if (! is_array($entry)) {
                continue;
            }
            if (($entry['enabled'] ?? true) === false) {
                continue;
            }
            $plat = strtolower(trim((string) ($entry['platform'] ?? '')));
            if ($hasPlatformsList && $plat !== '' && ! in_array($plat, $enabledPlatforms, true)) {
                continue;
            }
            $publicUpdates[] = $entry;
        }

        return [
            'id' => $row->id,
            'key' => $row->key,
            'name' => $row->name,
            'tag' => $row->tag,
            'category' => $row->category,
            'description' => $row->description,
            'is_active' => (bool) $row->is_active,
            'platforms' => $enabledPlatforms,
            'download_links' => $publicLinks,
            'in_app_updates' => $publicUpdates,
            'sort_order' => (int) $row->sort_order,
            'icon' => $row->icon ?? 'monitor',
            'color' => $row->color ?? null,
            'page_copy' => $row->page_copy,
            'created_at' => $row->created_at,
            'updated_at' => $row->updated_at,
        ];
    }

    private function isPlatformEnabledOnApp(object $app, string $platform): bool
    {
        if ($app->platforms === null) {
            return true;
        }
        $decoded = json_decode((string) $app->platforms, true);
        if (! is_array($decoded)) {
            return true;
        }
        $enabled = $this->normalizePlatformList($decoded);

        return in_array(strtolower(trim($platform)), $enabled, true);
    }

    private function etagMatches(Request $request, string $etag): bool
    {
        $ifNoneMatch = trim((string) $request->header('If-None-Match', ''));
        if ($ifNoneMatch === '') {
            return false;
        }
        if ($ifNoneMatch === '*') {
            return true;
        }

        $cleanExpected = preg_replace('/^W\//', '', $etag) ?? $etag;
        foreach (explode(',', $ifNoneMatch) as $candidate) {
            $cleanCandidate = trim($candidate);
            $cleanCandidate = preg_replace('/^W\//', '', $cleanCandidate) ?? $cleanCandidate;
            if ($cleanCandidate === $cleanExpected) {
                return true;
            }
        }

        return false;
    }

    private function findApp(string $idOrKey): ?object
    {
        $query = DB::table('platform_apps');
        if (Str::isUuid($idOrKey)) {
            $query->where('id', $idOrKey)->orWhere('key', $idOrKey);
        } else {
            $query->where('key', $idOrKey);
        }

        return $query->first();
    }

    /**
     * @param  array<int, mixed>  $platforms
     * @return list<string>
     */
    private function normalizePlatformList(array $platforms): array
    {
        return array_values(array_unique(array_filter(array_map(
            static fn (mixed $p): string => strtolower(trim((string) $p)),
            $platforms,
        ))));
    }

    /**
     * @param  array<int, mixed>  $links
     * @return array<int, mixed>
     */
    private function normalizeDownloadLinks(array $links): array
    {
        return array_values(array_map(function ($entry) {
            if (! is_array($entry)) {
                return $entry;
            }

            if (isset($entry['platform']) && is_string($entry['platform'])) {
                $entry['platform'] = strtolower(trim($entry['platform']));
            }

            if (array_key_exists('url', $entry) && is_string($entry['url'])) {
                $normalized = self::normalizeRelativeDownloadUrl($entry['url']);
                $entry['url'] = $normalized ?? '';
            }

            if (array_key_exists('sha256', $entry)) {
                $sha = is_string($entry['sha256']) ? strtolower(trim($entry['sha256'])) : null;
                if ($sha === null || $sha === '') {
                    unset($entry['sha256']);
                } else {
                    $entry['sha256'] = $sha;
                }
            }

            return $entry;
        }, $links));
    }

    /**
     * @param  array<int, mixed>  $updates
     * @return array<int, mixed>
     */
    private function normalizeInAppUpdates(array $updates): array
    {
        return array_values(array_map(static function ($entry) {
            if (! is_array($entry)) {
                return $entry;
            }

            if (isset($entry['platform']) && is_string($entry['platform'])) {
                $entry['platform'] = strtolower(trim($entry['platform']));
            }
            if (array_key_exists('download_url', $entry) && is_string($entry['download_url'])) {
                $normalized = self::normalizeRelativeDownloadUrl($entry['download_url']);
                $entry['download_url'] = $normalized ?? '';
            }
            if (array_key_exists('sha256', $entry)) {
                $sha = is_string($entry['sha256']) ? strtolower(trim($entry['sha256'])) : null;
                if ($sha === null || $sha === '') {
                    unset($entry['sha256']);
                } else {
                    $entry['sha256'] = $sha;
                }
            }

            return $entry;
        }, $updates));
    }

    private function extractInstallerExtension(string $filename): string
    {
        $lower = strtolower(trim($filename));
        if (str_ends_with($lower, '.tar.gz')) {
            return 'tar.gz';
        }

        return strtolower(pathinfo($lower, PATHINFO_EXTENSION));
    }

    private function buildSafeInstallerFilename(string $originalName, string $ext): string
    {
        $suffix = '.'.$ext;
        $baseName = str_ends_with(strtolower($originalName), $suffix)
            ? substr($originalName, 0, -strlen($suffix))
            : pathinfo($originalName, PATHINFO_FILENAME);

        $cleanBase = trim((string) preg_replace('/[^a-zA-Z0-9_-]+/', '-', $baseName), '-');
        if ($cleanBase === '') {
            $cleanBase = 'installer';
        }

        return time().'-'.substr($cleanBase, 0, 120).'.'.$ext;
    }

    private function formatBytes(int $sizeBytes): string
    {
        if ($sizeBytes >= 1048576) {
            return round($sizeBytes / 1048576, 1).' MB';
        }
        if ($sizeBytes >= 1024) {
            return round($sizeBytes / 1024, 1).' KB';
        }
        if ($sizeBytes > 0) {
            return $sizeBytes.' B';
        }

        return 'Installer';
    }

    private function computeStreamingSha256(string $filePath): ?string
    {
        $handle = fopen($filePath, 'rb');
        if ($handle === false) {
            return null;
        }
        $ctx = hash_init('sha256');
        try {
            while (! feof($handle)) {
                $buf = fread($handle, 1048576);
                if ($buf === false) {
                    return null;
                }
                if ($buf !== '') {
                    hash_update($ctx, $buf);
                }
            }
        } finally {
            fclose($handle);
        }

        return hash_final($ctx);
    }

    /**
     * Validate magic-byte signatures for uploaded installers and block HTML/PHP/script spoofing.
     */
    private function validateInstallerMagicBytes(string $filePath, string $ext): ?string
    {
        $size = @filesize($filePath);
        if ($size === false || $size <= 0) {
            return 'Uploaded installer file is empty.';
        }

        $fh = fopen($filePath, 'rb');
        if ($fh === false) {
            return 'Could not inspect uploaded installer header.';
        }

        try {
            $head = fread($fh, 64) ?: '';
            $tail = '';
            if ($size >= 512) {
                fseek($fh, -512, SEEK_END);
                $tail = fread($fh, 512) ?: '';
            } else {
                $tail = $head;
            }
        } finally {
            fclose($fh);
        }

        $headLower = strtolower(ltrim($head));
        $forbiddenPrefixes = ['<?php', '<?=', '<!doctype', '<html', '<script', '<svg', '<?xml', '#!'];
        foreach ($forbiddenPrefixes as $prefix) {
            if (str_starts_with($headLower, $prefix)) {
                return 'Uploaded file appears to be a script or markup document rather than a valid binary installer.';
            }
        }
        if (str_contains($headLower, '<?php') || str_contains($headLower, '<script')) {
            return 'Uploaded file contains disallowed script markup.';
        }

        $valid = match ($ext) {
            'apk', 'aab', 'zip', 'msix', 'msixbundle', 'ipa' => str_starts_with($head, "PK\x03\x04")
                || str_starts_with($head, "PK\x05\x06")
                || str_starts_with($head, "PK\x07\x08"),
            'exe' => str_starts_with($head, 'MZ'),
            'msi' => str_starts_with($head, "\xD0\xCF\x11\xE0"),
            'deb' => str_starts_with($head, '!<arch>'),
            'rpm' => str_starts_with($head, "\xED\xAB\xEE\xDB"),
            'appimage' => str_starts_with($head, "\x7FELF"),
            'tar.gz', 'tgz' => str_starts_with($head, "\x1F\x8B"),
            'pkg' => str_starts_with($head, 'xar!') || str_starts_with($head, "PK\x03\x04"),
            'dmg' => str_starts_with($tail, 'koly')
                || str_contains($tail, 'koly')
                || str_starts_with($head, 'xar!')
                || str_starts_with($head, 'BZh')
                || str_starts_with($head, "\x78\x01")
                || str_starts_with($head, "\x78\x9C")
                || str_starts_with($head, "\x78\xDA")
                || str_starts_with($head, "\xFD7zXZ")
                || str_starts_with($head, 'bvx')
                || str_starts_with($head, "\x00\x00")
                || str_starts_with($head, 'ER')
                || preg_match('/[\x00-\x08\x0E-\x1F\x80-\xFF]/', $head) === 1,
            default => false,
        };

        if (! $valid) {
            return "Uploaded file signature does not match a valid .{$ext} installer binary.";
        }

        return null;
    }

    private function uploadTmpBaseDir(): string
    {
        return storage_path('app/tmp/app-uploads');
    }

    private function uploadSessionDir(string $uploadId): string
    {
        return $this->uploadTmpBaseDir().DIRECTORY_SEPARATOR.$uploadId;
    }

    /**
     * @return array<string, mixed>|null
     */
    private function readUploadSessionMeta(string $uploadId): ?array
    {
        $metaPath = $this->uploadSessionDir($uploadId).DIRECTORY_SEPARATOR.'meta.json';
        if (! is_file($metaPath)) {
            return null;
        }
        $raw = @file_get_contents($metaPath);
        if (! is_string($raw) || $raw === '') {
            return null;
        }
        $decoded = json_decode($raw, true);

        return is_array($decoded) ? $decoded : null;
    }

    private function sweepStaleUploadSessions(): void
    {
        $base = $this->uploadTmpBaseDir();
        if (! is_dir($base)) {
            return;
        }

        $cutoff = time() - self::STALE_UPLOAD_MAX_AGE_SECONDS;
        $entries = @scandir($base);
        if (! is_array($entries)) {
            return;
        }

        foreach ($entries as $entry) {
            if ($entry === '.' || $entry === '..') {
                continue;
            }
            $dirPath = $base.DIRECTORY_SEPARATOR.$entry;
            if (! is_dir($dirPath)) {
                continue;
            }
            $metaPath = $dirPath.DIRECTORY_SEPARATOR.'meta.json';
            $mtime = is_file($metaPath) ? (@filemtime($metaPath) ?: @filemtime($dirPath)) : @filemtime($dirPath);
            if ($mtime !== false && $mtime < $cutoff) {
                $this->deleteDirectory($dirPath);
            }
        }
    }

    private function deleteDirectory(string $dirPath): void
    {
        if (! is_dir($dirPath)) {
            return;
        }

        $items = @scandir($dirPath);
        if (is_array($items)) {
            foreach ($items as $item) {
                if ($item === '.' || $item === '..') {
                    continue;
                }
                $full = $dirPath.DIRECTORY_SEPARATOR.$item;
                if (is_dir($full)) {
                    $this->deleteDirectory($full);
                } else {
                    @unlink($full);
                }
            }
        }
        @rmdir($dirPath);
    }

    /**
     * @return list<string>
     */
    private function collectManagedPathsFromAppRow(object $row): array
    {
        $paths = [];
        $links = json_decode((string) ($row->download_links ?? '[]'), true);
        if (is_array($links)) {
            foreach ($links as $entry) {
                if (is_array($entry) && isset($entry['url']) && is_string($entry['url'])) {
                    $managed = $this->extractManagedStoragePath($entry['url']);
                    if ($managed !== null) {
                        $paths[] = $managed;
                    }
                }
            }
        }

        $updates = json_decode((string) ($row->in_app_updates ?? '[]'), true);
        if (is_array($updates)) {
            foreach ($updates as $entry) {
                if (is_array($entry) && isset($entry['download_url']) && is_string($entry['download_url'])) {
                    $managed = $this->extractManagedStoragePath($entry['download_url']);
                    if ($managed !== null) {
                        $paths[] = $managed;
                    }
                }
            }
        }

        return array_values(array_unique($paths));
    }

    private function extractManagedStoragePath(?string $url): ?string
    {
        if ($url === null) {
            return null;
        }
        $trimmed = trim($url);
        if ($trimmed === '') {
            return null;
        }

        $path = $trimmed;
        if (preg_match('/^https?:\/\//i', $trimmed) === 1) {
            $parsedPath = parse_url($trimmed, PHP_URL_PATH);
            if (! is_string($parsedPath)) {
                return null;
            }
            $path = $parsedPath;
        }

        $prefixes = [
            '/api/v1/public/asset/storage/',
            '/storage/',
            'storage/',
        ];
        foreach ($prefixes as $prefix) {
            if (str_starts_with($path, $prefix)) {
                $rel = ltrim(substr($path, strlen($prefix)), '/');
                if (
                    ! str_contains($rel, '..')
                    && (str_starts_with($rel, 'app-downloads/') || str_starts_with($rel, 'media/app-downloads/'))
                ) {
                    return $rel;
                }
            }
        }

        return null;
    }

    /**
     * @param  list<string>  $candidatePaths
     */
    private function deleteUnreferencedManagedPaths(array $candidatePaths): void
    {
        $candidatePaths = array_values(array_unique(array_filter($candidatePaths)));
        if ($candidatePaths === []) {
            return;
        }

        $stillReferenced = [];
        $allRows = DB::table('platform_apps')->get(['download_links', 'in_app_updates']);
        foreach ($allRows as $row) {
            foreach ($this->collectManagedPathsFromAppRow($row) as $refPath) {
                $stillReferenced[$refPath] = true;
            }
        }

        $disk = Storage::disk('public');
        foreach ($candidatePaths as $path) {
            if (isset($stillReferenced[$path])) {
                continue;
            }
            if ($disk->exists($path)) {
                $disk->delete($path);
            }
        }
    }
}
