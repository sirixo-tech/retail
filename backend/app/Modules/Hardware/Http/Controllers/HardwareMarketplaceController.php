<?php

namespace App\Modules\Hardware\Http\Controllers;

use App\Modules\Billing\Services\SaasBillingService;
use App\Support\ApiResponse;
use App\Support\AuditLog;
use App\Support\PlatformConfig;
use App\Support\Tenancy\TenantContext;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class HardwareMarketplaceController
{
    /**
     * Tenant: Browse active SelfX hardware catalog.
     */
    public function index(): JsonResponse
    {
        $products = DB::table('selfx_hardware_products')
            ->where('is_active', true)
            ->orderBy('category')
            ->get()
            ->map(function ($p) {
                $rawSpecs = $p->specs ? json_decode($p->specs, true) : [];
                $specsList = [];
                if (is_array($rawSpecs)) {
                    if (array_keys($rawSpecs) !== range(0, count($rawSpecs) - 1)) {
                        foreach ($rawSpecs as $k => $v) {
                            $keyName = ucwords(str_replace('_', ' ', (string) $k));
                            $specsList[] = is_string($v) ? "{$keyName}: {$v}" : "{$keyName}: ".json_encode($v);
                        }
                    } else {
                        $specsList = array_map('strval', $rawSpecs);
                    }
                }
                $p->specs = $specsList;
                $images = $p->images ? json_decode($p->images, true) : [];
                $p->images = $images;
                $p->image_url = ! empty($images) ? $images[0] : '';
                $p->model_code = $p->sku ?: $p->model;
                $p->stock_quantity = (int) $p->stock_qty;
                $p->rent_price_monthly_paise = (int) $p->monthly_rent_paise;
                $p->deposit_paise = (int) $p->security_deposit_paise;

                return $p;
            });

        return ApiResponse::ok($products);
    }

    /**
     * Tenant: View detailed specs for a single hardware item.
     */
    public function show(string $id): JsonResponse
    {
        if (! Str::isUuid($id)) {
            return ApiResponse::error('resource.not_found', 'Hardware product not found.', 404);
        }

        $product = DB::table('selfx_hardware_products')->where('id', $id)->first();
        if (! $product) {
            return ApiResponse::error('resource.not_found', 'Hardware product not found.', 404);
        }

        $rawSpecs = $product->specs ? json_decode($product->specs, true) : [];
        $specsList = [];
        if (is_array($rawSpecs)) {
            if (array_keys($rawSpecs) !== range(0, count($rawSpecs) - 1)) {
                foreach ($rawSpecs as $k => $v) {
                    $keyName = ucwords(str_replace('_', ' ', (string) $k));
                    $specsList[] = is_string($v) ? "{$keyName}: {$v}" : "{$keyName}: ".json_encode($v);
                }
            } else {
                $specsList = array_map('strval', $rawSpecs);
            }
        }
        $product->specs = $specsList;
        $product->images = $product->images ? json_decode($product->images, true) : [];

        return ApiResponse::ok($product);
    }

    /**
     * Tenant: Initiate hardware purchase or monthly rental lease.
     * Integrates directly with the platform SaaS billing gateway.
     */
    public function checkout(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant context required.', 401);
        }

        // Normalize optional nested shipping_address payload into flat canonical fields
        $nestedAddr = $request->input('shipping_address');
        if (is_array($nestedAddr)) {
            $merge = [];
            if (! $request->filled('contact_name') && ! empty($nestedAddr['contact_name'] ?? $nestedAddr['name'] ?? null)) {
                $merge['contact_name'] = (string) ($nestedAddr['contact_name'] ?? $nestedAddr['name']);
            }
            if (! $request->filled('contact_phone') && ! empty($nestedAddr['contact_phone'] ?? $nestedAddr['phone'] ?? null)) {
                $merge['contact_phone'] = (string) ($nestedAddr['contact_phone'] ?? $nestedAddr['phone']);
            }
            if (! $request->filled('address_line') && ! empty($nestedAddr['address_line'] ?? $nestedAddr['line1'] ?? $nestedAddr['address'] ?? null)) {
                $merge['address_line'] = (string) ($nestedAddr['address_line'] ?? $nestedAddr['line1'] ?? $nestedAddr['address']);
            }
            if (! $request->filled('city') && ! empty($nestedAddr['city'] ?? null)) {
                $merge['city'] = (string) $nestedAddr['city'];
            }
            if (! $request->filled('pincode') && ! empty($nestedAddr['pincode'] ?? $nestedAddr['postal_code'] ?? null)) {
                $merge['pincode'] = (string) ($nestedAddr['pincode'] ?? $nestedAddr['postal_code']);
            }
            if ($merge !== []) {
                $request->merge($merge);
            }
        }

        $data = $request->validate([
            'hardware_product_id' => ['required', 'uuid'],
            'type' => ['required', 'string', 'in:buy,rent'],
            'delivery_store_id' => ['nullable', 'uuid'],
            'quantity' => ['nullable', 'integer', 'min:1', 'max:50'],
            'gateway' => ['nullable', 'string', 'in:razorpay,stripe,phonepe,paytm,bank_transfer,upi_qr'],
            'contact_name' => ['required', 'string', 'max:120'],
            'contact_phone' => ['required', 'string', 'max:20'],
            'address_line' => ['required', 'string', 'max:255'],
            'city' => ['required', 'string', 'max:80'],
            'pincode' => ['required', 'string', 'max:10'],
        ]);

        if (! empty($data['delivery_store_id'])) {
            $storeExists = DB::table('stores')
                ->where('id', $data['delivery_store_id'])
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $storeExists) {
                return ApiResponse::error('validation.failed', 'Selected delivery store does not belong to this tenant.', 422);
            }
        }

        $product = DB::table('selfx_hardware_products')
            ->where('id', $data['hardware_product_id'])
            ->first();

        if (! $product) {
            return ApiResponse::error('resource.not_found', 'Hardware product not found.', 404);
        }

        if (! (bool) ($product->is_active ?? true)) {
            return ApiResponse::error('hardware.inactive', 'This hardware product is currently unavailable.', 422);
        }

        $qty = (int) ($data['quantity'] ?? 1);
        if ((int) ($product->stock_qty ?? 0) < $qty) {
            return ApiResponse::error('hardware.out_of_stock', 'Insufficient hardware stock available for the requested quantity.', 422);
        }

        $type = $data['type'];

        $amountPaise = $type === 'buy'
            ? (int) ($product->buy_price_paise * $qty)
            : (int) ($product->monthly_rent_paise * $qty);

        $depositPaise = $type === 'rent'
            ? (int) ($product->security_deposit_paise * $qty)
            : 0;

        $totalPayablePaise = $amountPaise + $depositPaise;

        $orderNumber = 'HW-'.strtoupper(Str::random(8));
        $orderId = (string) Str::uuid7();
        $referenceId = 'hw_pay_'.Str::random(18);
        $selectedGateway = strtolower(trim((string) ($data['gateway'] ?? 'razorpay')));

        // Fetch Platform Super Admin payment gateway credentials (never tenant POS store gateways)
        $gateways = PlatformConfig::all()['gateways'] ?? [];
        $gwCfg = is_array($gateways[$selectedGateway] ?? null) ? $gateways[$selectedGateway] : [];

        $gatewayOrderId = null;
        $clientSecret = null;
        $paymentUrl = null;
        if (in_array($selectedGateway, SaasBillingService::SUPPORTED_ONLINE_GATEWAYS, true) && $gwCfg !== [] && ($gwCfg['enabled'] ?? true) === true) {
            $saasBilling = app(SaasBillingService::class);
            $init = $saasBilling->initiateGatewayCheckout($selectedGateway, $gwCfg, [
                'reference_id' => $referenceId,
                'amount_paise' => max(1, $totalPayablePaise),
                'currency' => (string) ($gwCfg['currency'] ?? 'INR'),
                'tenant_id' => $tenantId,
                'customer_phone' => $data['contact_phone'],
                'notes' => [
                    'hardware_order_id' => $orderId,
                    'order_number' => $orderNumber,
                    'tenant_id' => $tenantId,
                ],
            ]);
            if (! empty($init['ok'])) {
                $gatewayOrderId = (string) ($init['gateway_order_id'] ?? '');
                $clientSecret = $init['client_secret'] ?? null;
                $paymentUrl = $init['payment_url'] ?? null;
            }
        }

        $shippingAddress = [
            'contact_name' => $data['contact_name'],
            'contact_phone' => $data['contact_phone'],
            'address_line' => $data['address_line'],
            'city' => $data['city'],
            'pincode' => $data['pincode'],
            'quantity' => $qty,
            'gateway_order_id' => $gatewayOrderId ?: null,
        ];

        DB::table('selfx_hardware_orders')->insert([
            'id' => $orderId,
            'order_number' => $orderNumber,
            'tenant_id' => $tenantId,
            'hardware_product_id' => $product->id,
            'type' => $type,
            'status' => 'pending_payment',
            'amount_paise' => $amountPaise,
            'deposit_paise' => $depositPaise,
            'delivery_store_id' => $data['delivery_store_id'] ?? null,
            'shipping_address' => json_encode($shippingAddress),
            'payment_reference' => $referenceId,
            'payment_gateway' => $selectedGateway,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        // Cache session for webhook / confirmation verification
        Cache::put('selfx_hw_checkout_'.$referenceId, [
            'order_id' => $orderId,
            'order_number' => $orderNumber,
            'tenant_id' => $tenantId,
            'reference_id' => $referenceId,
            'gateway_order_id' => $gatewayOrderId ?: $referenceId,
            'amount_paise' => $totalPayablePaise,
            'quantity' => $qty,
            'type' => $type,
            'currency' => (string) ($gwCfg['currency'] ?? 'INR'),
        ], 3600);

        return ApiResponse::ok([
            'order_id' => $orderId,
            'order_number' => $orderNumber,
            'reference_id' => $referenceId,
            'gateway_order_id' => $gatewayOrderId ?: $referenceId,
            'client_secret' => $clientSecret,
            'payment_url' => $paymentUrl,
            'amount_paise' => $totalPayablePaise,
            'deposit_paise' => $depositPaise,
            'quantity' => $qty,
            'product_name' => $product->name,
            'type' => $type,
            'gateway' => $selectedGateway,
            'gateway_key' => $gwCfg['publishable_key'] ?? ($gwCfg['key_id'] ?? ($gwCfg['app_id'] ?? null)),
            'currency' => (string) ($gwCfg['currency'] ?? 'INR'),
        ], 201);
    }

    /**
     * Tenant: Confirm hardware payment strictly against Platform Super Admin gateway credentials
     * (`PlatformConfig::all()['gateways']` via `SaasBillingService::verifyGatewayPayment`).
     */
    public function confirmCheckout(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant context required.', 401);
        }

        $data = $request->validate([
            'order_id' => ['required', 'uuid'],
            'reference_id' => ['required', 'string', 'max:120'],
            'payment_id' => ['nullable', 'string', 'max:120'],
            'signature' => ['nullable', 'string', 'max:255'],
            'gateway_order_id' => ['nullable', 'string', 'max:120'],
        ]);

        $orderPreview = DB::table('selfx_hardware_orders')
            ->where('id', $data['order_id'])
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $orderPreview) {
            return ApiResponse::error('resource.not_found', 'Hardware order not found.', 404);
        }

        // Fast idempotent replay return when already confirmed
        if (in_array((string) $orderPreview->status, ['confirmed', 'active_rental', 'dispatched', 'delivered'], true)) {
            return ApiResponse::ok([
                'order_id' => $orderPreview->id,
                'order_number' => $orderPreview->order_number,
                'status' => (string) $orderPreview->status,
                'already_confirmed' => true,
                'message' => 'Hardware order is already confirmed.',
            ]);
        }

        if ((string) $orderPreview->status !== 'pending_payment') {
            return ApiResponse::error(
                'conflict.invalid_status',
                "Hardware order cannot be confirmed from status '{$orderPreview->status}'.",
                422,
            );
        }

        $provider = strtolower(trim((string) ($orderPreview->payment_gateway ?? '')));
        $paymentId = trim((string) ($data['payment_id'] ?? $data['reference_id']));
        $signature = trim((string) ($data['signature'] ?? ''));

        $shipping = is_string($orderPreview->shipping_address ?? null)
            ? (json_decode((string) $orderPreview->shipping_address, true) ?: [])
            : [];
        $cached = Cache::get('selfx_hw_checkout_'.$orderPreview->payment_reference);
        $cachedArr = is_array($cached) ? $cached : [];

        $expectedPaise = max(1, (int) ($orderPreview->amount_paise + $orderPreview->deposit_paise));
        $gatewayOrderId = trim((string) (
            $cachedArr['gateway_order_id']
            ?? $shipping['gateway_order_id']
            ?? $data['gateway_order_id']
            ?? $orderPreview->payment_reference
            ?? ''
        ));

        // CRIT-28 / CRIT-30: Strictly verify against Platform Super Admin gateway config (NEVER tenant POS store gateway)
        $platformGateways = PlatformConfig::all()['gateways'] ?? [];
        $gwConfig = is_array($platformGateways[$provider] ?? null) ? $platformGateways[$provider] : [];

        $verification = ['ok' => false, 'error' => 'Platform payment gateway is not configured for this provider.'];
        if ($provider !== '' && $gwConfig !== [] && ($gwConfig['enabled'] ?? true) === true) {
            $pending = [
                'tenant_id' => $tenantId,
                'reference_id' => (string) $orderPreview->payment_reference,
                'gateway_order_id' => $gatewayOrderId,
                'amount_paise' => $expectedPaise,
                'currency' => (string) ($cachedArr['currency'] ?? $gwConfig['currency'] ?? 'INR'),
            ];
            $verification = app(SaasBillingService::class)->verifyGatewayPayment(
                $provider,
                $gwConfig,
                $pending,
                $paymentId,
                $signature,
            );
        }

        if (empty($verification['ok'])) {
            AuditLog::write($tenantId, $request->user()?->id, 'hardware.payment_not_verified', $orderPreview->order_number);

            return ApiResponse::error(
                (string) ($verification['code'] ?? 'payment.not_verified'),
                (string) ($verification['error'] ?? 'Payment was not verified against the platform billing gateway. The order is not confirmed.'),
                422,
            );
        }

        $qty = max(1, (int) ($cachedArr['quantity'] ?? $shipping['quantity'] ?? 1));

        $outcome = DB::transaction(function () use ($orderPreview, $tenantId, $paymentId, $provider, $qty) {
            $order = DB::table('selfx_hardware_orders')
                ->where('id', $orderPreview->id)
                ->where('tenant_id', $tenantId)
                ->lockForUpdate()
                ->first();

            if (! $order) {
                return ['not_found' => true];
            }

            if (in_array((string) $order->status, ['confirmed', 'active_rental', 'dispatched', 'delivered'], true)) {
                return [
                    'already_confirmed' => true,
                    'status' => (string) $order->status,
                    'order' => $order,
                ];
            }

            if ((string) $order->status !== 'pending_payment') {
                return [
                    'invalid_status' => (string) $order->status,
                ];
            }

            // Lock hardware product row & decrement stock_qty safely
            $product = DB::table('selfx_hardware_products')
                ->where('id', $order->hardware_product_id)
                ->lockForUpdate()
                ->first();
            if ($product) {
                $nextStock = max(0, ((int) $product->stock_qty) - $qty);
                DB::table('selfx_hardware_products')
                    ->where('id', $product->id)
                    ->update([
                        'stock_qty' => $nextStock,
                        'updated_at' => now(),
                    ]);
            }

            $newStatus = $order->type === 'rent' ? 'active_rental' : 'confirmed';

            DB::table('selfx_hardware_orders')
                ->where('id', $order->id)
                ->update([
                    'status' => $newStatus,
                    'payment_reference' => $paymentId,
                    'updated_at' => now(),
                ]);

            // Create GST-split billing invoice with subscription_id = null (never a fake random UUID)
            $totalPaise = (int) ($order->amount_paise + $order->deposit_paise);
            $subtotalPaise = (int) round($totalPaise * 100 / 118);
            $taxPaise = max(0, $totalPaise - $subtotalPaise);

            $tenantGstin = DB::table('tenants')->where('id', $tenantId)->value('gstin');
            $platformGstin = Schema::hasTable('platform_settings')
                ? DB::table('platform_settings')->value('gstin')
                : null;
            $tState = (is_string($tenantGstin) && strlen(trim($tenantGstin)) >= 2) ? substr(trim($tenantGstin), 0, 2) : null;
            $pState = (is_string($platformGstin) && strlen(trim($platformGstin)) >= 2) ? substr(trim($platformGstin), 0, 2) : null;
            $isInterState = $tState !== null && $pState !== null && $tState !== $pState;

            $cgstPaise = $isInterState ? 0 : intdiv($taxPaise, 2);
            $sgstPaise = $isInterState ? 0 : ($taxPaise - $cgstPaise);
            $igstPaise = $isInterState ? $taxPaise : 0;

            $invoiceNumber = 'INV-HW-'.date('Ymd').'-'.strtoupper(Str::random(6));
            $now = now();
            $invoiceRow = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'subscription_id' => null,
                'number' => $invoiceNumber,
                'status' => 'paid',
                'subtotal_paise' => $subtotalPaise,
                'cgst_paise' => $cgstPaise,
                'sgst_paise' => $sgstPaise,
                'total_paise' => $totalPaise,
                'period_start' => $now,
                'period_end' => $now->copy()->addMonth(),
                'specimen' => false,
                'created_at' => $now,
                'updated_at' => $now,
            ];
            if (Schema::hasColumn('billing_invoices', 'igst_paise')) {
                $invoiceRow['igst_paise'] = $igstPaise;
            }
            if (Schema::hasColumn('billing_invoices', 'tax_paise')) {
                $invoiceRow['tax_paise'] = $taxPaise;
            }
            if (Schema::hasColumn('billing_invoices', 'payment_gateway')) {
                $invoiceRow['payment_gateway'] = $provider;
            }
            if (Schema::hasColumn('billing_invoices', 'payment_reference')) {
                $invoiceRow['payment_reference'] = $paymentId;
            }
            if (Schema::hasColumn('billing_invoices', 'issued_at')) {
                $invoiceRow['issued_at'] = $now;
            }
            if (Schema::hasColumn('billing_invoices', 'paid_at')) {
                $invoiceRow['paid_at'] = $now;
            }
            if (Schema::hasColumn('billing_invoices', 'title')) {
                $invoiceRow['title'] = 'SelfX Hardware Order '.$order->order_number;
            }

            DB::table('billing_invoices')->insert($invoiceRow);

            return [
                'already_confirmed' => false,
                'status' => $newStatus,
                'invoice_number' => $invoiceNumber,
                'order' => $order,
            ];
        });

        if (! empty($outcome['not_found'])) {
            return ApiResponse::error('resource.not_found', 'Hardware order not found.', 404);
        }
        if (! empty($outcome['invalid_status'])) {
            return ApiResponse::error(
                'conflict.invalid_status',
                "Hardware order cannot be confirmed from status '{$outcome['invalid_status']}'.",
                422,
            );
        }

        if (empty($outcome['already_confirmed'])) {
            Cache::forget('selfx_hw_checkout_'.$orderPreview->payment_reference);
            AuditLog::write($tenantId, $request->user()?->id, 'hardware.order_confirmed', $orderPreview->order_number);
        }

        return ApiResponse::ok([
            'order_id' => $orderPreview->id,
            'order_number' => $orderPreview->order_number,
            'status' => $outcome['status'],
            'already_confirmed' => (bool) ($outcome['already_confirmed'] ?? false),
            'invoice_number' => $outcome['invoice_number'] ?? null,
            'message' => ! empty($outcome['already_confirmed'])
                ? 'Hardware order is already confirmed.'
                : 'Hardware order confirmed successfully! Dispatch preparation has started.',
        ]);
    }

    /**
     * Tenant: Schedule a Free In-Person or Virtual Hardware Demo.
     */
    public function bookDemo(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant context required.', 401);
        }

        $data = $request->validate([
            'hardware_product_id' => ['required', 'uuid'],
            'demo_date' => ['required', 'date'],
            'demo_time_slot' => ['required', 'string', 'max:50'],
            'mode' => ['required', 'string', 'in:in_store,virtual'],
            'contact_name' => ['required', 'string', 'max:120'],
            'contact_phone' => ['required', 'string', 'max:20'],
            'store_address' => ['nullable', 'string', 'max:300'],
            'notes' => ['nullable', 'string', 'max:500'],
        ]);

        $product = DB::table('selfx_hardware_products')->where('id', $data['hardware_product_id'])->first();
        if (! $product) {
            return ApiResponse::error('resource.not_found', 'Hardware product not found.', 404);
        }

        $orderNumber = 'DEMO-'.strtoupper(Str::random(7));
        $id = (string) Str::uuid7();

        $demoDetails = [
            'date' => $data['demo_date'],
            'time_slot' => $data['demo_time_slot'],
            'mode' => $data['mode'],
            'contact_name' => $data['contact_name'],
            'contact_phone' => $data['contact_phone'],
            'store_address' => $data['store_address'] ?? null,
            'notes' => $data['notes'] ?? null,
            'assigned_specialist' => 'SelfX Retail Hardware Solutions Team',
        ];

        DB::table('selfx_hardware_orders')->insert([
            'id' => $id,
            'order_number' => $orderNumber,
            'tenant_id' => $tenantId,
            'hardware_product_id' => $product->id,
            'type' => 'demo',
            'status' => 'demo_scheduled',
            'amount_paise' => 0,
            'deposit_paise' => 0,
            'demo_details' => json_encode($demoDetails),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'hardware.demo_scheduled', $product->name);

        return ApiResponse::ok([
            'id' => $id,
            'order_number' => $orderNumber,
            'status' => 'demo_scheduled',
            'message' => "Demo booked successfully for {$data['demo_date']} ({$data['demo_time_slot']}). A SelfX specialist will connect with you.",
        ], 201);
    }

    /**
     * Tenant: List owned/rented devices for maintenance, returns, or replacements.
     */
    public function myDevices(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant context required.', 401);
        }

        $orders = DB::table('selfx_hardware_orders')
            ->join('selfx_hardware_products', 'selfx_hardware_orders.hardware_product_id', '=', 'selfx_hardware_products.id')
            ->where('selfx_hardware_orders.tenant_id', $tenantId)
            ->select(
                'selfx_hardware_orders.*',
                'selfx_hardware_products.name as product_name',
                'selfx_hardware_products.model as product_model',
                'selfx_hardware_products.category as product_category',
                'selfx_hardware_products.warranty_months'
            )
            ->orderByDesc('selfx_hardware_orders.created_at')
            ->get()
            ->map(function ($row) {
                $row->shipping_address = $row->shipping_address ? json_decode($row->shipping_address, true) : null;
                $row->demo_details = $row->demo_details ? json_decode($row->demo_details, true) : null;
                $row->rma_details = $row->rma_details ? json_decode($row->rma_details, true) : null;
                $row->courier_details = $row->courier_details ? json_decode($row->courier_details, true) : null;

                return $row;
            });

        return ApiResponse::ok($orders);
    }

    /**
     * Tenant: Submit RMA replacement claim or rental return request.
     */
    public function submitRma(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant context required.', 401);
        }

        $data = $request->validate([
            'original_order_id' => ['required', 'uuid'],
            'type' => ['required', 'string', 'in:replacement,return'],
            'serial_number' => ['nullable', 'string', 'max:80'],
            'issue_category' => ['required', 'string', 'max:80'], // touch_issue, printer_jam, power_failure, physical_damage, rental_cancellation
            'issue_description' => ['required', 'string', 'max:1000'],
            'photo_urls' => ['nullable', 'array'],
        ]);

        $origOrder = DB::table('selfx_hardware_orders')
            ->where('id', $data['original_order_id'])
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $origOrder) {
            return ApiResponse::error('resource.not_found', 'Original hardware order not found.', 404);
        }

        if (in_array((string) $origOrder->status, ['pending_payment', 'cancelled'], true)) {
            return ApiResponse::error('conflict.invalid_status', 'Cannot submit an RMA claim for an unpaid or cancelled hardware order.', 422);
        }

        $rmaNumber = 'RMA-'.strtoupper(Str::random(7));
        $id = (string) Str::uuid7();

        $rmaDetails = [
            'original_order_id' => $origOrder->id,
            'original_order_number' => $origOrder->order_number,
            'serial_number' => $data['serial_number'] ?? 'SN-UNKNOWN',
            'issue_category' => $data['issue_category'],
            'issue_description' => $data['issue_description'],
            'photo_urls' => $data['photo_urls'] ?? [],
            'rma_number' => $rmaNumber,
            'decision' => 'Approved (Under Warranty Review)',
        ];

        DB::table('selfx_hardware_orders')->insert([
            'id' => $id,
            'order_number' => $rmaNumber,
            'tenant_id' => $tenantId,
            'hardware_product_id' => $origOrder->hardware_product_id,
            'type' => $data['type'],
            'status' => $data['type'] === 'replacement' ? 'replacement_approved' : 'return_inspected',
            'amount_paise' => 0,
            'deposit_paise' => 0,
            'rma_details' => json_encode($rmaDetails),
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        AuditLog::write($tenantId, $request->user()?->id, 'hardware.rma_submitted', $rmaNumber);

        return ApiResponse::ok([
            'id' => $id,
            'rma_number' => $rmaNumber,
            'type' => $data['type'],
            'status' => 'replacement_approved',
            'message' => "RMA request submitted successfully ({$rmaNumber}). SelfX logistics will coordinate device replacement/pickup.",
        ], 201);
    }

    private function resolveTenantId(Request $request): string
    {
        return (string) (
            $request->attributes->get('token_tenant_id')
            ?: ($request->hasSession() ? $request->session()->get('tenant_id') : '')
            ?: app(TenantContext::class)->id()
            ?: ''
        );
    }
}
