<?php

namespace App\Services;

use App\Modules\Tenancy\Models\Tenant;
use App\Support\IndianStates;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

class GSTRReportService
{
    /** @var list<string> */
    private const EXCLUDED_SALE_STATUSES = ['voided', 'void', 'cancelled', 'failed', 'draft', 'abandoned'];

    /**
     * Generate complete GSTR-1 JSON compliant with GST Portal schema.
     * Supports optional multi-GSTIN/branch scoping via `$storeId` or `$gstinFilter`.
     */
    public function generateGSTR1(
        string $tenantId,
        string $month,
        ?string $storeId = null,
        ?string $gstinFilter = null,
    ): array {
        return Tenant::acting($tenantId, function () use ($tenantId, $month, $storeId, $gstinFilter) {
            $date = Carbon::parse($month.'-01');
            $start = (clone $date)->startOfMonth();
            $end = (clone $date)->endOfMonth();

            $scope = $this->resolveScope($tenantId, $storeId, $gstinFilter);
            $gstin = $scope['gstin'];
            $homeState = $scope['state_code'];
            $storeIds = $scope['store_ids'];

            $b2b = $this->getB2BInvoices($tenantId, $start, $end, $storeIds);
            $b2cl = $this->getB2CLargeInvoices($tenantId, $start, $end, $homeState, $storeIds);
            $b2cs = $this->getB2CSmallSummary($tenantId, $start, $end, $homeState, $storeIds);
            $hsn = $this->getHSNSummary($tenantId, $start, $end, $storeIds);
            $cdn = $this->getCreditNotes($tenantId, $start, $end, $homeState, $storeIds);

            return [
                'gstin' => $gstin,
                'fp' => $date->format('mY'), // e.g., "102024"
                'cur_gt' => 0.0,
                'b2b' => $b2b,
                'b2cl' => $b2cl,
                'b2cs' => $b2cs,
                'cdnr' => $cdn['cdnr'],
                'cdnur' => $cdn['cdnur'],
                'hsn' => $hsn,
            ];
        });
    }

    /**
     * Resolve GSTIN, home 2-digit state code, and optional store_id filter list for multi-GSTIN tenants.
     *
     * @return array{store_ids: ?list<string>, gstin: string, state_code: string}
     */
    public function resolveScope(string $tenantId, ?string $storeId = null, ?string $gstinFilter = null): array
    {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $cleanStoreId = trim((string) $storeId);
        $cleanGstinFilter = strtoupper(trim((string) $gstinFilter));

        if ($cleanStoreId !== '') {
            $store = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->where('id', $cleanStoreId)
                ->whereNull('deleted_at')
                ->first();

            if (! $store) {
                return ['store_ids' => [], 'gstin' => '', 'state_code' => ''];
            }

            $storeSettings = $this->decodeSettings($store->settings ?? null);
            $gstin = strtoupper(trim((string) (
                ($store->gstin ?? '')
                ?: ($storeSettings['tenant']['gstin'] ?? '')
                ?: ($tenant->gstin ?? '')
            )));
            $rawState = (string) (
                ($store->state_code ?? '')
                ?: ($storeSettings['tenant']['stateCode'] ?? '')
            );

            return [
                'store_ids' => [(string) $store->id],
                'gstin' => $gstin,
                'state_code' => $this->extractStateCode($rawState, $gstin),
            ];
        }

        if ($cleanGstinFilter !== '') {
            $stores = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->get(['id', 'gstin', 'state_code', 'settings']);

            $matchedIds = [];
            $matchedState = IndianStates::fromGstin($cleanGstinFilter);
            foreach ($stores as $st) {
                $stSettings = $this->decodeSettings($st->settings ?? null);
                $stGstin = strtoupper(trim((string) (($st->gstin ?? '') ?: ($stSettings['tenant']['gstin'] ?? ''))));
                if ($stGstin === $cleanGstinFilter) {
                    $matchedIds[] = (string) $st->id;
                    if ($matchedState === '') {
                        $matchedState = $this->extractStateCode((string) ($st->state_code ?? ($stSettings['tenant']['stateCode'] ?? '')), $stGstin);
                    }
                }
            }

            return [
                'store_ids' => $matchedIds,
                'gstin' => $cleanGstinFilter,
                'state_code' => $matchedState,
            ];
        }

        [$gstin, $homeState] = $this->resolveTenantGstinAndState($tenantId);

        return [
            'store_ids' => null,
            'gstin' => $gstin,
            'state_code' => $homeState,
        ];
    }

    /**
     * Resolve the tenant's real GSTIN and 2-digit GST state code from store/tenant records (FLOW-31).
     *
     * @return array{0: string, 1: string}
     */
    private function resolveTenantGstinAndState(string $tenantId): array
    {
        $tenant = DB::table('tenants')->where('id', $tenantId)->first();
        $store = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->first();

        $storeSettings = $store ? $this->decodeSettings($store->settings ?? null) : [];

        $gstin = strtoupper(trim((string) (
            ($store->gstin ?? '')
            ?: ($storeSettings['tenant']['gstin'] ?? '')
            ?: ($tenant->gstin ?? '')
        )));

        $rawState = (string) (
            ($store->state_code ?? '')
            ?: ($storeSettings['tenant']['stateCode'] ?? '')
        );
        $stateCode = $this->extractStateCode($rawState, $gstin);

        return [$gstin, $stateCode];
    }

    private function extractStateCode(string $rawState, string $gstin = '', ?string $addressSnapshot = null): string
    {
        $fromGstin = IndianStates::fromGstin($gstin);
        if ($fromGstin !== '') {
            return $fromGstin;
        }

        if ($addressSnapshot !== null && $addressSnapshot !== '') {
            $snap = json_decode($addressSnapshot, true);
            if (is_array($snap)) {
                $snapGstin = IndianStates::fromGstin((string) ($snap['gstin'] ?? ''));
                if ($snapGstin !== '') {
                    return $snapGstin;
                }
                $snapState = trim((string) ($snap['state_code'] ?? $snap['state'] ?? ''));
                if ($snapState !== '') {
                    $rawState = $snapState;
                }
            }
        }

        return IndianStates::normalizeCode($rawState, $gstin);
    }

