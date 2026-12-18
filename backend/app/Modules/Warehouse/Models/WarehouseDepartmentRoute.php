<?php

namespace App\Modules\Warehouse\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Support\Str;

class WarehouseDepartmentRoute extends Model
{
    use BelongsToTenant;

    protected $table = 'warehouse_department_routes';

    protected $keyType = 'string';

    public $incrementing = false;

    protected $fillable = [
        'id',
        'tenant_id',
        'store_id',
        'department_id',
        'target_type',
        'target_id',
    ];

    protected static function booted(): void
    {
        static::creating(function (self $model): void {
            $model->id ??= (string) Str::uuid7();
        });
    }

    public function department(): BelongsTo
    {
        return $this->belongsTo(WarehouseDepartment::class, 'department_id');
    }
}
