<?php

namespace App\Jobs;

use App\Modules\Catalog\Models\Product;
use App\Modules\Catalog\Models\TaxClass;
use App\Modules\Inventory\Models\StoreItem;
use App\Modules\Tenancy\Models\Tenant;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class SyncStoreItemFromMasterJob implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 3;

    /**
     * @var array<int, int>
     */
    public array $backoff = [30, 120, 300];

    public int $timeout = 300;

    /**
     * @param  list<string>  $changedFields
     */
    public function __construct(
        public string $masterProductId,
        public array $changedFields
    ) {
        $this->onQueue('default');
    }

    public function handle(): void
    {
        $master = Product::query()->find($this->masterProductId);
        if (! $master) {
            return;
        }

        // PERF-09 / ARCH-017: Stream catalog_subscriptions in bounded 200-row chunks by ID
        // instead of loading all tenant subscriptions into PHP memory at once.
        $lastId = '';
        while (true) {
            $subscriptions = DB::transaction(function () use ($lastId) {
                if (DB::connection()->getDriverName() === 'pgsql') {
                    DB::statement("SET LOCAL app.bypass_rls = 'on'");
                }

                $q = DB::table('catalog_subscriptions')
                    ->where('master_product_id', $this->masterProductId)
                    ->orderBy('id')
                    ->limit(200);
                if ($lastId !== '') {
                    $q->where('id', '>', $lastId);
                }

                return $q->get();
            });

            if ($subscriptions->isEmpty()) {
                break;
            }

            foreach ($subscriptions as $sub) {
                $lastId = (string) $sub->id;
                $this->syncSubscription($sub, $master);
            }

            if ($subscriptions->count() < 200) {
                break;
            }
        }
    }

    private function syncSubscription(object $sub, Product $master): void
    {
        Tenant::acting($sub->tenant_id, function () use ($sub, $master) {
            $item = StoreItem::query()->find($sub->store_item_id);
            if (! $item) {
                return;
            }

            // Update name when tenant opted in to auto_update_name
            if ($sub->auto_update_name && in_array('name', $this->changedFields, true)) {
                $item->name_override = $master->name;
            }

            // Update description when tenant opted in to auto_update_description
            if (($sub->auto_update_description ?? false) && in_array('description', $this->changedFields, true) && ! empty($master->description)) {
                $details = is_array($item->details) ? $item->details : (json_decode((string) $item->details, true) ?: []);
                $details['description'] = $master->description;
                $item->details = $details;
            }

            // Update image (both image_url and image) when master image changed
            if (in_array('image_url', $this->changedFields, true) && ! empty($master->image_url)) {
                $item->image_url = $master->image_url;
                $item->image = $master->image_url;
            }

            // Update price & ensure selling_price_paise never exceeds new mrp_paise
            if ($sub->auto_update_price && in_array('reference_mrp_paise', $this->changedFields, true) && ! empty($master->reference_mrp_paise)) {
                $priceRow = DB::table('store_item_prices')
                    ->where('store_item_id', $item->id)
                    ->whereNull('ends_at')
                    ->first();

                if ($priceRow) {
                    $newMrp = (int) $master->reference_mrp_paise;
                    $selling = min((int) ($priceRow->selling_price_paise ?? $newMrp), $newMrp);
                    DB::table('store_item_prices')->where('id', $priceRow->id)->update([
                        'mrp_paise' => $newMrp,
                        'selling_price_paise' => $selling,
                        'updated_at' => now(),
                    ]);
                }
            }

            // Update tax rate
            if ($sub->auto_update_tax && in_array('tax_class_id', $this->changedFields, true) && ! empty($master->tax_class_id)) {
                $taxClass = TaxClass::query()->find($master->tax_class_id);
                if ($taxClass) {
                    $item->gst_bps = $taxClass->gst_bps;
                }
            }

            $item->save();

            DB::table('catalog_subscriptions')
                ->where('id', $sub->id)
                ->update(['last_synced_at' => now(), 'updated_at' => now()]);
        });
    }

    public function failed(\Throwable $e): void
    {
        Log::error('SyncStoreItemFromMasterJob failed permanently', [
            'master_product_id' => $this->masterProductId,
            'changed_fields' => $this->changedFields,
            'error' => $e->getMessage(),
            'exception' => $e::class,
        ]);
    }
}
