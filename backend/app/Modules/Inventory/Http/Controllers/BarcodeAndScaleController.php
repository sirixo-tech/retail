<?php

namespace App\Modules\Inventory\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Catalog\Support\Gtin;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\SpreadsheetSanitizer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use InvalidArgumentException;

/**
 * W5.1 (D1/D2/D5 + Q0b):
 * - Server-side internal barcode generator (strictly GS1 restricted-circulation prefixes 25-29; never 890)
 * - Legacy 890 internal-barcode conflict detector
 * - Bulk barcode onboarding assignment
 * - Store POS settings + unified weighing-scale configuration & label resolution (Web POS + Flutter POS)
 * - Fast Price Check lookup
 */
class BarcodeAndScaleController extends Controller
{
    public function generateInternal(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');
        $data = $request->validate([
            'symbology' => ['sometimes', 'in:EAN13,CODE128'],
            'prefix' => ['sometimes', 'nullable', 'string', 'max:4'],
            'count' => ['sometimes', 'integer', 'min:1', 'max:100'],
        ]);

        $symbology = (string) ($data['symbology'] ?? 'EAN13');
        $prefix = isset($data['prefix']) ? trim((string) $data['prefix']) : null;
        if ($prefix !== null && $prefix !== '' && ! in_array(substr($prefix, 0, 2), Gtin::INTERNAL_PREFIXES, true)) {
            return ApiResponse::error(
                'validation.invalid_prefix',
                'Internal EAN-13 prefixes must be in GS1 restricted-circulation range 25-29 (20-22 reserved for weighing scales; 890 is prohibited for internal generation).',
                422
            );
        }

        $count = (int) ($data['count'] ?? 1);
        $codes = [];
        $attempts = 0;

        while (count($codes) < $count && $attempts < $count * 20) {
            $attempts++;
            $candidate = $symbology === 'CODE128'
                ? 'INT-'.strtoupper(Str::random(8))
                : Gtin::generateInternalEan13($prefix ?: null);

            if (in_array($candidate, $codes, true)) {
                continue;
            }
            $exists = DB::table('store_item_barcodes')
                ->where('tenant_id', $tenantId)
                ->where('value_normalised', $candidate)
                ->exists()
                || DB::table('store_items')
                    ->where('tenant_id', $tenantId)
                    ->where('sku', $candidate)
                    ->exists();

            if (! $exists) {
                $codes[] = $candidate;
            }
        }

        return ApiResponse::ok([
            'symbology' => $symbology,
            'code' => $codes[0] ?? null,
            'codes' => $codes,
            'gs1_range' => '25-29',
        ]);
    }

    /**
     * Detect legacy internally generated 890 barcodes on custom (non-master-catalog) tenant items.
     */
    public function auditLegacy890(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->attributes->get('token_tenant_id') ?: '');

        $flagged = DB::table('store_items as si')
            ->leftJoin('store_item_barcodes as sib', 'sib.store_item_id', '=', 'si.id')
            ->where('si.tenant_id', $tenantId)
            ->whereNull('si.deleted_at')
            ->whereNull('si.master_product_id')
            ->where(function ($q): void {
                $q->where('si.sku', 'like', '890%')
                    ->orWhere('sib.value_normalised', 'like', '890%');
            })
            ->select([
                'si.id as store_item_id',
                'si.store_id',
                'si.name_override as name',
                'si.sku',
                'sib.value_normalised as barcode',
            ])
            ->limit(200)
            ->get()
            ->filter(fn ($row) => Gtin::isGs1IndiaPrefix((string) ($row->barcode ?: $row->sku)))
            ->map(fn ($row) => [
                'store_item_id' => (string) $row->store_item_id,
                'store_id' => (string) $row->store_id,
                'name' => (string) ($row->name ?: $row->sku),
                'current_code' => (string) ($row->barcode ?: $row->sku),
                'suggested_replacement' => Gtin::generateInternalEan13(),
                'warning' => 'Prefix 890 belongs to GS1 India manufacturers. Replace with GS1 restricted-circulation 25-29 if this is an unbranded internal item.',
            ])
            ->values()
            ->all();

