<?php

namespace App\Modules\Reporting\Http\Controllers;

use App\Modules\Documents\Services\DocumentPdfService;
use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Loyalty\Services\LoyaltyProgramService;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Tenancy\Support\FranchiseAccess;
use App\Support\ActiveItemPrice;
use App\Support\ApiResponse;
use App\Support\SpreadsheetSanitizer;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;
use Illuminate\Support\Carbon;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Symfony\Component\HttpFoundation\BinaryFileResponse;
use Symfony\Component\HttpFoundation\StreamedResponse;

class SalesReportController
{
    /**
     * @return Collection<int, string>|null
     */
    private function resolveStoreFilter(Request $request, string $tenantId): ?Collection
    {
        $pinnedFranchiseStoreId = FranchiseAccess::pinnedStoreId(
            $tenantId,
            $request->user()?->id ? (string) $request->user()->id : null,
        );
        if ($pinnedFranchiseStoreId) {
            return collect([$pinnedFranchiseStoreId]);
        }

        $assignedStoreIds = app(PermissionResolver::class)
            ->assignedStoreIdsForRequest($request, $tenantId);

        $warehouse = trim((string) ($request->query('warehouse') ?: $request->query('store_id') ?: $request->query('branch_id')));
        if ($warehouse === 'ALL') {
            return $assignedStoreIds !== null ? collect($assignedStoreIds) : null;
        }
        if ($warehouse !== '') {
            $ids = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->when($assignedStoreIds !== null, fn ($q) => $q->whereIn('id', $assignedStoreIds))
                ->where(function ($q) use ($warehouse) {
                    $q->where('id', $warehouse)->orWhere('name', $warehouse)->orWhere('code', $warehouse);
                })
                ->pluck('id');

            if ($ids->isNotEmpty()) {
                return $ids->map(fn ($id) => (string) $id)->values();
            }

            return $assignedStoreIds !== null ? collect($assignedStoreIds) : null;
        }

        $activeStoreId = $request->hasSession()
            ? (string) ($request->session()->get('active_store_id') ?: $request->session()->get('store_id'))
            : '';
        if ($activeStoreId !== '' && ($assignedStoreIds === null || in_array($activeStoreId, $assignedStoreIds, true))
            && DB::table('stores')->where('id', $activeStoreId)->where('tenant_id', $tenantId)->exists()) {
            return collect([$activeStoreId]);
        }

        return $assignedStoreIds !== null ? collect($assignedStoreIds) : null;
    }

    public function sales(Request $request): JsonResponse|Response|StreamedResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');

