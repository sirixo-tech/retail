<?php

declare(strict_types=1);

namespace App\Modules\Pos\Http\Controllers;

use App\Services\EWayBillJsonBuilder;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Validation\Rule;

class EWayBillController
{
    public function __construct(
        private readonly EWayBillJsonBuilder $builder,
    ) {}

    /**
     * GET /api/v1/transfers/{transfer}/eway-bill.json
     */
    public function transferJson(Request $request, string $transfer): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('stock_transfers')
            ->where('tenant_id', $tenantId)
            ->where('id', $transfer)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Stock transfer not found.', 404);
        }

        $payload = $this->builder->forTransfer($tenantId, $row);
        $num = preg_replace('/[^A-Za-z0-9._-]/', '-', (string) ($row->transfer_number ?? $row->id)) ?: 'transfer';

        return response()->json($payload, 200, [
            'Content-Disposition' => "attachment; filename=\"eway-bill-{$num}.json\"",
        ]);
    }

    /**
     * PATCH /api/v1/transfers/{transfer}/eway-bill
     */
    public function updateTransfer(Request $request, string $transfer): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('stock_transfers')
            ->where('tenant_id', $tenantId)
            ->where('id', $transfer)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Stock transfer not found.', 404);
        }

        $data = $request->validate([
            'eway_bill_no' => ['sometimes', 'nullable', 'string', 'max:40'],
            'eway_bill_valid_until' => ['sometimes', 'nullable', 'date'],
            'transporter_id' => ['sometimes', 'nullable', 'string', 'max:40'],
            'transporter_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'transport_mode' => ['sometimes', 'nullable', Rule::in(['road', 'rail', 'air', 'ship', '1', '2', '3', '4'])],
            'approx_distance_km' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:5000'],
            'vehicle_number' => ['sometimes', 'nullable', 'string', 'max:40'],
        ]);

        $update = ['updated_at' => now()];
        foreach (['eway_bill_no', 'eway_bill_valid_until', 'transporter_id', 'transporter_name', 'transport_mode', 'approx_distance_km', 'vehicle_number'] as $col) {
            if (array_key_exists($col, $data) && Schema::hasColumn('stock_transfers', $col)) {
                $update[$col] = is_string($data[$col]) ? trim($data[$col]) : $data[$col];
            }
        }

        DB::table('stock_transfers')->where('tenant_id', $tenantId)->where('id', $transfer)->update($update);
        AuditLog::write($tenantId, $request->user()?->id, 'transfer.eway_bill_updated', $transfer, [
            'eway_bill_no' => $update['eway_bill_no'] ?? $row->eway_bill_no,
        ]);

        $fresh = DB::table('stock_transfers')->where('id', $transfer)->first();

        return ApiResponse::ok($fresh);
    }

    /**
     * GET /api/v1/sales/{sale}/eway-bill.json
     */
    public function saleJson(Request $request, string $sale): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('id', $sale)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Sale invoice not found.', 404);
        }

        $payload = $this->builder->forSale($tenantId, $row);
        $num = preg_replace('/[^A-Za-z0-9._-]/', '-', (string) ($row->number ?? $row->id)) ?: 'sale';

        return response()->json($payload, 200, [
            'Content-Disposition' => "attachment; filename=\"eway-bill-{$num}.json\"",
        ]);
    }

    /**
     * PATCH /api/v1/sales/{sale}/eway-bill
     */
    public function updateSale(Request $request, string $sale): JsonResponse
    {
        $tenantId = $this->tenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $row = DB::table('sales')
            ->where('tenant_id', $tenantId)
            ->where('id', $sale)
            ->first();
        if (! $row) {
            return ApiResponse::error('resource.not_found', 'Sale invoice not found.', 404);
        }

        $data = $request->validate([
            'eway_bill_no' => ['sometimes', 'nullable', 'string', 'max:40'],
            'eway_bill_valid_until' => ['sometimes', 'nullable', 'date'],
            'transporter_id' => ['sometimes', 'nullable', 'string', 'max:40'],
            'transporter_name' => ['sometimes', 'nullable', 'string', 'max:120'],
            'transport_mode' => ['sometimes', 'nullable', Rule::in(['road', 'rail', 'air', 'ship', '1', '2', '3', '4'])],
            'approx_distance_km' => ['sometimes', 'nullable', 'integer', 'min:1', 'max:5000'],
        ]);

        $update = ['updated_at' => now()];
        foreach (['eway_bill_no', 'eway_bill_valid_until', 'transporter_id', 'transporter_name', 'transport_mode', 'approx_distance_km'] as $col) {
            if (array_key_exists($col, $data) && Schema::hasColumn('sales', $col)) {
                $update[$col] = is_string($data[$col]) ? trim($data[$col]) : $data[$col];
            }
        }

        DB::table('sales')->where('tenant_id', $tenantId)->where('id', $sale)->update($update);
        AuditLog::write($tenantId, $request->user()?->id, 'sale.eway_bill_updated', $sale, [
            'eway_bill_no' => $update['eway_bill_no'] ?? $row->eway_bill_no,
        ]);

        $fresh = DB::table('sales')->where('id', $sale)->first();

        return ApiResponse::ok($fresh);
    }

    private function tenantId(Request $request): string
    {
        if ($request->hasSession()) {
            $sid = (string) ($request->session()->get('tenant_id') ?? '');
            if ($sid !== '') {
                return $sid;
            }
        }

        return (string) ($request->attributes->get('token_tenant_id') ?? '');
    }
}
