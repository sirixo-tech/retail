<?php

namespace App\Services;

use App\Modules\Pos\Models\Sale;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Support\IndianStates;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use RuntimeException;

class EInvoiceService
{
    private const CIRCUIT_FAILURES_KEY = 'cb:gst_irp:failures';

    private const CIRCUIT_OPEN_UNTIL_KEY = 'cb:gst_irp:open_until';

    private const CIRCUIT_FAILURE_THRESHOLD = 5;

    private const CIRCUIT_COOLDOWN_SECONDS = 60;

    public function requiresEInvoice(Sale $sale): bool
    {
        $einvoiceEnabled = false;
        if (! empty($sale->store_id)) {
            $storeRow = DB::table('stores')
                ->where('id', $sale->store_id)
                ->first(['enable_einvoice', 'settings']);
            if ($storeRow) {
                $storeSettings = is_string($storeRow->settings ?? null)
                    ? (json_decode((string) $storeRow->settings, true) ?: [])
                    : (is_array($storeRow->settings ?? null) ? $storeRow->settings : []);
                $einvoiceEnabled = (bool) ($storeRow->enable_einvoice ?? false)
                    || (bool) ($storeSettings['tenant']['enableEinvoice'] ?? false);
            }
        }

        if (! $einvoiceEnabled) {
            return false;
        }

        if ((int) ($sale->total_paise ?? 0) <= 0) {
            return false;
        }

        if (empty($sale->customer_id)) {
            return false;
        }

        $customer = $sale->customer;
        if (! $customer || empty($customer->gstin)) {
            return false;
        }

        return true;
    }

    public function generateEInvoice(Sale $sale): array
    {
        if (! $this->requiresEInvoice($sale)) {
            return ['status' => 'not_required'];
        }

        $config = config('services.gst_portal');
        $env = $config['environment'] ?? 'sandbox';
        $clientId = trim((string) ($config['client_id'] ?? ''));
        $canFile = $env === 'production' && $clientId !== '' && $clientId !== 'test_client_id';
        if (! $canFile) {
            throw new RuntimeException('einvoice.not_configured');
        }

        $payload = $this->buildInvoicePayload($sale);
        $irn = null;
        $ackNo = null;
        $ackDate = now();
        $signedQr = null;

        $this->assertCircuitClosed();

        try {
            $token = Cache::remember('gst_token_'.$sale->tenant_id, 3600 * 5, fn () => $this->authenticate());
            $url = rtrim((string) ($config['production_url'] ?? ''), '/').'/ei/api/invoice';
            $response = Http::withToken($token)
                ->connectTimeout(3)
                ->timeout(15)
                ->retry(2, 500)
                ->post($url, $payload);

            if ($response->successful()) {
                $this->recordCircuitSuccess();
                $resData = $response->json();
                $irn = $resData['Irn'] ?? null;
                $ackNo = $resData['AckNo'] ?? null;
                $ackDate = isset($resData['AckDt']) ? Carbon::parse($resData['AckDt']) : now();
                $signedQr = $resData['SignedQRCode'] ?? null;
            } else {
                if ($response->serverError()) {
                    $this->recordCircuitFailure();
                }
                throw new RuntimeException('GST Portal E-Invoice rejected: '.$response->body());
            }
        } catch (RuntimeException $e) {
            if (in_array($e->getMessage(), ['einvoice.not_configured', 'einvoice.circuit_open'], true)) {
                throw $e;
            }
            Log::error('E-Invoice live call failed: '.$e->getMessage());
            throw $e;
        } catch (\Throwable $e) {
            $this->recordCircuitFailure();
            Log::error('E-Invoice live call failed: '.$e->getMessage());
            throw $e;
        }

        if (! is_string($irn) || $irn === '') {
            throw new RuntimeException('E-invoice was not filed. The IRP did not return an IRN.');
        }

        DB::table('e_invoices')->updateOrInsert(
            ['sale_id' => $sale->id],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $sale->tenant_id,
                'irn' => $irn,
                'ack_no' => (string) $ackNo,
                'ack_date' => $ackDate,
                'signed_invoice' => json_encode($payload),
                'signed_qr_code' => $signedQr,
                'status' => 'generated',
                'error_message' => null,
                'updated_at' => now(),
                'created_at' => now(),
            ]
        );