    /**
     * B2B Invoices (registered customers with GSTIN).
     *
     * @param  ?list<string>  $storeIds
     */
    public function getB2BInvoices(string $tenantId, Carbon $start, Carbon $end, ?array $storeIds = null): array
    {
        if ($storeIds === []) {
            return [];
        }

        $sales = DB::table('sales')
            ->join('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', self::EXCLUDED_SALE_STATUSES)
            ->when($storeIds !== null, fn ($q) => $q->whereIn('sales.store_id', $storeIds))
            ->whereNotNull('customers.gstin')
            ->where('customers.gstin', '!=', '')
            ->select([
                'sales.*',
                'customers.gstin as ctin',
                'customers.name as customer_name',
            ])
            ->get();

        $linesBySale = collect();
        foreach (array_chunk($sales->pluck('id')->all(), 1000) as $chunkIds) {
            foreach (DB::table('sale_lines')->whereIn('sale_id', $chunkIds)->get()->groupBy('sale_id') as $sid => $grp) {
                $linesBySale->put($sid, $grp);
            }
        }

        $saleStoreIds = $sales->pluck('store_id')->filter()->unique()->values()->all();
        $storesById = $saleStoreIds !== []
            ? DB::table('stores')->whereIn('id', $saleStoreIds)->get(['id', 'reverse_charge_default', 'state_code', 'gstin', 'settings'])->keyBy('id')
            : collect();

        $grouped = [];

        foreach ($sales as $sale) {
            $ctin = strtoupper(trim((string) $sale->ctin));
            if (! isset($grouped[$ctin])) {
                $grouped[$ctin] = [
                    'ctin' => $ctin,
                    'inv' => [],
                ];
            }

            $lines = $linesBySale->get($sale->id, collect());
            // Group invoice line details by GST slab rate per GSTN GSTR-1 B2B schema.
            $rateBuckets = [];
            foreach ($lines as $line) {
                $rate = ($line->gst_bps ?? 0) / 100;
                $rateKey = (string) $rate;
                if (! isset($rateBuckets[$rateKey])) {
                    $rateBuckets[$rateKey] = [
                        'rt' => $rate,
                        'txval_paise' => 0,
                        'iamt_paise' => 0,
                        'camt_paise' => 0,
                        'samt_paise' => 0,
                        'csamt_paise' => 0,
                    ];
                }
                $rateBuckets[$rateKey]['txval_paise'] += (int) ($line->taxable_paise ?? 0);
                $rateBuckets[$rateKey]['iamt_paise'] += (int) ($line->igst_paise ?? 0);
                $rateBuckets[$rateKey]['camt_paise'] += (int) ($line->cgst_paise ?? 0);
                $rateBuckets[$rateKey]['samt_paise'] += (int) ($line->sgst_paise ?? 0);
                $rateBuckets[$rateKey]['csamt_paise'] += (int) ($line->cess_paise ?? 0);
            }

            $items = [];
            $num = 1;
            foreach ($rateBuckets as $rb) {
                $items[] = [
                    'num' => $num++,
                    'itm_det' => [
                        'rt' => $rb['rt'],
                        'txval' => round($rb['txval_paise'] / 100, 2),
                        'iamt' => round($rb['iamt_paise'] / 100, 2),
                        'camt' => round($rb['camt_paise'] / 100, 2),
                        'samt' => round($rb['samt_paise'] / 100, 2),
                        'csamt' => round($rb['csamt_paise'] / 100, 2),
                    ],
                ];
            }

            $storeRow = $storesById->get($sale->store_id);
            $storeSettings = $storeRow ? $this->decodeSettings($storeRow->settings ?? null) : [];
            $isReverseCharge = ($storeRow && (bool) ($storeRow->reverse_charge_default ?? false))
                || (bool) ($storeSettings['tenant']['reverseChargeDefault'] ?? false);

            $pos = IndianStates::fromGstin($ctin);
            if (((int) ($sale->igst_paise ?? 0)) === 0 && $storeRow) {
                $storeState = $this->extractStateCode((string) ($storeRow->state_code ?? ($storeSettings['tenant']['stateCode'] ?? '')), (string) ($storeRow->gstin ?? ''));
                if ($storeState !== '') {
                    $pos = $storeState;
                }
            }

            $grouped[$ctin]['inv'][] = [
                'inum' => $sale->number,
                'idt' => Carbon::parse($sale->created_at)->format('d-m-Y'),
                'val' => round($sale->total_paise / 100, 2),
                'pos' => $pos ?: substr($ctin, 0, 2),
                'rchrg' => $isReverseCharge ? 'Y' : 'N',
                'inv_typ' => 'R',
                'itms' => $items,
            ];
        }

        return array_values($grouped);
    }

    /**
     * B2C Large Invoices (Inter-state unregistered with invoice value > Rs. 2.5 Lakh).
     *
     * @param  ?list<string>  $storeIds
     */
    public function getB2CLargeInvoices(string $tenantId, Carbon $start, Carbon $end, ?string $homeState = null, ?array $storeIds = null): array
    {
        if ($storeIds === []) {
            return [];
        }
        if ($homeState === null) {
            [, $homeState] = $this->resolveTenantGstinAndState($tenantId);
        }

        $sales = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->leftJoin('orders', 'orders.id', '=', 'sales.order_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', self::EXCLUDED_SALE_STATUSES)
            ->when($storeIds !== null, fn ($q) => $q->whereIn('sales.store_id', $storeIds))
            ->where(function ($q) {
                $q->whereNull('sales.customer_id')
                    ->orWhereNull('customers.gstin')
                    ->orWhere('customers.gstin', '=', '');
            })
            ->where('sales.total_paise', '>', 25000000) // > 2.5 Lakh
            ->where('sales.igst_paise', '>', 0) // Inter-state
            ->select([
                'sales.*',
                'orders.address_snapshot as order_address_snapshot',
            ])
            ->get();

        $linesBySale = collect();
        foreach (array_chunk($sales->pluck('id')->all(), 1000) as $chunkIds) {
            foreach (DB::table('sale_lines')->whereIn('sale_id', $chunkIds)->get()->groupBy('sale_id') as $sid => $grp) {
                $linesBySale->put($sid, $grp);
            }
        }

        $rows = [];
        foreach ($sales as $sale) {
            $lines = $linesBySale->get($sale->id, collect());
            $items = [];
            foreach ($lines as $line) {
                $items[] = [
                    'rt' => ($line->gst_bps ?? 0) / 100,
                    'txval' => round(($line->taxable_paise ?? 0) / 100, 2),
                    'iamt' => round(($line->igst_paise ?? 0) / 100, 2),
                    'csamt' => round(($line->cess_paise ?? 0) / 100, 2),
                ];
            }

            $pos = $this->extractStateCode('', '', $sale->order_address_snapshot ?? null) ?: $homeState;

            $rows[] = [
                'pos' => $pos,
                'inum' => $sale->number,
                'idt' => Carbon::parse($sale->created_at)->format('d-m-Y'),
                'val' => round($sale->total_paise / 100, 2),
                'itms' => $items,
            ];
        }

        return $rows;
    }

