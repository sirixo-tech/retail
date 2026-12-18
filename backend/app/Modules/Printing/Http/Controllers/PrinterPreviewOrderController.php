<?php

namespace App\Modules\Printing\Http\Controllers;

use App\Modules\Tenancy\Models\Store;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * B10b: Tenant-isolated recent orders & POS sales for Live Receipt Preview.
 */
class PrinterPreviewOrderController
{
    public function index(Request $request, string $store): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id);
        $storeModel = Store::query()
            ->where('tenant_id', $tenantId)
            ->find($store);

        if (! $storeModel) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $channel = strtolower(trim((string) $request->query('channel', '')));
        $q = strtolower(trim((string) $request->query('q', '')));
        $items = [];

        // 1. Recent POS sales
        if (Schema::hasTable('sales') && ($channel === '' || $channel === 'pos')) {
            $sales = DB::table('sales')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $storeModel->id)
                ->orderByDesc('created_at')
                ->limit(25)
                ->get();

            foreach ($sales as $s) {
                $lines = Schema::hasTable('sale_lines')
                    ? DB::table('sale_lines')
                        ->where('sale_id', $s->id)
                        ->get(['description_snapshot as name', 'qty', 'unit_price_paise', 'line_total_paise'])
                        ->map(fn ($l) => [
                            'name' => (string) $l->name,
                            'qty' => (float) $l->qty,
                            'unit_price_paise' => (int) $l->unit_price_paise,
                            'line_total_paise' => (int) $l->line_total_paise,
                        ])->all()
                    : [];

                $pay = Schema::hasTable('sale_payments')
                    ? DB::table('sale_payments')->where('sale_id', $s->id)->value('method')
                    : null;

                $row = [
                    'id' => (string) $s->id,
                    'number' => (string) $s->number,
                    'token' => null,
                    'channel' => 'pos',
                    'created_at' => (string) $s->created_at,
                    'customer_name' => 'Walk-in Customer',
                    'payment_method' => $pay ? strtoupper((string) $pay) : 'CASH',
                    'payment_status' => $s->status === 'completed' ? 'Paid' : ucfirst((string) $s->status),
                    'subtotal_paise' => (int) $s->subtotal_paise,
                    'discount_paise' => (int) $s->discount_paise,
                    'tax_paise' => (int) ($s->cgst_paise + $s->sgst_paise + $s->igst_paise + $s->cess_paise),
                    'total_paise' => (int) $s->total_paise,
                    'note' => null,
                    'items' => $lines,
                ];
                if ($q === '' || str_contains(strtolower($row['number']), $q)) {
                    $items[] = $row;
                }
            }
        }

        // 2. Recent Online / Kiosk orders
        if (Schema::hasTable('orders') && ($channel === '' || $channel !== 'pos')) {
            $orders = DB::table('orders')
                ->where('tenant_id', $tenantId)
                ->where('store_id', $storeModel->id)
                ->orderByDesc('created_at')
                ->limit(25)
                ->get();

            foreach ($orders as $o) {
                $ch = strtolower((string) $o->fulfillment) === 'kiosk' ? 'kiosk' : 'online';
                if ($channel !== '' && $channel !== $ch) {
                    continue;
                }
                $lines = Schema::hasTable('order_lines')
                    ? DB::table('order_lines')
                        ->where('order_id', $o->id)
                        ->get(['name_snapshot as name', 'qty', 'unit_price_paise'])
                        ->map(fn ($l) => [
                            'name' => (string) $l->name,
                            'qty' => (float) $l->qty,
                            'unit_price_paise' => (int) $l->unit_price_paise,
                            'line_total_paise' => (int) round(((float) $l->qty) * (int) $l->unit_price_paise),
                        ])->all()
                    : [];

                $row = [
                    'id' => (string) $o->id,
                    'number' => (string) $o->number,
                    'token' => null,
                    'channel' => $ch,
                    'created_at' => (string) $o->created_at,
                    'customer_name' => (string) $o->customer_name,
                    'payment_method' => 'Online',
                    'payment_status' => ucfirst((string) $o->payment_status),
                    'subtotal_paise' => (int) $o->subtotal_paise,
                    'discount_paise' => 0,
                    'tax_paise' => 0,
                    'total_paise' => (int) $o->total_paise,
                    'note' => null,
                    'items' => $lines,
                ];
                if ($q === '' || str_contains(strtolower($row['number'].' '.$row['customer_name']), $q)) {
                    $items[] = $row;
                }
            }
        }

        usort($items, fn (array $a, array $b) => strcmp($b['created_at'], $a['created_at']));

        return ApiResponse::ok(array_slice($items, 0, 25));
    }
}
