<?php

namespace App\Http\Controllers;

use App\Services\GSTRReportService;
use App\Services\TallyPrimeXmlService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class GSTRReportController
{
    public function __construct(
        private GSTRReportService $service,
        private TallyPrimeXmlService $tallyXml,
    ) {}

    public function download(Request $request, string $month): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $report = $this->service->generateGSTR1($tenantId, $month);

        return response()->json($report, 200, [
            'Content-Disposition' => "attachment; filename=\"gstr1_{$month}.json\"",
        ]);
    }

    public function preview(Request $request, string $month): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        $summary = $this->service->getSummaryMetrics($tenantId, $month);

        return ApiResponse::ok($summary);
    }

    /**
     * GET /api/v1/reports/gstr3b/{month}
     */
    public function gstr3b(Request $request, string $month): JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        if (! preg_match('/^\d{4}-\d{2}$/', $month)) {
            return ApiResponse::error('validation.failed', 'Month must be in YYYY-MM format.', 422);
        }

        $report = $this->service->generateGSTR3B($tenantId, $month);

        return ApiResponse::ok($report);
    }

    /**
     * GET /api/v1/reports/tally-xml
     */
    public function tallyXml(Request $request): Response|JsonResponse
    {
        $tenantId = (string) $request->session()->get('tenant_id');
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $from = (string) $request->query('from', now()->startOfMonth()->toDateString());
        $to = (string) $request->query('to', now()->toDateString());
        $storeId = $request->query('store_id') ? (string) $request->query('store_id') : null;
        $includeRaw = trim((string) $request->query('include', 'sales,purchases,credit_notes,receipts'));
        $types = array_values(array_intersect(
            ['sales', 'purchases', 'credit_notes', 'receipts'],
            array_map('trim', explode(',', strtolower($includeRaw)))
        ));
        if ($types === []) {
            $types = ['sales', 'purchases', 'credit_notes', 'receipts'];
        }

        $xml = $this->tallyXml->generateVouchersXml($tenantId, $from, $to, $storeId, $types);

        return response($xml, 200, [
            'Content-Type' => 'application/xml; charset=UTF-8',
            'Content-Disposition' => "attachment; filename=\"tally-prime-{$from}-to-{$to}.xml\"",
        ]);
    }
}