    /**
     * B2C Small Summary (all unregistered invoices EXCEPT B2CL, grouped by supply type, POS, and rate).
     *
     * @param  ?list<string>  $storeIds
     */
    public function getB2CSmallSummary(string $tenantId, Carbon $start, Carbon $end, ?string $homeState = null, ?array $storeIds = null): array
    {
        if ($storeIds === []) {
            return [];
        }
        if ($homeState === null) {
            [, $homeState] = $this->resolveTenantGstinAndState($tenantId);
        }

        $lines = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->leftJoin('orders', 'orders.id', '=', 'sales.order_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', self::EXCLUDED_SALE_STATUSES)
            ->when($storeIds !== null, fn ($q) => $q->whereIn('sales.store_id', $storeIds))
            ->where(function ($q) {
                $q->whereNull('sales.customer_id')
                    ->orWhereNull('customers.gstin')
                    ->orWhere('customers.gstin', '=', '');
            })
            // FLOW-31: Exclude B2CL invoices (inter-state > 2.5 Lakh) from B2CS to prevent double-counting!
            ->whereNot(function ($q) {
                $q->where('sales.total_paise', '>', 25000000)
                    ->where('sales.igst_paise', '>', 0);
            })
            ->select([
                'sale_lines.gst_bps',
                'sale_lines.taxable_paise',
                'sale_lines.cgst_paise',
                'sale_lines.sgst_paise',
                'sale_lines.igst_paise',
                'sale_lines.cess_paise',
                'orders.address_snapshot as order_address_snapshot',
            ])
            ->get();

        $buckets = [];
        foreach ($lines as $line) {
            $isInter = ((int) ($line->igst_paise ?? 0)) > 0;
            $splyTy = $isInter ? 'INTER' : 'INTRA';
            $pos = $isInter
                ? ($this->extractStateCode('', '', $line->order_address_snapshot ?? null) ?: $homeState)
                : $homeState;
            $rate = ($line->gst_bps ?? 0) / 100;
            $key = "{$splyTy}|{$pos}|{$rate}";

            if (! isset($buckets[$key])) {
                $buckets[$key] = [
                    'sply_ty' => $splyTy,
                    'pos' => $pos,
                    'rt' => $rate,
                    'typ' => 'OE',
                    'txval_paise' => 0,
                    'camt_paise' => 0,
                    'samt_paise' => 0,
                    'iamt_paise' => 0,
                    'csamt_paise' => 0,
                ];
            }
            $buckets[$key]['txval_paise'] += (int) ($line->taxable_paise ?? 0);
            $buckets[$key]['camt_paise'] += (int) ($line->cgst_paise ?? 0);
            $buckets[$key]['samt_paise'] += (int) ($line->sgst_paise ?? 0);
            $buckets[$key]['iamt_paise'] += (int) ($line->igst_paise ?? 0);
            $buckets[$key]['csamt_paise'] += (int) ($line->cess_paise ?? 0);
        }

        // Net B2CS credit notes in the same period so B2CS reflects net liability (GSTN rule).
        if (Schema::hasTable('sale_credit_notes') && Schema::hasTable('sale_credit_note_lines')) {
            $b2csCnLines = DB::table('sale_credit_note_lines as cnl')
                ->join('sale_credit_notes as cn', 'cn.id', '=', 'cnl.credit_note_id')
                ->join('sales as s', 's.id', '=', 'cn.sale_id')
                ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
                ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
                ->leftJoin('orders as o', 'o.id', '=', 's.order_id')
                ->where('cn.tenant_id', $tenantId)
                ->whereBetween('cn.created_at', [$start, $end])
                ->when($storeIds !== null, fn ($q) => $q->whereIn('s.store_id', $storeIds))
                ->where(function ($q) {
                    $q->whereNull('s.customer_id')
                        ->orWhereNull('c.gstin')
                        ->orWhere('c.gstin', '=', '');
                })
                ->whereNot(function ($q) {
                    $q->where('s.total_paise', '>', 25000000)
                        ->where('s.igst_paise', '>', 0);
                })
                ->get([
                    'cnl.qty as return_qty',
                    'sl.qty as sold_qty',
                    'sl.gst_bps',
                    'sl.taxable_paise',
                    'sl.cgst_paise',
                    'sl.sgst_paise',
                    'sl.igst_paise',
                    'sl.cess_paise',
                    'o.address_snapshot as order_address_snapshot',
                ]);

            foreach ($b2csCnLines as $cnl) {
                $ratio = min(1.0, (float) $cnl->return_qty / max(0.0001, (float) $cnl->sold_qty));
                $isInter = ((int) ($cnl->igst_paise ?? 0)) > 0;
                $splyTy = $isInter ? 'INTER' : 'INTRA';
                $pos = $isInter
                    ? ($this->extractStateCode('', '', $cnl->order_address_snapshot ?? null) ?: $homeState)
                    : $homeState;
                $rate = ($cnl->gst_bps ?? 0) / 100;
                $key = "{$splyTy}|{$pos}|{$rate}";
                if (isset($buckets[$key])) {
                    $buckets[$key]['txval_paise'] -= (int) round(((int) ($cnl->taxable_paise ?? 0)) * $ratio);
                    $buckets[$key]['camt_paise'] -= (int) round(((int) ($cnl->cgst_paise ?? 0)) * $ratio);
                    $buckets[$key]['samt_paise'] -= (int) round(((int) ($cnl->sgst_paise ?? 0)) * $ratio);
                    $buckets[$key]['iamt_paise'] -= (int) round(((int) ($cnl->igst_paise ?? 0)) * $ratio);
                    $buckets[$key]['csamt_paise'] -= (int) round(((int) ($cnl->cess_paise ?? 0)) * $ratio);
                }
            }
        }

        $summary = [];
        foreach ($buckets as $b) {
            $summary[] = [
                'sply_ty' => $b['sply_ty'],
                'pos' => $b['pos'],
                'rt' => $b['rt'],
                'typ' => 'OE',
                'txval' => round($b['txval_paise'] / 100, 2),
                'camt' => round($b['camt_paise'] / 100, 2),
                'samt' => round($b['samt_paise'] / 100, 2),
                'iamt' => round($b['iamt_paise'] / 100, 2),
                'csamt' => round($b['csamt_paise'] / 100, 2),
            ];
        }

        return $summary;
    }