        return [
            'status' => 'success',
            'irn' => $irn,
            'ack_no' => (string) $ackNo,
            'ack_date' => $ackDate->toIso8601String(),
            'signed_qr_code' => $signedQr,
        ];
    }

    public function buildInvoicePayload(Sale $sale): array
    {
        $tenant = Tenant::query()->find($sale->tenant_id);
        $store = Store::query()->find($sale->store_id);
        $customer = $sale->customer;

        $lines = DB::table('sale_lines')
            ->where('sale_id', $sale->id)
            ->get();

        $itemList = [];
        $itemIndex = 1;
        foreach ($lines as $line) {
            $lineTotalPaise = (int) ($line->line_total_paise ?? ($line->total_paise ?? 0));
            $taxable = ($line->taxable_paise ?? $lineTotalPaise) / 100;
            $cgst = ($line->cgst_paise ?? 0) / 100;
            $sgst = ($line->sgst_paise ?? 0) / 100;
            $igst = ($line->igst_paise ?? 0) / 100;

            $itemList[] = [
                'item_no' => $itemIndex++,
                'description' => $line->description_snapshot ?? 'Item',
                'hsn' => $line->hsn_snapshot ?? '9999',
                'qty' => (float) $line->qty,
                'unit_price' => ($line->unit_price_paise ?? 0) / 100,
                'taxable_amount' => $taxable,
                'cgst_amount' => $cgst,
                'sgst_amount' => $sgst,
                'igst_amount' => $igst,
                'total_amount' => $lineTotalPaise / 100,
            ];
        }

        $sellerGstin = $store->gstin ?? $tenant?->gstin;
        $sellerStateCode = IndianStates::normalizeCode(
            (string) ($store->state_code ?? ''),
            (string) ($sellerGstin ?? '')
        );
        $buyerStateCode = IndianStates::normalizeCode(
            (string) ($customer?->state_code ?? ($customer?->state ?? '')),
            (string) ($customer?->gstin ?? '')
        );

        return [
            'document' => [
                'type' => 'INV',
                'number' => $sale->number,
                'date' => $sale->created_at ? $sale->created_at->format('Y-m-d') : now()->format('Y-m-d'),
            ],
            'seller' => [
                'legal_name' => $tenant->legal_name ?? $tenant->name ?? 'Retail Store',
                'trade_name' => $store->name ?? $tenant->name ?? 'Retail Store',
                'gstin' => $sellerGstin,
                'address' => $store->address_line ?? 'Commercial Complex',
                'city' => $store->city ?? (config('brand.default_city') ?: ''),
                'pincode' => $store->pincode ?? '560001',
                'state_code' => $sellerStateCode,
            ],
            'buyer' => [
                'legal_name' => $customer?->name ?? 'B2B Client',
                'gstin' => $customer?->gstin,
                'address' => $customer?->address_line ?? ($customer?->address ?? null),
                'state_code' => $buyerStateCode,
            ],
            'items' => $itemList,
            'values' => [
                'subtotal' => $sale->subtotal_paise / 100,
                'cgst' => $sale->cgst_paise / 100,
                'sgst' => $sale->sgst_paise / 100,
                'igst' => $sale->igst_paise / 100,
                'round_off' => $sale->round_off_paise / 100,
                'total' => $sale->total_paise / 100,
            ],
        ];
    }

    public function cancelEInvoice(string $irn, string $reason): array
    {
        $row = DB::table('e_invoices')->where('irn', $irn)->first();
        if (! $row) {
            throw new RuntimeException('E-Invoice record not found.');
        }

        if ($row->status === 'cancelled') {
            return ['status' => 'already_cancelled', 'irn' => $irn];
        }

        $createdAt = Carbon::parse($row->created_at);
        if ($createdAt->diffInHours(now()) > 24) {
            throw new RuntimeException('GST law does not permit E-Invoice cancellation after 24 hours of generation.');
        }

        DB::table('e_invoices')->where('id', $row->id)->update([
            'status' => 'cancelled',
            'cancellation_date' => now(),
            'cancellation_reason' => $reason,
            'updated_at' => now(),
        ]);

        return [
            'status' => 'cancelled',
            'irn' => $irn,
            'cancellation_date' => now()->toIso8601String(),
        ];
    }

    public function authenticate(): string
    {
        $this->assertCircuitClosed();

        $config = config('services.gst_portal');
        $url = rtrim((string) ($config['production_url'] ?? ''), '/').'/authenticate';

        try {
            $response = Http::connectTimeout(3)
                ->timeout(15)
                ->post($url, [
                    'client_id' => $config['client_id'],
                    'client_secret' => $config['client_secret'],
                    'username' => $config['username'],
                    'password' => $config['password'],
                ]);
        } catch (\Throwable $e) {
            $this->recordCircuitFailure();
            throw new RuntimeException('GST IRP authentication request failed: '.$e->getMessage(), 0, $e);
        }

        if ($response->successful() && ! empty($response->json('auth_token'))) {
            $this->recordCircuitSuccess();

            return (string) $response->json('auth_token');
        }

        if ($response->serverError()) {
            $this->recordCircuitFailure();
        }

        throw new RuntimeException('GST IRP authentication failed. Verify GST Portal client credentials and username/password.');
    }

    private function assertCircuitClosed(): void
    {
        try {
            $openUntil = (int) Cache::get(self::CIRCUIT_OPEN_UNTIL_KEY, 0);
            if ($openUntil > time()) {
                throw new RuntimeException('einvoice.circuit_open');
            }
        } catch (RuntimeException $e) {
            throw $e;
        } catch (\Throwable) {
            // If Redis/cache is degraded, fail open rather than blocking invoicing
        }
    }

    private function recordCircuitFailure(): void
    {
        try {
            $failures = (int) Cache::get(self::CIRCUIT_FAILURES_KEY, 0) + 1;
            Cache::put(self::CIRCUIT_FAILURES_KEY, $failures, self::CIRCUIT_COOLDOWN_SECONDS * 2);
            if ($failures >= self::CIRCUIT_FAILURE_THRESHOLD) {
                Cache::put(
                    self::CIRCUIT_OPEN_UNTIL_KEY,
                    time() + self::CIRCUIT_COOLDOWN_SECONDS,
                    self::CIRCUIT_COOLDOWN_SECONDS
                );
                Log::warning('GST IRP circuit breaker opened due to consecutive upstream failures', [
                    'failures' => $failures,
                    'cooldown_seconds' => self::CIRCUIT_COOLDOWN_SECONDS,
                ]);
            }
        } catch (\Throwable) {
        }
    }

    private function recordCircuitSuccess(): void
    {
        try {
            Cache::forget(self::CIRCUIT_FAILURES_KEY);
            Cache::forget(self::CIRCUIT_OPEN_UNTIL_KEY);
        } catch (\Throwable) {
        }
    }
}