        return ApiResponse::ok([
            'count' => count($flagged),
            'items' => $flagged,
        ]);
    }

    /**
     * Bulk assign barcodes (manufacturer EAN/UPC/ITF or generated 25-29 internal) to existing products.
     */
    public function assignBulk(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $data = $request->validate([
            'assignments' => ['required', 'array', 'min:1', 'max:200'],
            'assignments.*.store_item_id' => ['required', 'uuid'],
            'assignments.*.barcode' => ['required', 'string', 'max:64'],
            'assignments.*.symbology' => ['nullable', 'in:EAN13,EAN8,UPCA,ITF14,CODE128,CODE39,QR'],
            'assignments.*.pack_qty' => ['nullable', 'numeric', 'gt:0'],
        ]);

        $applied = 0;
        $errors = [];
        $hasBarcodeStoreId = Schema::hasColumn('store_item_barcodes', 'store_id');
        $resolver = app(PermissionResolver::class);

        foreach ($data['assignments'] as $idx => $row) {
            $itemId = (string) $row['store_item_id'];
            $barcode = trim((string) $row['barcode']);
            $symbology = (string) ($row['symbology'] ?? (preg_match('/^\d{13}$/', $barcode) ? 'EAN13' : 'CODE128'));
            $packQty = (float) ($row['pack_qty'] ?? 1);

            $err = Gtin::validateForSymbology($barcode, $symbology);
            if ($err !== null) {
                $errors[] = ['index' => $idx, 'store_item_id' => $itemId, 'error' => $err];

                continue;
            }

            $itemRow = DB::table('store_items')
                ->where('id', $itemId)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->first(['id', 'store_id']);
            if (! $itemRow) {
                $errors[] = ['index' => $idx, 'store_item_id' => $itemId, 'error' => 'Product not found.'];

                continue;
            }
            if ($resolver->assertStoreAllowed($request, (string) $itemRow->store_id, $tenantId) !== null) {
                $errors[] = ['index' => $idx, 'store_item_id' => $itemId, 'error' => 'Not authorized for this branch.'];

                continue;
            }

            $candidates = $this->barcodeCandidates($barcode);
            $conflict = DB::table('store_item_barcodes as sib')
                ->join('store_items as si', 'si.id', '=', 'sib.store_item_id')
                ->where('sib.tenant_id', $tenantId)
                ->where('si.store_id', $itemRow->store_id)
                ->whereNull('si.deleted_at')
                ->whereIn('sib.value_normalised', $candidates)
                ->where('sib.store_item_id', '!=', $itemId)
                ->exists();
            if ($conflict) {
                $errors[] = ['index' => $idx, 'store_item_id' => $itemId, 'error' => "Barcode '{$barcode}' is already assigned to another product in this branch."];

                continue;
            }

            $insert = [
                'id' => (string) Str::uuid7(),
                'store_item_id' => $itemId,
                'tenant_id' => $tenantId,
                'value_normalised' => $barcode,
                'type' => 'gtin',
                'created_at' => now(),
                'updated_at' => now(),
            ];
            if ($hasBarcodeStoreId) {
                $insert['store_id'] = (string) $itemRow->store_id;
            }
            if (Schema::hasColumn('store_item_barcodes', 'symbology')) {
                $insert['symbology'] = $symbology;
                $insert['pack_qty'] = $packQty;
            }

            DB::table('store_item_barcodes')
                ->where('store_item_id', $itemId)
                ->where('value_normalised', $barcode)
                ->delete();
            DB::table('store_item_barcodes')->insert($insert);
            $applied++;
        }

        return ApiResponse::ok([
            'applied' => $applied,
            'failed' => count($errors),
            'errors' => $errors,
        ]);
    }

    public function getPosSettings(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $store->id, $tenantId)) {
            return $denied;
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $pos = is_array($settings['pos'] ?? null) ? $settings['pos'] : [];
        $scale = array_merge($this->defaultWeighingScale(), is_array($pos['weighingScale'] ?? null) ? $pos['weighingScale'] : []);
        $inventory = is_array($settings['inventory'] ?? null) ? $settings['inventory'] : [];

        return ApiResponse::ok([
            'store_id' => $store->id,
            'weighing_scale' => $scale,
            'allow_negative_stock' => (string) ($inventory['allow_negative_stock'] ?? 'block'),
        ]);
    }

    public function updatePosSettings(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $store->id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'weighing_scale' => ['sometimes', 'array'],
            'weighing_scale.enabled' => ['sometimes', 'boolean'],
            'weighing_scale.prefix' => ['sometimes', 'string', 'max:4'],
            'weighing_scale.plu_digits' => ['sometimes', 'integer', 'min:3', 'max:6'],
            'weighing_scale.value_digits' => ['sometimes', 'integer', 'min:4', 'max:6'],
            'weighing_scale.mode' => ['sometimes', 'in:weight_grams,price_paise,weight,price,auto'],
            'weighing_scale.symbology' => ['sometimes', 'in:EAN13,CODE128'],
            'allow_negative_stock' => ['sometimes', 'in:block,warn,allow'],
        ]);

        $settings = is_array($store->settings) ? $store->settings : [];
        if (isset($data['weighing_scale'])) {
            $pos = is_array($settings['pos'] ?? null) ? $settings['pos'] : [];
            $existingScale = is_array($pos['weighingScale'] ?? null) ? $pos['weighingScale'] : [];
            $mergedScale = array_merge($this->defaultWeighingScale(), $existingScale, $data['weighing_scale']);

            if ((string) ($mergedScale['symbology'] ?? 'EAN13') === 'EAN13') {
                $prefixLen = strlen(trim((string) ($mergedScale['prefix'] ?? '20')));
                $pluDigits = (int) ($mergedScale['plu_digits'] ?? 5);
                $valDigits = (int) ($mergedScale['value_digits'] ?? 5);
                if (($prefixLen + $pluDigits + $valDigits) > 12) {
                    return ApiResponse::error(
                        'validation.scale_layout_overflow',
                        'EAN-13 weighing scale layout must satisfy strlen(prefix) + plu_digits + value_digits <= 12 (leaving 1 digit for check digit).',
                        422
                    );
                }
            }

            $pos['weighingScale'] = $mergedScale;
            $settings['pos'] = $pos;
        }
        if (isset($data['allow_negative_stock'])) {
            $inv = is_array($settings['inventory'] ?? null) ? $settings['inventory'] : [];
            $inv['allow_negative_stock'] = $data['allow_negative_stock'];
            $settings['inventory'] = $inv;
        }

        $store->settings = $settings;
        $store->save();

        return $this->getPosSettings($request, $storeId);
    }

    /**
     * Resolve a scanned variable-weight / price-embedded weighing scale barcode (GS1 20-22 / 02 / custom prefix)
     * identically across Web POS, Flutter POS, and Labels.
     */
    public function resolveScaleBarcode(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $store->id, $tenantId)) {
            return $denied;
        }

        $data = $request->validate([
            'barcode' => ['required', 'string', 'max:64'],
        ]);

        $raw = trim($data['barcode']);
        $digits = preg_replace('/\D+/', '', $raw) ?: '';
        $settings = is_array($store->settings) ? $store->settings : [];
        $rawScaleCfg = is_array($settings['pos']['weighingScale'] ?? null)
            ? $settings['pos']['weighingScale']
            : (is_array($settings['weighing_scale'] ?? null) ? $settings['weighing_scale'] : null);

        // R2-M02: Enforce weighing_scale.enabled when explicitly disabled
        if (is_array($rawScaleCfg) && array_key_exists('enabled', $rawScaleCfg) && $rawScaleCfg['enabled'] === false) {
            return ApiResponse::error(
                'scale.disabled',
                'Weighing scale barcode parsing is disabled for this store.',
                422
            );
        }

        $scaleCfg = array_merge(
            $this->defaultWeighingScale(),
            is_array($rawScaleCfg) ? $rawScaleCfg : []
        );

        // 1. Exact barcode match takes precedence (prevents false scale parsing)
        $exactQuery = DB::table('store_item_barcodes as sib')
            ->join('store_items as si', 'si.id', '=', 'sib.store_item_id')
            ->where('sib.tenant_id', $tenantId)
            ->where('si.store_id', $store->id)
            ->whereNull('si.deleted_at')
            ->whereIn('sib.value_normalised', $this->barcodeCandidates($raw));
        if (Schema::hasColumn('store_item_barcodes', 'store_id')) {
            $exactQuery->where(function ($q) use ($store): void {
                $q->where('sib.store_id', $store->id)->orWhereNull('sib.store_id');
            });
        }
        $exactItemId = $exactQuery->value('si.id');
        if ($exactItemId) {
            return $this->presentPriceCheck($store, (string) $exactItemId, 1.0, 'exact_barcode', null);
        }

        // 2. Parse GS1 variable-measure EAN-13 scale label: [PP][IIIII][VVVVV][C]
        if (strlen($digits) !== 13 || ! Gtin::valid($digits)) {
            return ApiResponse::error('scale.invalid_barcode', 'Scanned code is not a valid 13-digit weighing scale barcode.', 422);
        }

        $prefix = substr($digits, 0, 2);
        $allowedPrefixes = array_unique(array_filter([(string) ($scaleCfg['prefix'] ?? '20'), '02', '20', '21', '22', '23']));
        if (! in_array($prefix, $allowedPrefixes, true)) {
            return ApiResponse::error('scale.unrecognized_prefix', "Barcode prefix '{$prefix}' is not a configured weighing-scale prefix.", 422);
        }

        $pluLen = max(3, min(6, (int) ($scaleCfg['plu_digits'] ?? 5)));
        $valLen = max(4, min(6, (int) ($scaleCfg['value_digits'] ?? 5)));
        $rawPlu = substr($digits, 2, $pluLen);
        $strippedPlu = ltrim($rawPlu, '0') ?: '0';
        $rawValue = (int) substr($digits, 2 + $pluLen, $valLen);

        // R2-M02: Honor configured mode (weight / weight_grams | price / price_paise | auto) on prefixes 21/22 too
        $configuredMode = strtolower(trim((string) ($rawScaleCfg['mode'] ?? ($scaleCfg['mode'] ?? 'auto'))));
        $mode = match ($configuredMode) {
            'weight', 'weight_grams' => 'weight_grams',
            'price', 'price_paise' => 'price_paise',
            default => in_array($prefix, ['21', '22'], true) ? 'price_paise' : 'weight_grams',
        };

        $item = null;
        if (Schema::hasColumn('store_items', 'plu_code')) {
            $item = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $store->id)
                ->whereNull('deleted_at')
                ->where(function ($q) use ($rawPlu, $strippedPlu): void {
                    $q->where('plu_code', $rawPlu)->orWhere('plu_code', $strippedPlu);
                })
                ->first();
        }

        if (! $item) {
            // Fallback search inside JSON details.plu for items created prior to Phase 5
            $candidates = DB::table('store_items')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $store->id)
                ->whereNull('deleted_at')
                ->get(['id', 'details']);
            foreach ($candidates as $c) {
                $det = is_string($c->details) ? json_decode($c->details, true) : (array) $c->details;
                $cPlu = trim((string) ($det['plu'] ?? ''));
                if ($cPlu !== '' && ($cPlu === $rawPlu || ltrim($cPlu, '0') === $strippedPlu)) {
                    $item = $c;
                    break;
                }
            }
        }

        if (! $item) {
            return ApiResponse::error('scale.plu_not_found', "No weighed item matched PLU '{$rawPlu}'.", 404);
        }

        $priceRow = ActiveItemPrice::forItem((string) $item->id);
        $unitPricePaise = (int) ($priceRow->selling_price_paise ?? 0);

        if ($mode === 'price_paise') {
            $embeddedPricePaise = $rawValue;
            $qty = $unitPricePaise > 0 ? round($embeddedPricePaise / $unitPricePaise, 3) : 1.0;

            return $this->presentPriceCheck($store, (string) $item->id, $qty, 'scale_price_embedded', [
                'plu' => $rawPlu,
                'prefix' => $prefix,
                'mode' => 'price_paise',
                'embedded_price_paise' => $embeddedPricePaise,
                'computed_qty' => $qty,
            ]);
        }

        $weightKg = round($rawValue / 1000, 3);

        return $this->presentPriceCheck($store, (string) $item->id, $weightKg, 'scale_weight_embedded', [
            'plu' => $rawPlu,
            'prefix' => $prefix,
            'mode' => 'weight_grams',
            'weight_grams' => $rawValue,
            'weight_kg' => $weightKg,
            'computed_total_paise' => (int) round($weightKg * $unitPricePaise),
        ]);
    }

    /**
     * Fast Price Check endpoint (barcode / SKU / scale barcode lookup for handheld & counter terminals).
     */
    public function priceCheck(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $store->id, $tenantId)) {
            return $denied;
        }

        $code = trim((string) $request->query('code', ''));
        if ($code === '') {
            return ApiResponse::error('validation.failed', 'Query parameter code is required.', 422);
        }

        $barcodeQuery = DB::table('store_item_barcodes as sib')
            ->join('store_items as si', 'si.id', '=', 'sib.store_item_id')
            ->where('sib.tenant_id', $tenantId)
            ->where('si.store_id', $store->id)
            ->whereNull('si.deleted_at')
            ->whereIn('sib.value_normalised', $this->barcodeCandidates($code));
        if (Schema::hasColumn('store_item_barcodes', 'store_id')) {
            $barcodeQuery->where(function ($q) use ($store): void {
                $q->where('sib.store_id', $store->id)->orWhereNull('sib.store_id');
            });
        }
        $barcodeRow = $barcodeQuery->first(['si.id as store_item_id', 'sib.pack_qty']);

        if ($barcodeRow) {
            $packQty = isset($barcodeRow->pack_qty) ? (float) $barcodeRow->pack_qty : 1.0;

            return $this->presentPriceCheck($store, (string) $barcodeRow->store_item_id, $packQty, 'barcode', null);
        }

        $bySku = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->whereRaw('LOWER(sku) = ?', [strtolower($code)])
            ->value('id');
        if ($bySku) {
            return $this->presentPriceCheck($store, (string) $bySku, 1.0, 'sku', null);
        }

        // Try scale barcode parsing if 13 numeric digits (supports both session & stateless token auth)
        if (preg_match('/^\d{13}$/', $code)) {
            $scaleReq = Request::create('/scale', 'POST', ['barcode' => $code]);
            if ($request->hasSession()) {
                $scaleReq->setLaravelSession($request->session());
            }
            foreach ($request->attributes->all() as $k => $v) {
                $scaleReq->attributes->set($k, $v);
            }
            $scaleReq->setUserResolver($request->getUserResolver());
            $scaleRes = $this->resolveScaleBarcode($scaleReq, $storeId);
            if ($scaleRes->getStatusCode() === 200) {
                return $scaleRes;
            }
        }

        return ApiResponse::error('resource.not_found', "No product matched code '{$code}'.", 404);
    }

    /**
     * GET /api/v1/stores/{store}/scale/plu-export?format=essae|tvs|cas|mettler|csv
     * Export all weighted / PLU items as a ready-to-upload Weighing Scale PLU Master file.
     */
    public function exportScalePlu(Request $request, string $storeId): Response|JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        if ($denied = app(PermissionResolver::class)->assertStoreAllowed($request, $store->id, $tenantId)) {
            return $denied;
        }

        $format = strtolower(trim((string) $request->query('format', 'csv')));
        if (! in_array($format, ['essae', 'tvs', 'cas', 'mettler', 'csv'], true)) {
            return ApiResponse::error('validation.failed', 'Format must be one of: essae, tvs, cas, mettler, csv.', 422);
        }

        $settings = is_array($store->settings) ? $store->settings : [];
        $scaleCfg = array_merge(
            $this->defaultWeighingScale(),
            is_array($settings['pos']['weighingScale'] ?? null) ? $settings['pos']['weighingScale'] : []
        );
        $barcodePrefix = (string) ($scaleCfg['prefix'] ?? '20');
        $pluDigits = max(3, min(6, (int) ($scaleCfg['plu_digits'] ?? 5)));

        $unitsById = Schema::hasTable('tenant_units')
            ? DB::table('tenant_units')->where('tenant_id', $tenantId)->pluck('short_name', 'id')->all()
            : [];

        $hasPluCol = Schema::hasColumn('store_items', 'plu_code');
        $hasShelfLifeVal = Schema::hasColumn('store_items', 'shelf_life_value');
        $hasShelfLifeUnit = Schema::hasColumn('store_items', 'shelf_life_unit');

        $cols = ['id', 'sku', 'name_override', 'unit_id', 'details'];
        if ($hasPluCol) {
            $cols[] = 'plu_code';
        }
        if ($hasShelfLifeVal) {
            $cols[] = 'shelf_life_value';
        }
        if ($hasShelfLifeUnit) {
            $cols[] = 'shelf_life_unit';
        }

        $allItems = DB::table('store_items')
            ->where('tenant_id', $tenantId)
            ->where('store_id', $store->id)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->orderBy('sku')
            ->get($cols);

        $weightedItems = [];
        $autoPluSeq = 1;
        foreach ($allItems as $item) {
            $details = is_string($item->details) ? (json_decode($item->details, true) ?: []) : (is_array($item->details) ? $item->details : []);
            $rawPlu = trim((string) (($hasPluCol ? ($item->plu_code ?? '') : '') ?: ($details['plu'] ?? '')));
            $unitShort = strtolower(trim((string) ($item->unit_id ? ($unitsById[$item->unit_id] ?? '') : ($details['unit'] ?? ''))));
            $soldBy = strtolower(trim((string) ($details['sold_by'] ?? ($details['product_type'] ?? ($details['type'] ?? '')))));
            $isWeighted = in_array($unitShort, ['kg', 'g', 'gm', 'gms', 'gram', 'grams', 'kgs'], true)
                || in_array($soldBy, ['weight', 'weighted', 'loose'], true);

            if ($rawPlu === '' && ! $isWeighted) {
                continue;
            }

            $plu = $rawPlu !== '' ? str_pad(preg_replace('/\D+/', '', $rawPlu) ?: $rawPlu, $pluDigits, '0', STR_PAD_LEFT) : str_pad((string) $autoPluSeq++, $pluDigits, '0', STR_PAD_LEFT);
            $tareG = isset($details['tare_g']) && is_numeric($details['tare_g']) ? max(0, (int) $details['tare_g']) : 0;

            $shelfLifeDays = 0;
            if ($hasShelfLifeVal && ! empty($item->shelf_life_value)) {
                $val = (int) $item->shelf_life_value;
                $u = strtolower(trim((string) ($hasShelfLifeUnit ? ($item->shelf_life_unit ?? 'days') : 'days')));
                $shelfLifeDays = match ($u) {
                    'months', 'month' => $val * 30,
                    'weeks', 'week' => $val * 7,
                    'years', 'year' => $val * 365,
                    default => $val,
                };
            } elseif (isset($details['shelf_life_days']) && is_numeric($details['shelf_life_days'])) {
                $shelfLifeDays = max(0, (int) $details['shelf_life_days']);
            }

            $weightedItems[] = [
                'id' => (string) $item->id,
                'plu_code' => $plu,
                'name' => trim((string) ($item->name_override ?: $item->sku)),
                'unit_type' => $isWeighted ? 'weight' : 'piece',
                'tare_g' => $tareG,
                'shelf_life_days' => $shelfLifeDays,
                'barcode_prefix' => $barcodePrefix,
            ];
        }

        $pricesById = ActiveItemPrice::forItems(array_column($weightedItems, 'id'));

        $stream = fopen('php://temp', 'r+');
        $ext = 'csv';
        $contentType = 'text/csv; charset=UTF-8';
        $delimiter = ',';

        if ($format === 'essae') {
            // Essae DS-852 / SI-810 PLU Master CSV
            fputcsv($stream, ['PLU_NO', 'ITEM_NAME', 'RATE_PER_KG', 'UNIT_TYPE', 'TARE_G', 'SHELF_LIFE_DAYS', 'PREFIX']);
        } elseif ($format === 'tvs') {
            // TVS Electronics Scale Master CSV
            fputcsv($stream, ['PLUCode', 'ItemName', 'UnitPrice', 'WeighFlag', 'TareGrams', 'ExpiryDays', 'BarcodePrefix']);
        } elseif ($format === 'cas') {
            // CAS CL-5200 / LP-1000 Tab-separated TXT
            $ext = 'txt';
            $contentType = 'text/plain; charset=UTF-8';
            $delimiter = "\t";
            fputcsv($stream, ['PLU', 'NAME', 'UNIT_PRICE', 'ITEM_TYPE', 'TARE', 'SELL_BY_DAYS', 'BARCODE_PREFIX'], $delimiter);
        } elseif ($format === 'mettler') {
            // Mettler Toledo bCom Semicolon-delimited CSV
            $delimiter = ';';
            fputcsv($stream, ['PLU_CODE', 'ARTICLE_TEXT', 'PRICE_PER_KG', 'UNIT_CODE', 'TARE_G', 'SHELF_LIFE_DAYS', 'PREFIX'], $delimiter);
        } else {
            fputcsv($stream, ['plu_code', 'name', 'rate_per_kg', 'unit_type', 'tare_g', 'shelf_life_days', 'barcode_prefix']);
        }

        foreach ($weightedItems as $row) {
            $priceRow = $pricesById[$row['id']] ?? null;
            $ratePerKg = $priceRow ? number_format(((int) $priceRow->selling_price_paise) / 100, 2, '.', '') : '0.00';

            $unitCol = match ($format) {
                'essae' => $row['unit_type'] === 'weight' ? 'KG' : 'PCS',
                'tvs' => $row['unit_type'] === 'weight' ? '1' : '0',
                'cas' => $row['unit_type'] === 'weight' ? 'W' : 'P',
                'mettler' => $row['unit_type'] === 'weight' ? 'KG' : 'PC',
                default => $row['unit_type'],
            };

            fputcsv($stream, [
                SpreadsheetSanitizer::cell($row['plu_code']),
                SpreadsheetSanitizer::cell($row['name']),
                $ratePerKg,
                $unitCol,
                $row['tare_g'],
                $row['shelf_life_days'],
                $row['barcode_prefix'],
            ], $delimiter);
        }

        rewind($stream);
        $body = (string) stream_get_contents($stream);
        fclose($stream);

        $safeStoreCode = preg_replace('/[^A-Za-z0-9_-]/', '', (string) ($store->code ?: 'store')) ?: 'store';

        return response($body, 200, [
            'Content-Type' => $contentType,
            'Content-Disposition' => "attachment; filename=\"scale-plu-{$format}-{$safeStoreCode}.{$ext}\"",
        ]);
    }

    private function presentPriceCheck(Store $store, string $itemId, float $qty, string $matchType, ?array $scaleInfo): JsonResponse
    {
        $item = DB::table('store_items')->where('id', $itemId)->first();
        $price = ActiveItemPrice::forItem($itemId);
        $bal = DB::table('stock_balances')->where('store_item_id', $itemId)->where('store_id', $store->id)->first();
        $barcodes = DB::table('store_item_barcodes')->where('store_item_id', $itemId)->get(['value_normalised', 'type', 'symbology', 'pack_qty']);

        return ApiResponse::ok([
            'match_type' => $matchType,
            'qty' => $qty,
            'scale' => $scaleInfo,
            'item' => [
                'id' => (string) $item->id,
                'sku' => (string) $item->sku,
                'name' => (string) ($item->name_override ?: $item->sku),
                'plu_code' => $item->plu_code ?? null,
                'hsn_code' => $item->hsn_code ?? null,
                'selling_price_paise' => (int) ($price->selling_price_paise ?? 0),
                'mrp_paise' => $price && $price->mrp_paise !== null ? (int) $price->mrp_paise : null,
                'gst_bps' => (int) ($item->gst_bps ?? 0),
                'cess_bps' => (int) ($item->cess_bps ?? 0),
                'on_hand' => $bal ? (float) $bal->on_hand : 0.0,
                'reserved' => $bal ? (float) $bal->reserved : 0.0,
                'available' => $bal ? max(0.0, (float) $bal->on_hand - (float) $bal->reserved) : 0.0,
                'barcodes' => $barcodes,
            ],
        ]);
    }

    private function resolveTenantId(Request $request): string
    {
        if ($request->hasSession()) {
            $sid = (string) ($request->session()->get('tenant_id') ?? '');
            if ($sid !== '') {
                return $sid;
            }
        }
        $attr = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($attr !== '') {
            return $attr;
        }

        return (string) ($request->user()?->tenant_id ?? '');
    }

    /**
     * @return list<string>
     */
    private function barcodeCandidates(string $raw): array
    {
        $trimmed = trim($raw);
        $list = [$trimmed];
        try {
            $norm = Gtin::normalise($trimmed);
            $list[] = $norm;
            $unpadded = ltrim($norm, '0');
            if ($unpadded !== '') {
                $list[] = $unpadded;
            }
        } catch (InvalidArgumentException) {
            // Non-GTIN barcode (internal 25-29, CODE128, etc.)
        }

        return array_values(array_unique(array_filter($list)));
    }

    private function defaultWeighingScale(): array
    {
        return [
            'enabled' => true,
            'prefix' => '20',
            'plu_digits' => 5,
            'value_digits' => 5,
            'mode' => 'auto',
            'symbology' => 'EAN13',
        ];
    }
}