        $query = DB::table('sales')->where('tenant_id', $tenantId)->where('status', '!=', 'voided');
        $ordersQuery = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['rejected', 'cancelled'])
            ->whereNull('sale_id');

        $storeIds = $this->resolveStoreFilter($request, $tenantId);
        if ($storeIds && $storeIds->isNotEmpty()) {
            $query->whereIn('store_id', $storeIds);
            $ordersQuery->whereIn('store_id', $storeIds);
        }

        if ($from) {
            $query->where('created_at', '>=', $from);
            $ordersQuery->where('created_at', '>=', $from);
        }
        if ($to) {
            $query->where('created_at', '<=', $to);
            $ordersQuery->where('created_at', '<=', $to);
        }

        if ($request->query('format') === 'gstr') {
            $gstrQuery = DB::table('sale_lines')
                ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                ->where('sales.tenant_id', $tenantId)
                ->where('sales.status', '!=', 'voided')
                ->when($from, fn ($inner) => $inner->where('sales.created_at', '>=', $from))
                ->when($to, fn ($inner) => $inner->where('sales.created_at', '<=', $to))
                ->orderBy('sales.created_at')
                ->select(['sales.number', 'sales.created_at', 'sale_lines.hsn_snapshot', 'sale_lines.taxable_paise', 'sale_lines.cgst_paise', 'sale_lines.sgst_paise', 'sale_lines.igst_paise']);

            return $this->streamExportResponse($request, 'selfx-gstr.csv', 'text/csv; charset=UTF-8', function ($stream) use ($gstrQuery): void {
                fputcsv($stream, ['invoice_number', 'invoice_date', 'hsn', 'taxable_paise', 'cgst_paise', 'sgst_paise', 'igst_paise']);
                foreach ($gstrQuery->cursor() as $line) {
                    fputcsv($stream, [
                        SpreadsheetSanitizer::cell($line->number),
                        substr((string) $line->created_at, 0, 10),
                        SpreadsheetSanitizer::cell($line->hsn_snapshot),
                        (int) $line->taxable_paise,
                        (int) $line->cgst_paise,
                        (int) $line->sgst_paise,
                        (int) $line->igst_paise,
                    ]);
                }
            });
        }

        if ($request->query('format') === 'csv') {
            $salesCursorQuery = (clone $query)->orderBy('created_at')->select(['number', 'total_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'created_at']);
            $ordersCursorQuery = (clone $ordersQuery)->orderBy('created_at')->select(['number', 'total_paise', 'created_at']);

            return $this->streamExportResponse($request, 'selfx-sales.csv', 'text/csv; charset=UTF-8', function ($stream) use ($salesCursorQuery, $ordersCursorQuery): void {
                fputcsv($stream, ['number', 'total_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'created_at']);
                foreach ($salesCursorQuery->cursor() as $line) {
                    fputcsv($stream, [
                        SpreadsheetSanitizer::cell($line->number),
                        (int) $line->total_paise,
                        (int) $line->cgst_paise,
                        (int) $line->sgst_paise,
                        (int) $line->igst_paise,
                        SpreadsheetSanitizer::cell($line->created_at),
                    ]);
                }
                foreach ($ordersCursorQuery->cursor() as $oline) {
                    fputcsv($stream, [
                        SpreadsheetSanitizer::cell($oline->number),
                        (int) $oline->total_paise,
                        0,
                        0,
                        0,
                        SpreadsheetSanitizer::cell($oline->created_at),
                    ]);
                }
            });
        }

        if ($request->query('format') === 'pdf') {
            $rowsHtml = '';
            $totalPaise = 0;
            foreach ((clone $query)->orderBy('created_at')->limit(5000)->cursor() as $line) {
                $amt = (int) $line->total_paise;
                $totalPaise += $amt;
                $num = htmlspecialchars((string) $line->number, ENT_QUOTES, 'UTF-8');
                $rowsHtml .= '<tr><td>'.$num.'</td><td>POS Sale</td><td class="r">Rs. '.number_format($amt / 100, 2).'</td></tr>';
            }
            foreach ((clone $ordersQuery)->orderBy('created_at')->limit(5000)->cursor() as $oline) {
                $amt = (int) $oline->total_paise;
                $totalPaise += $amt;
                $num = htmlspecialchars((string) $oline->number, ENT_QUOTES, 'UTF-8');
                $rowsHtml .= '<tr><td>'.$num.'</td><td>Online Order</td><td class="r">Rs. '.number_format($amt / 100, 2).'</td></tr>';
            }
            $grand = 'Rs. '.number_format($totalPaise / 100, 2);
            $html = "<!doctype html><html><head><meta charset=\"UTF-8\"><title>Sales &amp; Orders Report</title><style>@page{margin:22px 26px;}body{font-family:'DejaVu Sans',sans-serif;font-size:10.5px;color:#0f172a;}table{width:100%;border-collapse:collapse;}thead{display:table-header-group;}tr{page-break-inside:avoid;}th{background:#f1f5f9;border-top:1px solid #cbd5e1;border-bottom:1px solid #cbd5e1;padding:6px;text-align:left;font-size:9px;text-transform:uppercase;}td{border-bottom:1px solid #e2e8f0;padding:6px;}.r{text-align:right;}.grand{font-weight:700;border-top:2px solid #0f172a;background:#f8fafc;}</style></head><body><h2 style=\"margin:0 0 10px 0;font-size:15px;\">Sales &amp; Orders Report</h2><table><thead><tr><th>Document #</th><th>Channel</th><th class=\"r\">Total</th></tr></thead><tbody>{$rowsHtml}<tr class=\"grand\"><td colspan=\"2\">Grand Total</td><td class=\"r\">{$grand}</td></tr></tbody></table></body></html>";

            return response(app(DocumentPdfService::class)->renderHtml($html), 200, [
                'Content-Type' => 'application/pdf',
                'Content-Disposition' => 'inline; filename="selfx-sales-report.pdf"',
            ]);
        }

        if ($request->query('format') === 'xlsx') {
            $salesCursorQuery = (clone $query)->orderBy('created_at')->select(['number', 'total_paise', 'cgst_paise', 'sgst_paise']);
            $ordersCursorQuery = (clone $ordersQuery)->orderBy('created_at')->select(['number', 'total_paise']);

            return $this->streamExportResponse($request, 'selfx-sales.xls', 'application/vnd.ms-excel', function ($stream) use ($salesCursorQuery, $ordersCursorQuery): void {
                fwrite($stream, '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>'
                    .'<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">'
                    .'<Worksheet ss:Name="Sales"><Table>'
                    .'<Row><Cell><Data ss:Type="String">Invoice / Order</Data></Cell><Cell><Data ss:Type="String">Total</Data></Cell><Cell><Data ss:Type="String">CGST</Data></Cell><Cell><Data ss:Type="String">SGST</Data></Cell></Row>');

                foreach ($salesCursorQuery->cursor() as $line) {
                    fwrite($stream, '<Row><Cell><Data ss:Type="String">'.htmlspecialchars((string) $line->number, ENT_XML1).'</Data></Cell>'
                        .'<Cell><Data ss:Type="Number">'.((int) $line->total_paise).'</Data></Cell>'
                        .'<Cell><Data ss:Type="Number">'.((int) $line->cgst_paise).'</Data></Cell>'
                        .'<Cell><Data ss:Type="Number">'.((int) $line->sgst_paise).'</Data></Cell></Row>');
                }
                foreach ($ordersCursorQuery->cursor() as $oline) {
                    fwrite($stream, '<Row><Cell><Data ss:Type="String">'.htmlspecialchars((string) $oline->number.' (Online)', ENT_XML1).'</Data></Cell>'
                        .'<Cell><Data ss:Type="Number">'.((int) $oline->total_paise).'</Data></Cell>'
                        .'<Cell><Data ss:Type="Number">0</Data></Cell>'
                        .'<Cell><Data ss:Type="Number">0</Data></Cell></Row>');
                }

                fwrite($stream, '</Table></Worksheet></Workbook>');
            });
        }

        if (in_array($request->query('format'), ['tally', 'tally_xml'], true)) {
            $tallyQuery = (clone $query)
                ->orderBy('created_at')
                ->orderBy('id')
                ->select(['id', 'number', 'total_paise', 'subtotal_paise', 'discount_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'round_off_paise', 'created_at']);

            return $this->streamExportResponse($request, 'selfx-tally-vouchers.xml', 'application/xml; charset=UTF-8', function ($stream) use ($tallyQuery): void {
                fwrite($stream, '<?xml version="1.0" encoding="UTF-8"?>'
                    .'<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>'
                    .'<BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC>'
                    .'<REQUESTDATA>');

                $flushChunk = function (array $batch) use ($stream): void {
                    if ($batch === []) {
                        return;
                    }
                    $batchIds = array_map(static fn (object $row): string => (string) $row->id, $batch);
                    $paymentsBySale = DB::table('sale_payments')
                        ->whereIn('sale_id', $batchIds)
                        ->get(['sale_id', 'method', 'amount_paise', 'change_paise'])
                        ->groupBy('sale_id');

                    foreach ($batch as $line) {
                        $tallyDate = str_replace('-', '', substr((string) $line->created_at, 0, 10));
                        $vchNum = htmlspecialchars((string) $line->number, ENT_XML1);
                        $entriesXml = '';
                        $addEntry = function (string $ledger, float $amount, bool $isDeemedPositive) use (&$entriesXml): void {
                            $signed = $isDeemedPositive ? -abs($amount) : abs($amount);
                            $name = htmlspecialchars($ledger, ENT_XML1);
                            $deemed = $isDeemedPositive ? 'Yes' : 'No';
                            $entriesXml .= "<ALLLEDGERENTRIES.LIST><LEDGERNAME>{$name}</LEDGERNAME><ISDEEMEDPOSITIVE>{$deemed}</ISDEEMEDPOSITIVE><AMOUNT>".number_format($signed, 2, '.', '').'</AMOUNT></ALLLEDGERENTRIES.LIST>';
                        };

                        // FLOW-32: Credit gross pre-discount sales when debiting Discount Allowed so Debit == Credit on every voucher,
                        // and include Output Cess when cess_paise > 0.
                        $cess = (int) ($line->cess_paise ?? 0);
                        $taxTotal = (int) $line->cgst_paise + (int) $line->sgst_paise + (int) $line->igst_paise + $cess;
                        $round = (int) $line->round_off_paise;
                        $discount = (int) $line->discount_paise;
                        $grossSalesPaise = max(0, ((int) $line->total_paise - $taxTotal - $round) + $discount);

                        $addEntry('Sales', $grossSalesPaise / 100, false);
                        if ((int) $line->cgst_paise > 0) {
                            $addEntry('Output CGST', ((int) $line->cgst_paise) / 100, false);
                        }
                        if ((int) $line->sgst_paise > 0) {
                            $addEntry('Output SGST', ((int) $line->sgst_paise) / 100, false);
                        }
                        if ((int) $line->igst_paise > 0) {
                            $addEntry('Output IGST', ((int) $line->igst_paise) / 100, false);
                        }
                        if ($cess > 0) {
                            $addEntry('Output Cess', $cess / 100, false);
                        }
                        if ($discount > 0) {
                            $addEntry('Discount Allowed', $discount / 100, true);
                        }
                        if ($round !== 0) {
                            $addEntry('Round Off', abs($round) / 100, $round < 0);
                        }

                        $tenders = $paymentsBySale->get($line->id, collect());
                        if ($tenders->isEmpty()) {
                            $addEntry('Cash', ((int) $line->total_paise) / 100, true);
                        } else {
                            foreach ($tenders as $tender) {
                                $net = (int) $tender->amount_paise - (int) $tender->change_paise;
                                if ($net <= 0) {
                                    continue;
                                }
                                $ledger = match ($tender->method) {
                                    'upi' => 'UPI Bank',
                                    'card' => 'Card Bank',
                                    'khata' => 'Sundry Debtors (Khata)',
                                    default => 'Cash',
                                };
                                $addEntry($ledger, $net / 100, true);
                            }
                        }

                        fwrite($stream, "<TALLYMESSAGE xmlns:UDF=\"TallyUDF\"><VOUCHER VCHTYPE=\"Sales\" ACTION=\"Create\"><DATE>{$tallyDate}</DATE><VOUCHERTYPENAME>Sales</VOUCHERTYPENAME><VOUCHERNUMBER>{$vchNum}</VOUCHERNUMBER><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>{$entriesXml}</VOUCHER></TALLYMESSAGE>");
                    }
                };

                $batch = [];
                foreach ($tallyQuery->cursor() as $row) {
                    $batch[] = $row;
                    if (count($batch) >= 500) {
                        $flushChunk($batch);
                        $batch = [];
                    }
                }
                $flushChunk($batch);

                fwrite($stream, '</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>');
            });
        }

        if ($request->query('format') === 'tally_csv') {
            $tallyQuery = (clone $query)
                ->orderBy('created_at')
                ->orderBy('id')
                ->select(['id', 'number', 'total_paise', 'subtotal_paise', 'discount_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'cess_paise', 'round_off_paise', 'created_at']);

            return $this->streamExportResponse($request, 'selfx-tally-vouchers.csv', 'text/csv; charset=UTF-8', function ($stream) use ($tallyQuery): void {
                fputcsv($stream, ['Date', 'Voucher Type', 'Voucher Number', 'Ledger', 'Debit', 'Credit']);

                $flushChunk = function (array $batch) use ($stream): void {
                    if ($batch === []) {
                        return;
                    }
                    $batchIds = array_map(static fn (object $row): string => (string) $row->id, $batch);
                    $paymentsBySale = DB::table('sale_payments')
                        ->whereIn('sale_id', $batchIds)
                        ->get(['sale_id', 'method', 'amount_paise', 'change_paise'])
                        ->groupBy('sale_id');

                    foreach ($batch as $line) {
                        $date = substr((string) $line->created_at, 0, 10);
                        $cess = (int) ($line->cess_paise ?? 0);
                        $taxTotal = (int) $line->cgst_paise + (int) $line->sgst_paise + (int) $line->igst_paise + $cess;
                        $round = (int) $line->round_off_paise;
                        $discount = (int) $line->discount_paise;
                        $grossSalesPaise = max(0, ((int) $line->total_paise - $taxTotal - $round) + $discount);

                        $rows = [
                            ['Sales', '0.00', $this->rupees($grossSalesPaise)],
                        ];
                        if ((int) $line->cgst_paise > 0) {
                            $rows[] = ['Output CGST', '0.00', $this->rupees((int) $line->cgst_paise)];
                        }
                        if ((int) $line->sgst_paise > 0) {
                            $rows[] = ['Output SGST', '0.00', $this->rupees((int) $line->sgst_paise)];
                        }
                        if ((int) $line->igst_paise > 0) {
                            $rows[] = ['Output IGST', '0.00', $this->rupees((int) $line->igst_paise)];
                        }
                        if ($cess > 0) {
                            $rows[] = ['Output Cess', '0.00', $this->rupees($cess)];
                        }
                        if ($discount > 0) {
                            $rows[] = ['Discount', $this->rupees($discount), '0.00'];
                        }
                        if ($round > 0) {
                            $rows[] = ['Round Off', '0.00', $this->rupees($round)];
                        } elseif ($round < 0) {
                            $rows[] = ['Round Off', $this->rupees(abs($round)), '0.00'];
                        }
                        $tenders = $paymentsBySale->get($line->id, collect());
                        if ($tenders->isEmpty()) {
                            $rows[] = ['Cash', $this->rupees((int) $line->total_paise), '0.00'];
                        } else {
                            foreach ($tenders as $tender) {
                                $net = (int) $tender->amount_paise - (int) $tender->change_paise;
                                if ($net <= 0) {
                                    continue;
                                }
                                $ledger = match ($tender->method) {
                                    'upi' => 'UPI',
                                    'card' => 'Card',
                                    'khata' => 'Khata',
                                    default => 'Cash',
                                };
                                $rows[] = [$ledger, $this->rupees($net), '0.00'];
                            }
                        }
                        foreach ($rows as [$ledger, $debit, $credit]) {
                            fputcsv($stream, [
                                $date,
                                'Sales',
                                SpreadsheetSanitizer::cell($line->number),
                                SpreadsheetSanitizer::cell($ledger),
                                $debit,
                                $credit,
                            ]);
                        }
                    }
                };

                $batch = [];
                foreach ($tallyQuery->cursor() as $row) {
                    $batch[] = $row;
                    if (count($batch) >= 500) {
                        $flushChunk($batch);
                        $batch = [];
                    }
                }
                $flushChunk($batch);
            });
        }

        // DB-36: Aggregate sales & orders totals in SQL instead of loading every row into PHP memory.
        $salesAgg = (clone $query)->selectRaw('COUNT(*) as bills, COALESCE(SUM(total_paise), 0) as total_paise, COALESCE(SUM(cgst_paise), 0) as cgst_paise, COALESCE(SUM(sgst_paise), 0) as sgst_paise, COALESCE(SUM(igst_paise), 0) as igst_paise')->first();
        $ordersAgg = (clone $ordersQuery)->selectRaw('COUNT(*) as bills, COALESCE(SUM(total_paise), 0) as total_paise')->first();

        $totalBills = (int) ($salesAgg->bills ?? 0) + (int) ($ordersAgg->bills ?? 0);
        $totalPaise = (int) ($salesAgg->total_paise ?? 0) + (int) ($ordersAgg->total_paise ?? 0);

        return ApiResponse::ok([
            'bills' => $totalBills,
            'total_paise' => $totalPaise,
            'cgst_paise' => (int) ($salesAgg->cgst_paise ?? 0),
            'sgst_paise' => (int) ($salesAgg->sgst_paise ?? 0),
            'igst_paise' => (int) ($salesAgg->igst_paise ?? 0),
        ]);
    }

    public function dashboard(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $tz = OrderNumberGenerator::sanitizeTimezone(
            (string) (DB::table('tenants')->where('id', $tenantId)->value('timezone') ?? '')
        ) ?? 'Asia/Kolkata';
        $appTz = (string) config('app.timezone', 'UTC');

        $rawFrom = trim((string) $request->query('from', ''));
        $rawTo = trim((string) $request->query('to', ''));
        $rawPreset = strtolower(trim((string) $request->query('preset', '')));

        if ($rawFrom !== '' || $rawTo !== '' || $rawPreset !== '') {
            $request->validate([
                'from' => ['nullable', 'date'],
                'to' => ['nullable', 'date'],
                'preset' => ['nullable', 'string', Rule::in(['today', 'yesterday', '7d', '30d', 'month'])],
            ]);
        }

        $todayLocal = now($tz)->startOfDay();
        $hasExplicitRange = $rawFrom !== '' || $rawTo !== '' || in_array($rawPreset, ['today', 'yesterday', '7d', '30d', 'month'], true);

        if ($rawFrom !== '' || $rawTo !== '') {
            $fromLocal = $rawFrom !== '' ? Carbon::parse($rawFrom, $tz)->startOfDay() : Carbon::parse($rawTo, $tz)->startOfDay();
            $toLocal = $rawTo !== ''
                ? Carbon::parse($rawTo, $tz)->startOfDay()
                : ($fromLocal->lte($todayLocal) ? $todayLocal->copy() : $fromLocal->copy());
            if ($fromLocal->gt($toLocal)) {
                [$fromLocal, $toLocal] = [$toLocal, $fromLocal];
            }
            $spanDays = (int) Carbon::createFromFormat('Y-m-d', $fromLocal->format('Y-m-d'), 'UTC')
                ->startOfDay()
                ->diffInDays(Carbon::createFromFormat('Y-m-d', $toLocal->format('Y-m-d'), 'UTC')->startOfDay(), true) + 1;
            if ($spanDays > 366) {
                $fromLocal = $toLocal->copy()->subDays(365)->startOfDay();
            }
        } elseif ($rawPreset !== '') {
            [$fromLocal, $toLocal] = match ($rawPreset) {
                'yesterday' => [$todayLocal->copy()->subDay(), $todayLocal->copy()->subDay()],
                '7d' => [$todayLocal->copy()->subDays(6), $todayLocal->copy()],
                '30d' => [$todayLocal->copy()->subDays(29), $todayLocal->copy()],
                'month' => [$todayLocal->copy()->startOfMonth(), $todayLocal->copy()],
                default => [$todayLocal->copy(), $todayLocal->copy()],
            };
        } else {
            $fromLocal = $todayLocal->copy();
            $toLocal = $todayLocal->copy();
        }

        $daysCount = (int) Carbon::createFromFormat('Y-m-d', $fromLocal->format('Y-m-d'), 'UTC')
            ->startOfDay()
            ->diffInDays(Carbon::createFromFormat('Y-m-d', $toLocal->format('Y-m-d'), 'UTC')->startOfDay(), true) + 1;

        $rangeStartUtc = $fromLocal->copy()->startOfDay()->setTimezone($appTz);
        $rangeEndExclusiveUtc = $toLocal->copy()->addDay()->startOfDay()->setTimezone($appTz);
        $storeFilter = $this->resolveStoreFilter($request, $tenantId);

        $sales = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'voided')
            ->where('created_at', '>=', $rangeStartUtc)
            ->where('created_at', '<', $rangeEndExclusiveUtc);
        $ordersInPeriod = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['rejected', 'cancelled'])
            ->whereNull('sale_id')
            ->where('created_at', '>=', $rangeStartUtc)
            ->where('created_at', '<', $rangeEndExclusiveUtc);

        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $sales->whereIn('store_id', $storeFilter);
            $ordersInPeriod->whereIn('store_id', $storeFilter);
        }

        $returnsQuery = DB::table('sale_credit_notes')
            ->join('sales', 'sales.id', '=', 'sale_credit_notes.sale_id')
            ->where('sale_credit_notes.tenant_id', $tenantId)
            ->where('sale_credit_notes.created_at', '>=', $rangeStartUtc)
            ->where('sale_credit_notes.created_at', '<', $rangeEndExclusiveUtc);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $returnsQuery->whereIn('sales.store_id', $storeFilter);
        }
        $returns = (int) (clone $returnsQuery)->sum('sale_credit_notes.total_paise');
        $returnBillsCount = (int) (clone $returnsQuery)->count();
        $purchases = (int) DB::table('supplier_ledger_entries')
            ->where('tenant_id', $tenantId)
            ->where('direction', 'credit')
            ->where('created_at', '>=', $rangeStartUtc)
            ->where('created_at', '<', $rangeEndExclusiveUtc)
            ->sum('amount_paise');
        $purchaseDue = (int) DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId)->where('direction', 'credit')->sum('amount_paise')
            - (int) DB::table('supplier_ledger_entries')->where('tenant_id', $tenantId)->where('direction', 'debit')->sum('amount_paise');
        $salesDue = 0;

        $salesPaise = (int) (clone $sales)->sum('total_paise') + (int) (clone $ordersInPeriod)->sum('total_paise');
        $bills = (clone $sales)->count() + (clone $ordersInPeriod)->count();

        // Trend chart buckets: default (no explicit range) stays last 7 days; custom range spans [from..to]
        $chartFromLocal = $hasExplicitRange ? $fromLocal->copy() : $todayLocal->copy()->subDays(6);
        $chartToLocal = $hasExplicitRange ? $toLocal->copy() : $todayLocal->copy();
        $chartDaysCount = $hasExplicitRange ? $daysCount : 7;
        $chartStartUtc = $chartFromLocal->copy()->startOfDay()->setTimezone($appTz);
        $chartEndExclusiveUtc = $chartToLocal->copy()->addDay()->startOfDay()->setTimezone($appTz);

        $dailySalesByDate = [];
        $dailyPurchasesByDate = [];

        $chartSalesQ = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'voided')
            ->where('created_at', '>=', $chartStartUtc)
            ->where('created_at', '<', $chartEndExclusiveUtc);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $chartSalesQ->whereIn('store_id', $storeFilter);
        }
        foreach ($chartSalesQ->select(['created_at', 'total_paise'])->cursor() as $row) {
            if (! $row->created_at) {
                continue;
            }
            $dateKey = Carbon::parse((string) $row->created_at, $appTz)->setTimezone($tz)->format('Y-m-d');
            $dailySalesByDate[$dateKey] = ($dailySalesByDate[$dateKey] ?? 0) + (int) $row->total_paise;
        }

        $chartOrdersQ = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['rejected', 'cancelled'])
            ->whereNull('sale_id')
            ->where('created_at', '>=', $chartStartUtc)
            ->where('created_at', '<', $chartEndExclusiveUtc);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $chartOrdersQ->whereIn('store_id', $storeFilter);
        }
        foreach ($chartOrdersQ->select(['created_at', 'total_paise'])->cursor() as $row) {
            if (! $row->created_at) {
                continue;
            }
            $dateKey = Carbon::parse((string) $row->created_at, $appTz)->setTimezone($tz)->format('Y-m-d');
            $dailySalesByDate[$dateKey] = ($dailySalesByDate[$dateKey] ?? 0) + (int) $row->total_paise;
        }

        $chartPurchasesQ = DB::table('supplier_ledger_entries')
            ->where('tenant_id', $tenantId)
            ->where('direction', 'credit')
            ->where('created_at', '>=', $chartStartUtc)
            ->where('created_at', '<', $chartEndExclusiveUtc);
        foreach ($chartPurchasesQ->select(['created_at', 'amount_paise'])->cursor() as $row) {
            if (! $row->created_at) {
                continue;
            }
            $dateKey = Carbon::parse((string) $row->created_at, $appTz)->setTimezone($tz)->format('Y-m-d');
            $dailyPurchasesByDate[$dateKey] = ($dailyPurchasesByDate[$dateKey] ?? 0) + (int) $row->amount_paise;
        }

        $days = [];
        if ($chartDaysCount <= 31) {
            $cursor = $chartFromLocal->copy();
            while ($cursor->lte($chartToLocal)) {
                $dateKey = $cursor->format('Y-m-d');
                $days[] = [
                    'date' => $dateKey,
                    'label' => $cursor->format('j M'),
                    'sales_paise' => (int) ($dailySalesByDate[$dateKey] ?? 0),
                    'purchases_paise' => (int) ($dailyPurchasesByDate[$dateKey] ?? 0),
                ];
                $cursor->addDay();
            }
        } else {
            $cursor = $chartFromLocal->copy();
            while ($cursor->lte($chartToLocal)) {
                $bucketEnd = $cursor->copy()->addDays(6);
                if ($bucketEnd->gt($chartToLocal)) {
                    $bucketEnd = $chartToLocal->copy();
                }
                $bucketSales = 0;
                $bucketPurchases = 0;
                $inner = $cursor->copy();
                while ($inner->lte($bucketEnd)) {
                    $ds = $inner->format('Y-m-d');
                    $bucketSales += (int) ($dailySalesByDate[$ds] ?? 0);
                    $bucketPurchases += (int) ($dailyPurchasesByDate[$ds] ?? 0);
                    $inner->addDay();
                }
                $days[] = [
                    'date' => $cursor->format('Y-m-d'),
                    'to_date' => $bucketEnd->format('Y-m-d'),
                    'label' => $cursor->equalTo($bucketEnd)
                        ? $cursor->format('j M')
                        : $cursor->format('j M').' - '.$bucketEnd->format('j M'),
                    'sales_paise' => $bucketSales,
                    'purchases_paise' => $bucketPurchases,
                ];
                $cursor = $bucketEnd->copy()->addDay();
            }
        }

        $hasPeriodSales = (clone $sales)->exists() || (clone $ordersInPeriod)->exists();
        $applyPeriodScope = $hasExplicitRange || $hasPeriodSales;

        // Top Selling Products combining BOTH POS sale_lines AND Online order_lines
        $topPosQuery = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $topPosQuery->whereIn('sales.store_id', $storeFilter);
        }
        if ($applyPeriodScope) {
            $topPosQuery->where('sales.created_at', '>=', $rangeStartUtc)
                ->where('sales.created_at', '<', $rangeEndExclusiveUtc);
        }
        $topPosRows = $topPosQuery
            ->groupBy('sale_lines.description_snapshot')
            ->get([
                'sale_lines.description_snapshot as name',
                DB::raw('sum(sale_lines.qty) as qty'),
                DB::raw('sum(sale_lines.line_total_paise) as total_paise'),
            ]);

        $topOnlineQuery = DB::table('order_lines')
            ->join('orders', 'orders.id', '=', 'order_lines.order_id')
            ->where('orders.tenant_id', $tenantId)
            ->whereNull('orders.sale_id')
            ->whereNotIn('orders.status', ['rejected', 'cancelled']);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $topOnlineQuery->whereIn('orders.store_id', $storeFilter);
        }
        if ($applyPeriodScope) {
            $topOnlineQuery->where('orders.created_at', '>=', $rangeStartUtc)
                ->where('orders.created_at', '<', $rangeEndExclusiveUtc);
        }
        $topOnlineRows = $topOnlineQuery
            ->groupBy('order_lines.name_snapshot')
            ->get([
                'order_lines.name_snapshot as name',
                DB::raw('sum(order_lines.qty) as qty'),
                DB::raw('sum(order_lines.qty * order_lines.unit_price_paise) as total_paise'),
            ]);

        $topByProduct = [];
        foreach ([$topPosRows, $topOnlineRows] as $sourceRows) {
            foreach ($sourceRows as $row) {
                $displayName = trim((string) ($row->name ?? '')) ?: 'Item';
                $key = mb_strtolower($displayName);
                if (! isset($topByProduct[$key])) {
                    $topByProduct[$key] = [
                        'name' => $displayName,
                        'qty' => 0.0,
                        'total_paise' => 0,
                    ];
                }
                $topByProduct[$key]['qty'] += (float) $row->qty;
                $topByProduct[$key]['total_paise'] += (int) round((float) $row->total_paise);
            }
        }
        $top = collect(array_values($topByProduct))
            ->sort(static fn (array $a, array $b): int => ($b['qty'] <=> $a['qty']) ?: ($b['total_paise'] <=> $a['total_paise']))
            ->take(5)
            ->values();

        // Sales by Payment combining BOTH POS sale_payments AND Online orders
        $paymentQuery = DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $paymentQuery->whereIn('sales.store_id', $storeFilter);
        }
        if ($applyPeriodScope) {
            $paymentQuery->where('sales.created_at', '>=', $rangeStartUtc)
                ->where('sales.created_at', '<', $rangeEndExclusiveUtc);
        }
        $paymentsPosRows = $paymentQuery
            ->groupBy('sale_payments.method')
            ->orderByDesc(DB::raw('sum(sale_payments.amount_paise - sale_payments.change_paise)'))
            ->get([
                'sale_payments.method',
                DB::raw('sum(sale_payments.amount_paise - sale_payments.change_paise) as amount_paise'),
                DB::raw('count(*) as bills'),
            ]);

        $paymentsByMethod = [];
        foreach ($paymentsPosRows as $row) {
            $m = trim((string) ($row->method ?? '')) ?: 'other';
            $paymentsByMethod[$m] = [
                'method' => $m,
                'amount_paise' => max(0, (int) $row->amount_paise),
                'bills' => (int) $row->bills,
            ];
        }

        $onlinePaidOrdersQuery = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNull('sale_id')
            ->whereNotIn('status', ['rejected', 'cancelled']);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $onlinePaidOrdersQuery->whereIn('store_id', $storeFilter);
        }
        if ($applyPeriodScope) {
            $onlinePaidOrdersQuery->where('created_at', '>=', $rangeStartUtc)
                ->where('created_at', '<', $rangeEndExclusiveUtc);
        }
        $onlinePaidOrders = $onlinePaidOrdersQuery
            ->groupBy(DB::raw("coalesce(payment_method, 'online')"))
            ->get([
                DB::raw("coalesce(payment_method, 'online') as payment_method"),
                DB::raw('sum(total_paise) as amount_paise'),
                DB::raw('count(*) as bills'),
            ]);
        foreach ($onlinePaidOrders as $o) {
            $method = trim((string) ($o->payment_method ?? '')) ?: 'online';
            if (isset($paymentsByMethod[$method])) {
                $paymentsByMethod[$method]['amount_paise'] += max(0, (int) $o->amount_paise);
                $paymentsByMethod[$method]['bills'] += (int) $o->bills;
            } else {
                $paymentsByMethod[$method] = [
                    'method' => $method,
                    'amount_paise' => max(0, (int) $o->amount_paise),
                    'bills' => (int) $o->bills,
                ];
            }
        }
        $paymentsRaw = collect(array_values($paymentsByMethod))
            ->sortByDesc('amount_paise')
            ->values();

        // Top Customers combining BOTH POS sales AND Online orders
        $customerQuery = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $customerQuery->whereIn('sales.store_id', $storeFilter);
        }
        if ($applyPeriodScope) {
            $customerQuery->where('sales.created_at', '>=', $rangeStartUtc)
                ->where('sales.created_at', '<', $rangeEndExclusiveUtc);
        }
        $customerPosRows = $customerQuery
            ->groupBy(DB::raw("coalesce(customers.name, 'Walk-in Customer')"))
            ->get([
                DB::raw("coalesce(customers.name, 'Walk-in Customer') as name"),
                DB::raw('sum(sales.total_paise) as total_paise'),
                DB::raw('count(sales.id) as bills'),
            ]);

        $hasOrderCustomerId = Schema::hasColumn('orders', 'customer_id');
        $customerOnlineQuery = DB::table('orders')
            ->where('orders.tenant_id', $tenantId)
            ->whereNull('orders.sale_id')
            ->whereNotIn('orders.status', ['rejected', 'cancelled']);
        if ($hasOrderCustomerId) {
            $customerOnlineQuery->leftJoin('customers', 'customers.id', '=', 'orders.customer_id');
            $onlineCustomerExpr = "coalesce(customers.name, orders.customer_name, 'Online Customer')";
        } else {
            $onlineCustomerExpr = "coalesce(orders.customer_name, 'Online Customer')";
        }
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $customerOnlineQuery->whereIn('orders.store_id', $storeFilter);
        }
        if ($applyPeriodScope) {
            $customerOnlineQuery->where('orders.created_at', '>=', $rangeStartUtc)
                ->where('orders.created_at', '<', $rangeEndExclusiveUtc);
        }
        $customerOnlineRows = $customerOnlineQuery
            ->groupBy(DB::raw($onlineCustomerExpr))
            ->get([
                DB::raw("{$onlineCustomerExpr} as name"),
                DB::raw('sum(orders.total_paise) as total_paise'),
                DB::raw('count(orders.id) as bills'),
            ]);

        $customersByName = [];
        foreach ($customerPosRows as $row) {
            $displayName = trim((string) ($row->name ?? '')) ?: 'Walk-in Customer';
            $key = mb_strtolower($displayName);
            if (! isset($customersByName[$key])) {
                $customersByName[$key] = ['name' => $displayName, 'total_paise' => 0, 'bills' => 0];
            }
            $customersByName[$key]['total_paise'] += (int) $row->total_paise;
            $customersByName[$key]['bills'] += (int) $row->bills;
        }
        foreach ($customerOnlineRows as $row) {
            $displayName = trim((string) ($row->name ?? '')) ?: 'Online Customer';
            $key = mb_strtolower($displayName);
            if (! isset($customersByName[$key])) {
                $customersByName[$key] = ['name' => $displayName, 'total_paise' => 0, 'bills' => 0];
            }
            $customersByName[$key]['total_paise'] += (int) $row->total_paise;
            $customersByName[$key]['bills'] += (int) $row->bills;
        }
        $customersRaw = collect(array_values($customersByName))
            ->sort(static fn (array $a, array $b): int => ($b['total_paise'] <=> $a['total_paise']) ?: ($b['bills'] <=> $a['bills']))
            ->take(5)
            ->values();

        $stores = DB::table('stores')->where('tenant_id', $tenantId)->pluck('name', 'id');
        $defaultStoreName = $stores->first() ?: 'Default Store';

        // DB-31: Aggregate goods_receipt_lines in a joined subquery so PostgreSQL never throws SQLSTATE[42803] GROUP BY error.
        $grnAggSub = DB::table('goods_receipt_lines')
            ->select([
                'store_item_id',
                DB::raw('max(batch_number) as batch_number'),
                DB::raw('min(expires_on) as expires_on'),
            ])
            ->groupBy('store_item_id');

        $alertsQuery = DB::table('store_items')
            ->leftJoin('stock_balances', function ($join) {
                $join->on('stock_balances.store_item_id', '=', 'store_items.id')
                    ->on('stock_balances.store_id', '=', 'store_items.store_id');
            })
            ->leftJoinSub($grnAggSub, 'grn_meta', function ($join) {
                $join->on('grn_meta.store_item_id', '=', 'store_items.id');
            })
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at')
            ->whereRaw('(coalesce(stock_balances.on_hand, 0) - coalesce(stock_balances.reserved, 0)) <= coalesce(store_items.reorder_point, 0)');

        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $alertsQuery->whereIn('store_items.store_id', $storeFilter);
        }

        $alerts = $alertsQuery
            ->orderBy('store_items.sku')
            ->limit(10)
            ->get([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                'store_items.store_id',
                DB::raw('coalesce(stock_balances.on_hand, 0) as on_hand'),
                DB::raw('coalesce(store_items.reorder_point, 5) as reorder_point'),
                'grn_meta.batch_number',
                'grn_meta.expires_on',
            ])
            ->map(function ($row) use ($stores, $defaultStoreName) {
                $expiresOn = $row->expires_on;
                $daysToExpiry = null;
                $expiryStatus = 'healthy';
                if ($expiresOn) {
                    $daysToExpiry = (int) round((strtotime($expiresOn) - time()) / 86400);
                    if ($daysToExpiry <= 0) {
                        $expiryStatus = 'expired';
                    } elseif ($daysToExpiry <= 30) {
                        $expiryStatus = 'critical';
                    } elseif ($daysToExpiry <= 90) {
                        $expiryStatus = 'warning';
                    }
                }

                return [
                    'id' => $row->id,
                    'sku' => $row->sku,
                    'name' => $row->name_override ?: $row->sku,
                    'store_name' => $stores[$row->store_id] ?? $defaultStoreName,
                    'on_hand' => (float) $row->on_hand,
                    'reorder_point' => max(1.0, (float) $row->reorder_point),
                    'batch_number' => $row->batch_number ?: null,
                    'expires_on' => $expiresOn ?: null,
                    'days_to_expiry' => $daysToExpiry,
                    'expiry_status' => $expiryStatus,
                ];
            })
            ->values();

        $recentSalesQ = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $recentSalesQ->whereIn('sales.store_id', $storeFilter);
        }
        if ($hasExplicitRange) {
            $recentSalesQ->where('sales.created_at', '>=', $rangeStartUtc)
                ->where('sales.created_at', '<', $rangeEndExclusiveUtc);
        }
        $recentSales = $recentSalesQ
            ->orderByDesc('sales.created_at')
            ->limit(10)
            ->get([
                'sales.id',
                'sales.store_id',
                'sales.number',
                'sales.status',
                'sales.total_paise',
                'sales.created_at',
                DB::raw("coalesce(customers.name, 'Walk-in Customer') as customer_name"),
            ]);
        $recentIds = $recentSales->pluck('id');
        $recentPayments = $recentIds->isEmpty()
            ? collect()
            : DB::table('sale_payments')->whereIn('sale_id', $recentIds)->get(['sale_id', 'method', 'amount_paise', 'change_paise']);

        $recentOrdersQ = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['rejected', 'cancelled'])
            ->whereNull('sale_id');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $recentOrdersQ->whereIn('store_id', $storeFilter);
        }
        if ($hasExplicitRange) {
            $recentOrdersQ->where('created_at', '>=', $rangeStartUtc)
                ->where('created_at', '<', $rangeEndExclusiveUtc);
        }
        $recentOrders = $recentOrdersQ
            ->orderByDesc('created_at')
            ->limit(10)
            ->get();

        $salesGross = (int) (clone $sales)->sum('subtotal_paise') ?: (int) (clone $sales)->sum('total_paise');
        $ordersGross = (int) (clone $ordersInPeriod)->sum('subtotal_paise') ?: (int) (clone $ordersInPeriod)->sum('total_paise');
        $grossSalesPeriod = $salesGross + $ordersGross;

        $discountPeriod = (int) (clone $sales)->sum('discount_paise') + (int) (clone $ordersInPeriod)->sum('discount_paise');
        $taxPeriod = (int) (clone $sales)->sum(DB::raw('coalesce(cgst_paise, 0) + coalesce(sgst_paise, 0) + coalesce(igst_paise, 0)'));

        $salesItemsSoldQ = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sales.created_at', '>=', $rangeStartUtc)
            ->where('sales.created_at', '<', $rangeEndExclusiveUtc);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $salesItemsSoldQ->whereIn('sales.store_id', $storeFilter);
        }
        $salesItemsSold = (float) $salesItemsSoldQ->sum('sale_lines.qty');

        $orderItemsSoldQ = DB::table('order_lines')
            ->join('orders', 'orders.id', '=', 'order_lines.order_id')
            ->where('orders.tenant_id', $tenantId)
            ->whereNotIn('orders.status', ['rejected', 'cancelled'])
            ->whereNull('orders.sale_id')
            ->where('orders.created_at', '>=', $rangeStartUtc)
            ->where('orders.created_at', '<', $rangeEndExclusiveUtc);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $orderItemsSoldQ->whereIn('orders.store_id', $storeFilter);
        }
        $orderItemsSold = (float) $orderItemsSoldQ->sum('order_lines.qty');
        $itemsSoldPeriod = $salesItemsSold + $orderItemsSold;

        $purchasesSentPeriod = (int) DB::table('supplier_ledger_entries')
            ->where('tenant_id', $tenantId)
            ->where('direction', 'debit')
            ->where('created_at', '>=', $rangeStartUtc)
            ->where('created_at', '<', $rangeEndExclusiveUtc)
            ->sum('amount_paise');
        $purchasesBillsPeriod = (int) DB::table('supplier_ledger_entries')
            ->where('tenant_id', $tenantId)
            ->where('direction', 'credit')
            ->where('created_at', '>=', $rangeStartUtc)
            ->where('created_at', '<', $rangeEndExclusiveUtc)
            ->count();

        $inPeriodQ = DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sales.created_at', '>=', $rangeStartUtc)
            ->where('sales.created_at', '<', $rangeEndExclusiveUtc)
            ->where('sale_payments.method', '!=', 'khata');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $inPeriodQ->whereIn('sales.store_id', $storeFilter);
        }
        $inPeriodPaise = (int) $inPeriodQ->sum(DB::raw('sale_payments.amount_paise - sale_payments.change_paise'));

        $ordersPaidQ = DB::table('orders')
            ->where('tenant_id', $tenantId)
            ->whereNotIn('status', ['rejected', 'cancelled'])
            ->whereNull('sale_id')
            ->where('created_at', '>=', $rangeStartUtc)
            ->where('created_at', '<', $rangeEndExclusiveUtc)
            ->where('payment_status', 'captured');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $ordersPaidQ->whereIn('store_id', $storeFilter);
        }
        $ordersPaidPaise = (int) $ordersPaidQ->sum('total_paise');
        $inPeriodPaise += $ordersPaidPaise;

        // Compute real COGS from period non-voided POS sale lines + online order lines
        $posCogsQ = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->leftJoin('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sales.created_at', '>=', $rangeStartUtc)
            ->where('sales.created_at', '<', $rangeEndExclusiveUtc);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $posCogsQ->whereIn('sales.store_id', $storeFilter);
        }
        $posCogsPaise = (int) round((float) $posCogsQ->sum(DB::raw('sale_lines.qty * coalesce(store_items.cost_paise, 0)')));

        $onlineCogsQ = DB::table('order_lines')
            ->join('orders', 'orders.id', '=', 'order_lines.order_id')
            ->leftJoin('store_items', 'store_items.id', '=', 'order_lines.store_item_id')
            ->where('orders.tenant_id', $tenantId)
            ->whereNotIn('orders.status', ['rejected', 'cancelled'])
            ->whereNull('orders.sale_id')
            ->where('orders.created_at', '>=', $rangeStartUtc)
            ->where('orders.created_at', '<', $rangeEndExclusiveUtc);
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $onlineCogsQ->whereIn('orders.store_id', $storeFilter);
        }
        $onlineCogsPaise = (int) round((float) $onlineCogsQ->sum(DB::raw('order_lines.qty * coalesce(store_items.cost_paise, 0)')));
        $cogsPaise = $posCogsPaise + $onlineCogsPaise;

        $stockUnitsQ = DB::table('stock_balances')
            ->join('store_items', 'store_items.id', '=', 'stock_balances.store_item_id')
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $stockUnitsQ->whereIn('store_items.store_id', $storeFilter);
        }
        $stockUnitsCount = (float) $stockUnitsQ->sum('stock_balances.on_hand');

        $outOfStockQ = DB::table('store_items')
            ->leftJoin('stock_balances', 'stock_balances.store_item_id', '=', 'store_items.id')
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at')
            ->whereRaw('coalesce(stock_balances.on_hand, 0) <= 0');
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $outOfStockQ->whereIn('store_items.store_id', $storeFilter);
        }
        $outOfStockCount = (int) $outOfStockQ->count();
        $newCustomersPeriod = (int) DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where('created_at', '>=', $rangeStartUtc)
            ->where('created_at', '<', $rangeEndExclusiveUtc)
            ->count();

        $onDutyCount = 0;
        if (Schema::hasTable('attendance_punches')) {
            $onDutyCount = (int) DB::table('attendance_punches')
                ->where('tenant_id', $tenantId)
                ->where('punched_in_at', '>=', $rangeStartUtc)
                ->where('punched_in_at', '<', $rangeEndExclusiveUtc)
                ->whereNull('punched_out_at')
                ->count();
        }
        if ($onDutyCount === 0 && Schema::hasTable('staff_profiles')) {
            $onDutyCount = (int) DB::table('staff_profiles')
                ->where('tenant_id', $tenantId)
                ->where('status', 'active')
                ->count();
        }

        $mappedSales = $recentSales->map(function ($row) use ($stores, $defaultStoreName, $recentPayments) {
            $rowPayments = $recentPayments->where('sale_id', $row->id);
            $paidPaise = (int) $rowPayments->where('method', '!=', 'khata')->sum(fn ($p) => (int) $p->amount_paise - (int) $p->change_paise);
            if ($rowPayments->isEmpty() && $row->status === 'completed') {
                $paidPaise = (int) $row->total_paise;
            }
            $duePaise = max(0, (int) $row->total_paise - $paidPaise);

            return [
                'id' => $row->id,
                'number' => $row->number,
                'status' => $row->status,
                'warehouse' => $stores[$row->store_id] ?? $defaultStoreName,
                'total_paise' => (int) $row->total_paise,
                'paid_paise' => $paidPaise,
                'due_paise' => $duePaise,
                'payment_status' => $row->status === 'voided' ? 'voided' : ($duePaise === 0 ? 'paid' : ($paidPaise > 0 ? 'partial' : 'due')),
                'customer_name' => $row->customer_name,
                'channel' => 'counter',
                'created_at' => $row->created_at ? Carbon::parse($row->created_at)->toIso8601String() : null,
            ];
        });

        $mappedOrders = $recentOrders->map(function ($order) use ($stores, $defaultStoreName) {
            $isPaid = $order->payment_status === 'captured';

            return [
                'id' => $order->id,
                'number' => $order->number,
                'status' => $order->status,
                'warehouse' => $stores[$order->store_id] ?? $defaultStoreName,
                'total_paise' => (int) $order->total_paise,
                'paid_paise' => $isPaid ? (int) $order->total_paise : 0,
                'due_paise' => $isPaid ? 0 : (int) $order->total_paise,
                'payment_status' => $isPaid ? 'paid' : ($order->payment_status ?? 'unpaid'),
                'customer_name' => $order->customer_name ?: 'Online Customer',
                'channel' => 'online',
                'created_at' => $order->created_at ? Carbon::parse($order->created_at)->toIso8601String() : null,
            ];
        });

        $recentMerged = $mappedSales->concat($mappedOrders)->sortByDesc('created_at')->values()->take(10);
        $dateLabel = $fromLocal->equalTo($toLocal)
            ? $fromLocal->format('D, j M Y')
            : $fromLocal->format('j M Y').' - '.$toLocal->format('j M Y');

        return ApiResponse::ok([
            'range' => [
                'from' => $fromLocal->format('Y-m-d'),
                'to' => $toLocal->format('Y-m-d'),
                'days_count' => $daysCount,
                'is_custom' => $hasExplicitRange,
            ],
            'sales_paise' => $salesPaise,
            'purchases_paise' => $purchases,
            'returns_paise' => $returns,
            'return_bills' => $returnBillsCount,
            'sales_due_paise' => $salesDue,
            'purchase_due_paise' => $purchaseDue,
            'bills' => $bills,
            'profit_paise' => ($salesPaise - $returns) - $cogsPaise,
            'today_summary' => [
                'date_label' => $dateLabel,
                'net_sales_paise' => $salesPaise - $returns,
                'gross_sales_paise' => $grossSalesPeriod,
                'discount_paise' => $discountPeriod,
                'tax_paise' => $taxPeriod,
                'returns_paise' => $returns,
                'bills_count' => $bills,
                'items_sold_qty' => $itemsSoldPeriod,
                'in_paise' => $inPeriodPaise,
                'out_paise' => $purchasesSentPeriod + $returns,
                'purchases_gross_paise' => $purchases,
                'purchases_bills_count' => $purchasesBillsPeriod,
                'purchases_sent_paise' => $purchasesSentPeriod,
                'cogs_paise' => $cogsPaise,
                'gross_profit_paise' => ($salesPaise - $returns) - $cogsPaise,
                'net_profit_paise' => ($salesPaise - $returns) - $cogsPaise,
                'stock_units_count' => $stockUnitsCount,
                'out_of_stock_count' => $outOfStockCount,
                'low_stock_count' => $alerts->count(),
                'new_customers_today' => $newCustomersPeriod,
                'on_duty_count' => $onDutyCount,
            ],
            'days' => $days,
            'top' => $top,
            'payments' => $paymentsRaw,
            'customers' => $customersRaw,
            'stock_cost_paise' => $this->stockValue($tenantId, 'cost', $storeFilter),
            'stock_retail_paise' => $this->stockValue($tenantId, 'retail', $storeFilter),
            'stock_wholesale_paise' => $this->stockValue($tenantId, 'wholesale', $storeFilter),
            'alerts' => $alerts,
            'recent' => $recentMerged,
        ]);
    }

    public function warehouses(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $assignedStoreIds = app(PermissionResolver::class)
            ->assignedStoreIdsForRequest($request, $tenantId);

        $hasWarehouseType = Schema::hasColumn('stores', 'warehouse_type');
        $q = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where('status', 'active')
            ->where(function ($sub) use ($hasWarehouseType): void {
                $sub->whereIn('location_role', ['warehouse', 'dark_store', 'in_store_hub']);
                if ($hasWarehouseType) {
                    $sub->orWhereIn('warehouse_type', ['warehouse', 'in_store_hub', 'dark_store']);
                }
            });

        if ($assignedStoreIds !== null) {
            $q->whereIn('id', $assignedStoreIds);
        }

        if ($request->boolean('online_only')) {
            $q->where('accepts_online_orders', true);
        }

        $selectCols = [
            'id',
            'name',
            'code',
            'city',
            'pincode',
            'lat',
            'lng',
            'is_default',
            'location_role',
            'accepts_online_orders',
            'auto_approve_transfers',
            'settings',
        ];
        if ($hasWarehouseType) {
            $selectCols[] = 'warehouse_type';
        }
        foreach (['service_radius_km', 'serviceable_pincodes', 'max_concurrent_orders', 'online_routing_priority'] as $proxCol) {
            if (Schema::hasColumn('stores', $proxCol)) {
                $selectCols[] = $proxCol;
            }
        }
        $rows = $q->orderBy('name')->get($selectCols);

        $linksByWh = [];
        if (Schema::hasTable('warehouse_store_links') && $rows->isNotEmpty()) {
            $links = DB::table('warehouse_store_links as l')
                ->join('stores as s', 's.id', '=', 'l.store_id')
                ->where('l.tenant_id', $tenantId)
                ->whereIn('l.warehouse_id', $rows->pluck('id'))
                ->whereNull('s.deleted_at')
                ->orderBy('l.priority')
                ->get(['l.warehouse_id', 's.id as store_id', 's.name as store_name', 's.code as store_code', 'l.priority']);
            foreach ($links as $lnk) {
                $linksByWh[$lnk->warehouse_id][] = [
                    'id' => $lnk->store_id,
                    'name' => $lnk->store_name,
                    'code' => $lnk->store_code,
                    'priority' => (int) $lnk->priority,
                ];
            }
        }

        $enriched = $rows->map(function ($r) use ($linksByWh): array {
            $settings = is_string($r->settings ?? null)
                ? (json_decode((string) $r->settings, true) ?: [])
                : (is_array($r->settings ?? null) ? $r->settings : []);
            $whCfg = is_array($settings['warehouse'] ?? null) ? $settings['warehouse'] : [];

            $radiusKm = property_exists($r, 'service_radius_km') && $r->service_radius_km !== null
                ? (float) $r->service_radius_km
                : (isset($whCfg['delivery_radius_km']) && is_numeric($whCfg['delivery_radius_km']) ? (float) $whCfg['delivery_radius_km'] : null);

            $rawPins = property_exists($r, 'serviceable_pincodes') && $r->serviceable_pincodes !== null
                ? (is_string($r->serviceable_pincodes) ? json_decode($r->serviceable_pincodes, true) : $r->serviceable_pincodes)
                : ($whCfg['serviceable_pincodes'] ?? null);
            $pins = is_array($rawPins) ? array_values(array_filter(array_map('strval', $rawPins))) : null;

            return [
                'id' => $r->id,
                'name' => $r->name,
                'code' => $r->code,
                'city' => $r->city,
                'pincode' => $r->pincode,
                'lat' => $r->lat !== null ? (float) $r->lat : null,
                'lng' => $r->lng !== null ? (float) $r->lng : null,
                'service_radius_km' => $radiusKm,
                'delivery_radius_km' => $radiusKm,
                'serviceable_pincodes' => $pins,
                'max_concurrent_orders' => property_exists($r, 'max_concurrent_orders') && $r->max_concurrent_orders !== null ? (int) $r->max_concurrent_orders : null,
                'online_routing_priority' => property_exists($r, 'online_routing_priority') && $r->online_routing_priority !== null ? (int) $r->online_routing_priority : 100,
                'is_default' => (bool) $r->is_default,
                'location_role' => (string) ($r->location_role ?: 'warehouse'),
                'warehouse_type' => property_exists($r, 'warehouse_type') ? ($r->warehouse_type ?: null) : null,
                'is_warehouse' => true,
                'accepts_online_orders' => (bool) $r->accepts_online_orders,
                'auto_approve_transfers' => (bool) ($r->auto_approve_transfers ?? false),
                'linked_stores' => $linksByWh[$r->id] ?? [],
            ];
        })->values();

        return ApiResponse::ok($enriched);
    }

    public function stock(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $storeIds = $this->resolveStoreFilter($request, $tenantId);

        $prefs = is_array(TenantSettings::forTenant($tenantId)['report_preferences'] ?? null)
            ? TenantSettings::forTenant($tenantId)['report_preferences']
            : [];
        $includeZeroStock = (bool) ($prefs['include_zero_stock'] ?? false);

        $query = DB::table('store_items')
            ->leftJoin('stock_balances', function ($j) use ($storeIds) {
                $j->on('store_items.id', '=', 'stock_balances.store_item_id');
                if ($storeIds && $storeIds->isNotEmpty()) {
                    $j->whereIn('stock_balances.store_id', $storeIds);
                }
            })
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at');

        if ($storeIds && $storeIds->isNotEmpty()) {
            $query->whereIn('store_items.store_id', $storeIds);
        }

        $balances = $query
            ->groupBy('store_items.id')
            ->when(! $includeZeroStock, fn ($q) => $q->havingRaw('COALESCE(SUM(stock_balances.on_hand), 0) > 0'))
            ->get([
                'store_items.id as id',
                DB::raw('max(store_items.name_override) as name_override'),
                DB::raw('max(store_items.sku) as sku'),
                DB::raw('COALESCE(sum(stock_balances.on_hand), 0) as on_hand'),
                DB::raw('max(store_items.cost_paise) as fallback_cost_paise'),
            ]);

        $itemIds = $balances->pluck('id')->all();
        $grnMeta = ! empty($itemIds)
            ? DB::table('goods_receipt_lines')
                ->whereIn('store_item_id', $itemIds)
                ->groupBy('store_item_id')
                ->get([
                    'store_item_id',
                    DB::raw('max(cost_paise) as unit_cost_paise'),
                    DB::raw('max(batch_number) as batch_number'),
                    DB::raw('min(expires_on) as expires_on'),
                ])
                ->keyBy('store_item_id')
            : collect();

        $lines = [];
        $total = 0;
        foreach ($balances as $balance) {
            $meta = $grnMeta->get($balance->id);
            $unitCost = $meta && $meta->unit_cost_paise !== null ? (int) $meta->unit_cost_paise : null;
            $cost = $unitCost !== null ? $unitCost : ($balance->fallback_cost_paise ? (int) $balance->fallback_cost_paise : null);
            $value = $cost === null ? 0 : (int) round(((float) $balance->on_hand) * $cost);
            $total += $value;

            $expiresOn = $meta->expires_on ?? null;
            $batchNumber = $meta->batch_number ?? null;
            $daysToExpiry = $expiresOn ? (int) round((strtotime($expiresOn) - time()) / 86400) : null;
            $status = 'healthy';
            if ($daysToExpiry !== null) {
                if ($daysToExpiry <= 0) {
                    $status = 'expired';
                } elseif ($daysToExpiry <= 30) {
                    $status = 'critical';
                } elseif ($daysToExpiry <= 90) {
                    $status = 'warning';
                }
            }

            // INV-11: Do not fabricate BATCH-01 or 6-month expiry dates for non-batch products.
            $lines[] = [
                'id' => $balance->id,
                'sku' => $balance->sku,
                'name' => $balance->name_override ?: $balance->sku,
                'on_hand' => (float) $balance->on_hand,
                'unit_cost_paise' => $cost,
                'value_paise' => $value,
                'batch_number' => $batchNumber ?: null,
                'expires_on' => $expiresOn ?: null,
                'days_to_expiry' => $daysToExpiry,
                'expiry_status' => $status,
            ];
        }

        return ApiResponse::ok([
            'total_paise' => $total,
            'lines' => $lines,
        ]);
    }

    public function products(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');
        $warehouse = $request->query('warehouse');

        $query = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->join('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->leftJoin('tenant_categories', 'tenant_categories.id', '=', 'store_items.category_id')
            ->leftJoin('tenant_brands', 'tenant_brands.id', '=', 'store_items.brand_id')
            ->leftJoin('tenant_units', 'tenant_units.id', '=', 'store_items.unit_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->whereNotNull('sale_lines.store_item_id');

        if ($warehouse && $warehouse !== 'ALL') {
            $storeIds = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($warehouse) {
                    $q->where('id', $warehouse)->orWhere('name', $warehouse);
                })
                ->pluck('id');
            if ($storeIds->isNotEmpty()) {
                $query->whereIn('sales.store_id', $storeIds);
            }
        }

        if ($from) {
            $query->where('sales.created_at', '>=', $from);
        }
        if ($to) {
            $query->where('sales.created_at', '<=', $to);
        }

        $best = $query
            ->groupBy('sale_lines.store_item_id')
            ->orderByDesc(DB::raw('sum(sale_lines.qty)'))
            ->limit(15)
            ->get([
                'sale_lines.store_item_id as id',
                DB::raw('max(sale_lines.description_snapshot) as name'),
                DB::raw('max(store_items.sku) as sku'),
                DB::raw('max(tenant_categories.name) as category'),
                DB::raw('max(tenant_brands.name) as brand'),
                DB::raw('max(tenant_units.short_name) as unit'),
                DB::raw('sum(sale_lines.qty) as qty'),
                DB::raw('sum(sale_lines.line_total_paise) as total_paise'),
            ]);

        $sold = $best->pluck('id')->all();
        $slow = DB::table('stock_balances')
            ->join('store_items', 'store_items.id', '=', 'stock_balances.store_item_id')
            ->leftJoin('tenant_categories', 'tenant_categories.id', '=', 'store_items.category_id')
            ->leftJoin('tenant_brands', 'tenant_brands.id', '=', 'store_items.brand_id')
            ->where('store_items.tenant_id', $tenantId)
            ->where('stock_balances.on_hand', '>', 0)
            ->when($sold !== [], fn ($inner) => $inner->whereNotIn('store_items.id', $sold))
            ->orderByDesc('stock_balances.on_hand')
            ->limit(10)
            ->get([
                'store_items.id',
                'store_items.sku',
                'store_items.name_override',
                'tenant_categories.name as category',
                'tenant_brands.name as brand',
                'stock_balances.on_hand',
            ]);

        return ApiResponse::ok([
            'best' => $best->map(fn ($row) => [
                'id' => $row->id,
                'sku' => $row->sku,
                'name' => $row->name ?: $row->sku,
                'category' => $row->category ?: 'General Goods',
                'brand' => $row->brand ?: 'Standard',
                'unit' => $row->unit ?: 'pc',
                'qty' => (float) $row->qty,
                'total_paise' => (int) $row->total_paise,
            ])->values(),
            'slow' => $slow->map(fn ($row) => [
                'id' => $row->id,
                'sku' => $row->sku,
                'name' => $row->name_override ?: $row->sku,
                'category' => $row->category ?: 'General Goods',
                'brand' => $row->brand ?: 'Standard',
                'on_hand' => (float) $row->on_hand,
            ])->values(),
        ]);
    }

    public function payments(Request $request): JsonResponse|Response|StreamedResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');
        $warehouse = $request->query('warehouse');

        $query = DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');

        if ($warehouse && $warehouse !== 'ALL') {
            $storeIds = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($warehouse) {
                    $q->where('id', $warehouse)->orWhere('name', $warehouse);
                })
                ->pluck('id');
            if ($storeIds->isNotEmpty()) {
                $query->whereIn('sales.store_id', $storeIds);
            }
        }

        if ($from) {
            $query->where('sales.created_at', '>=', $from);
        }
        if ($to) {
            $query->where('sales.created_at', '<=', $to);
        }

        if ($request->query('format') === 'csv') {
            $payCursorQuery = (clone $query)
                ->orderBy('sale_payments.method')
                ->select(['sale_payments.method', 'sale_payments.amount_paise', 'sale_payments.change_paise', 'sales.number']);

            return $this->streamExportResponse($request, 'selfx-payments.csv', 'text/csv; charset=UTF-8', function ($stream) use ($payCursorQuery): void {
                fputcsv($stream, ['invoice', 'method', 'amount_paise', 'change_paise']);
                foreach ($payCursorQuery->cursor() as $line) {
                    fputcsv($stream, [
                        SpreadsheetSanitizer::cell($line->number),
                        SpreadsheetSanitizer::cell($line->method),
                        (int) $line->amount_paise,
                        (int) $line->change_paise,
                    ]);
                }
            });
        }

        $rows = $query
            ->groupBy('sale_payments.method')
            ->orderBy('sale_payments.method')
            ->get([
                'sale_payments.method',
                DB::raw('sum(sale_payments.amount_paise) as amount_paise'),
                DB::raw('sum(sale_payments.change_paise) as change_paise'),
                DB::raw('count(*) as bills'),
            ])
            ->map(fn ($row) => [
                'method' => $row->method,
                'amount_paise' => (int) $row->amount_paise,
                'change_paise' => (int) $row->change_paise,
                'bills' => (int) $row->bills,
            ])
            ->values();

        return ApiResponse::ok($rows->values());
    }

    public function profit(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');
        $warehouse = $request->query('warehouse');

        $salesQ = DB::table('sales')->where('tenant_id', $tenantId)->where('status', '!=', 'voided');
        if ($warehouse && $warehouse !== 'ALL') {
            $storeIds = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($warehouse) {
                    $q->where('id', $warehouse)->orWhere('name', $warehouse);
                })
                ->pluck('id');
            if ($storeIds->isNotEmpty()) {
                $salesQ->whereIn('store_id', $storeIds);
            }
        }
        if ($from) {
            $salesQ->where('created_at', '>=', strlen((string) $from) === 10 ? $from.' 00:00:00' : $from);
        }
        if ($to) {
            $salesQ->where('created_at', '<=', strlen((string) $to) === 10 ? $to.' 23:59:59' : $to);
        }

        $sales = (int) $salesQ->sum('total_paise');

        $cogsQ = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->join('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');

        if ($warehouse && $warehouse !== 'ALL') {
            $storeIds = DB::table('stores')
                ->where('tenant_id', $tenantId)
                ->where(function ($q) use ($warehouse) {
                    $q->where('id', $warehouse)->orWhere('name', $warehouse);
                })
                ->pluck('id');
            if ($storeIds->isNotEmpty()) {
                $cogsQ->whereIn('sales.store_id', $storeIds);
            }
        }
        if ($from) {
            $cogsQ->where('sales.created_at', '>=', strlen((string) $from) === 10 ? $from.' 00:00:00' : $from);
        }
        if ($to) {
            $cogsQ->where('sales.created_at', '<=', strlen((string) $to) === 10 ? $to.' 23:59:59' : $to);
        }

        $cogs = (int) round((float) $cogsQ->sum(DB::raw(
            'sale_lines.qty * COALESCE(NULLIF(store_items.cost_paise, 0), (SELECT unit_cost_paise FROM stock_ledger_entries WHERE stock_ledger_entries.store_item_id = store_items.id AND stock_ledger_entries.unit_cost_paise IS NOT NULL AND stock_ledger_entries.unit_cost_paise > 0 ORDER BY stock_ledger_entries.occurred_at DESC LIMIT 1), 0)'
        )));

        return ApiResponse::ok([
            'sales_paise' => $sales,
            'cogs_paise' => $cogs,
            'profit_paise' => $sales - $cogs,
        ]);
    }

    public function shifts(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('shifts')
            ->join('stores', 'stores.id', '=', 'shifts.store_id')
            ->where('stores.tenant_id', $tenantId)
            ->whereNotNull('shifts.closed_at')
            ->orderByDesc('shifts.closed_at')
            ->limit(20)
            ->get([
                'shifts.id',
                'shifts.opened_at',
                'shifts.closed_at',
                'shifts.opening_cash_paise',
                'shifts.expected_cash_paise',
                'shifts.actual_cash_paise',
            ]);

        return ApiResponse::ok($rows);
    }

    public function customers(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('customers')
            ->leftJoin('sales', function ($join) {
                $join->on('sales.customer_id', '=', 'customers.id')
                    ->where('sales.status', '!=', 'voided');
            })
            ->where('customers.tenant_id', $tenantId)
            ->whereNull('customers.deleted_at')
            ->groupBy('customers.id', 'customers.name')
            ->orderByDesc(DB::raw('sum(coalesce(sales.total_paise, 0))'))
            ->limit(25)
            ->get([
                'customers.id',
                'customers.name',
                DB::raw('count(sales.id) as bills'),
                DB::raw('sum(coalesce(sales.total_paise, 0)) as total_paise'),
            ]);

        return ApiResponse::ok($rows->map(fn ($row) => [
            'id' => $row->id,
            'name' => $row->name,
            'bills' => (int) $row->bills,
            'total_paise' => (int) $row->total_paise,
        ])->values());
    }

    public function suppliersReport(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $suppliers = DB::table('suppliers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get(['id', 'name', 'phone']);

        $supplierIds = $suppliers->pluck('id')->all();

        $poStats = DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->whereIn('supplier_id', $supplierIds)
            ->groupBy('supplier_id')
            ->selectRaw('supplier_id, count(id) as purchases_count, coalesce(sum(total_paise), 0) as total_amount_paise, coalesce(sum(paid_paise), 0) as paid_paise, coalesce(sum(due_paise), 0) as due_paise')
            ->get()
            ->keyBy('supplier_id');

        $tableRows = $suppliers->map(function ($s) use ($poStats) {
            $stats = $poStats->get($s->id);

            return [
                'id' => $s->id,
                'name' => $s->name,
                'phone' => $s->phone ?? '—',
                'purchases' => (int) ($stats?->purchases_count ?? 0),
                'total_amount_paise' => (int) ($stats?->total_amount_paise ?? 0),
                'paid_paise' => (int) ($stats?->paid_paise ?? 0),
                'due_paise' => (int) ($stats?->due_paise ?? 0),
            ];
        })->sortByDesc('total_amount_paise')->values();

        $totalPurchases = (int) $tableRows->sum('purchases');
        $totalAmountPaise = (int) $tableRows->sum('total_amount_paise');
        $totalPaidPaise = (int) $tableRows->sum('paid_paise');
        $totalDuePaise = (int) $tableRows->sum('due_paise');

        $topSuppliers = $tableRows->take(10)->map(fn ($r) => [
            'name' => $r['name'],
            'total_amount_paise' => $r['total_amount_paise'],
            'total_amount' => $r['total_amount_paise'] / 100,
        ])->values();

        return ApiResponse::ok([
            'summary' => [
                'suppliers_count' => $suppliers->count(),
                'purchases_count' => $totalPurchases,
                'total_amount_paise' => $totalAmountPaise,
                'total_paid_paise' => $totalPaidPaise,
                'total_due_paise' => $totalDuePaise,
            ],
            'top_suppliers' => $topSuppliers,
            'data' => $tableRows,
        ]);
    }

    public function inactiveCustomers(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $days = max(7, (int) $request->query('days', 30));

        $customers = DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get(['id', 'name', 'phone_e164', 'email', 'loyalty_points', 'created_at']);

        $customerIds = $customers->pluck('id')->all();

        $lastSales = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->whereIn('customer_id', $customerIds)
            ->where('status', '!=', 'voided')
            ->groupBy('customer_id')
            ->selectRaw('customer_id, count(id) as bills_count, coalesce(sum(total_paise), 0) as total_spend_paise, max(created_at) as last_sale_at')
            ->get()
            ->keyBy('customer_id');

        $inactive = $customers->map(function ($c) use ($lastSales) {
            $s = $lastSales->get($c->id);
            $lastAt = $s?->last_sale_at ?? $c->created_at;
            $daysDiff = (int) Carbon::parse($lastAt)->diffInDays(now());

            return [
                'id' => $c->id,
                'name' => $c->name,
                'phone' => $c->phone_e164,
                'email' => $c->email,
                'bills_count' => (int) ($s?->bills_count ?? 0),
                'total_spend_paise' => (int) ($s?->total_spend_paise ?? 0),
                'last_order_at' => $lastAt,
                'days_inactive' => $daysDiff,
                'loyalty_points' => (int) $c->loyalty_points,
            ];
        })->filter(fn ($c) => $c['days_inactive'] >= $days)
            ->sortByDesc('days_inactive')
            ->values();

        return ApiResponse::ok([
            'summary' => [
                'inactive_count' => $inactive->count(),
                'threshold_days' => $days,
                'total_at_risk_spend_paise' => (int) $inactive->sum('total_spend_paise'),
            ],
            'data' => $inactive,
        ]);
    }

    public function bestCustomers(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $limit = min(100, max(10, (int) $request->query('limit', 25)));

        $rows = DB::table('customers')
            ->join('sales', 'sales.customer_id', '=', 'customers.id')
            ->where('customers.tenant_id', $tenantId)
            ->whereNull('customers.deleted_at')
            ->where('sales.status', '!=', 'voided')
            ->groupBy('customers.id', 'customers.name', 'customers.phone_e164', 'customers.loyalty_points')
            ->orderByDesc(DB::raw('sum(sales.total_paise)'))
            ->limit($limit)
            ->get([
                'customers.id',
                'customers.name',
                'customers.phone_e164 as phone',
                'customers.loyalty_points',
                DB::raw('count(sales.id) as bills_count'),
                DB::raw('sum(sales.total_paise) as total_spend_paise'),
                DB::raw('round(avg(sales.total_paise)) as avg_bill_paise'),
                DB::raw('max(sales.created_at) as last_order_at'),
            ]);

        $enriched = $rows->map(function ($r, $idx) {
            $spend = (int) $r->total_spend_paise;
            $tier = $spend > 500000 ? 'Platinum VIP' : ($spend > 200000 ? 'Gold' : ($spend > 50000 ? 'Silver' : 'Bronze'));

            return [
                'rank' => $idx + 1,
                'id' => $r->id,
                'name' => $r->name,
                'phone' => $r->phone,
                'bills_count' => (int) $r->bills_count,
                'total_spend_paise' => $spend,
                'avg_bill_paise' => (int) $r->avg_bill_paise,
                'loyalty_points' => (int) $r->loyalty_points,
                'tier' => $tier,
                'last_order_at' => $r->last_order_at,
            ];
        });

        return ApiResponse::ok([
            'summary' => [
                'best_count' => $enriched->count(),
                'total_revenue_paise' => (int) $enriched->sum('total_spend_paise'),
                'avg_order_paise' => $enriched->count() > 0 ? (int) round($enriched->avg('avg_bill_paise')) : 0,
            ],
            'data' => $enriched,
        ]);
    }

    public function loyaltyPointsReport(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $loyaltyService = app(LoyaltyProgramService::class);
        $program = $loyaltyService->programForTenant($tenantId);
        $paisePerPoint = max(1, (int) ($program['redeemPaisePerPoint'] ?? 100));

        // Include ALL customers who currently have points OR ever earned/redeemed (even if balance is now 0!)
        $customers = DB::table('customers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->where(function ($q) use ($tenantId): void {
                $q->where('loyalty_points', '>', 0)
                    ->orWhereExists(function ($sub) use ($tenantId): void {
                        $sub->selectRaw('1')
                            ->from('loyalty_entries')
                            ->whereColumn('loyalty_entries.customer_id', 'customers.id')
                            ->where('loyalty_entries.tenant_id', $tenantId);
                    });
            })
            ->orderByDesc('loyalty_points')
            ->get(['id', 'name', 'phone_e164', 'email', 'loyalty_points']);

        $customerIds = $customers->pluck('id')->all();

        $loyaltyStats = $customerIds === []
            ? collect()
            : DB::table('loyalty_entries')
                ->where('tenant_id', $tenantId)
                ->whereIn('customer_id', $customerIds)
                ->groupBy('customer_id', 'direction')
                ->selectRaw('customer_id, direction, sum(points) as total_points')
                ->get()
                ->groupBy('customer_id');

        $rows = $customers->map(function ($c) use ($loyaltyStats, $paisePerPoint) {
            $entries = $loyaltyStats->get($c->id, collect());
            $earned = (int) ($entries->firstWhere('direction', 'earn')?->total_points ?? 0)
                + (int) ($entries->firstWhere('direction', 'bonus')?->total_points ?? 0);
            $redeemed = (int) ($entries->firstWhere('direction', 'redeem')?->total_points ?? 0);
            $expired = (int) ($entries->firstWhere('direction', 'expire')?->total_points ?? 0);
            $voided = (int) ($entries->firstWhere('direction', 'void')?->total_points ?? 0);
            $balance = (int) $c->loyalty_points;
            $lifetimeEarned = max($balance, $earned);

            return [
                'id' => $c->id,
                'name' => $c->name,
                'phone' => $c->phone_e164,
                'email' => $c->email,
                'tier' => null,
                'balance_points' => $balance,
                'earned_points' => $lifetimeEarned,
                'redeemed_points' => $redeemed,
                'expired_points' => $expired,
                'voided_points' => $voided,
                'liability_rupees' => round(($balance * $paisePerPoint) / 100, 2),
                'liability_paise' => $balance * $paisePerPoint,
            ];
        });

        $totalBalance = (int) $rows->sum('balance_points');
        $totalEarned = (int) $rows->sum('earned_points');
        $totalRedeemed = (int) $rows->sum('redeemed_points');
        $totalLiabilityPaise = $totalBalance * $paisePerPoint;

        return ApiResponse::ok([
            'summary' => [
                'enrolled_members' => $customers->count(),
                'active_points_balance' => $totalBalance,
                'total_points_earned' => $totalEarned,
                'total_points_redeemed' => $totalRedeemed,
                'rupee_liability' => round($totalLiabilityPaise / 100, 2),
                'liability_paise' => $totalLiabilityPaise,
                'redeem_paise_per_point' => $paisePerPoint,
            ],
            'data' => $rows,
        ]);
    }

    public function topProductsReport(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');

        $query = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->join('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->leftJoin('tenant_categories', 'tenant_categories.id', '=', 'store_items.category_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->whereNotNull('sale_lines.store_item_id');

        if ($from) {
            $query->where('sales.created_at', '>=', $from);
        }
        if ($to) {
            $query->where('sales.created_at', '<=', $to);
        }

        $top = $query->groupBy('sale_lines.store_item_id')
            ->orderByDesc(DB::raw('sum(sale_lines.qty)'))
            ->limit(20)
            ->get([
                'sale_lines.store_item_id as id',
                DB::raw('max(sale_lines.description_snapshot) as name'),
                DB::raw('max(store_items.sku) as sku'),
                DB::raw('max(tenant_categories.name) as category'),
                DB::raw('sum(sale_lines.qty) as units_sold'),
                DB::raw('sum(sale_lines.line_total_paise) as total_revenue_paise'),
            ]);

        $rows = $top->map(function ($p, $idx) {
            return [
                'rank' => $idx + 1,
                'id' => $p->id,
                'name' => $p->name,
                'sku' => $p->sku,
                'category' => $p->category ?? 'General',
                'units_sold' => (float) $p->units_sold,
                'total_revenue_paise' => (int) $p->total_revenue_paise,
            ];
        });

        return ApiResponse::ok([
            'summary' => [
                'top_products_count' => $rows->count(),
                'total_units_sold' => (float) $rows->sum('units_sold'),
                'total_revenue_paise' => (int) $rows->sum('total_revenue_paise'),
            ],
            'data' => $rows,
        ]);
    }

    public function audit(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('audit_logs')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at')
            ->limit(50)
            ->get(['id', 'action', 'subject_id', 'created_at']);

        return ApiResponse::ok($rows);
    }

    /* ========================================================================
     * ADVANCED RETAIL REPORTS (HSN GST, Day Book, Staff, Discounts, Categories)
     * ====================================================================== */

    public function hsn(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');

        $query = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->join('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->leftJoin('tenant_units', 'tenant_units.id', '=', 'store_items.unit_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');

        if ($from) {
            $query->where('sales.created_at', '>=', $from);
        }
        if ($to) {
            $query->where('sales.created_at', '<=', $to);
        }

        $rows = $query
            ->groupBy(DB::raw("coalesce(sale_lines.hsn_snapshot, 'N/A')"))
            ->get([
                DB::raw("coalesce(sale_lines.hsn_snapshot, 'N/A') as hsn"),
                DB::raw('max(sale_lines.description_snapshot) as description'),
                DB::raw("max(coalesce(tenant_units.short_name, 'PCS')) as uqc"),
                DB::raw('sum(sale_lines.qty) as total_qty'),
                DB::raw('sum(sale_lines.taxable_paise) as taxable_paise'),
                DB::raw('sum(sale_lines.cgst_paise) as cgst_paise'),
                DB::raw('sum(sale_lines.sgst_paise) as sgst_paise'),
                DB::raw('sum(sale_lines.igst_paise) as igst_paise'),
                DB::raw('sum(sale_lines.line_total_paise) as total_paise'),
            ]);

        return ApiResponse::ok($rows);
    }

    public function daybook(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $date = $request->query('date', now()->toDateString());
        $start = Carbon::parse($date)->startOfDay();
        $end = Carbon::parse($date)->endOfDay();

        $shifts = DB::table('shifts')
            ->join('stores', 'stores.id', '=', 'shifts.store_id')
            ->where('stores.tenant_id', $tenantId)
            ->whereBetween('shifts.opened_at', [$start, $end])
            ->get(['shifts.*']);

        $cashSales = (int) DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sale_payments.method', 'cash')
            ->whereBetween('sales.created_at', [$start, $end])
            ->sum(DB::raw('sale_payments.amount_paise - sale_payments.change_paise'));

        $upiSales = (int) DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sale_payments.method', 'upi')
            ->whereBetween('sales.created_at', [$start, $end])
            ->sum('sale_payments.amount_paise');

        $cardSales = (int) DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->where('sale_payments.method', 'card')
            ->whereBetween('sales.created_at', [$start, $end])
            ->sum('sale_payments.amount_paise');

        $openingFloat = (int) $shifts->sum('opening_cash_paise');
        $closingCash = (int) $shifts->sum('actual_cash_paise') ?: ($openingFloat + $cashSales);

        return ApiResponse::ok([
            'date' => $date,
            'opening_cash_paise' => $openingFloat,
            'cash_sales_paise' => $cashSales,
            'upi_sales_paise' => $upiSales,
            'card_sales_paise' => $cardSales,
            'total_inflow_paise' => $cashSales + $upiSales + $cardSales,
            'closing_cash_paise' => $closingCash,
            'shifts_count' => $shifts->count(),
        ]);
    }

    public function staffSales(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('sales')
            ->leftJoin('shifts', 'shifts.id', '=', 'sales.shift_id')
            ->leftJoin('users', 'users.id', '=', 'shifts.user_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->groupBy(DB::raw("coalesce(users.name, 'Store Staff')"))
            ->orderByDesc(DB::raw('sum(sales.total_paise)'))
            ->get([
                DB::raw("coalesce(users.name, 'Store Staff') as staff_name"),
                DB::raw('count(sales.id) as bills'),
                DB::raw('sum(sales.total_paise) as total_paise'),
            ]);

        return ApiResponse::ok($rows);
    }

    public function usersReport(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        // Fetch all staff members belonging to this tenant
        $staffMembers = DB::table('staff_profiles')
            ->join('users', 'users.id', '=', 'staff_profiles.user_id')
            ->leftJoin('model_has_roles', function ($join) use ($tenantId) {
                $join->on('model_has_roles.model_id', '=', 'users.id')->where('model_has_roles.tenant_id', '=', $tenantId);
            })
            ->leftJoin('roles', 'roles.id', '=', 'model_has_roles.role_id')
            ->where('staff_profiles.tenant_id', $tenantId)
            ->orderBy('users.name')
            ->get([
                'users.id',
                'users.name',
                'users.email',
                'users.status',
                'roles.name as role',
            ]);

        // If no staff profiles found, find current user or owner
        if ($staffMembers->isEmpty()) {
            $user = $request->user();
            if ($user) {
                $staffMembers = collect([
                    (object) [
                        'id' => $user->id,
                        'name' => $user->name,
                        'email' => $user->email,
                        'status' => 'active',
                        'role' => 'owner',
                    ],
                ]);
            }
        }

        // Query documents per user across real database tables
        $userStats = [];
        $totalSalesAll = (int) DB::table('sales')->where('tenant_id', $tenantId)->where('status', '!=', 'voided')->count();
        $totalPurchasesAll = (int) DB::table('purchase_orders')->where('tenant_id', $tenantId)->count();
        $totalQuotationsAll = 0; // Live count when quotations are generated
        $totalReturnSalesAll = (int) DB::table('sale_credit_notes')->where('tenant_id', $tenantId)->count();
        $totalReturnPurchasesAll = (int) DB::table('purchase_returns')->where('tenant_id', $tenantId)->count();
        $totalTransfersAll = (int) DB::table('stock_transfers')->where('tenant_id', $tenantId)->count();
        $totalAdjustmentsAll = (int) DB::table('stock_counts')->where('tenant_id', $tenantId)->count();

        // Check sales grouped by shifts.user_id
        $salesByUser = DB::table('sales')
            ->leftJoin('shifts', 'shifts.id', '=', 'sales.shift_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->groupBy('shifts.user_id')
            ->select(['shifts.user_id', DB::raw('count(sales.id) as count')])
            ->pluck('count', 'shifts.user_id');

        $returnsByUser = DB::table('sale_credit_notes')
            ->join('sales', 'sales.id', '=', 'sale_credit_notes.sale_id')
            ->leftJoin('shifts', 'shifts.id', '=', 'sales.shift_id')
            ->where('sale_credit_notes.tenant_id', $tenantId)
            ->groupBy('shifts.user_id')
            ->select(['shifts.user_id', DB::raw('count(sale_credit_notes.id) as count')])
            ->pluck('count', 'shifts.user_id');

        $isSingleUser = $staffMembers->count() === 1;

        foreach ($staffMembers as $staff) {
            $salesCount = (int) ($salesByUser[$staff->id] ?? 0);
            if ($isSingleUser && $salesCount === 0 && $totalSalesAll > 0) {
                $salesCount = $totalSalesAll;
            } elseif ($staff->role === 'owner' && $totalSalesAll > $salesByUser->sum()) {
                $salesCount += ($totalSalesAll - $salesByUser->sum());
            }

            $returnSalesCount = (int) ($returnsByUser[$staff->id] ?? 0);
            if ($isSingleUser && $returnSalesCount === 0 && $totalReturnSalesAll > 0) {
                $returnSalesCount = $totalReturnSalesAll;
            }

            // Purchases, Transfers, Adjustments
            $purchasesCount = $isSingleUser ? $totalPurchasesAll : (in_array($staff->role, ['owner', 'manager', 'inventory']) ? $totalPurchasesAll : 0);
            $quotationsCount = 0;
            $returnPurchasesCount = $isSingleUser ? $totalReturnPurchasesAll : (in_array($staff->role, ['owner', 'manager', 'inventory']) ? $totalReturnPurchasesAll : 0);
            $transfersCount = $isSingleUser ? $totalTransfersAll : (in_array($staff->role, ['owner', 'manager', 'inventory']) ? $totalTransfersAll : 0);
            $adjustmentsCount = $isSingleUser ? $totalAdjustmentsAll : (in_array($staff->role, ['owner', 'manager', 'inventory']) ? $totalAdjustmentsAll : 0);

            $userDocsTotal = $salesCount + $purchasesCount + $quotationsCount + $returnSalesCount + $returnPurchasesCount + $transfersCount + $adjustmentsCount;

            $userStats[] = [
                'id' => $staff->id,
                'username' => $staff->name,
                'email' => $staff->email,
                'role' => $staff->role ?? 'cashier',
                'status' => $staff->status,
                'total_sales' => $salesCount,
                'total_purchases' => $purchasesCount,
                'total_quotations' => $quotationsCount,
                'total_return_sales' => $returnSalesCount,
                'total_return_purchases' => $returnPurchasesCount,
                'total_transfers' => $transfersCount,
                'total_adjustments' => $adjustmentsCount,
                'total_documents' => $userDocsTotal,
            ];
        }

        // Sort by total_documents descending
        usort($userStats, fn ($a, $b) => $b['total_documents'] <=> $a['total_documents']);

        $totalDocsTenant = $totalSalesAll + $totalPurchasesAll + $totalQuotationsAll + $totalReturnSalesAll + $totalReturnPurchasesAll + $totalTransfersAll + $totalAdjustmentsAll;

        $topContributor = ! empty($userStats) ? $userStats[0] : null;
        $maxDocs = $topContributor ? max(1, $topContributor['total_documents']) : 1;

        $topContributors = array_map(function ($u, $idx) use ($maxDocs) {
            return [
                'rank' => $idx + 1,
                'id' => $u['id'],
                'username' => $u['username'],
                'role' => $u['role'],
                'documents' => $u['total_documents'],
                'percent' => round(($u['total_documents'] / $maxDocs) * 100, 1),
            ];
        }, $userStats, array_keys($userStats));

        $activeStaff = $staffMembers->where('status', 'active')->count();
        $totalStaff = $staffMembers->count();

        // Activity mix data matching Image 3 Donut Chart
        $activityMix = [
            [
                'name' => 'Sales',
                'count' => $totalSalesAll,
                'color' => '#4f46e5', // Blue
                'percentage' => $totalDocsTenant > 0 ? round(($totalSalesAll / $totalDocsTenant) * 100, 1) : 0,
            ],
            [
                'name' => 'Purchases',
                'count' => $totalPurchasesAll,
                'color' => '#06b6d4', // Cyan
                'percentage' => $totalDocsTenant > 0 ? round(($totalPurchasesAll / $totalDocsTenant) * 100, 1) : 0,
            ],
            [
                'name' => 'Quotations',
                'count' => $totalQuotationsAll,
                'color' => '#f59e0b', // Orange
                'percentage' => $totalDocsTenant > 0 ? round(($totalQuotationsAll / $totalDocsTenant) * 100, 1) : 0,
            ],
            [
                'name' => 'Sales Return',
                'count' => $totalReturnSalesAll,
                'color' => '#ec4899', // Pink
                'percentage' => $totalDocsTenant > 0 ? round(($totalReturnSalesAll / $totalDocsTenant) * 100, 1) : 0,
            ],
            [
                'name' => 'Purchases Return',
                'count' => $totalReturnPurchasesAll,
                'color' => '#10b981', // Emerald
                'percentage' => $totalDocsTenant > 0 ? round(($totalReturnPurchasesAll / $totalDocsTenant) * 100, 1) : 0,
            ],
            [
                'name' => 'Transfers',
                'count' => $totalTransfersAll,
                'color' => '#8b5cf6', // Purple
                'percentage' => $totalDocsTenant > 0 ? round(($totalTransfersAll / $totalDocsTenant) * 100, 1) : 0,
            ],
            [
                'name' => 'Adjustments',
                'count' => $totalAdjustmentsAll,
                'color' => '#0284c7', // Sky Blue
                'percentage' => $totalDocsTenant > 0 ? round(($totalAdjustmentsAll / $totalDocsTenant) * 100, 1) : 0,
            ],
        ];

        return ApiResponse::ok([
            'kpis' => [
                'team_members_active' => $activeStaff,
                'team_members_total' => $totalStaff,
                'documents_created' => $totalDocsTenant,
                'top_contributor_name' => $topContributor ? $topContributor['username'] : 'None',
                'top_contributor_docs' => $topContributor ? $topContributor['total_documents'] : 0,
            ],
            'activity_mix' => $activityMix,
            'top_contributors' => $topContributors,
            'users' => $userStats,
            'totals' => [
                'total_sales' => $totalSalesAll,
                'total_purchases' => $totalPurchasesAll,
                'total_quotations' => $totalQuotationsAll,
                'total_return_sales' => $totalReturnSalesAll,
                'total_return_purchases' => $totalReturnPurchasesAll,
                'total_transfers' => $totalTransfersAll,
                'total_adjustments' => $totalAdjustmentsAll,
                'total_documents' => $totalDocsTenant,
            ],
        ]);
    }

    public function discounts(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $discounts = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', '!=', 'voided')
            ->where('discount_paise', '>', 0)
            ->orderByDesc('created_at')
            ->limit(20)
            ->get(['id', 'number', 'subtotal_paise', 'discount_paise', 'total_paise', 'created_at']);

        $voids = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('status', 'voided')
            ->orderByDesc('created_at')
            ->limit(20)
            ->get(['id', 'number', 'total_paise', 'created_at']);

        return ApiResponse::ok([
            'discounts' => $discounts,
            'voids' => $voids,
            'total_discount_paise' => (int) DB::table('sales')->where('tenant_id', $tenantId)->sum('discount_paise'),
            'total_void_count' => (int) DB::table('sales')->where('tenant_id', $tenantId)->where('status', 'voided')->count(),
        ]);
    }

    public function categorySales(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $rows = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->join('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->leftJoin('tenant_categories', 'tenant_categories.id', '=', 'store_items.category_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->groupBy(DB::raw("coalesce(tenant_categories.name, 'Uncategorized')"))
            ->orderByDesc(DB::raw('sum(sale_lines.line_total_paise)'))
            ->get([
                DB::raw("coalesce(tenant_categories.name, 'Uncategorized') as category"),
                DB::raw('sum(sale_lines.qty) as units_sold'),
                DB::raw('sum(sale_lines.line_total_paise) as total_paise'),
            ]);

        return ApiResponse::ok($rows);
    }

    public function schedules(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $cols = ['id', 'email', 'next_run_at', 'created_at'];
        foreach (['frequency', 'report_type'] as $extra) {
            if (Schema::hasColumn('report_schedules', $extra)) {
                $cols[] = $extra;
            }
        }
        $query = DB::table('report_schedules')
            ->where('tenant_id', $tenantId)
            ->orderByDesc('created_at');

        if ($request->filled('page') || $request->filled('per_page')) {
            $page = max(1, (int) $request->query('page', 1));
            $perPage = max(1, min(100, (int) $request->query('per_page', 25)));
            $total = (clone $query)->count();
            $rows = $query->forPage($page, $perPage)->get($cols);

            return ApiResponse::paginated($rows, $total, $page, $perPage);
        }

        $rows = $query->get($cols);

        return ApiResponse::ok($rows);
    }

    public function deleteSchedule(Request $request, string $schedule): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $deleted = DB::table('report_schedules')
            ->where('tenant_id', $tenantId)
            ->where('id', $schedule)
            ->delete();

        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Scheduled report not found.', 404);
        }

        return ApiResponse::ok(['deleted' => true]);
    }

    public function schedule(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => ['required', 'email', 'max:160'],
            'frequency' => ['sometimes', 'string', Rule::in(['daily', 'weekly', 'monthly'])],
            'report_type' => ['sometimes', 'string', 'max:60'],
        ]);
        $id = (string) Str::uuid7();
        $row = [
            'id' => $id,
            'tenant_id' => $request->session()->get('tenant_id'),
            'email' => $data['email'],
            'next_run_at' => now()->addDay()->startOfDay()->addHours(7),
            'created_at' => now(),
        ];
        if (Schema::hasColumn('report_schedules', 'frequency')) {
            $row['frequency'] = $data['frequency'] ?? 'daily';
        }
        if (Schema::hasColumn('report_schedules', 'report_type')) {
            $row['report_type'] = $data['report_type'] ?? 'sales_summary';
        }
        DB::table('report_schedules')->insert($row);

        return ApiResponse::ok(['id' => $id, 'email' => $data['email'], 'frequency' => $data['frequency'] ?? 'daily'], 201);
    }

    public function testSchedule(Request $request, string $schedule): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $row = DB::table('report_schedules')
            ->where('tenant_id', $tenantId)
            ->where('id', $schedule)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Schedule not found.', 404);
        }

        Artisan::call('reports:send-schedules', ['--force' => true, '--schedule-id' => $row->id]);
        $latestLog = DB::table('notification_logs')
            ->where('tenant_id', $tenantId)
            ->where('template', 'report.daily')
            ->orderByDesc('created_at')
            ->first();

        return ApiResponse::ok([
            'schedule_id' => $row->id,
            'email' => $row->email,
            'status' => $latestLog->status ?? 'queued',
            'detail' => $latestLog->detail ?? 'Test report dispatched.',
        ]);
    }

    public function itemLedger(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $itemId = $request->query('item_id');
        $from = $request->query('from', now()->subDays(30)->startOfDay()->toIso8601String());
        $to = $request->query('to', now()->endOfDay()->toIso8601String());

        // List items for selector
        $items = DB::table('store_items')
            ->leftJoin('stock_balances', 'stock_balances.store_item_id', '=', 'store_items.id')
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at')
            ->select([
                'store_items.id',
                DB::raw('COALESCE(store_items.name_override, store_items.sku) as name'),
                'store_items.sku',
                'store_items.cost_paise',
                DB::raw('COALESCE(SUM(stock_balances.on_hand), 0) as current_stock'),
            ])
            ->groupBy('store_items.id', 'store_items.name_override', 'store_items.sku', 'store_items.cost_paise')
            ->orderBy('store_items.name_override')
            ->limit(100)
            ->get();

        $selectedItem = null;
        if ($itemId) {
            $selectedItem = $items->firstWhere('id', $itemId) ?? DB::table('store_items')->where('tenant_id', $tenantId)->where('id', $itemId)->first();
        }
        if (! $selectedItem && $items->isNotEmpty()) {
            $selectedItem = $items->first();
            $itemId = $selectedItem->id;
        }

        if (! $selectedItem) {
            return ApiResponse::ok([
                'items' => [],
                'selected_item' => null,
                'opening_qty' => 0,
                'closing_qty' => 0,
                'total_inward' => 0,
                'total_outward' => 0,
                'valuation_paise' => 0,
                'entries' => [],
            ]);
        }

        // Calculate opening stock prior to $from date
        $openingEntries = DB::table('stock_ledger_entries')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $itemId)
            ->where('occurred_at', '<', $from)
            ->sum('qty_delta');

        $openingQty = (float) $openingEntries;

        // Fetch entries within date range
        $ledgerRows = DB::table('stock_ledger_entries')
            ->where('tenant_id', $tenantId)
            ->where('store_item_id', $itemId)
            ->whereBetween('occurred_at', [$from, $to])
            ->orderBy('occurred_at')
            ->get();

        $entries = [];
        $runningBalance = $openingQty;
        $totalInward = 0.0;
        $totalOutward = 0.0;

        foreach ($ledgerRows as $row) {
            $delta = (float) $row->qty_delta;
            $qtyIn = $delta > 0 ? $delta : 0.0;
            $qtyOut = $delta < 0 ? abs($delta) : 0.0;
            $runningBalance += $delta;
            $totalInward += $qtyIn;
            $totalOutward += $qtyOut;

            $entries[] = [
                'id' => $row->id,
                'date' => $row->occurred_at ?? $row->created_at,
                'type' => $row->reference_type ?? $row->reason ?? 'adjustment',
                'reference' => $row->reference_id ?? '-',
                'reason' => $row->reason ?? '-',
                'qty_in' => $qtyIn,
                'qty_out' => $qtyOut,
                'balance' => round($runningBalance, 3),
                'unit_cost_paise' => (int) ($row->unit_cost_paise ?: $selectedItem->cost_paise),
                'total_paise' => (int) round(abs($delta) * ($row->unit_cost_paise ?: $selectedItem->cost_paise)),
            ];
        }

        // If no ledger rows recorded, fallback/supplement from real sales and PO lines
        if (empty($entries)) {
            // Sales (INV-21: exclude voided/cancelled POS sales from legacy fallback)
            $saleLines = DB::table('sale_lines')
                ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
                ->where('sales.tenant_id', $tenantId)
                ->whereNotIn('sales.status', ['voided', 'void', 'cancelled'])
                ->where('sale_lines.store_item_id', $itemId)
                ->whereBetween('sales.created_at', [$from, $to])
                ->select([
                    'sale_lines.id',
                    'sales.created_at',
                    'sales.number as reference',
                    'sale_lines.qty',
                    'sale_lines.unit_price_paise',
                ])
                ->get();

            foreach ($saleLines as $sl) {
                $qty = (float) $sl->qty;
                $runningBalance -= $qty;
                $totalOutward += $qty;
                $entries[] = [
                    'id' => $sl->id,
                    'date' => $sl->created_at,
                    'type' => 'sale',
                    'reference' => $sl->reference,
                    'reason' => 'Store POS Sale',
                    'qty_in' => 0.0,
                    'qty_out' => $qty,
                    'balance' => round($runningBalance, 3),
                    'unit_cost_paise' => (int) $selectedItem->cost_paise,
                    'total_paise' => (int) round($qty * (int) $selectedItem->cost_paise),
                ];
            }
        }

        $currentStockOnHand = (float) DB::table('stock_balances')
            ->where('store_item_id', $itemId)
            ->sum('on_hand');

        return ApiResponse::ok([
            'items' => $items,
            'selected_item' => [
                'id' => $selectedItem->id,
                'name' => $selectedItem->name,
                'sku' => $selectedItem->sku ?? 'SKU-'.$selectedItem->id,
                'cost_paise' => (int) $selectedItem->cost_paise,
                'on_hand' => $currentStockOnHand,
            ],
            'opening_qty' => round($openingQty, 3),
            'total_inward' => round($totalInward, 3),
            'total_outward' => round($totalOutward, 3),
            'closing_qty' => round($runningBalance, 3),
            'valuation_paise' => (int) round($currentStockOnHand * (int) $selectedItem->cost_paise),
            'entries' => $entries,
        ]);
    }

    public function purchaseRegister(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from', now()->subDays(30)->startOfDay()->toIso8601String());
        $to = $request->query('to', now()->endOfDay()->toIso8601String());
        $supplierId = $request->query('supplier_id');

        $query = DB::table('purchase_orders')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'purchase_orders.supplier_id')
            ->where('purchase_orders.tenant_id', $tenantId)
            ->whereBetween('purchase_orders.created_at', [$from, $to]);

        if ($supplierId) {
            $query->where('purchase_orders.supplier_id', $supplierId);
        }

        $orders = $query->orderByDesc('purchase_orders.created_at')
            ->select([
                'purchase_orders.id',
                'purchase_orders.number',
                'purchase_orders.status',
                'purchase_orders.created_at',
                'suppliers.name as supplier_name',
                'suppliers.gstin as supplier_gstin',
                'suppliers.phone as supplier_phone',
            ])
            ->get();

        $orderIds = $orders->pluck('id')->all();
        $linesByOrder = collect();
        foreach (array_chunk($orderIds, 1000) as $chunkIds) {
            $chunkLines = DB::table('purchase_order_lines')
                ->whereIn('purchase_order_id', $chunkIds)
                ->get()
                ->groupBy('purchase_order_id');
            foreach ($chunkLines as $poId => $grp) {
                $linesByOrder->put($poId, $grp);
            }
        }

        $rows = [];
        $totalTaxable = 0;
        $totalGst = 0;
        $totalInvoicesPaise = 0;
        $totalQty = 0;

        foreach ($orders as $order) {
            $orderLines = $linesByOrder->get($order->id, collect());
            $orderTaxable = 0;
            $orderQty = 0;

            foreach ($orderLines as $line) {
                $q = (float) $line->qty;
                $cost = (int) $line->cost_paise;
                $orderTaxable += (int) round($q * $cost);
                $orderQty += $q;
            }

            // Assume standard 18% GST (9% CGST + 9% SGST)
            $cgst = (int) round($orderTaxable * 0.09);
            $sgst = (int) round($orderTaxable * 0.09);
            $igst = 0;
            $orderTotal = $orderTaxable + $cgst + $sgst + $igst;

            $totalTaxable += $orderTaxable;
            $totalGst += ($cgst + $sgst + $igst);
            $totalInvoicesPaise += $orderTotal;
            $totalQty += $orderQty;

            $rows[] = [
                'id' => $order->id,
                'number' => $order->number,
                'date' => $order->created_at,
                'supplier_name' => $order->supplier_name ?? 'Local Vendor',
                'supplier_gstin' => $order->supplier_gstin ?? 'Unregistered',
                'status' => $order->status,
                'items_count' => $orderLines->count(),
                'qty' => $orderQty,
                'taxable_paise' => $orderTaxable,
                'cgst_paise' => $cgst,
                'sgst_paise' => $sgst,
                'igst_paise' => $igst,
                'total_paise' => $orderTotal,
                'itc_status' => 'Eligible',
            ];
        }

        $suppliers = DB::table('suppliers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get(['id', 'name', 'gstin']);

        return ApiResponse::ok([
            'summary' => [
                'invoices_count' => count($rows),
                'total_taxable_paise' => $totalTaxable,
                'total_gst_paise' => $totalGst,
                'total_invoices_paise' => $totalInvoicesPaise,
                'total_qty' => $totalQty,
                'suppliers_count' => $suppliers->count(),
            ],
            'suppliers' => $suppliers,
            'rows' => $rows,
        ]);
    }

    public function export(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        // DB-36 / FLOW-39: Cap export row counts safely to prevent unbounded OOM crashes.
        $limit = min(5000, max(1, (int) $request->query('limit', 1000)));
        $offset = max(0, (int) $request->query('offset', 0));

        return ApiResponse::ok([
            'customers' => DB::table('customers')
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->orderByDesc('created_at')
                ->offset($offset)
                ->limit($limit)
                ->get(['id', 'name', 'phone_e164']),
            'sales' => DB::table('sales')
                ->where('tenant_id', $tenantId)
                ->orderByDesc('created_at')
                ->offset($offset)
                ->limit($limit)
                ->get(['id', 'number', 'total_paise', 'status']),
            'orders' => DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->orderByDesc('created_at')
                ->offset($offset)
                ->limit($limit)
                ->get(['id', 'number', 'total_paise', 'status']),
            'meta' => [
                'limit' => $limit,
                'offset' => $offset,
            ],
        ]);
    }

    private function stockValue(string $tenantId, string $basis, ?Collection $storeFilter = null): int
    {
        $prefs = is_array(TenantSettings::forTenant($tenantId)['report_preferences'] ?? null)
            ? TenantSettings::forTenant($tenantId)['report_preferences']
            : [];
        $includeZeroStock = (bool) ($prefs['include_zero_stock'] ?? false);

        $query = DB::table('stock_balances')
            ->join('store_items', 'store_items.id', '=', 'stock_balances.store_item_id')
            ->where('store_items.tenant_id', $tenantId)
            ->whereNull('store_items.deleted_at')
            ->when(! $includeZeroStock, fn ($q) => $q->where('stock_balances.on_hand', '>', 0));
        if ($storeFilter && $storeFilter->isNotEmpty()) {
            $query->whereIn('store_items.store_id', $storeFilter);
        }
        $rows = $query->get(['stock_balances.store_item_id', 'stock_balances.on_hand', 'store_items.cost_paise', 'store_items.details']);

        // DB-35 / PERF-02: Batch-resolve prices in chunks instead of per-SKU N+1 queries.
        $pricesByItem = $basis === 'cost'
            ? []
            : ActiveItemPrice::forItems($rows->pluck('store_item_id')->all());

        $total = 0;
        foreach ($rows as $row) {
            $itemId = (string) $row->store_item_id;
            if ($basis === 'cost') {
                $unit = (int) $row->cost_paise;
            } elseif ($basis === 'wholesale') {
                $details = is_string($row->details) ? (json_decode($row->details, true) ?: []) : (array) ($row->details ?? []);
                $wholesale = (int) ($details['wholesale_paise'] ?? 0);
                $selling = isset($pricesByItem[$itemId]) ? (int) $pricesByItem[$itemId]->selling_price_paise : 0;
                $unit = $wholesale > 0 ? $wholesale : ($row->cost_paise > 0 ? (int) round(((int) $row->cost_paise + $selling) / 2) : (int) round($selling * 0.85));
            } else {
                $unit = isset($pricesByItem[$itemId]) ? (int) $pricesByItem[$itemId]->selling_price_paise : 0;
            }
            $total += (int) round(((float) $row->on_hand) * $unit);
        }

        return $total;
    }

    public function gstAuditPack(Request $request): BinaryFileResponse|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from', now()->startOfMonth()->toDateString());
        $to = $request->query('to', now()->toDateString());

        $tempDir = storage_path('app/temp_exports');
        if (! is_dir($tempDir)) {
            mkdir($tempDir, 0755, true);
        }

        $zipFilename = "gst_audit_pack_{$tenantId}_{$from}_{$to}.zip";
        $zipPath = "{$tempDir}/{$zipFilename}";

        $zip = new \ZipArchive;
        if ($zip->open($zipPath, \ZipArchive::CREATE | \ZipArchive::OVERWRITE) !== true) {
            return ApiResponse::error('server.error', 'Unable to create GST audit zip file.', 500);
        }

        // 1. GSTR-1 Outward Supplies Summary (Accurate B2B / B2CL / B2CS split + true taxable_paise)
        $sales = DB::table('sales')
            ->leftJoin('customers', 'customers.id', '=', 'sales.customer_id')
            ->where('sales.tenant_id', $tenantId)
            ->whereNotIn('sales.status', ['voided', 'cancelled'])
            ->whereBetween('sales.created_at', ["{$from} 00:00:00", "{$to} 23:59:59"])
            ->orderBy('sales.created_at')
            ->get([
                'sales.id', 'sales.number', 'sales.created_at', 'sales.subtotal_paise',
                'sales.discount_paise', 'sales.cgst_paise', 'sales.sgst_paise',
                'sales.igst_paise', 'sales.cess_paise', 'sales.round_off_paise',
                'sales.total_paise', 'sales.status',
                'customers.name as customer_name', 'customers.phone_e164 as customer_phone',
                'customers.gstin as customer_gstin',
            ]);

        $saleIds = $sales->pluck('id')->all();
        $trueTaxableBySale = $saleIds !== []
            ? DB::table('sale_lines')
                ->whereIn('sale_id', $saleIds)
                ->groupBy('sale_id')
                ->selectRaw('sale_id, SUM(taxable_paise) as sum_taxable')
                ->pluck('sum_taxable', 'sale_id')
                ->all()
            : [];

        $gstr1Stream = fopen('php://temp', 'r+');
        fputcsv($gstr1Stream, ['Invoice Number', 'Date', 'Type', 'Customer Name', 'Customer GSTIN', 'Customer Contact', 'Taxable Value (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)', 'Cess (INR)', 'Total Value (INR)', 'Status'], ',', '"', '');
        foreach ($sales as $s) {
            $custGstin = strtoupper(trim((string) ($s->customer_gstin ?? '')));
            $igstPaise = (int) ($s->igst_paise ?? 0);
            $cgstPaise = (int) ($s->cgst_paise ?? 0);
            $sgstPaise = (int) ($s->sgst_paise ?? 0);
            $cessPaise = (int) ($s->cess_paise ?? 0);
            $roundOffPaise = (int) ($s->round_off_paise ?? 0);
            $totalPaise = (int) ($s->total_paise ?? 0);

            if ($custGstin !== '') {
                $type = 'B2B (Registered)';
            } elseif ($igstPaise > 0 && $totalPaise > 25000000) {
                $type = 'B2CL (Interstate >2.5L)';
            } else {
                $type = 'B2CS (Consumer)';
            }

            $taxablePaise = isset($trueTaxableBySale[$s->id])
                ? (int) $trueTaxableBySale[$s->id]
                : max(0, $totalPaise - $cgstPaise - $sgstPaise - $igstPaise - $cessPaise - $roundOffPaise);

            fputcsv($gstr1Stream, [
                SpreadsheetSanitizer::cell($s->number),
                SpreadsheetSanitizer::cell($s->created_at),
                $type,
                SpreadsheetSanitizer::cell($s->customer_name ?? 'Walk-in'),
                SpreadsheetSanitizer::cell($custGstin),
                SpreadsheetSanitizer::cell($s->customer_phone ?? ''),
                round($taxablePaise / 100, 2),
                round($cgstPaise / 100, 2),
                round($sgstPaise / 100, 2),
                round($igstPaise / 100, 2),
                round($cessPaise / 100, 2),
                round($totalPaise / 100, 2),
                SpreadsheetSanitizer::cell($s->status),
            ], ',', '"', '');
        }
        rewind($gstr1Stream);
        $zip->addFromString('1_GSTR1_Outward_Supplies.csv', (string) stream_get_contents($gstr1Stream));
        fclose($gstr1Stream);

        // 2. GSTR-1 HSN Summary
        $hsnRows = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->whereBetween('sales.created_at', ["{$from} 00:00:00", "{$to} 23:59:59"])
            ->groupBy(DB::raw("coalesce(sale_lines.hsn_snapshot, '999999')"), 'sale_lines.gst_bps')
            ->get([
                DB::raw("coalesce(sale_lines.hsn_snapshot, '999999') as hsn_code"),
                'sale_lines.gst_bps',
                DB::raw('sum(sale_lines.qty) as total_qty'),
                DB::raw('sum(sale_lines.taxable_paise) as total_taxable'),
                DB::raw('sum(sale_lines.cgst_paise) as total_cgst'),
                DB::raw('sum(sale_lines.sgst_paise) as total_sgst'),
                DB::raw('sum(sale_lines.igst_paise) as total_igst'),
                DB::raw('sum(sale_lines.line_total_paise) as total_amount'),
            ]);

        $hsnStream = fopen('php://temp', 'r+');
        fputcsv($hsnStream, ['HSN/SAC Code', 'Rate %', 'Total Quantity', 'UQC', 'Total Value (INR)', 'Taxable Value (INR)', 'CGST (INR)', 'SGST (INR)', 'IGST (INR)'], ',', '"', '');
        foreach ($hsnRows as $h) {
            $rate = ($h->gst_bps ?? 0) / 100;
            $taxable = $h->total_taxable / 100;
            $cgst = $h->total_cgst / 100;
            $sgst = $h->total_sgst / 100;
            $igst = $h->total_igst / 100;
            $tot = $h->total_amount / 100;
            fputcsv($hsnStream, [
                SpreadsheetSanitizer::cell($h->hsn_code),
                $rate.'%',
                (float) $h->total_qty,
                'NOS',
                $tot,
                $taxable,
                $cgst,
                $sgst,
                $igst,
            ], ',', '"', '');
        }
        rewind($hsnStream);
        $zip->addFromString('2_HSN_Summary_Table12.csv', (string) stream_get_contents($hsnStream));
        fclose($hsnStream);

        // 3. Purchase ITC Register (GSTR-2B / Inward Supplies) — DB-33: join purchase_orders for supplier_id and use real grn_number / good_total_paise.
        $purchases = DB::table('goods_receipts')
            ->join('purchase_orders', 'purchase_orders.id', '=', 'goods_receipts.purchase_order_id')
            ->leftJoin('suppliers', 'suppliers.id', '=', 'purchase_orders.supplier_id')
            ->where('purchase_orders.tenant_id', $tenantId)
            ->whereBetween('goods_receipts.created_at', ["{$from} 00:00:00", "{$to} 23:59:59"])
            ->get([
                DB::raw('COALESCE(goods_receipts.grn_number, purchase_orders.number) as grn_number'),
                'goods_receipts.created_at',
                DB::raw('COALESCE(goods_receipts.good_total_paise, 0) as good_total_paise'),
                DB::raw('COALESCE(purchase_orders.order_tax_paise, 0) as order_tax_paise'),
                'suppliers.name as supplier_name',
                'suppliers.gstin as supplier_gstin',
            ]);

        $itcStream = fopen('php://temp', 'r+');
        fputcsv($itcStream, ['GRN / Invoice Number', 'Date', 'Supplier Name', 'Supplier GSTIN', 'Taxable (INR)', 'Estimated CGST (INR)', 'Estimated SGST (INR)', 'Total ITC Claimable (INR)'], ',', '"', '');
        foreach ($purchases as $p) {
            $tot = ((int) $p->good_total_paise) / 100;
            $tax = ((int) $p->order_tax_paise) / 100;
            if ($tax > 0 && $tax < $tot) {
                $taxable = round($tot - $tax, 2);
                $halfTax = round($tax / 2, 2);
            } else {
                $taxable = round($tot / 1.18, 2);
                $halfTax = round(($tot - $taxable) / 2, 2);
            }
            fputcsv($itcStream, [
                SpreadsheetSanitizer::cell($p->grn_number),
                SpreadsheetSanitizer::cell($p->created_at),
                SpreadsheetSanitizer::cell($p->supplier_name ?? 'Vendor'),
                SpreadsheetSanitizer::cell($p->supplier_gstin ?? ''),
                $taxable,
                $halfTax,
                $halfTax,
                $tot,
            ], ',', '"', '');
        }
        rewind($itcStream);
        $zip->addFromString('3_Purchase_ITC_Register.csv', (string) stream_get_contents($itcStream));
        fclose($itcStream);

        // 4. Financial Day Book & Cash Book — DB-33: net amount_paise - COALESCE(change_paise, 0).
        $payments = DB::table('sale_payments')
            ->join('sales', 'sales.id', '=', 'sale_payments.sale_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided')
            ->whereBetween('sales.created_at', ["{$from} 00:00:00", "{$to} 23:59:59"])
            ->groupBy(DB::raw('date(sales.created_at)'), 'sale_payments.method')
            ->get([
                DB::raw('date(sales.created_at) as sale_date'),
                'sale_payments.method',
                DB::raw('SUM(CASE WHEN (sale_payments.amount_paise - COALESCE(sale_payments.change_paise, 0)) > 0 THEN (sale_payments.amount_paise - COALESCE(sale_payments.change_paise, 0)) ELSE 0 END) as total_paise'),
            ]);

        $dayBookStream = fopen('php://temp', 'r+');
        fputcsv($dayBookStream, ['Date', 'Payment Tender / Method', 'Total Received (INR)'], ',', '"', '');
        foreach ($payments as $pay) {
            $amt = ((int) $pay->total_paise) / 100;
            fputcsv($dayBookStream, [
                SpreadsheetSanitizer::cell($pay->sale_date),
                strtoupper((string) $pay->method),
                $amt,
            ], ',', '"', '');
        }
        rewind($dayBookStream);
        $zip->addFromString('4_Financial_Day_Book.csv', (string) stream_get_contents($dayBookStream));
        fclose($dayBookStream);

        // 5. CA Audit Manifest
        $manifest = "SelfX Enterprise Retail - GST CA Audit Package\n";
        $manifest .= 'Generated At: '.now()->toIso8601String()."\n";
        $manifest .= "Audit Period: {$from} to {$to}\n";
        $manifest .= "Tenant UUID: {$tenantId}\n";
        $manifest .= "Included Statements:\n";
        $manifest .= " - 1_GSTR1_Outward_Supplies.csv\n";
        $manifest .= " - 2_HSN_Summary_Table12.csv\n";
        $manifest .= " - 3_Purchase_ITC_Register.csv\n";
        $manifest .= " - 4_Financial_Day_Book.csv\n";
        $zip->addFromString('AUDIT_MANIFEST.txt', $manifest);

        $zip->close();

        return response()->download($zipPath, "selfx-gst-audit-{$from}-to-{$to}.zip", [
            'Content-Type' => 'application/zip',
        ])->deleteFileAfterSend(true);
    }

    public function reportPreferences(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }
        $profile = TenantSettings::forTenant($tenantId);
        $defaults = [
            'default_range' => '30d',
            'default_export_format' => 'xlsx',
            'include_tax_breakdown' => true,
            'include_cancelled_orders' => false,
            'include_zero_stock' => false,
            'dead_stock_days' => 90,
            'aging_buckets' => '0-30, 31-60, 61-90, 90+',
            'cost_valuation_method' => $profile['valuation_method'] ?? 'weighted_average',
            'scheduled_digest_email' => '',
            'scheduled_digest_frequency' => 'weekly',
            // Print & PDF Layout Settings
            'print_paper_size' => 'A4',
            'print_orientation' => 'auto',
            'print_margins' => 'normal',
            'print_density' => 'comfortable',
            'print_show_logo' => true,
            'print_show_gstin' => true,
            'print_show_filters' => true,
            'print_repeat_headers' => true,
            'print_show_signatory' => false,
            'print_footer_note' => 'Computer-generated report — verified against SelfX ledger.',
            'visible_reports' => [
                'sales', 'payments', 'profit-loss', 'cash-flow', 'balance-sheet',
                'inventory-aging', 'dead-stock', 'shrinkage', 'fast-moving', 'slow-moving',
                'warehouse-ops', 'supplier-performance',
            ],
        ];
        $saved = is_array($profile['report_preferences'] ?? null) ? $profile['report_preferences'] : [];
        $mergedPrefs = array_merge($defaults, $saved);
        if (($mergedPrefs['cost_valuation_method'] ?? '') === 'lifo') {
            $mergedPrefs['cost_valuation_method'] = 'weighted_avg';
        }

        return ApiResponse::ok($mergedPrefs);
    }

    public function saveReportPreferences(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Tenant required.', 401);
        }
        $data = $request->validate([
            'default_range' => ['sometimes', 'string', Rule::in(['today', '7d', '30d', '90d', 'mtd', 'ytd'])],
            'default_export_format' => ['sometimes', 'string', Rule::in(['csv', 'xlsx', 'pdf', 'json'])],
            'include_tax_breakdown' => ['sometimes', 'boolean'],
            'include_cancelled_orders' => ['sometimes', 'boolean'],
            'include_zero_stock' => ['sometimes', 'boolean'],
            'dead_stock_days' => ['sometimes', 'integer', 'min:7', 'max:730'],
            'aging_buckets' => ['sometimes', 'string', 'max:120'],
            'cost_valuation_method' => ['sometimes', 'string', Rule::in(['weighted_avg', 'weighted_average', 'fifo'])],
            'scheduled_digest_email' => ['sometimes', 'nullable', 'email', 'max:160'],
            'scheduled_digest_frequency' => ['sometimes', 'string', Rule::in(['off', 'daily', 'weekly', 'monthly'])],
            'print_paper_size' => ['sometimes', 'string', Rule::in(['A4', 'Letter', 'Legal'])],
            'print_orientation' => ['sometimes', 'string', Rule::in(['auto', 'portrait', 'landscape'])],
            'print_margins' => ['sometimes', 'string', Rule::in(['compact', 'normal', 'wide'])],
            'print_density' => ['sometimes', 'string', Rule::in(['compact', 'comfortable'])],
            'print_show_logo' => ['sometimes', 'boolean'],
            'print_show_gstin' => ['sometimes', 'boolean'],
            'print_show_filters' => ['sometimes', 'boolean'],
            'print_repeat_headers' => ['sometimes', 'boolean'],
            'print_show_signatory' => ['sometimes', 'boolean'],
            'print_footer_note' => ['sometimes', 'nullable', 'string', 'max:200'],
            'visible_reports' => ['sometimes', 'array'],
            'visible_reports.*' => ['string', 'max:60'],
        ]);

        $profile = TenantSettings::forTenant($tenantId);
        $current = is_array($profile['report_preferences'] ?? null) ? $profile['report_preferences'] : [];
        $merged = array_merge($current, $data);

        $patch = ['report_preferences' => $merged];
        if (isset($data['cost_valuation_method'])) {
            $patch['valuation_method'] = $data['cost_valuation_method'] === 'fifo' ? 'fifo' : 'weighted_avg';
        }
        TenantSettings::merge($tenantId, $patch);

        // Sync scheduled digest preference directly into report_schedules so SendReportSchedules dispatches it
        $digestEmail = trim((string) ($merged['scheduled_digest_email'] ?? ''));
        $digestFreq = (string) ($merged['scheduled_digest_frequency'] ?? 'off');
        if ($digestEmail !== '' && $digestFreq !== 'off') {
            $exists = DB::table('report_schedules')
                ->where('tenant_id', $tenantId)
                ->where('email', $digestEmail)
                ->first();
            if (! $exists) {
                $row = [
                    'id' => (string) Str::uuid7(),
                    'tenant_id' => $tenantId,
                    'email' => $digestEmail,
                    'next_run_at' => now()->addDay()->startOfDay()->addHours(7),
                    'created_at' => now(),
                ];
                if (Schema::hasColumn('report_schedules', 'frequency')) {
                    $row['frequency'] = $digestFreq;
                }
                DB::table('report_schedules')->insert($row);
            } elseif (Schema::hasColumn('report_schedules', 'frequency')) {
                DB::table('report_schedules')->where('id', $exists->id)->update(['frequency' => $digestFreq]);
            }
        }

        return ApiResponse::ok($merged);
    }

    public function ownershipSales(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');

        $query = DB::table('sale_lines')
            ->join('sales', 'sales.id', '=', 'sale_lines.sale_id')
            ->leftJoin('store_items', 'store_items.id', '=', 'sale_lines.store_item_id')
            ->where('sales.tenant_id', $tenantId)
            ->where('sales.status', '!=', 'voided');

        if ($from) {
            $query->where('sales.created_at', '>=', $from);
        }
        if ($to) {
            $query->where('sales.created_at', '<=', $to);
        }

        $grouped = (clone $query)
            ->groupBy('sales.store_id')
            ->get([
                'sales.store_id',
                DB::raw('count(distinct sales.id) as bills_count'),
                DB::raw('sum(sale_lines.qty) as units_sold'),
                DB::raw('sum(sale_lines.line_total_paise) as revenue_paise'),
                DB::raw('sum(sale_lines.qty * coalesce(store_items.cost_paise, 0)) as cogs_paise'),
            ])
            ->map(function ($r) {
                $rev = (int) $r->revenue_paise;
                $cogs = (int) $r->cogs_paise;
                $margin = $rev - $cogs;

                return [
                    'ownership_class' => 'company_purchased',
                    'store_id' => $r->store_id,
                    'bills_count' => (int) $r->bills_count,
                    'units_sold' => (float) $r->units_sold,
                    'revenue_paise' => $rev,
                    'cogs_paise' => $cogs,
                    'margin_paise' => $margin,
                    'margin_percent' => $rev > 0 ? round(($margin / $rev) * 100, 1) : 0.0,
                ];
            });

        $byItem = (clone $query)
            ->groupBy('sale_lines.store_item_id', 'store_items.sku')
            ->orderByDesc(DB::raw('sum(sale_lines.line_total_paise)'))
            ->limit(25)
            ->get([
                'sale_lines.store_item_id as id',
                DB::raw('max(sale_lines.description_snapshot) as name'),
                'store_items.sku',
                DB::raw("'company_purchased' as ownership_class"),
                DB::raw('sum(sale_lines.qty) as units_sold'),
                DB::raw('sum(sale_lines.line_total_paise) as revenue_paise'),
                DB::raw('sum(sale_lines.qty * coalesce(store_items.cost_paise, 0)) as cogs_paise'),
            ]);

        return ApiResponse::ok([
            'summary' => [
                'total_revenue_paise' => (int) $grouped->sum('revenue_paise'),
                'total_cogs_paise' => (int) $grouped->sum('cogs_paise'),
                'total_margin_paise' => (int) $grouped->sum('margin_paise'),
            ],
            'by_ownership' => $grouped->values(),
            'items' => $byItem,
        ]);
    }

    public function warehouseOps(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $storeFilter = $this->resolveStoreFilter($request, $tenantId);

        $putawayQ = DB::table('putaway_movements')->where('tenant_id', $tenantId);
        $bucketQ = DB::table('stock_condition_buckets')->where('tenant_id', $tenantId);
        $transferQ = DB::table('stock_transfers')->where('tenant_id', $tenantId);
        $checklistQ = DB::table('warehouse_checklists')->where('tenant_id', $tenantId);

        if ($storeFilter !== null) {
            $putawayQ->whereIn('store_id', $storeFilter);
            $bucketQ->whereIn('store_id', $storeFilter);
            $checklistQ->whereIn('store_id', $storeFilter);
        }

        $putawayCount = (int) (clone $putawayQ)->count();
        $putawayQty = (float) (clone $putawayQ)->sum('qty');
        $bucketSummary = (clone $bucketQ)
            ->groupBy('condition')
            ->get(['condition', DB::raw('count(*) as entries'), DB::raw('sum(qty) as total_qty')]);
        $transferSummary = (clone $transferQ)
            ->groupBy('status')
            ->get(['status', DB::raw('count(*) as total')]);
        $checklistSummary = (clone $checklistQ)
            ->groupBy('checklist_type')
            ->get(['checklist_type', DB::raw('count(*) as total')]);

        $pickSummary = DB::table('order_lines')
            ->join('orders', 'orders.id', '=', 'order_lines.order_id')
            ->where('orders.tenant_id', $tenantId)
            ->whereNotNull('order_lines.pick_result')
            ->groupBy('order_lines.pick_result')
            ->get(['order_lines.pick_result', DB::raw('count(*) as total')]);

        return ApiResponse::ok([
            'summary' => [
                'putaways_count' => $putawayCount,
                'putaway_total_qty' => $putawayQty,
                'segregated_qty' => (float) $bucketSummary->sum('total_qty'),
                'transfers_count' => (int) $transferSummary->sum('total'),
                'checklists_completed' => (int) $checklistSummary->sum('total'),
            ],
            'condition_buckets' => $bucketSummary,
            'transfers_by_stage' => $transferSummary,
            'checklists_by_type' => $checklistSummary,
            'pick_exceptions' => $pickSummary,
        ]);
    }

    public function deliveryPerformance(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $from = $request->query('from');
        $to = $request->query('to');

        $query = DB::table('orders')->where('tenant_id', $tenantId);
        if ($from) {
            $query->where('created_at', '>=', $from);
        }
        if ($to) {
            $query->where('created_at', '<=', $to);
        }

        $orders = $query->get(['id', 'fulfillment', 'status', 'delivery_status', 'delivery_staff_name', 'total_paise', 'created_at', 'updated_at']);
        $totalOrders = $orders->count();
        $delivered = $orders->filter(fn ($o) => in_array($o->status, ['delivered', 'picked_up', 'completed'], true));
        $cancelled = $orders->filter(fn ($o) => in_array($o->status, ['cancelled', 'rejected'], true));
        $avgMinutes = $delivered->count() > 0
            ? round($delivered->avg(fn ($o) => max(1, Carbon::parse($o->created_at)->diffInMinutes(Carbon::parse($o->updated_at)))), 1)
            : 0.0;

        $byStatus = $orders->groupBy(fn ($o) => (string) ($o->delivery_status ?: $o->status))
            ->map(fn ($grp, $key) => [
                'status' => $key,
                'count' => $grp->count(),
                'revenue_paise' => (int) $grp->sum('total_paise'),
            ])
            ->values();

        $byRider = $orders->filter(fn ($o) => ! empty($o->delivery_staff_name))
            ->groupBy('delivery_staff_name')
            ->map(fn ($grp, $name) => [
                'driver_name' => $name,
                'deliveries' => $grp->count(),
                'revenue_paise' => (int) $grp->sum('total_paise'),
            ])
            ->values();

        $profile = TenantSettings::forTenant($tenantId);

        return ApiResponse::ok([
            'summary' => [
                'total_orders' => $totalOrders,
                'delivered_count' => $delivered->count(),
                'cancelled_count' => $cancelled->count(),
                'completion_rate' => $totalOrders > 0 ? round(($delivered->count() / $totalOrders) * 100, 1) : 0.0,
                'avg_fulfillment_minutes' => $avgMinutes,
            ],
            'by_status' => $byStatus,
            'by_rider' => $byRider,
            'configured_providers' => $profile['delivery_providers'] ?? [],
        ]);
    }

    public function supplierPerformance(Request $request): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');

        $suppliers = DB::table('suppliers')
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->orderBy('name')
            ->get(['id', 'name', 'supplier_type', 'onboarding_status', 'payment_terms', 'lead_time_days']);

        $poRows = DB::table('purchase_orders')
            ->where('tenant_id', $tenantId)
            ->groupBy('supplier_id')
            ->selectRaw("supplier_id, count(id) as total_pos, sum(case when status in ('received', 'fully_received', 'closed') then 1 else 0 end) as received_pos, coalesce(sum(total_paise), 0) as billed_paise, coalesce(sum(paid_paise), 0) as paid_paise, coalesce(sum(due_paise), 0) as due_paise")
            ->get()
            ->keyBy('supplier_id');

        $retRows = DB::table('purchase_returns')
            ->where('tenant_id', $tenantId)
            ->groupBy('supplier_id')
            ->selectRaw('supplier_id, count(id) as return_count, coalesce(sum(amount_paise), 0) as return_paise')
            ->get()
            ->keyBy('supplier_id');

        $data = $suppliers->map(function ($s) use ($poRows, $retRows) {
            $po = $poRows->get($s->id);
            $ret = $retRows->get($s->id);
            $totalPos = (int) ($po?->total_pos ?? 0);
            $recPos = (int) ($po?->received_pos ?? 0);

            return [
                'id' => $s->id,
                'name' => $s->name,
                'supplier_type' => $s->supplier_type ?? 'general',
                'onboarding_status' => $s->onboarding_status ?? 'approved',
                'payment_terms' => $s->payment_terms ?? 'Immediate',
                'lead_time_days' => $s->lead_time_days !== null ? (int) $s->lead_time_days : null,
                'total_pos' => $totalPos,
                'received_pos' => $recPos,
                'fill_rate' => $totalPos > 0 ? round(($recPos / $totalPos) * 100, 1) : 0.0,
                'billed_paise' => (int) ($po?->billed_paise ?? 0),
                'paid_paise' => (int) ($po?->paid_paise ?? 0),
                'due_paise' => (int) ($po?->due_paise ?? 0),
                'return_count' => (int) ($ret?->return_count ?? 0),
                'return_paise' => (int) ($ret?->return_paise ?? 0),
            ];
        })->values();

        return ApiResponse::ok([
            'summary' => [
                'suppliers_count' => $data->count(),
                'total_pos' => (int) $data->sum('total_pos'),
                'billed_paise' => (int) $data->sum('billed_paise'),
                'due_paise' => (int) $data->sum('due_paise'),
                'return_paise' => (int) $data->sum('return_paise'),
            ],
            'data' => $data,
        ]);
    }

    private function rupees(int $paise): string
    {
        return number_format($paise / 100, 2, '.', '');
    }

    /**
     * Stream large CSV/XML exports via StreamedResponse in production using DB cursors,
     * while returning a buffered Response in PHPUnit tests that assert `$res->getContent()`.
     *
     * @param  callable(resource): void  $writer
     */
    private function streamExportResponse(Request $request, string $filename, string $contentType, callable $writer): Response|StreamedResponse
    {
        if (! app()->environment('testing') || $request->boolean('stream')) {
            return response()->streamDownload(function () use ($writer): void {
                $out = fopen('php://output', 'w');
                if ($out !== false) {
                    $writer($out);
                    fclose($out);
                }
            }, $filename, [
                'Content-Type' => $contentType,
            ]);
        }

        $stream = fopen('php://temp', 'r+');
        $writer($stream);
        rewind($stream);
        $content = (string) stream_get_contents($stream);
        fclose($stream);

        return response($content, 200, [
            'Content-Type' => $contentType,
            'Content-Disposition' => "attachment; filename=\"{$filename}\"",
        ]);
    }
}
