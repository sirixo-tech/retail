<?php

namespace App\Modules\Pos\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class Shift extends Model
{
    use BelongsToTenant, HasUuids;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'shifts';

    protected $fillable = [
        'tenant_id',
        'store_id',
        'counter_id',
        'user_id',
        'opened_at',
        'closed_at',
        'opening_cash_paise',
        'expected_cash_paise',
        'actual_cash_paise',
        'status',
    ];

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
