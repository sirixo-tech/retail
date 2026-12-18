<?php

namespace App\Modules\Warehouse\Models;

use App\Modules\Printing\Models\Printer;
use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class WarehouseDepartment extends Model
{
    use BelongsToTenant, SoftDeletes;

    protected $table = 'warehouse_departments';

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = [
        'id',
        'tenant_id',
        'store_id',
        'name',
        'counter_name',
        'code',
        'zone',
        'printer_id',
        'backup_printer_id',
        'sort_order',
        'is_active',
        'is_default',
        'accepts_pos',
        'accepts_online',
        'settings',
    ];

    protected function casts(): array
    {
        return [
            'sort_order' => 'integer',
            'is_active' => 'boolean',
            'is_default' => 'boolean',
            'accepts_pos' => 'boolean',
            'accepts_online' => 'boolean',
            'settings' => 'array',
        ];
    }

    protected static function booted(): void
    {
        static::creating(function (self $model): void {
            $model->id ??= (string) Str::uuid7();
        });
    }

    public function printer(): BelongsTo
    {
        return $this->belongsTo(Printer::class, 'printer_id');
    }

    public function routes(): HasMany
    {
        return $this->hasMany(WarehouseDepartmentRoute::class, 'department_id');
    }
}
