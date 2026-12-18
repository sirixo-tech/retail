<?php

namespace App\Modules\Customers\Models;

use App\Support\Tenancy\BelongsToTenant;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;
use Illuminate\Support\Str;

class Customer extends Model
{
    use BelongsToTenant, HasUuids, SoftDeletes;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'customers';

    protected $fillable = [
        'tenant_id',
        'name',
        'phone_e164',
        'email',
        'gstin',
        'khata_balance_paise',
        'credit_limit_paise',
        'loyalty_points',
        'loyalty_enrolled_at',
        'portal_password_hash',
        'google_sub',
    ];

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
