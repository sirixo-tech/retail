<?php

namespace App\Services;

use App\Modules\Plans\Support\Entitlement;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Intervention\Image\Drivers\Gd\Driver;
use Intervention\Image\ImageManager;

class ImageUploadService
{
    private ImageManager $manager;

    public function __construct()
    {
        $this->manager = new ImageManager(new Driver);
    }

    /**
     * Upload and optimize product image and thumbnail.
     *
     * @return array{image_url: string, thumbnail_url: string}
     */
    public function uploadProductImage(UploadedFile|string $file, string $productId): array
    {
        $diskName = $this->resolveDisk();
        $disk = Storage::disk($diskName);

        $sourcePath = $file instanceof UploadedFile ? $file->getRealPath() : $file;
        $tenantId = app(TenantContext::class)->id();
        if ($tenantId && is_string($sourcePath) && is_file($sourcePath)) {
            app(Entitlement::class)->assertStorage($tenantId, (int) filesize($sourcePath));
        }

        // Process main image
        $image = $this->manager->decodePath($sourcePath);
        $image->scaleDown(width: 800);
        $imageEncoded = (string) $image->encodeUsingMediaType('image/webp', quality: 85);

        $uuid = (string) Str::uuid7();
        $filename = "products/{$productId}/{$uuid}.webp";
        $disk->put($filename, $imageEncoded, 'public');

        // Process thumbnail
        $thumb = $this->manager->decodePath($sourcePath);
        $thumb->scaleDown(width: 200);
        $thumbEncoded = (string) $thumb->encodeUsingMediaType('image/webp', quality: 80);

        $thumbFilename = "products/{$productId}/thumb_{$uuid}.webp";
        $disk->put($thumbFilename, $thumbEncoded, 'public');

        return [
            'image_url' => $disk->url($filename),
            'thumbnail_url' => $disk->url($thumbFilename),
        ];
    }

    /**
     * Store raw image binary (e.g. from AI image generation or external media download),
     * optimizing to WebP + thumbnail on R2 or public disk.
     *
     * @return array{image_url: string, thumbnail_url: string, path: string}
     */
    public function storeBinary(string $binary, string $folder): array
    {
        $diskName = $this->resolveDisk();
        $disk = Storage::disk($diskName);
        $tenantId = app(TenantContext::class)->id();
        if ($tenantId) {
            app(Entitlement::class)->assertStorage($tenantId, strlen($binary));
        }
        $uuid = (string) Str::uuid7();
        $cleanFolder = trim($folder, '/');

        try {
            $image = $this->manager->decodeBinary($binary);
            $image->scaleDown(width: 800);
            $imageEncoded = (string) $image->encodeUsingMediaType('image/webp', quality: 85);
            $filename = "{$cleanFolder}/{$uuid}.webp";
            $disk->put($filename, $imageEncoded, 'public');

            $thumb = $this->manager->decodeBinary($binary);
            $thumb->scaleDown(width: 200);
            $thumbEncoded = (string) $thumb->encodeUsingMediaType('image/webp', quality: 80);
            $thumbFilename = "{$cleanFolder}/thumb_{$uuid}.webp";
            $disk->put($thumbFilename, $thumbEncoded, 'public');

            return [
                'image_url' => $disk->url($filename),
                'thumbnail_url' => $disk->url($thumbFilename),
                'path' => $filename,
            ];
        } catch (\Throwable $e) {
            throw new \InvalidArgumentException('Invalid or unsupported image binary payload.', 0, $e);
        }
    }

    public function deletePath(?string $path): void
    {
        if (! $path) {
            return;
        }
        try {
            Storage::disk($this->resolveDisk())->delete($path);
        } catch (\Throwable) {
        }
    }

    private function resolveDisk(): string
    {
        $default = (string) config('filesystems.default', 'local');
        if ($default === 'r2' && config('filesystems.disks.r2.key') && config('filesystems.disks.r2.endpoint')) {
            return 'r2';
        }
        if ($default === 's3' && config('filesystems.disks.s3.bucket')) {
            return 's3';
        }
        if (config('filesystems.disks.r2.key') && config('filesystems.disks.r2.endpoint')) {
            return 'r2';
        }
        if (config('filesystems.disks.s3.bucket') && config('filesystems.disks.s3.key')) {
            return 's3';
        }

        return 'public';
    }
}
