<?php

declare(strict_types=1);

namespace App\Support;

use Illuminate\Support\Facades\DB;

final class CatalogTable
{
    public static function name(string $table): string
    {
        return DB::getDriverName() === 'pgsql' ? 'catalog.'.$table : 'catalog_'.$table;
    }
}
