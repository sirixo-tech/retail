<?php

namespace App\Modules\Catalog\Models;

use Illuminate\Database\Eloquent\Relations\HasMany;

class ImportBatch extends CatalogModel
{
    protected string $catalogName = 'import_batches';

    protected $fillable = ['source', 'filename', 'mapping', 'status', 'dry_run', 'stats'];

    protected function casts(): array
    {
        return [
            'mapping' => 'array',
            'stats' => 'array',
            'dry_run' => 'boolean',
        ];
    }

    public function rows(): HasMany
    {
        return $this->hasMany(ImportRow::class, 'batch_id')->orderBy('row_number');
    }
}