    /**
     * CDNR (Credit/Debit Notes Registered) & CDNUR (Unregistered B2CL only — GSTN rejects B2CS in CDNUR).
     *
     * @param  ?list<string>  $storeIds
     * @return array{cdnr: list<array<string, mixed>>, cdnur: list<array<string, mixed>>}
     */
    public function getCreditNotes(string $tenantId, Carbon $start, Carbon $end, string $homeState, ?array $storeIds = null): array
    {
        if ($storeIds === [] || ! Schema::hasTable('sale_credit_notes')) {
            return ['cdnr' => [], 'cdnur' => []];
        }

        $notes = DB::table('sale_credit_notes as cn')
            ->join('sales as s', 's.id', '=', 'cn.sale_id')
            ->leftJoin('customers as c', 'c.id', '=', 's.customer_id')
            ->leftJoin('orders as o', 'o.id', '=', 's.order_id')
            ->where('cn.tenant_id', $tenantId)
            ->whereBetween('cn.created_at', [$start, $end])
            ->when($storeIds !== null, fn ($q) => $q->whereIn('s.store_id', $storeIds))
            ->select([
                'cn.id',
                'cn.number',
                'cn.total_paise',
                'cn.created_at',
                's.number as invoice_number',
                's.created_at as invoice_date',
                's.total_paise as invoice_total_paise',
                's.igst_paise as invoice_igst_paise',
                'c.gstin as ctin',
                'o.address_snapshot as order_address_snapshot',
            ])
            ->get();

        if ($notes->isEmpty()) {
            return ['cdnr' => [], 'cdnur' => []];
        }

        $noteLinesByCn = DB::table('sale_credit_note_lines as cnl')
            ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
            ->whereIn('cnl.credit_note_id', $notes->pluck('id')->all())
            ->get([
                'cnl.credit_note_id',
                'cnl.qty as return_qty',
                'cnl.total_paise as return_total_paise',
                'sl.qty as sold_qty',
                'sl.gst_bps',
                'sl.taxable_paise',
                'sl.cgst_paise',
                'sl.sgst_paise',
                'sl.igst_paise',
                'sl.cess_paise',
            ])
            ->groupBy('credit_note_id');

        $cdnrGrouped = [];
        $cdnur = [];

        foreach ($notes as $note) {
            $lines = $noteLinesByCn->get($note->id, collect());
            $items = [];
            $num = 1;
            foreach ($lines as $nl) {
                $soldQty = max(0.0001, (float) $nl->sold_qty);
                $ratio = min(1.0, (float) $nl->return_qty / $soldQty);
                $items[] = [
                    'num' => $num++,
                    'itm_det' => [
                        'rt' => ($nl->gst_bps ?? 0) / 100,
                        'txval' => round(((int) ($nl->taxable_paise ?? 0) * $ratio) / 100, 2),
                        'iamt' => round(((int) ($nl->igst_paise ?? 0) * $ratio) / 100, 2),
                        'camt' => round(((int) ($nl->cgst_paise ?? 0) * $ratio) / 100, 2),
                        'samt' => round(((int) ($nl->sgst_paise ?? 0) * $ratio) / 100, 2),
                        'csamt' => round(((int) ($nl->cess_paise ?? 0) * $ratio) / 100, 2),
                    ],
                ];
            }

            $ctin = strtoupper(trim((string) ($note->ctin ?? '')));
            if ($ctin !== '') {
                if (! isset($cdnrGrouped[$ctin])) {
                    $cdnrGrouped[$ctin] = ['ctin' => $ctin, 'nt' => []];
                }
                $cdnrGrouped[$ctin]['nt'][] = [
                    'ntty' => 'C',
                    'nt_num' => $note->number,
                    'nt_dt' => Carbon::parse($note->created_at)->format('d-m-Y'),
                    'inum' => $note->invoice_number,
                    'idt' => Carbon::parse($note->invoice_date)->format('d-m-Y'),
                    'val' => round(((int) $note->total_paise) / 100, 2),
                    'pos' => IndianStates::fromGstin($ctin) ?: substr($ctin, 0, 2),
                    'rchrg' => 'N',
                    'inv_typ' => 'R',
                    'itms' => $items,
                ];
            } else {
                // GSTN Portal only accepts B2CL / EXPWP / EXPWOP in CDNUR; B2CS credit notes are netted in B2CS.
                $isB2cl = ((int) $note->invoice_total_paise) > 25000000 && ((int) $note->invoice_igst_paise) > 0;
                if ($isB2cl) {
                    $pos = $this->extractStateCode('', '', $note->order_address_snapshot ?? null) ?: $homeState;
                    $cdnur[] = [
                        'typ' => 'B2CL',
                        'ntty' => 'C',
                        'nt_num' => $note->number,
                        'nt_dt' => Carbon::parse($note->created_at)->format('d-m-Y'),
                        'inum' => $note->invoice_number,
                        'idt' => Carbon::parse($note->invoice_date)->format('d-m-Y'),
                        'val' => round(((int) $note->total_paise) / 100, 2),
                        'pos' => $pos,
                        'itms' => $items,
                    ];
                }
            }
        }

        return [
            'cdnr' => array_values($cdnrGrouped),
            'cdnur' => $cdnur,
        ];
    }

