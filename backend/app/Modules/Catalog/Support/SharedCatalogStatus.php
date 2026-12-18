<?php

declare(strict_types=1);

namespace App\Modules\Catalog\Support;

use App\Modules\Catalog\Models\ExternalSource;
use App\Modules\Catalog\Models\Product;

final class SharedCatalogStatus
{
    /**
     * Returns true when Super Admin has enabled an external catalog source
     * or published at least one product in the global shared catalog.
     */
    public static function isEnabled(): bool
    {
        try {
            if (ExternalSource::query()->where('enabled', true)->exists()) {
                return true;
            }

            return Product::query()->where('status', 'published')->exists();
        } catch (\Throwable) {
            return false;
        }
    }
}
