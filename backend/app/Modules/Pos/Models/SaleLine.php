<?php

namespace App\Modules\Pos\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Str;

class SaleLine extends Model
{
    use HasUuids;

    public $incrementing = false;

    protected $keyType = 'string';

    protected $table = 'sale_lines';

    protected $fillable = [
        'tenant_id',
        'sale_id',
        'store_item_id',
        'description_snapshot',
        'hsn_snapshot',
        'qty',
        'unit_price_paise',
        'unit_cost_paise',
        'discount_paise',
        'taxable_paise',
        'gst_bps',
        'cess_bps',
        'cgst_paise',
        'sgst_paise',
        'igst_paise',
        'cess_paise',
        'line_total_paise',
        'serial',
        'batch_number',
        'expires_on',
    ];

    public function newUniqueId(): string
    {
        return (string) Str::uuid7();
    }
}