    /**
     * HSN Summary of outward supplies (Table 12 — includes mandatory `rt` GST rate).
     *
     * @param  ?list<string>  $storeIds
     */
    public function getHSNSummary(string $tenantId, Carbon $start, Carbon $end, ?array $storeIds = null): array
    {
        if ($storeIds === []) {
            return ['data' => []];
        }

        $records = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereBetween('sales.created_at', [$start, $end])
            ->whereNotIn('sales.status', self::EXCLUDED_SALE_STATUSES)
            ->when($storeIds !== null, fn ($q) => $q->whereIn('sales.store_id', $storeIds))
            ->selectRaw('
                COALESCE(sale_lines.hsn_snapshot, \'9999\') as hsn_sc,
                MAX(sale_lines.description_snapshot) as descr,
                SUM(sale_lines.qty) as total_qty,
                sale_lines.gst_bps,
                SUM(sale_lines.taxable_paise) as total_txval,
                SUM(sale_lines.cgst_paise) as total_camt,
                SUM(sale_lines.sgst_paise) as total_samt,
                SUM(sale_lines.igst_paise) as total_iamt,
                SUM(COALESCE(sale_lines.cess_paise, 0)) as total_csamt,
                SUM(sale_lines.line_total_paise) as total_val
            ')
            ->groupBy(['sale_lines.hsn_snapshot', 'sale_lines.gst_bps'])
            ->get();

        $data = [];
        $num = 1;
        foreach ($records as $r) {
            $data[] = [
                'num' => $num++,
                'hsn_sc' => (string) $r->hsn_sc,
                'desc' => $r->descr ?: 'General goods',
                'uqc' => 'NOS',
                'rt' => ($r->gst_bps ?? 0) / 100,
                'qty' => (float) $r->total_qty,
                'val' => round(($r->total_val ?? 0) / 100, 2),
                'txval' => round(($r->total_txval ?? 0) / 100, 2),
                'iamt' => round(($r->total_iamt ?? 0) / 100, 2),
                'camt' => round(($r->total_camt ?? 0) / 100, 2),
                'samt' => round(($r->total_samt ?? 0) / 100, 2),
                'csamt' => round(($r->total_csamt ?? 0) / 100, 2),
            ];
        }

        return ['data' => $data];
    }

    /**
     * Quick summary metrics for preview page.
     */
    public function getSummaryMetrics(
        string $tenantId,
        string $month,
        ?string $storeId = null,
        ?string $gstinFilter = null,
    ): array {
        $gstr = $this->generateGSTR1($tenantId, $month, $storeId, $gstinFilter);

        $b2bInvoicesCount = 0;
        $b2bTotalVal = 0.0;
        foreach ($gstr['b2b'] as $party) {
            foreach ($party['inv'] as $inv) {
                $b2bInvoicesCount++;
                $b2bTotalVal += $inv['val'];
            }
        }

        $b2cTotalVal = 0.0;
        $b2cTotalTax = 0.0;
        foreach ($gstr['b2cl'] as $inv) {
            $b2cTotalVal += $inv['val'];
            foreach ($inv['itms'] as $it) {
                $b2cTotalTax += ($it['iamt'] ?? 0) + ($it['csamt'] ?? 0);
            }
        }
        foreach ($gstr['b2cs'] as $item) {
            $b2cTotalVal += $item['txval'] + $item['camt'] + $item['samt'] + $item['iamt'] + ($item['csamt'] ?? 0);
            $b2cTotalTax += $item['camt'] + $item['samt'] + $item['iamt'] + ($item['csamt'] ?? 0);
        }

        $hsnCount = count($gstr['hsn']['data'] ?? []);

        return [
            'month' => $month,
            'gstin' => $gstr['gstin'],
            'b2b_count' => $b2bInvoicesCount,
            'b2b_total' => round($b2bTotalVal, 2),
            'b2c_total' => round($b2cTotalVal, 2),
            'b2c_tax' => round($b2cTotalTax, 2),
            'hsn_count' => $hsnCount,
            'total_turnover' => round($b2bTotalVal + $b2cTotalVal, 2),
            'details' => $gstr,
        ];
    }

    /**
     * Canonical per-GRN purchase tax & ITC calculator shared by GSTR-3B Table 4A, GST Audit Pack, and TallyPrime XML.
     * Sums real line-level PO/GRN tax (`purchase_order_lines.tax_bps` × `goods_receipt_lines`) PLUS pro-rata
     * `purchase_orders.order_tax_paise`. NEVER fabricates 18% ITC on exempt/0%-tax GRNs and NEVER double-counts
     * order tax across partial GRNs (`CRIT-18`).
     *
     * @param  ?list<string>  $storeIds
     * @return list<array{
     *     grn_id: string,
     *     purchase_order_id: string,
     *     grn_number: string,
     *     created_at: string,
     *     supplier_name: string,
     *     supplier_gstin: string,
     *     good_total_paise: int,
     *     taxable_paise: int,
     *     cgst_paise: int,
     *     sgst_paise: int,
     *     igst_paise: int,
     *     cess_paise: int,
     *     tax_paise: int,
     *     itc_eligible: bool
     * }>
     */
    public function computeGrnItcRows(
        string $tenantId,
        Carbon $start,
        Carbon $end,
        string $homeState,
        ?array $storeIds = null,
    ): array {
        if ($storeIds === [] || ! Schema::hasTable('goods_receipts') || ! Schema::hasTable('purchase_orders')) {
            return [];
        }

        $hasGrnNumber = Schema::hasColumn('goods_receipts', 'grn_number');
        $hasGoodTotal = Schema::hasColumn('goods_receipts', 'good_total_paise');
        $hasPoOrderTax = Schema::hasColumn('purchase_orders', 'order_tax_paise');
        $hasPoTotal = Schema::hasColumn('purchase_orders', 'total_paise');

        $grnSelect = [
            'gr.id',
            'gr.purchase_order_id',
            'gr.created_at',
            $hasGrnNumber
                ? DB::raw('COALESCE(gr.grn_number, po.number) as grn_number')
                : 'po.number as grn_number',
            $hasGoodTotal
                ? DB::raw('COALESCE(gr.good_total_paise, 0) as good_total_paise')
                : DB::raw('0 as good_total_paise'),
            $hasPoOrderTax
                ? DB::raw('COALESCE(po.order_tax_paise, 0) as order_tax_paise')
                : DB::raw('0 as order_tax_paise'),
            $hasPoTotal
                ? DB::raw('COALESCE(po.total_paise, 0) as po_total_paise')
                : DB::raw('0 as po_total_paise'),
            'sup.name as supplier_name',
            'sup.gstin as supplier_gstin',
        ];

        $grns = DB::table('goods_receipts as gr')
            ->join('purchase_orders as po', 'po.id', '=', 'gr.purchase_order_id')
            ->leftJoin('suppliers as sup', 'sup.id', '=', 'po.supplier_id')
            ->where('po.tenant_id', $tenantId)
            ->whereBetween('gr.created_at', [$start, $end])
            ->when($storeIds !== null, fn ($q) => $q->whereIn('po.store_id', $storeIds))
            ->orderBy('gr.created_at')
            ->get($grnSelect);

        if ($grns->isEmpty()) {
            return [];
        }

        $poIds = $grns->pluck('purchase_order_id')->filter()->unique()->values()->all();
        $grnIds = $grns->pluck('id')->filter()->unique()->values()->all();

        $poLinesByPo = collect();
        if ($poIds !== [] && Schema::hasTable('purchase_order_lines')) {
            $poLineCols = ['id', 'purchase_order_id', 'store_item_id', 'qty', 'cost_paise'];
            if (Schema::hasColumn('purchase_order_lines', 'tax_bps')) {
                $poLineCols[] = 'tax_bps';
            }
            if (Schema::hasColumn('purchase_order_lines', 'discount_paise')) {
                $poLineCols[] = 'discount_paise';
            }
            foreach (array_chunk($poIds, 1000) as $chunk) {
                foreach (DB::table('purchase_order_lines')->whereIn('purchase_order_id', $chunk)->get($poLineCols)->groupBy('purchase_order_id') as $pid => $grp) {
                    $poLinesByPo->put($pid, $grp);
                }
            }
        }

        $grnLinesByGrn = collect();
        if ($grnIds !== [] && Schema::hasTable('goods_receipt_lines')) {
            foreach (array_chunk($grnIds, 1000) as $chunk) {
                foreach (DB::table('goods_receipt_lines')->whereIn('goods_receipt_id', $chunk)->get(['id', 'goods_receipt_id', 'store_item_id', 'qty', 'cost_paise'])->groupBy('goods_receipt_id') as $gid => $grp) {
                    $grnLinesByGrn->put($gid, $grp);
                }
            }
        }

        $rows = [];
        foreach ($grns as $grn) {
            $poLines = $poLinesByPo->get($grn->purchase_order_id, collect());
            $poLinesByItem = $poLines->keyBy('store_item_id');
            $grnLines = $grnLinesByGrn->get($grn->id, collect());

            $poLinesTaxTotal = 0;
            $poLinesGrossWithTax = 0;
            foreach ($poLines as $pl) {
                $plBase = max(0, (int) round(((float) $pl->qty) * (int) $pl->cost_paise) - (int) ($pl->discount_paise ?? 0));
                $plTax = (int) round($plBase * (max(0, (int) ($pl->tax_bps ?? 0)) / 10000));
                $poLinesTaxTotal += $plTax;
                $poLinesGrossWithTax += ($plBase + $plTax);
            }

            $goodTotal = max(0, (int) $grn->good_total_paise);
            $poOrderTax = max(0, (int) $grn->order_tax_paise);
            $poTotal = max(0, (int) $grn->po_total_paise);

            if ($grnLines->isNotEmpty()) {
                $grnLineTax = 0;
                $grnLineGrossWithTax = 0;
                foreach ($grnLines as $gl) {
                    $poLine = $poLinesByItem->get($gl->store_item_id);
                    $grnQty = max(0.0, (float) $gl->qty);
                    $unitCost = (int) ($gl->cost_paise ?: ($poLine->cost_paise ?? 0));
                    $orderedQty = $poLine ? max(0.0001, (float) $poLine->qty) : max(0.0001, $grnQty);
                    $lineRatio = min(1.0, $grnQty / $orderedQty);
                    $proRataLineDisc = $poLine ? (int) round(((int) ($poLine->discount_paise ?? 0)) * $lineRatio) : 0;
                    $lineBase = max(0, (int) round($grnQty * $unitCost) - $proRataLineDisc);
                    $taxBps = $poLine ? max(0, (int) ($poLine->tax_bps ?? 0)) : 0;
                    $lineTax = (int) round($lineBase * ($taxBps / 10000));
                    $grnLineTax += $lineTax;
                    $grnLineGrossWithTax += ($lineBase + $lineTax);
                }

                $orderRatio = $poLinesGrossWithTax > 0
                    ? min(1.0, $grnLineGrossWithTax / $poLinesGrossWithTax)
                    : (($poTotal > 0 && $goodTotal > 0) ? min(1.0, $goodTotal / $poTotal) : 1.0);
                $proRataOrderTax = (int) round($poOrderTax * $orderRatio);
                $totalTax = $grnLineTax + $proRataOrderTax;
                $effectiveTotal = $goodTotal > 0 ? $goodTotal : ($grnLineGrossWithTax + $proRataOrderTax);
            } else {
                $orderRatio = ($poTotal > 0 && $goodTotal > 0) ? min(1.0, $goodTotal / $poTotal) : 1.0;
                $proRataLineTax = (int) round($poLinesTaxTotal * $orderRatio);
                $proRataOrderTax = (int) round($poOrderTax * $orderRatio);
                $totalTax = $proRataLineTax + $proRataOrderTax;
                $effectiveTotal = $goodTotal > 0 ? $goodTotal : ($poLinesGrossWithTax + $poOrderTax);
            }

            if ($totalTax < 0 || ($effectiveTotal > 0 && $totalTax >= $effectiveTotal)) {
                $totalTax = 0;
            }
            $taxable = max(0, $effectiveTotal - $totalTax);

            $supGstin = strtoupper(trim((string) ($grn->supplier_gstin ?? '')));
            $supState = IndianStates::fromGstin($supGstin);
            $isInterstate = $homeState !== '' && $supState !== '' && $homeState !== $supState;

            $cgst = 0;
            $sgst = 0;
            $igst = 0;
            if ($totalTax > 0) {
                if ($isInterstate) {
                    $igst = $totalTax;
                } else {
                    $cgst = intdiv($totalTax, 2);
                    $sgst = $totalTax - $cgst;
                }
            }

            $rows[] = [
                'grn_id' => (string) $grn->id,
                'purchase_order_id' => (string) $grn->purchase_order_id,
                'grn_number' => (string) ($grn->grn_number ?? ''),
                'created_at' => (string) $grn->created_at,
                'supplier_name' => (string) ($grn->supplier_name ?? 'Vendor'),
                'supplier_gstin' => $supGstin,
                'good_total_paise' => $effectiveTotal,
                'taxable_paise' => $taxable,
                'cgst_paise' => $cgst,
                'sgst_paise' => $sgst,
                'igst_paise' => $igst,
                'cess_paise' => 0,
                'tax_paise' => $totalTax,
                'itc_eligible' => $supGstin !== '' && $totalTax > 0,
            ];
        }

        return $rows;
    }

    /**
     * Generate GSTR-3B Monthly Summary Return:
     *  - Table 3.1 (a–e) Outward Supplies & Tax Liability (net of credit notes)
     *  - Table 4A Eligible Input Tax Credit (ITC) from line-level PO/GRN tax + pro-rata order tax
     *  - Table 6.1 Net Tax Payable (Output - Eligible ITC) & ITC carry-forward
     *
     * @return array<string, mixed>
     */
    public function generateGSTR3B(
        string $tenantId,
        string $month,
        ?string $storeId = null,
        ?string $gstinFilter = null,
    ): array {
        return Tenant::acting($tenantId, function () use ($tenantId, $month, $storeId, $gstinFilter): array {
            $date = Carbon::parse($month.'-01');
            $start = (clone $date)->startOfMonth();
            $end = (clone $date)->endOfMonth();

            $scope = $this->resolveScope($tenantId, $storeId, $gstinFilter);
            $gstin = $scope['gstin'];
            $homeState = $scope['state_code'];
            $storeIds = $scope['store_ids'];

            if ($storeIds === []) {
                return $this->emptyGstr3bResponse($gstin, $month, $date->format('mY'));
            }

            // Table 3.1(a): Outward taxable supplies (gst_bps > 0)
            $taxableOut = DB::table('sale_lines')
                ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                ->where('sales.tenant_id', $tenantId)
                ->whereBetween('sales.created_at', [$start, $end])
                ->whereNotIn('sales.status', self::EXCLUDED_SALE_STATUSES)
                ->when($storeIds !== null, fn ($q) => $q->whereIn('sales.store_id', $storeIds))
                ->where('sale_lines.gst_bps', '>', 0)
                ->selectRaw('
                    COALESCE(SUM(sale_lines.taxable_paise), 0) as taxable_paise,
                    COALESCE(SUM(sale_lines.igst_paise), 0) as igst_paise,
                    COALESCE(SUM(sale_lines.cgst_paise), 0) as cgst_paise,
                    COALESCE(SUM(sale_lines.sgst_paise), 0) as sgst_paise,
                    COALESCE(SUM(COALESCE(sale_lines.cess_paise, 0)), 0) as cess_paise
                ')
                ->first();

            // Table 3.1(c): Nil-rated / exempted outward supplies (gst_bps = 0)
            $exemptOut = DB::table('sale_lines')
                ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                ->where('sales.tenant_id', $tenantId)
                ->whereBetween('sales.created_at', [$start, $end])
                ->whereNotIn('sales.status', self::EXCLUDED_SALE_STATUSES)
                ->when($storeIds !== null, fn ($q) => $q->whereIn('sales.store_id', $storeIds))
                ->where(function ($q): void {
                    $q->where('sale_lines.gst_bps', '=', 0)->orWhereNull('sale_lines.gst_bps');
                })
                ->selectRaw('COALESCE(SUM(sale_lines.taxable_paise), 0) as taxable_paise')
                ->first();

            // Subtract credit notes issued in the same filing period (separating taxable vs exempt!)
            $cnTaxable = 0;
            $cnExemptTaxable = 0;
            $cnIgst = 0;
            $cnCgst = 0;
            $cnSgst = 0;
            $cnCess = 0;
            if (Schema::hasTable('sale_credit_notes')) {
                $notes = DB::table('sale_credit_notes as cn')
                    ->join('sales as s', 's.id', '=', 'cn.sale_id')
                    ->where('cn.tenant_id', $tenantId)
                    ->whereBetween('cn.created_at', [$start, $end])
                    ->when($storeIds !== null, fn ($q) => $q->whereIn('s.store_id', $storeIds))
                    ->get([
                        'cn.id',
                        'cn.total_paise',
                        's.total_paise as sale_total_paise',
                        's.igst_paise as sale_igst_paise',
                        's.cgst_paise as sale_cgst_paise',
                        's.sgst_paise as sale_sgst_paise',
                        's.cess_paise as sale_cess_paise',
                    ]);

                if ($notes->isNotEmpty()) {
                    $cnLines = Schema::hasTable('sale_credit_note_lines')
                        ? DB::table('sale_credit_note_lines as cnl')
                            ->join('sale_lines as sl', 'sl.id', '=', 'cnl.sale_line_id')
                            ->whereIn('cnl.credit_note_id', $notes->pluck('id')->all())
                            ->get([
                                'cnl.credit_note_id',
                                'cnl.qty as return_qty',
                                'sl.qty as sold_qty',
                                'sl.gst_bps',
                                'sl.taxable_paise',
                                'sl.igst_paise',
                                'sl.cgst_paise',
                                'sl.sgst_paise',
                                'sl.cess_paise',
                            ])
                            ->groupBy('credit_note_id')
                        : collect();

                    foreach ($notes as $cn) {
                        $lines = $cnLines->get($cn->id, collect());
                        if ($lines->isNotEmpty()) {
                            foreach ($lines as $nl) {
                                $ratio = min(1.0, (float) $nl->return_qty / max(0.0001, (float) $nl->sold_qty));
                                $lineTaxable = (int) round(((int) ($nl->taxable_paise ?? 0)) * $ratio);
                                if (((int) ($nl->gst_bps ?? 0)) > 0) {
                                    $cnTaxable += $lineTaxable;
                                    $cnIgst += (int) round(((int) ($nl->igst_paise ?? 0)) * $ratio);
                                    $cnCgst += (int) round(((int) ($nl->cgst_paise ?? 0)) * $ratio);
                                    $cnSgst += (int) round(((int) ($nl->sgst_paise ?? 0)) * $ratio);
                                    $cnCess += (int) round(((int) ($nl->cess_paise ?? 0)) * $ratio);
                                } else {
                                    $cnExemptTaxable += $lineTaxable;
                                }
                            }
                        } else {
                            $cnTot = (int) ($cn->total_paise ?? 0);
                            $saleTot = max(1, (int) ($cn->sale_total_paise ?? $cnTot));
                            $ratio = min(1.0, $cnTot / $saleTot);
                            $ig = (int) round(((int) ($cn->sale_igst_paise ?? 0)) * $ratio);
                            $cg = (int) round(((int) ($cn->sale_cgst_paise ?? 0)) * $ratio);
                            $sg = (int) round(((int) ($cn->sale_sgst_paise ?? 0)) * $ratio);
                            $cs = (int) round(((int) ($cn->sale_cess_paise ?? 0)) * $ratio);
                            if (($ig + $cg + $sg + $cs) > 0) {
                                $cnIgst += $ig;
                                $cnCgst += $cg;
                                $cnSgst += $sg;
                                $cnCess += $cs;
                                $cnTaxable += max(0, $cnTot - $ig - $cg - $sg - $cs);
                            } else {
                                $cnExemptTaxable += $cnTot;
                            }
                        }
                    }
                }
            }

            $out31aTaxable = max(0, (int) ($taxableOut->taxable_paise ?? 0) - $cnTaxable);
            $out31aIgst = max(0, (int) ($taxableOut->igst_paise ?? 0) - $cnIgst);
            $out31aCgst = max(0, (int) ($taxableOut->cgst_paise ?? 0) - $cnCgst);
            $out31aSgst = max(0, (int) ($taxableOut->sgst_paise ?? 0) - $cnSgst);
            $out31aCess = max(0, (int) ($taxableOut->cess_paise ?? 0) - $cnCess);
            $out31cExempt = max(0, (int) ($exemptOut->taxable_paise ?? 0) - $cnExemptTaxable);

            // Table 4A: Eligible ITC from inward purchases (line-level PO/GRN tax + pro-rata order tax, registered vendors only!)
            $itcRows = $this->computeGrnItcRows($tenantId, $start, $end, $homeState, $storeIds);
            $itcIgst = 0;
            $itcCgst = 0;
            $itcSgst = 0;
            $itcCess = 0;
            $itcTaxable = 0;
            $grnCount = count($itcRows);

            foreach ($itcRows as $row) {
                if (! $row['itc_eligible']) {
                    continue;
                }
                $itcTaxable += $row['taxable_paise'];
                $itcIgst += $row['igst_paise'];
                $itcCgst += $row['cgst_paise'];
                $itcSgst += $row['sgst_paise'];
                $itcCess += $row['cess_paise'];
            }

            // Subtract purchase returns (debit notes) tax in the same period if present.
            if (Schema::hasTable('purchase_returns') && Schema::hasColumn('purchase_returns', 'tax_paise')) {
                $prQuery = DB::table('purchase_returns as pr')
                    ->leftJoin('suppliers as sup', 'sup.id', '=', 'pr.supplier_id')
                    ->where('pr.tenant_id', $tenantId)
                    ->whereBetween('pr.created_at', [$start, $end])
                    ->where('pr.tax_paise', '>', 0);
                if ($storeIds !== null && Schema::hasColumn('purchase_returns', 'store_id')) {
                    $prQuery->whereIn('pr.store_id', $storeIds);
                }
                foreach ($prQuery->get(['pr.tax_paise', 'sup.gstin as supplier_gstin']) as $pr) {
                    $prTax = (int) ($pr->tax_paise ?? 0);
                    $supGstin = strtoupper(trim((string) ($pr->supplier_gstin ?? '')));
                    if ($supGstin === '' || $prTax <= 0) {
                        continue;
                    }
                    $supState = IndianStates::fromGstin($supGstin);
                    if ($homeState !== '' && $supState !== '' && $homeState !== $supState) {
                        $itcIgst = max(0, $itcIgst - $prTax);
                    } else {
                        $half = intdiv($prTax, 2);
                        $itcCgst = max(0, $itcCgst - $half);
                        $itcSgst = max(0, $itcSgst - ($prTax - $half));
                    }
                }
            }

            $totalOutputTax = $out31aIgst + $out31aCgst + $out31aSgst + $out31aCess;
            $totalEligibleItc = $itcIgst + $itcCgst + $itcSgst + $itcCess;

            $netIgst = max(0, $out31aIgst - $itcIgst);
            $netCgst = max(0, $out31aCgst - $itcCgst);
            $netSgst = max(0, $out31aSgst - $itcSgst);
            $netCess = max(0, $out31aCess - $itcCess);
            $netTotalPayable = $netIgst + $netCgst + $netSgst + $netCess;
            $itcCarryForward = max(0, $totalEligibleItc - $totalOutputTax);

            return [
                'gstin' => $gstin,
                'month' => $month,
                'ret_period' => $date->format('mY'),
                'outward_supplies' => [
                    '3_1_a' => [
                        'label' => 'Outward taxable supplies (other than zero rated, nil rated and exempted)',
                        'taxable_paise' => $out31aTaxable,
                        'igst_paise' => $out31aIgst,
                        'cgst_paise' => $out31aCgst,
                        'sgst_paise' => $out31aSgst,
                        'cess_paise' => $out31aCess,
                    ],
                    '3_1_b' => [
                        'label' => 'Outward taxable supplies (zero rated)',
                        'taxable_paise' => 0,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                    '3_1_c' => [
                        'label' => 'Other outward supplies (Nil rated, exempted)',
                        'taxable_paise' => $out31cExempt,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                    '3_1_d' => [
                        'label' => 'Inward supplies (liable to reverse charge)',
                        'taxable_paise' => 0,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                    '3_1_e' => [
                        'label' => 'Non-GST outward supplies',
                        'taxable_paise' => 0,
                        'igst_paise' => 0,
                        'cgst_paise' => 0,
                        'sgst_paise' => 0,
                        'cess_paise' => 0,
                    ],
                ],
                'eligible_itc' => [
                    '4_a' => [
                        'label' => 'All other ITC (Inward supplies from registered vendors)',
                        'grn_count' => $grnCount,
                        'taxable_paise' => $itcTaxable,
                        'igst_paise' => $itcIgst,
                        'cgst_paise' => $itcCgst,
                        'sgst_paise' => $itcSgst,
                        'cess_paise' => $itcCess,
                        'total_paise' => $totalEligibleItc,
                    ],
                ],
                'net_tax_payable' => [
                    'output_tax_paise' => $totalOutputTax,
                    'eligible_itc_paise' => $totalEligibleItc,
                    'igst_paise' => $netIgst,
                    'cgst_paise' => $netCgst,
                    'sgst_paise' => $netSgst,
                    'cess_paise' => $netCess,
                    'total_payable_paise' => $netTotalPayable,
                    'itc_carry_forward_paise' => $itcCarryForward,
                ],
            ];
        });
    }

    /**
     * @return array<string, mixed>
     */
    private function decodeSettings(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : [];
        }

        return [];
    }

    /**
     * @return array<string, mixed>
     */
    private function emptyGstr3bResponse(string $gstin, string $month, string $retPeriod): array
    {
        return [
            'gstin' => $gstin,
            'month' => $month,
            'ret_period' => $retPeriod,
            'outward_supplies' => [
                '3_1_a' => ['label' => 'Outward taxable supplies (other than zero rated, nil rated and exempted)', 'taxable_paise' => 0, 'igst_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'cess_paise' => 0],
                '3_1_b' => ['label' => 'Outward taxable supplies (zero rated)', 'taxable_paise' => 0, 'igst_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'cess_paise' => 0],
                '3_1_c' => ['label' => 'Other outward supplies (Nil rated, exempted)', 'taxable_paise' => 0, 'igst_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'cess_paise' => 0],
                '3_1_d' => ['label' => 'Inward supplies (liable to reverse charge)', 'taxable_paise' => 0, 'igst_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'cess_paise' => 0],
                '3_1_e' => ['label' => 'Non-GST outward supplies', 'taxable_paise' => 0, 'igst_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'cess_paise' => 0],
            ],
            'eligible_itc' => [
                '4_a' => ['label' => 'All other ITC (Inward supplies from registered vendors)', 'grn_count' => 0, 'taxable_paise' => 0, 'igst_paise' => 0, 'cgst_paise' => 0, 'sgst_paise' => 0, 'cess_paise' => 0, 'total_paise' => 0],
            ],
            'net_tax_payable' => [
                'output_tax_paise' => 0,
                'eligible_itc_paise' => 0,
                'igst_paise' => 0,
                'cgst_paise' => 0,
                'sgst_paise' => 0,
                'cess_paise' => 0,
                'total_payable_paise' => 0,
                'itc_carry_forward_paise' => 0,
            ],
        ];
    }
}
