<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Identity\Support\PermissionResolver;
use App\Modules\Orders\Support\OnlineReturnPolicyService;
use App\Modules\Orders\Support\OrderNumberGenerator;
use App\Modules\Orders\Support\OrderTaxCalculator;
use App\Modules\Payments\Services\PaymentGatewayService;
use App\Modules\Plans\Support\Entitlement;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreScope;
use App\Modules\Pos\Http\Controllers\Concerns\ResolvesStoreSettings;
use App\Modules\Tenancy\Models\Store;
use App\Modules\Tenancy\Models\Tenant;
use App\Modules\Tenancy\Services\StoreAvailabilityService;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\LocalizationHelper;
use App\Support\PlatformConfig;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\TenantSettings;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use RuntimeException;

class StoreReceiptSettingsController
{
    use ResolvesStoreScope;
    use ResolvesStoreSettings;

    public function __construct(
        private Entitlement $entitlements,
    ) {}

    public function receiptSettings(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        // Served on the receipt route because that path is already registered.
        // A cached route list on the server was returning 404 for /pos/dynamic-qr.
        if ($request->filled('transaction_id')) {
            $status = app(PaymentGatewayService::class)->verifyPosQrStatus(
                $model,
                (string) $request->query('transaction_id'),
                (string) $request->query('provider', 'phonepe'),
            );

            return ApiResponse::ok($status);
        }
        if ($request->filled('amount_paise')) {
            $amount = (int) round((float) $request->query('amount_paise'));
            if ($amount < 1) {
                return ApiResponse::error('validation.failed', 'Enter an amount to collect.', 422);
            }
            $orderRef = substr((string) ($request->query('order_ref') ?: ('ORD-'.date('YmdHis'))), 0, 64);

            return ApiResponse::ok(app(PaymentGatewayService::class)->generatePosQr($model, $amount, $orderRef));
        }

        $activeGateways = DB::table('payment_gateways')
            ->where('store_id', $model->id)
            ->where('status', 'active')
            ->pluck('provider')
            ->toArray();

        $phonepeCreds = app(PaymentGatewayService::class)->resolveCredentials($model->id, 'phonepe');
        $paytmCreds = app(PaymentGatewayService::class)->resolveCredentials($model->id, 'paytm');

        $upiVpa = trim((string) (
            ($phonepeCreds['config']['upi_vpa'] ?? null)
            ?: (($paytmCreds['config']['upi_vpa'] ?? null)
            ?: ($model->settings['gateway_configs']['phonepe']['upi_vpa']
            ?? ($model->settings['gateway_configs']['paytm']['upi_vpa']
            ?? ($model->settings['online_store']['payments']['phonepe']['upi_vpa']
            ?? ($model->settings['online_store']['payments']['upiQr']['vpa']
            ?? '')))))
        ));
        if (! preg_match('/^[A-Za-z0-9._-]{2,}@[A-Za-z]{2,64}$/', $upiVpa)) {
            $upiVpa = '';
        }

        $payeeName = trim((string) (
            ($phonepeCreds['config']['merchant_name'] ?? null)
            ?: (($paytmCreds['config']['merchant_name'] ?? null)
            ?: ($model->settings['gateway_configs']['phonepe']['merchant_name']
            ?? ($model->settings['gateway_configs']['paytm']['merchant_name']
            ?? ($model->settings['tenant']['tradeName']
            ?? $model->name))))
        ));

        $receiptOnlineCfg = is_array($model->settings['online_store'] ?? null) ? $model->settings['online_store'] : [];
        unset($receiptOnlineCfg['taxSettings'], $receiptOnlineCfg['taxRates']);
        $receiptOnlineCfg = $this->reconcileMinOrderAmount($receiptOnlineCfg);
        $receiptOnlineCfg['returns'] = app(OnlineReturnPolicyService::class)->forStore($model);
        $resolvedLoc = LocalizationHelper::resolveStoreLocalization($model);

        $storeDisplayCfg = is_array($model->settings['store_display'] ?? null) ? $model->settings['store_display'] : [];
        $storeDisplay = [
            'show_kiosk_pickup' => (bool) ($storeDisplayCfg['show_kiosk_pickup'] ?? false),
            'show_pos_orders' => (bool) ($storeDisplayCfg['show_pos_orders'] ?? false),
        ];

        $tenantRowForLogo = DB::table('tenants')->where('id', $model->tenant_id)->first(['settings']);
        $tenantSettingsForLogo = is_string($tenantRowForLogo?->settings ?? null)
            ? (json_decode((string) $tenantRowForLogo->settings, true) ?: [])
            : (is_array($tenantRowForLogo?->settings ?? null) ? $tenantRowForLogo->settings : []);
        $resolvedLogoUrl = null;
        foreach ([
            $model->settings['logo_url'] ?? null,
            $model->settings['tenant']['logoUrl'] ?? null,
            $model->settings['receipt']['logo_url'] ?? null,
            $tenantSettingsForLogo['logo_url'] ?? null,
            $tenantSettingsForLogo['brand']['logo_url'] ?? null,
            $tenantSettingsForLogo['branding']['logo_url'] ?? null,
        ] as $candidateLogo) {
            if (is_string($candidateLogo) && trim($candidateLogo) !== '') {
                $resolvedLogoUrl = trim($candidateLogo);
                break;
            }
        }

        $taxConfig = $this->buildTaxConfigPayload($model);
        $printerSettingsPayload = is_array($model->settings['printer'] ?? null) ? $model->settings['printer'] : [];
        $printerChannels = is_array($printerSettingsPayload['channels'] ?? null) ? $printerSettingsPayload['channels'] : [];
        foreach (['pos', 'online', 'kiosk'] as $printChannelKey) {
            $chCfg = is_array($printerChannels[$printChannelKey] ?? null) ? $printerChannels[$printChannelKey] : [];
            if (! array_key_exists('auto_print', $chCfg) || $chCfg['auto_print'] === null) {
                $chCfg['auto_print'] = $printChannelKey === 'kiosk'
                    ? (bool) ($model->settings['kiosk']['printing']['auto_print_kiosk_slip'] ?? true)
                    : true;
            } else {
                $chCfg['auto_print'] = (bool) $chCfg['auto_print'];
            }
            $printerChannels[$printChannelKey] = $chCfg;
        }
        $printerSettingsPayload['channels'] = $printerChannels;

        return ApiResponse::ok([
            'receipt_footer' => (string) ($model->settings['receipt_footer'] ?? ''),
            'pos_settings' => $this->sanitizePosSettings(is_array($model->settings['pos'] ?? null) ? $model->settings['pos'] : null),
            'has_supervisor_pin' => ! empty($model->settings['pos']['supervisor_pin_hash']),
            'printer_settings' => $printerSettingsPayload,
            'store_display' => $storeDisplay,
            'online_store_settings' => PlatformConfig::injectMaps($receiptOnlineCfg),
            'popular_items_settings' => $this->popularItemsSettingsFor($model),
            'fashion_store_settings' => array_replace_recursive(
                self::defaultFashionStoreSettings($model),
                is_array($model->settings['fashion_store'] ?? null) ? $model->settings['fashion_store'] : [],
            ),
            'tenant_settings' => $this->hydrateTenantSettings($model),
            'tax_enabled' => $taxConfig['tax_enabled'],
            'tax_scope' => $taxConfig['tax_scope'],
            'global_tax_rates' => $taxConfig['global_tax_rates'],
            'tax_config' => $taxConfig,
            'gstin' => $taxConfig['gstin'],
            'state_code' => $taxConfig['state_code'],
            'gst_pricing_mode' => $taxConfig['gst_pricing_mode'],
            'default_gst_bps' => $taxConfig['default_gst_bps'],
            'round_to_rupee' => $taxConfig['round_to_rupee'],
            'localization' => [
                'currency_code' => $resolvedLoc['currency_code'],
                'currency' => $resolvedLoc['currency'],
                'default_language' => $resolvedLoc['default_language'],
                'enabled_languages' => $resolvedLoc['enabled_language_codes'],
                'enabled_language_items' => $resolvedLoc['enabled_languages'],
                'show_language_switcher' => $resolvedLoc['show_language_switcher'],
            ],
            'order_prefix' => $model->order_prefix ?? ($model->settings['tenant']['orderPrefix'] ?? ($model->settings['tenant']['onlineOrderPrefix'] ?? 'ORD')),
            'gateway_configs' => $model->settings['gateway_configs'] ?? null,
            'active_payment_gateways' => $activeGateways,
            'upi_vpa' => $upiVpa,
            'payee_name' => $payeeName,
            'store_profile' => [
                'name' => $model->name,
                'address' => trim(implode(', ', array_filter([$model->address_line, $model->city, $model->pincode]))),
                'phone' => $model->phone ?: ($model->settings['contact_phone'] ?? ($model->settings['tenant']['supportPhone'] ?? ($model->settings['tenant']['phone'] ?? null))),
                'gstin' => $model->gstin ?: ($model->settings['tenant']['gstin'] ?? null),
                'upi_vpa' => $upiVpa,
                'payee_name' => $payeeName !== '' ? $payeeName : $model->name,
                'logo_url' => $resolvedLogoUrl,
            ],
        ]);
    }

    /**
     * POST /api/v1/stores/{store}/online-store/media
     * Upload Online Store banner/hero/theme imagery to public disk so Banner Studio stores URLs instead of base64 blobs.
     */
    public function uploadOnlineStoreMedia(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        // SEC-10: Remove SVG from upload allowlist to prevent stored XSS on API origin
        $request->validate([
            'file' => ['required', 'file', 'mimes:jpg,jpeg,png,webp,gif,mp4,webm', 'max:5120'],
        ]);

        $file = $request->file('file');
        try {
            $this->entitlements->assertStorage((string) $model->tenant_id, (int) ($file->getSize() ?: 0));
        } catch (RuntimeException $e) {
            if ($e->getMessage() === 'entitlement.limit_exceeded') {
                return ApiResponse::error('entitlement.limit_exceeded', 'Storage quota exceeded for your current plan.', 402);
            }
            throw $e;
        }

        $ext = strtolower($file->guessExtension() ?: 'png');
        $ext = preg_replace('/[^a-z0-9]/', '', $ext) ?: 'png';
        $dir = "online-store/{$model->tenant_id}/{$model->id}";
        $filename = (string) Str::uuid7().'.'.$ext;
        $storedPath = $file->storeAs($dir, $filename, 'public');

        if (! $storedPath) {
            return ApiResponse::error('storage.failed', 'Could not store uploaded media file.', 500);
        }

        $url = '/api/v1/public/asset/storage/'.ltrim((string) $storedPath, '/');

        return ApiResponse::ok([
            'url' => $url,
            'path' => (string) $storedPath,
            'size_bytes' => (int) ($file->getSize() ?: 0),
            'mime_type' => $file->getMimeType(),
        ], 201);
    }

    public function updateReceiptSettings(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'receipt_footer' => ['nullable', 'string', 'max:240'],
            'pos_settings' => ['nullable', 'array'],
            'printer_settings' => ['nullable', 'array'],
            'store_display' => ['nullable', 'array'],
            'store_display.show_kiosk_pickup' => ['nullable', 'boolean'],
            'store_display.show_pos_orders' => ['nullable', 'boolean'],
            'online_store_settings' => ['nullable', 'array'],
            'popular_items_settings' => ['nullable', 'array'],
            'fashion_store_settings' => ['nullable', 'array'],
            'tenant_settings' => ['nullable', 'array'],
            'tax_enabled' => ['nullable', 'boolean'],
            'tax_scope' => ['nullable', 'string', 'in:global,per_product'],
            'global_tax_rates' => ['nullable', 'array', 'max:10'],
            'global_tax_rates.*.name' => ['required', 'string', 'max:40'],
            'global_tax_rates.*.rate_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'global_tax_rates.*.rate_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'global_tax_rates.*.mode' => ['nullable', 'string', 'in:inclusive,exclusive,inherit'],
            'tax_config' => ['nullable', 'array'],
            'tax_config.tax_enabled' => ['nullable', 'boolean'],
            'tax_config.tax_scope' => ['nullable', 'string', 'in:global,per_product'],
            'tax_config.global_tax_rates' => ['nullable', 'array', 'max:10'],
            'tax_config.global_tax_rates.*.name' => ['required', 'string', 'max:40'],
            'tax_config.global_tax_rates.*.rate_bps' => ['nullable', 'integer', 'min:0', 'max:10000'],
            'tax_config.global_tax_rates.*.rate_percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'tax_config.global_tax_rates.*.mode' => ['nullable', 'string', 'in:inclusive,exclusive,inherit'],
            'gst_pricing_mode' => ['nullable', 'string', 'in:inclusive,exclusive'],
            'default_gst_bps' => ['nullable', 'integer', 'min:0', 'max:4000'],
            'round_to_rupee' => ['nullable', 'boolean'],
            'gstin' => ['nullable', 'string', 'max:20'],
            'state_code' => ['nullable', 'string', 'max:40'],
            'localization' => ['nullable', 'array'],
            'localization.currency_code' => ['nullable', 'string', 'max:24'],
            'localization.default_language' => ['nullable', 'string', 'max:16'],
            'localization.enabled_languages' => ['nullable', 'array'],
            'localization.show_language_switcher' => ['nullable', 'boolean'],
            'order_prefix' => ['nullable', 'string', 'max:16'],
            'gateway_configs' => ['nullable', 'array'],
        ]);

        // Per-section authorization: prevent `settings.printer`-only (or storefront-only) users
        // from mutating unrelated sections (pos_settings, tenant_settings, localization, gateway_configs, etc.).
        if ($request->user()) {
            $resolver = app(PermissionResolver::class);
            $userId = (string) $request->user()->id;
            $tenantIdStr = (string) $model->tenant_id;
            $storeIdStr = (string) $model->id;
            $isImpersonating = $request->hasSession() && (bool) $request->session()->get('impersonator_id');

            $hasSettingsManage = $resolver->hasAny($userId, $tenantIdStr, ['settings.manage'], $storeIdStr, $isImpersonating);
            if (! $hasSettingsManage) {
                $hasPrinterPerm = $resolver->hasAny($userId, $tenantIdStr, ['settings.printer'], $storeIdStr, $isImpersonating);
                $hasStorefrontPerm = $resolver->hasAny($userId, $tenantIdStr, ['storefront.manage'], $storeIdStr, $isImpersonating);
                $hasFashionPerm = $resolver->hasAny($userId, $tenantIdStr, ['fashion.manage', 'storefront.manage'], $storeIdStr, $isImpersonating);

                $sectionRules = [
                    'receipt_footer' => [$hasPrinterPerm, ['settings.printer', 'settings.manage']],
                    'printer_settings' => [$hasPrinterPerm, ['settings.printer', 'settings.manage']],
                    'online_store_settings' => [$hasStorefrontPerm, ['storefront.manage', 'settings.manage']],
                    'popular_items_settings' => [$hasStorefrontPerm, ['storefront.manage', 'settings.manage']],
                    'fashion_store_settings' => [$hasFashionPerm, ['fashion.manage', 'settings.manage']],
                    'store_display' => [false, ['settings.manage']],
                    'pos_settings' => [false, ['settings.manage']],
                    'tenant_settings' => [false, ['settings.manage']],
                    'tax_enabled' => [false, ['settings.manage']],
                    'tax_scope' => [false, ['settings.manage']],
                    'global_tax_rates' => [false, ['settings.manage']],
                    'tax_config' => [false, ['settings.manage']],
                    'gst_pricing_mode' => [false, ['settings.manage']],
                    'default_gst_bps' => [false, ['settings.manage']],
                    'round_to_rupee' => [false, ['settings.manage']],
                    'gstin' => [false, ['settings.manage']],
                    'state_code' => [false, ['settings.manage']],
                    'localization' => [false, ['settings.manage']],
                    'order_prefix' => [false, ['settings.manage']],
                    'gateway_configs' => [false, ['settings.manage']],
                ];

                foreach ($sectionRules as $sectionKey => [$allowed, $neededPerms]) {
                    if ($request->exists($sectionKey) && ! $allowed) {
                        return ApiResponse::error(
                            'permission.denied',
                            "Your assigned role does not have permission to modify '{$sectionKey}'.",
                            403,
                            ['section' => $sectionKey, 'required' => $neededPerms],
                        );
                    }
                }
            }
        }

        $beforeAudit = $this->receiptSettingsAuditSnapshot($model);
        $settings = $model->settings ?? [];
        $slugSyncPlan = null;
        if (array_key_exists('receipt_footer', $data)) {
            $settings['receipt_footer'] = trim((string) ($data['receipt_footer'] ?? ''));
        }
        if (isset($data['store_display']) && is_array($data['store_display'])) {
            $existingDisplay = is_array($settings['store_display'] ?? null) ? $settings['store_display'] : [];
            if (array_key_exists('show_kiosk_pickup', $data['store_display'])) {
                $existingDisplay['show_kiosk_pickup'] = (bool) $data['store_display']['show_kiosk_pickup'];
            }
            if (array_key_exists('show_pos_orders', $data['store_display'])) {
                $existingDisplay['show_pos_orders'] = (bool) $data['store_display']['show_pos_orders'];
            }
            $settings['store_display'] = $existingDisplay;
        }
        if (isset($data['pos_settings']) && is_array($data['pos_settings'])) {
            $existingPos = is_array($settings['pos'] ?? null) ? $settings['pos'] : [];
            $incomingPos = $data['pos_settings'];
            $wantsClearPin = ! empty($incomingPos['clear_supervisor_pin'])
                || (array_key_exists('supervisor_pin_hash', $incomingPos) && $incomingPos['supervisor_pin_hash'] === null);
            unset(
                $incomingPos['supervisor_pin_hash'],
                $incomingPos['clear_supervisor_pin'],
                $incomingPos['has_supervisor_pin'],
                $incomingPos['has_pos_pin'],
            );
            $newPinHash = null;
            if (array_key_exists('posSupervisorPin', $incomingPos)) {
                $rawPin = trim((string) ($incomingPos['posSupervisorPin'] ?? ''));
                unset($incomingPos['posSupervisorPin']);
                if ($rawPin !== '' && ! str_contains($rawPin, '•')) {
                    if (! preg_match('/^\d{4}$/', $rawPin)) {
                        return ApiResponse::error('validation.failed', 'POS PIN must be exactly 4 digits.', 422);
                    }
                    $newPinHash = Hash::make($rawPin);
                    $wantsClearPin = false;
                }
            }
            $mergedPos = array_merge($existingPos, $incomingPos);
            if ($newPinHash !== null) {
                $mergedPos['supervisor_pin_hash'] = $newPinHash;
                $mergedPos['has_supervisor_pin'] = true;
                $mergedPos['has_pos_pin'] = true;
            } elseif ($wantsClearPin) {
                unset($mergedPos['supervisor_pin_hash']);
                $mergedPos['has_supervisor_pin'] = false;
                $mergedPos['has_pos_pin'] = false;
            } else {
                $hasExistingPin = ! empty($mergedPos['supervisor_pin_hash']);
                $mergedPos['has_supervisor_pin'] = $hasExistingPin;
                $mergedPos['has_pos_pin'] = $hasExistingPin;
            }
            $settings['pos'] = $mergedPos;
        }
        if (isset($data['printer_settings']) && is_array($data['printer_settings'])) {
            $incomingPrinter = $data['printer_settings'];
            $mergedPrinter = array_merge(is_array($settings['printer'] ?? null) ? $settings['printer'] : [], $incomingPrinter);

            // Sanitize legacy dead printer keys so stale client payloads never pollute store settings
            foreach (['routing', 'activeModes', 'silentPrint', 'autoCut', 'openDrawer', 'printers'] as $deadPrinterKey) {
                unset($incomingPrinter[$deadPrinterKey], $mergedPrinter[$deadPrinterKey]);
            }

            // Sync canonical kiosk printing keys bidirectionally between `printer.channels.kiosk`,
            // `printer.kiosk_printing`, and `kiosk.printing` so `/printer-setup` and `/kiosks` never drift!
            $kioskPrintFromIncoming = is_array($incomingPrinter['kiosk_printing'] ?? null) ? $incomingPrinter['kiosk_printing'] : [];
            $kioskChFromIncoming = is_array($incomingPrinter['channels']['kiosk'] ?? null) ? $incomingPrinter['channels']['kiosk'] : [];
            if ($kioskPrintFromIncoming !== [] || $kioskChFromIncoming !== []) {
                $existingKiosk = is_array($settings['kiosk'] ?? null) ? $settings['kiosk'] : [];
                $existingKioskPrint = is_array($existingKiosk['printing'] ?? null) ? $existingKiosk['printing'] : [];
                $syncedPrint = array_merge($existingKioskPrint, $kioskPrintFromIncoming);
                if (array_key_exists('auto_print', $kioskChFromIncoming)) {
                    $syncedPrint['auto_print_kiosk_slip'] = (bool) $kioskChFromIncoming['auto_print'];
                }
                if (array_key_exists('copies', $kioskChFromIncoming)) {
                    $syncedPrint['kiosk_slip_copies'] = max(1, min(3, (int) $kioskChFromIncoming['copies']));
                }
                if (array_key_exists('counter_copies', $kioskChFromIncoming)) {
                    $syncedPrint['counter_receipt_copies'] = max(1, min(3, (int) $kioskChFromIncoming['counter_copies']));
                }
                if (array_key_exists('validation_receipt_on_scan', $kioskChFromIncoming)) {
                    $syncedPrint['auto_print_counter_handover_receipt'] = (bool) $kioskChFromIncoming['validation_receipt_on_scan'];
                }
                if (array_key_exists('auto_counter_on_order', $kioskChFromIncoming)) {
                    $syncedPrint['auto_counter_on_order'] = (bool) $kioskChFromIncoming['auto_counter_on_order'];
                }
                if (array_key_exists('print_validation_qr', $kioskChFromIncoming)) {
                    $syncedPrint['print_validation_qr'] = (bool) $kioskChFromIncoming['print_validation_qr'];
                }
                if (array_key_exists('qr_size', $kioskChFromIncoming)) {
                    $syncedPrint['qr_size'] = (string) $kioskChFromIncoming['qr_size'];
                }
                if (array_key_exists('print_queue_token', $kioskChFromIncoming)) {
                    $syncedPrint['print_queue_token_banner'] = (bool) $kioskChFromIncoming['print_queue_token'];
                }
                if (array_key_exists('print_itemized_lines', $kioskChFromIncoming)) {
                    $syncedPrint['print_itemized_lines'] = (bool) $kioskChFromIncoming['print_itemized_lines'];
                }
                if (array_key_exists('qr_instruction', $kioskChFromIncoming)) {
                    $syncedPrint['kiosk_slip_instruction'] = (string) $kioskChFromIncoming['qr_instruction'];
                }
                if (array_key_exists('single_use_qr', $kioskChFromIncoming)) {
                    $syncedPrint['single_use_qr_redemption'] = (bool) $kioskChFromIncoming['single_use_qr'];
                }
                if (array_key_exists('verify_paid_on_scan', $kioskChFromIncoming)) {
                    $syncedPrint['require_paid_status_on_scan'] = (bool) $kioskChFromIncoming['verify_paid_on_scan'];
                }
                if (array_key_exists('print_serving_checklist', $kioskChFromIncoming)) {
                    $syncedPrint['print_serving_checklist'] = (bool) $kioskChFromIncoming['print_serving_checklist'];
                }
                if (array_key_exists('counter_stamp', $kioskChFromIncoming)) {
                    $syncedPrint['counter_stamp_text'] = (string) $kioskChFromIncoming['counter_stamp'];
                }
                $existingKiosk['printing'] = $syncedPrint;
                $settings['kiosk'] = $existingKiosk;
                $mergedPrinter['kiosk_printing'] = array_merge(
                    is_array($mergedPrinter['kiosk_printing'] ?? null) ? $mergedPrinter['kiosk_printing'] : [],
                    $syncedPrint
                );
            }
            if (isset($mergedPrinter['channels']) && is_array($mergedPrinter['channels'])) {
                foreach (['pos', 'online', 'kiosk'] as $printChannelKey) {
                    if (isset($mergedPrinter['channels'][$printChannelKey]) && is_array($mergedPrinter['channels'][$printChannelKey])) {
                        $chCfg = $mergedPrinter['channels'][$printChannelKey];
                        $chCfg['auto_print'] = array_key_exists('auto_print', $chCfg) && $chCfg['auto_print'] !== null
                            ? (bool) $chCfg['auto_print']
                            : true;
                        $mergedPrinter['channels'][$printChannelKey] = $chCfg;
                    }
                }
            }
            $settings['printer'] = $mergedPrinter;
        }
        if (isset($data['online_store_settings']) && is_array($data['online_store_settings'])) {
            $incoming = PlatformConfig::stripTenantMaps($data['online_store_settings']);
            // Remove retired/insecure keys so inviteCodes, serviceableLocations, taxSettings, taxRates, and legacy payment secrets are never saved
            unset($incoming['inviteCodes'], $incoming['serviceableLocations'], $incoming['payments'], $incoming['shippingMethods'], $incoming['taxSettings'], $incoming['taxRates']);
            $existingOnline = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];
            unset($existingOnline['inviteCodes'], $existingOnline['serviceableLocations'], $existingOnline['payments'], $existingOnline['shippingMethods'], $existingOnline['taxSettings'], $existingOnline['taxRates']);

            $hasHelpFaqs = array_key_exists('helpFaqs', $incoming);
            if ($hasHelpFaqs) {
                $incoming['helpFaqs'] = $this->normalizeHelpFaqs($incoming['helpFaqs']);
            }

            $mergedOnline = PlatformConfig::stripTenantMaps(array_merge($existingOnline, $incoming));
            $mergedOnline = $this->reconcileMinOrderAmount($mergedOnline, $incoming);

            if ($hasHelpFaqs) {
                $contactCfg = is_array($mergedOnline['contact'] ?? null) ? $mergedOnline['contact'] : [];
                $contactCfg['generalInquiries'] = array_values(array_filter(
                    $mergedOnline['helpFaqs'],
                    static fn (array $faq): bool => $faq['enabled']
                ));
                $mergedOnline['contact'] = $contactCfg;
            }

            $settings['online_store'] = $mergedOnline;

            if (is_array($mergedOnline['basics'] ?? null) && array_key_exists('enabled', $mergedOnline['basics'])) {
                TenantSettings::merge((string) $model->tenant_id, [
                    'ecommerce_enabled' => (bool) $mergedOnline['basics']['enabled'],
                ]);
            }

            $customName = trim((string) ($settings['online_store']['basics']['storeName'] ?? ''));
            if ($customName !== '') {
                $model->name = $customName;
            }

            // D4 / CRIT-15: Atomic slug sync (stores.public_slug <-> tenants.slug for primary store) + slug_aliases preservation.
            $incomingBasics = is_array($incoming['basics'] ?? null) ? $incoming['basics'] : [];
            $incomingSlugRaw = null;
            if (array_key_exists('storeUrlPath', $incomingBasics) && trim((string) ($incomingBasics['storeUrlPath'] ?? '')) !== '') {
                $incomingSlugRaw = (string) $incomingBasics['storeUrlPath'];
            } elseif (array_key_exists('slug', $incomingBasics) && trim((string) ($incomingBasics['slug'] ?? '')) !== '') {
                $incomingSlugRaw = (string) $incomingBasics['slug'];
            }
            if ($incomingSlugRaw !== null) {
                $candidateSlug = strtolower(trim($incomingSlugRaw));
                if (! preg_match('/^[a-z0-9]+(?:-[a-z0-9]+)*$/', $candidateSlug) || strlen($candidateSlug) > 40) {
                    return ApiResponse::error(
                        'validation.failed',
                        'Storefront slug may only contain lowercase letters, numbers, and hyphens (max 40 chars).',
                        422,
                    );
                }

                $isPrimaryStore = $this->isPrimaryStoreForTenant($model);
                $currentStoreSlug = strtolower(trim((string) ($model->public_slug ?? '')));
                $currentTenantSlug = $isPrimaryStore
                    ? strtolower(trim((string) (DB::table('tenants')->where('id', $model->tenant_id)->value('slug') ?? '')))
                    : '';

                $slugChanged = $candidateSlug !== $currentStoreSlug
                    || ($isPrimaryStore && $candidateSlug !== $currentTenantSlug);

                if ($slugChanged) {
                    $taken = app(TenantContext::class)->withoutTenantScope(function () use ($candidateSlug, $model, $isPrimaryStore): bool {
                        if (Store::query()
                            ->whereRaw('LOWER(public_slug) = ?', [$candidateSlug])
                            ->where('id', '!=', $model->id)
                            ->exists()) {
                            return true;
                        }
                        if ($isPrimaryStore && Tenant::withTrashed()
                            ->whereRaw('LOWER(slug) = ?', [$candidateSlug])
                            ->where('id', '!=', $model->tenant_id)
                            ->exists()) {
                            return true;
                        }

                        return false;
                    }) || (Schema::hasTable('reserved_slugs') && DB::table('reserved_slugs')->whereRaw('LOWER(slug) = ?', [$candidateSlug])->exists());

                    if ($taken) {
                        return ApiResponse::error(
                            'conflict',
                            "The storefront path '{$candidateSlug}' is already taken or reserved.",
                            409,
                        );
                    }

                    $oldCustomSlug = strtolower(trim((string) ($existingOnline['basics']['storeUrlPath'] ?? '')));
                    $oldBasicsSlug = strtolower(trim((string) ($existingOnline['basics']['slug'] ?? '')));
                    $aliases = is_array($settings['slug_aliases'] ?? null)
                        ? array_values(array_filter(array_map(
                            static fn ($a): string => is_string($a) ? strtolower(trim($a)) : '',
                            $settings['slug_aliases']
                        )))
                        : [];
                    foreach ([$currentStoreSlug, $currentTenantSlug, $oldCustomSlug, $oldBasicsSlug] as $prevSlug) {
                        if ($prevSlug !== '' && $prevSlug !== $candidateSlug) {
                            $aliases[] = $prevSlug;
                        }
                    }
                    $aliases = array_values(array_unique(array_filter(
                        $aliases,
                        static fn (string $a): bool => $a !== '' && $a !== $candidateSlug
                    )));
                    if (count($aliases) > 10) {
                        $aliases = array_slice($aliases, -10);
                    }

                    $settings['slug_aliases'] = $aliases;
                    $settings['online_store']['basics']['storeUrlPath'] = $candidateSlug;
                    $settings['online_store']['basics']['slug'] = $candidateSlug;
                    $model->public_slug = $candidateSlug;
                    $slugSyncPlan = [
                        'new_slug' => $candidateSlug,
                        'is_primary' => $isPrimaryStore,
                        'flush_slugs' => array_values(array_unique(array_filter([
                            $currentStoreSlug,
                            $currentTenantSlug,
                            $oldCustomSlug,
                            $oldBasicsSlug,
                            $candidateSlug,
                        ]))),
                    ];
                } else {
                    $settings['online_store']['basics']['storeUrlPath'] = $candidateSlug;
                    $settings['online_store']['basics']['slug'] = $candidateSlug;
                }
            }
            // Sync storeLatitude/storeLongitude into stores.lat & stores.lng columns
            $contactLat = $settings['online_store']['contact']['storeLatitude'] ?? null;
            $contactLng = $settings['online_store']['contact']['storeLongitude'] ?? null;
            if (is_numeric($contactLat) && is_numeric($contactLng)) {
                $model->lat = (float) $contactLat;
                $model->lng = (float) $contactLng;
            }
        }
        if (isset($data['popular_items_settings']) && is_array($data['popular_items_settings'])) {
            $incomingPop = $data['popular_items_settings'];
            $onlineStoreCfg = is_array($settings['online_store'] ?? null) ? $settings['online_store'] : [];
            $existingPop = is_array($onlineStoreCfg['popularItems'] ?? null) ? $onlineStoreCfg['popularItems'] : [];
            $mergedPop = array_merge($existingPop, [
                'showInStorefront' => array_key_exists('show_in_storefront', $incomingPop)
                    ? (bool) $incomingPop['show_in_storefront']
                    : (bool) ($incomingPop['showInStorefront'] ?? ($existingPop['showInStorefront'] ?? true)),
                'showInPos' => array_key_exists('show_in_pos', $incomingPop)
                    ? (bool) $incomingPop['show_in_pos']
                    : (bool) ($incomingPop['showInPos'] ?? ($existingPop['showInPos'] ?? true)),
                'showInKiosk' => array_key_exists('show_in_kiosk', $incomingPop)
                    ? (bool) $incomingPop['show_in_kiosk']
                    : (bool) ($incomingPop['showInKiosk'] ?? ($existingPop['showInKiosk'] ?? true)),
                'title' => (string) ($incomingPop['title'] ?? ($existingPop['title'] ?? 'Popular right now')),
                'subtitle' => (string) ($incomingPop['subtitle'] ?? ($existingPop['subtitle'] ?? 'Most ordered here this month')),
            ]);
            $onlineStoreCfg['popularItems'] = $mergedPop;
            $settings['online_store'] = $onlineStoreCfg;
        }
        if (isset($data['tenant_settings']) && is_array($data['tenant_settings'])) {
            $settings['tenant'] = array_merge(is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [], $data['tenant_settings']);
            $tCfg = $settings['tenant'];
            $tradeName = trim((string) ($tCfg['tradeName'] ?? ''));
            if ($tradeName !== '') {
                $model->name = $tradeName;
            }
            if (array_key_exists('registeredAddress', $data['tenant_settings']) && Schema::hasColumn('stores', 'address_line')) {
                $model->address_line = trim((string) ($tCfg['registeredAddress'] ?? '')) ?: null;
            }
            if (array_key_exists('supportPhone', $data['tenant_settings']) && Schema::hasColumn('stores', 'phone')) {
                $model->phone = trim((string) ($tCfg['supportPhone'] ?? '')) ?: null;
            }
            if (array_key_exists('supportEmail', $data['tenant_settings']) && Schema::hasColumn('stores', 'email')) {
                $model->email = trim((string) ($tCfg['supportEmail'] ?? '')) ?: null;
            }
            $sanitizedTimezone = null;
            if (array_key_exists('timezone', $data['tenant_settings']) && trim((string) ($tCfg['timezone'] ?? '')) !== '' && Schema::hasColumn('stores', 'timezone')) {
                // HIGH-02: UI sends display labels like "Asia/Kolkata (IST +05:30)" — persist ONLY the valid IANA id.
                $cleanTz = OrderNumberGenerator::sanitizeTimezone((string) $tCfg['timezone']);
                if ($cleanTz !== null) {
                    $sanitizedTimezone = $cleanTz;
                    $model->timezone = $cleanTz;
                    $settings['tenant']['timezone'] = $cleanTz;
                }
            }
            if (array_key_exists('gstin', $data['tenant_settings'])) {
                $cleanGstin = strtoupper(trim((string) ($tCfg['gstin'] ?? '')));
                $model->gstin = $cleanGstin !== '' ? $cleanGstin : null;
                $settings['tenant']['gstin'] = $model->gstin ?? '';
            }
            if (array_key_exists('stateCode', $data['tenant_settings']) && Schema::hasColumn('stores', 'state_code')) {
                $sc = app(OrderTaxCalculator::class)->normalizeStateCode(
                    (string) ($tCfg['stateCode'] ?? ''),
                    (string) ($model->gstin ?? ''),
                );
                $model->state_code = $sc !== '' ? $sc : null;
                $settings['tenant']['stateCode'] = $model->state_code ?? '';
            }
            if (array_key_exists('pan', $data['tenant_settings']) && Schema::hasColumn('stores', 'pan_number')) {
                $model->pan_number = strtoupper(trim((string) ($tCfg['pan'] ?? ''))) ?: null;
            }
            if (array_key_exists('cin', $data['tenant_settings']) && Schema::hasColumn('stores', 'cin_number')) {
                $model->cin_number = strtoupper(trim((string) ($tCfg['cin'] ?? ''))) ?: null;
            }
            if (array_key_exists('fssai', $data['tenant_settings']) && Schema::hasColumn('stores', 'fssai_number')) {
                $model->fssai_number = trim((string) ($tCfg['fssai'] ?? '')) ?: null;
            }
            if (array_key_exists('drugLicense', $data['tenant_settings']) && Schema::hasColumn('stores', 'drug_license_number')) {
                $model->drug_license_number = trim((string) ($tCfg['drugLicense'] ?? '')) ?: null;
            }
            if (array_key_exists('defaultGstPercent', $data['tenant_settings']) && Schema::hasColumn('stores', 'default_gst_bps')) {
                $model->default_gst_bps = max(0, min(2800, (int) round(((float) ($tCfg['defaultGstPercent'] ?? 0)) * 100)));
            }
            if (array_key_exists('taxCalculationMethod', $data['tenant_settings'])) {
                $model->gst_pricing_mode = strtolower((string) ($tCfg['taxCalculationMethod'] ?? 'inclusive')) === 'exclusive' ? 'exclusive' : 'inclusive';
            }
            if (array_key_exists('isCompositionDealer', $data['tenant_settings']) && Schema::hasColumn('stores', 'is_composition_dealer')) {
                $model->is_composition_dealer = (bool) $tCfg['isCompositionDealer'];
            }
            if (array_key_exists('reverseChargeDefault', $data['tenant_settings']) && Schema::hasColumn('stores', 'reverse_charge_default')) {
                $model->reverse_charge_default = (bool) $tCfg['reverseChargeDefault'];
            }
            if (array_key_exists('roundToRupee', $data['tenant_settings'])) {
                $model->round_to_rupee = (bool) $tCfg['roundToRupee'];
            }
            if (array_key_exists('ewayBillThresholdRupees', $data['tenant_settings']) && Schema::hasColumn('stores', 'eway_bill_threshold_paise')) {
                $model->eway_bill_threshold_paise = max(0, (int) round(((float) ($tCfg['ewayBillThresholdRupees'] ?? 50000)) * 100));
            }
            if (array_key_exists('enableEinvoice', $data['tenant_settings']) && Schema::hasColumn('stores', 'enable_einvoice')) {
                $model->enable_einvoice = (bool) $tCfg['enableEinvoice'];
            }
            if (array_key_exists('tcsThresholdRupees', $data['tenant_settings']) && Schema::hasColumn('stores', 'tcs_threshold_paise')) {
                $model->tcs_threshold_paise = max(0, (int) round(((float) ($tCfg['tcsThresholdRupees'] ?? 5000000)) * 100));
            }
            if (array_key_exists('tcsRatePercent', $data['tenant_settings']) && Schema::hasColumn('stores', 'tcs_rate_bps')) {
                $model->tcs_rate_bps = max(0, min(1000, (int) round(((float) ($tCfg['tcsRatePercent'] ?? 0)) * 100)));
            }

            $rawPrefix = (string) ($data['tenant_settings']['orderPrefix'] ?? '');
            $cleanedPrefix = preg_replace('/[^A-Z0-9]/', '', strtoupper(trim($rawPrefix))) ?? '';
            if ($cleanedPrefix !== '') {
                $model->order_prefix = substr($cleanedPrefix, 0, 10);
                DB::table('tenants')->where('id', $model->tenant_id)->update(['order_prefix' => $model->order_prefix]);
            }

            // Mirror logo, business identity, and theme settings to tenant.settings and tenant columns
            $tenantRow = DB::table('tenants')->where('id', $model->tenant_id)->first();
            $tenantJson = json_decode((string) ($tenantRow->settings ?? ''), true);
            if (! is_array($tenantJson)) {
                $tenantJson = [];
            }
            if (array_key_exists('logoUrl', $data['tenant_settings'])) {
                $lUrl = trim((string) ($data['tenant_settings']['logoUrl'] ?? '')) ?: null;
                $settings['logo_url'] = $lUrl;
                $tenantJson['logo_url'] = $lUrl;
            }
            if (array_key_exists('darkLogoUrl', $data['tenant_settings'])) {
                $dUrl = trim((string) ($data['tenant_settings']['darkLogoUrl'] ?? '')) ?: null;
                $settings['logo_dark_url'] = $dUrl;
                $tenantJson['logo_dark_url'] = $dUrl;
            }
            if (array_key_exists('logoWidthPx', $data['tenant_settings'])) {
                $w = max(24, min(360, (int) ($data['tenant_settings']['logoWidthPx'] ?? 40)));
                $settings['logo_width_px'] = $w;
                $tenantJson['logo_width_px'] = $w;
            }
            if (array_key_exists('showStoreNameWithLogo', $data['tenant_settings'])) {
                $show = (bool) $data['tenant_settings']['showStoreNameWithLogo'];
                $settings['show_store_name_with_logo'] = $show;
                $tenantJson['show_store_name_with_logo'] = $show;
            }
            if (array_key_exists('themeMode', $data['tenant_settings']) || array_key_exists('themeAccent', $data['tenant_settings'])) {
                $tenantJson['theme'] = [
                    'mode' => (string) ($tCfg['themeMode'] ?? ($tenantJson['theme']['mode'] ?? 'light')),
                    'accent' => (string) ($tCfg['themeAccent'] ?? ($tenantJson['theme']['accent'] ?? 'orange')),
                ];
            }
            $tenantUpdates = ['settings' => json_encode($tenantJson), 'updated_at' => now()];
            if (! empty($tCfg['businessName']) && Schema::hasColumn('tenants', 'legal_name')) {
                $tenantUpdates['legal_name'] = trim((string) $tCfg['businessName']);
            }
            // HIGH-10: Do NOT overwrite tenants.gstin when editing a branch's stores.gstin (multi-state branches have independent GSTINs).
            if (! empty($tCfg['pan']) && Schema::hasColumn('tenants', 'pan')) {
                $tenantUpdates['pan'] = strtoupper(trim((string) $tCfg['pan']));
            }
            // HIGH-02: Persist ONLY the sanitized IANA timezone to tenants.timezone — never raw display labels like "Asia/Kolkata (IST +05:30)".
            if ($sanitizedTimezone !== null && Schema::hasColumn('tenants', 'timezone')) {
                $tenantUpdates['timezone'] = $sanitizedTimezone;
            }
            if (array_key_exists('currency', $data['tenant_settings'])) {
                $normCurr = LocalizationHelper::normalizeCurrencyCode($data['tenant_settings']['currency']);
                if ($normCurr !== null) {
                    $activeCurrList = LocalizationHelper::activeCurrencies();
                    $activeCurrMap = [];
                    foreach ($activeCurrList as $ac) {
                        $activeCurrMap[strtoupper((string) $ac['code'])] = $ac;
                    }
                    if (! isset($activeCurrMap[$normCurr])) {
                        return ApiResponse::error('validation.failed', "Currency '{$normCurr}' is not active on this platform.", 422);
                    }
                    if (Schema::hasColumn('tenants', 'currency')) {
                        $tenantUpdates['currency'] = $normCurr;
                    }
                    $settings['localization'] = is_array($settings['localization'] ?? null) ? $settings['localization'] : [];
                    $settings['localization']['currency_code'] = $normCurr;
                    $settings['tenant']['currency'] = $normCurr;
                }
            }
            DB::table('tenants')->where('id', $model->tenant_id)->update($tenantUpdates);
        }
        if (isset($data['localization']) && is_array($data['localization'])) {
            $locInput = $data['localization'];
            $locSettings = is_array($settings['localization'] ?? null) ? $settings['localization'] : [];

            $activeCurrencies = LocalizationHelper::activeCurrencies();
            $activeCurrencyMap = [];
            foreach ($activeCurrencies as $ac) {
                $activeCurrencyMap[strtoupper((string) $ac['code'])] = $ac;
            }

            $activeLanguages = LocalizationHelper::activeLanguages();
            $activeLangMap = [];
            foreach ($activeLanguages as $al) {
                $activeLangMap[strtolower((string) $al['code'])] = (string) $al['code'];
            }

            if (array_key_exists('currency_code', $locInput) && $locInput['currency_code'] !== null && trim((string) $locInput['currency_code']) !== '') {
                $currCode = LocalizationHelper::normalizeCurrencyCode($locInput['currency_code']);
                if ($currCode === null || ! isset($activeCurrencyMap[$currCode])) {
                    return ApiResponse::error('validation.failed', 'Selected currency is not active on this platform.', 422);
                }
                $locSettings['currency_code'] = $currCode;
                $settings['tenant'] = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
                $settings['tenant']['currency'] = $currCode;
                if (Schema::hasColumn('tenants', 'currency')) {
                    DB::table('tenants')->where('id', $model->tenant_id)->update([
                        'currency' => $currCode,
                        'updated_at' => now(),
                    ]);
                }
            }

            $providedEnabled = false;
            if (array_key_exists('enabled_languages', $locInput) && is_array($locInput['enabled_languages'])) {
                $providedEnabled = true;
                $cleanLangCodes = [];
                $seenLang = [];
                foreach ($locInput['enabled_languages'] as $entry) {
                    $rawCode = is_array($entry)
                        ? strtolower(trim((string) ($entry['code'] ?? '')))
                        : strtolower(trim((string) $entry));
                    if ($rawCode === '') {
                        continue;
                    }
                    if (! isset($activeLangMap[$rawCode])) {
                        return ApiResponse::error('validation.failed', "Language '{$rawCode}' is not active on this platform.", 422);
                    }
                    $canonical = $activeLangMap[$rawCode];
                    if (! isset($seenLang[$rawCode])) {
                        $seenLang[$rawCode] = true;
                        $cleanLangCodes[] = $canonical;
                    }
                }
                if ($cleanLangCodes === []) {
                    return ApiResponse::error('validation.failed', 'At least one active language must be enabled.', 422);
                }
                $locSettings['enabled_languages'] = $cleanLangCodes;
            }

            if (array_key_exists('default_language', $locInput) && $locInput['default_language'] !== null && trim((string) $locInput['default_language']) !== '') {
                $defCodeLower = strtolower(trim((string) $locInput['default_language']));
                if (! isset($activeLangMap[$defCodeLower])) {
                    return ApiResponse::error('validation.failed', "Default language '{$defCodeLower}' is not active on this platform.", 422);
                }
                $canonicalDef = $activeLangMap[$defCodeLower];
                $currentEnabled = is_array($locSettings['enabled_languages'] ?? null) ? $locSettings['enabled_languages'] : [];
                $currentEnabledLower = array_map(static fn ($c): string => strtolower((string) $c), $currentEnabled);

                if ($providedEnabled && ! in_array($defCodeLower, $currentEnabledLower, true)) {
                    return ApiResponse::error('validation.failed', 'Default language must be included in enabled_languages.', 422);
                }
                if (! $providedEnabled && $currentEnabled !== [] && ! in_array($defCodeLower, $currentEnabledLower, true)) {
                    $currentEnabled[] = $canonicalDef;
                    $locSettings['enabled_languages'] = $currentEnabled;
                }
                $locSettings['default_language'] = $canonicalDef;
            } elseif ($providedEnabled) {
                // Ensure existing default_language remains valid against updated enabled_languages
                $existingDefLower = strtolower(trim((string) ($locSettings['default_language'] ?? '')));
                $newEnabledLower = array_map(static fn ($c): string => strtolower((string) $c), $locSettings['enabled_languages']);
                if ($existingDefLower !== '' && ! in_array($existingDefLower, $newEnabledLower, true)) {
                    $locSettings['default_language'] = $locSettings['enabled_languages'][0];
                }
            }

            if (array_key_exists('show_language_switcher', $locInput)) {
                $locSettings['show_language_switcher'] = (bool) $locInput['show_language_switcher'];
            }

            $settings['localization'] = $locSettings;
        }
        if (isset($data['order_prefix']) && is_string($data['order_prefix'])) {
            $cleanedPrefix = preg_replace('/[^A-Z0-9]/', '', strtoupper(trim($data['order_prefix']))) ?? '';
            if ($cleanedPrefix !== '') {
                $model->order_prefix = substr($cleanedPrefix, 0, 10);
                $settings['tenant'] = array_merge(is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [], [
                    'orderPrefix' => $model->order_prefix,
                ]);
                DB::table('tenants')->where('id', $model->tenant_id)->update(['order_prefix' => $model->order_prefix]);
            }
        }
        unset($settings['order_board']);
        if (isset($data['fashion_store_settings']) && is_array($data['fashion_store_settings'])) {
            $settings['fashion_store'] = array_replace_recursive(
                self::defaultFashionStoreSettings($model),
                is_array($settings['fashion_store'] ?? null) ? $settings['fashion_store'] : [],
                $data['fashion_store_settings'],
            );
        }
        if (isset($data['gateway_configs']) && is_array($data['gateway_configs'])) {
            $settings['gateway_configs'] = array_merge(is_array($settings['gateway_configs'] ?? null) ? $settings['gateway_configs'] : [], $data['gateway_configs']);
        }

        // v17 Track 1: Additive store tax configuration persisted cleanly inside `stores.settings['tax']`
        // without clobbering any other `stores.settings` keys or breaking legacy columns.
        $incomingTaxConfig = is_array($data['tax_config'] ?? null) ? $data['tax_config'] : [];
        $incomingTenantTax = is_array($data['tenant_settings'] ?? null) ? $data['tenant_settings'] : [];
        $hasTaxMutation = array_key_exists('tax_enabled', $data)
            || array_key_exists('tax_scope', $data)
            || array_key_exists('global_tax_rates', $data)
            || array_key_exists('tax_enabled', $incomingTaxConfig)
            || array_key_exists('tax_scope', $incomingTaxConfig)
            || array_key_exists('global_tax_rates', $incomingTaxConfig)
            || array_key_exists('taxEnabled', $incomingTenantTax)
            || array_key_exists('taxScope', $incomingTenantTax)
            || array_key_exists('globalTaxRates', $incomingTenantTax);

        $explicitPricingModeProvided = array_key_exists('gst_pricing_mode', $data)
            || array_key_exists('taxCalculationMethod', $incomingTenantTax);

        if (array_key_exists('gstin', $data)) {
            $cleanGstin = strtoupper(trim((string) ($data['gstin'] ?? '')));
            $model->gstin = $cleanGstin !== '' ? $cleanGstin : null;
            $settings['tenant'] = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
            $settings['tenant']['gstin'] = $model->gstin ?? '';
            if (! array_key_exists('state_code', $data) && ! array_key_exists('stateCode', $incomingTenantTax) && $model->gstin !== null && empty($model->state_code) && Schema::hasColumn('stores', 'state_code')) {
                $detectedState = app(OrderTaxCalculator::class)->normalizeStateCode('', $model->gstin);
                if ($detectedState !== '') {
                    $model->state_code = $detectedState;
                    $settings['tenant']['stateCode'] = $detectedState;
                }
            }
        }
        if (array_key_exists('state_code', $data) && Schema::hasColumn('stores', 'state_code')) {
            $sc = app(OrderTaxCalculator::class)->normalizeStateCode(
                (string) ($data['state_code'] ?? ''),
                (string) ($model->gstin ?? ''),
            );
            $model->state_code = $sc !== '' ? $sc : null;
            $settings['tenant'] = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
            $settings['tenant']['stateCode'] = $model->state_code ?? '';
        }
        if (array_key_exists('gst_pricing_mode', $data)) {
            $model->gst_pricing_mode = strtolower((string) $data['gst_pricing_mode']) === 'exclusive' ? 'exclusive' : 'inclusive';
            $settings['tenant'] = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
            $settings['tenant']['taxCalculationMethod'] = $model->gst_pricing_mode;
        }
        if (array_key_exists('default_gst_bps', $data) && Schema::hasColumn('stores', 'default_gst_bps')) {
            $model->default_gst_bps = max(0, min(4000, (int) $data['default_gst_bps']));
            $settings['tenant'] = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
            $settings['tenant']['defaultGstPercent'] = round($model->default_gst_bps / 100, 2);
        }
        if (array_key_exists('round_to_rupee', $data)) {
            $model->round_to_rupee = (bool) $data['round_to_rupee'];
            $settings['tenant'] = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
            $settings['tenant']['roundToRupee'] = $model->round_to_rupee;
        }

        if ($hasTaxMutation) {
            $existingTax = is_array($settings['tax'] ?? null) ? $settings['tax'] : [];
            $taxEnabled = array_key_exists('tax_enabled', $data) && $data['tax_enabled'] !== null
                ? (bool) $data['tax_enabled']
                : (array_key_exists('tax_enabled', $incomingTaxConfig) && $incomingTaxConfig['tax_enabled'] !== null
                    ? (bool) $incomingTaxConfig['tax_enabled']
                    : (array_key_exists('taxEnabled', $incomingTenantTax) && $incomingTenantTax['taxEnabled'] !== null
                        ? (bool) $incomingTenantTax['taxEnabled']
                        : (array_key_exists('tax_enabled', $existingTax) ? (bool) $existingTax['tax_enabled'] : true)));

            $rawScope = array_key_exists('tax_scope', $data) && $data['tax_scope'] !== null
                ? (string) $data['tax_scope']
                : (array_key_exists('tax_scope', $incomingTaxConfig) && $incomingTaxConfig['tax_scope'] !== null
                    ? (string) $incomingTaxConfig['tax_scope']
                    : (array_key_exists('taxScope', $incomingTenantTax) && $incomingTenantTax['taxScope'] !== null
                        ? (string) $incomingTenantTax['taxScope']
                        : (string) ($existingTax['tax_scope'] ?? 'per_product')));
            $taxScope = strtolower(trim($rawScope)) === 'global' ? 'global' : 'per_product';

            $hasGlobalRatesInput = array_key_exists('global_tax_rates', $data)
                || array_key_exists('global_tax_rates', $incomingTaxConfig)
                || array_key_exists('globalTaxRates', $incomingTenantTax);
            $rawGlobalRates = array_key_exists('global_tax_rates', $data)
                ? $data['global_tax_rates']
                : (array_key_exists('global_tax_rates', $incomingTaxConfig)
                    ? $incomingTaxConfig['global_tax_rates']
                    : (array_key_exists('globalTaxRates', $incomingTenantTax)
                        ? $incomingTenantTax['globalTaxRates']
                        : ($existingTax['global_tax_rates'] ?? [])));

            $normalizedGlobalRates = $hasGlobalRatesInput
                ? OrderTaxCalculator::normalizeGlobalTaxRates($rawGlobalRates)
                : OrderTaxCalculator::normalizeGlobalTaxRates($existingTax['global_tax_rates'] ?? []);

            $settings['tax'] = [
                'tax_enabled' => $taxEnabled,
                'tax_scope' => $taxScope,
                'global_tax_rates' => $normalizedGlobalRates,
            ];

            // Keep `stores.gst_pricing_mode` cleanly aligned when global tax rows unanimously specify
            // inclusive or exclusive mode and no explicit `gst_pricing_mode` / `taxCalculationMethod` was passed.
            if (! $explicitPricingModeProvided && $taxScope === 'global' && $normalizedGlobalRates !== []) {
                $explicitRowModes = [];
                foreach ($normalizedGlobalRates as $row) {
                    if ($row['mode'] === 'inclusive' || $row['mode'] === 'exclusive') {
                        $explicitRowModes[$row['mode']] = true;
                    }
                }
                if (count($explicitRowModes) === 1) {
                    $unanimousMode = isset($explicitRowModes['exclusive']) ? 'exclusive' : 'inclusive';
                    $model->gst_pricing_mode = $unanimousMode;
                    $settings['tenant'] = is_array($settings['tenant'] ?? null) ? $settings['tenant'] : [];
                    $settings['tenant']['taxCalculationMethod'] = $unanimousMode;
                }
            }
        }
        if (is_array($settings['tenant'] ?? null)) {
            unset($settings['tenant']['taxEnabled'], $settings['tenant']['taxScope'], $settings['tenant']['globalTaxRates']);
        }

        $model->settings = $settings;
        DB::transaction(function () use ($model, $slugSyncPlan): void {
            $model->save();
            $model->touch();

            if (is_array($slugSyncPlan) && ! empty($slugSyncPlan['is_primary'])) {
                $newSlug = (string) $slugSyncPlan['new_slug'];
                $tenantRow = DB::table('tenants')->where('id', $model->tenant_id)->first(['settings']);
                $tenantSettingsJson = is_string($tenantRow?->settings ?? null)
                    ? (json_decode((string) $tenantRow->settings, true) ?: [])
                    : (is_array($tenantRow?->settings ?? null) ? $tenantRow->settings : []);
                $tenantSettingsJson['storefront'] = is_array($tenantSettingsJson['storefront'] ?? null)
                    ? $tenantSettingsJson['storefront']
                    : [];
                $tenantSettingsJson['storefront']['slug'] = $newSlug;

                DB::table('tenants')->where('id', $model->tenant_id)->update([
                    'slug' => $newSlug,
                    'settings' => json_encode($tenantSettingsJson),
                    'updated_at' => now(),
                ]);
            }
        });
        if (is_array($slugSyncPlan)) {
            foreach ($slugSyncPlan['flush_slugs'] as $cacheSlug) {
                Store::forgetPublicCache($model, (string) $cacheSlug);
            }
        } else {
            Store::forgetPublicCache($model);
        }
        $resolvedLoc = LocalizationHelper::resolveStoreLocalization($model);
        $taxConfig = $this->buildTaxConfigPayload($model);

        $afterAudit = $this->receiptSettingsAuditSnapshot($model);
        $settingsDiff = SettingsDiffHelper::diff($beforeAudit, $afterAudit);
        if ($settingsDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: (string) $model->tenant_id,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'settings',
                action: 'store.receipt_settings_updated',
                entityType: 'store_settings',
                entityId: (string) $model->id,
                entityLabel: (string) $model->name,
                before: $settingsDiff['before'],
                after: $settingsDiff['after'],
                metadata: [
                    'sections' => array_keys($data),
                    'changed_fields' => array_column($settingsDiff['changes'], 'field'),
                    'changed_count' => count($settingsDiff['changes']),
                ],
                request: $request,
                storeId: (string) $model->id,
            );
        }

        return ApiResponse::ok([
            'receipt_footer' => (string) ($settings['receipt_footer'] ?? ''),
            'pos_settings' => $this->sanitizePosSettings(is_array($settings['pos'] ?? null) ? $settings['pos'] : null),
            'has_supervisor_pin' => ! empty($settings['pos']['supervisor_pin_hash']),
            'printer_settings' => $settings['printer'] ?? null,
            'store_display' => [
                'show_kiosk_pickup' => (bool) ($settings['store_display']['show_kiosk_pickup'] ?? false),
                'show_pos_orders' => (bool) ($settings['store_display']['show_pos_orders'] ?? false),
            ],
            'online_store_settings' => PlatformConfig::injectMaps(is_array($settings['online_store'] ?? null) ? array_diff_key($settings['online_store'], ['taxSettings' => true, 'taxRates' => true]) : null),
            'popular_items_settings' => $this->popularItemsSettingsFor($model),
            'fashion_store_settings' => array_replace_recursive(
                self::defaultFashionStoreSettings($model),
                is_array($settings['fashion_store'] ?? null) ? $settings['fashion_store'] : [],
            ),
            'tenant_settings' => $this->hydrateTenantSettings($model),
            'tax_enabled' => $taxConfig['tax_enabled'],
            'tax_scope' => $taxConfig['tax_scope'],
            'global_tax_rates' => $taxConfig['global_tax_rates'],
            'tax_config' => $taxConfig,
            'gstin' => $taxConfig['gstin'],
            'state_code' => $taxConfig['state_code'],
            'gst_pricing_mode' => $taxConfig['gst_pricing_mode'],
            'default_gst_bps' => $taxConfig['default_gst_bps'],
            'round_to_rupee' => $taxConfig['round_to_rupee'],
            'localization' => [
                'currency_code' => $resolvedLoc['currency_code'],
                'currency' => $resolvedLoc['currency'],
                'default_language' => $resolvedLoc['default_language'],
                'enabled_languages' => $resolvedLoc['enabled_language_codes'],
                'enabled_language_items' => $resolvedLoc['enabled_languages'],
                'show_language_switcher' => $resolvedLoc['show_language_switcher'],
            ],
            'order_prefix' => $model->order_prefix ?? 'ORD',
            'gateway_configs' => $settings['gateway_configs'] ?? null,
        ]);
    }

    public function hours(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        return ApiResponse::ok($this->hoursFor($model));
    }

    public function updateHours(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        if ($request->hasAny(['is_open', 'enforce_weekly_schedule', 'allow_scheduled_orders_when_closed', 'weekly_schedule', 'outside_hours_message', 'manually_closed_message', 'timezone'])) {
            $data = $request->validate([
                'is_open' => ['sometimes', 'boolean'],
                'enforce_weekly_schedule' => ['sometimes', 'boolean'],
                'allow_scheduled_orders_when_closed' => ['sometimes', 'boolean'],
                'timezone' => ['sometimes', 'string', 'max:80'],
                'outside_hours_message' => ['nullable', 'string', 'max:500'],
                'manually_closed_message' => ['nullable', 'string', 'max:500'],
                'weekly_schedule' => ['sometimes', 'array'],
                'weekly_schedule.*.enabled' => ['sometimes', 'boolean'],
                'weekly_schedule.*.shifts' => ['sometimes', 'array'],
                'weekly_schedule.*.shifts.*.open' => ['required_with:weekly_schedule.*.shifts', 'date_format:H:i'],
                'weekly_schedule.*.shifts.*.close' => ['required_with:weekly_schedule.*.shifts', 'date_format:H:i'],
            ]);
        } else {
            $data = $request->validate([
                'open' => ['required', 'date_format:H:i'],
                'close' => ['required', 'date_format:H:i'],
            ]);
            if ($data['open'] >= $data['close']) {
                return ApiResponse::error('validation.failed', 'Closing time must be after opening time.', 422);
            }
        }

        $beforeHours = $this->hoursFor($model);
        try {
            $result = app(StoreAvailabilityService::class)->update($model, $data);
        } catch (ValidationException $e) {
            $first = collect($e->errors())->flatten()->first() ?: 'Invalid schedule settings.';

            return ApiResponse::error('validation.failed', (string) $first, 422);
        }

        $hoursDiff = SettingsDiffHelper::diff(is_array($beforeHours) ? $beforeHours : [], is_array($result) ? $result : []);
        if ($hoursDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: (string) $model->tenant_id,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'settings',
                action: 'store.hours_updated',
                entityType: 'store_hours',
                entityId: (string) $model->id,
                entityLabel: (string) $model->name,
                before: $hoursDiff['before'],
                after: $hoursDiff['after'],
                request: $request,
                storeId: (string) $model->id,
            );
        }

        return ApiResponse::ok($result);
    }

    public function updateOrderingStatus(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }

        $data = $request->validate([
            'is_open' => ['required', 'boolean'],
        ]);

        $beforeOpen = (bool) ($this->hoursFor($model)['is_open'] ?? true);
        $updated = app(StoreAvailabilityService::class)->setManualOpen($model, (bool) $data['is_open']);

        ActivityLogger::record(
            tenantId: (string) $model->tenant_id,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'store.ordering_status_updated',
            entityType: 'store_hours',
            entityId: (string) $model->id,
            entityLabel: (string) $model->name,
            before: ['is_open' => $beforeOpen],
            after: ['is_open' => (bool) $data['is_open']],
            request: $request,
            storeId: (string) $model->id,
        );

        return ApiResponse::ok($updated);
    }

    public function addZone(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'pincode' => ['required', 'string', 'max:12'],
            'charge_paise' => ['required', 'integer', 'min:0'],
        ]);
        DB::table('delivery_zones')->updateOrInsert(
            ['store_id' => $model->id, 'pincode' => $data['pincode']],
            [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $model->tenant_id,
                'charge_paise' => $data['charge_paise'],
                'created_at' => now(),
                'updated_at' => now(),
            ],
        );

        return ApiResponse::ok(['pincode' => $data['pincode'], 'charge_paise' => $data['charge_paise']]);
    }

    public function saveSections(Request $request, string $store): JsonResponse
    {
        $model = $this->store($request, $store);
        if ($model instanceof JsonResponse) {
            return $model;
        }
        $data = $request->validate([
            'sections' => ['present', 'array', 'max:8'],
            'sections.*.position' => ['required', 'integer', 'min:1', 'max:8'],
            'sections.*.kind' => ['required', 'in:banner,collection,announcement'],
            'sections.*.title' => ['required', 'string', 'max:80'],
        ]);
        DB::transaction(function () use ($model, $data) {
            DB::table('storefront_sections')->where('store_id', $model->id)->delete();
            foreach ($data['sections'] as $section) {
                DB::table('storefront_sections')->insert([
                    'id' => (string) Str::uuid7(),
                    'store_id' => $model->id,
                    'position' => (int) $section['position'],
                    'kind' => $section['kind'],
                    'title' => $section['title'],
                    'created_at' => now(),
                ]);
            }
        });

        return ApiResponse::ok(['count' => count($data['sections'])]);
    }

    /**
     * Hydrate `tenant_settings` from canonical `stores.*` columns so `/branches` and `/settings/taxes`
     * share a single source of truth and never drift or overwrite each other.
     *
     * @return array<string, mixed>|null
     */
    private function hydrateTenantSettings(Store $model): ?array
    {
        $rawTenant = is_array($model->settings['tenant'] ?? null) ? $model->settings['tenant'] : [];
        $hydrated = $rawTenant;

        if ($model->gstin !== null && trim((string) $model->gstin) !== '') {
            $hydrated['gstin'] = strtoupper(trim((string) $model->gstin));
        }
        if ($model->state_code !== null && trim((string) $model->state_code) !== '') {
            $hydrated['stateCode'] = app(OrderTaxCalculator::class)->normalizeStateCode(
                (string) $model->state_code,
                (string) ($model->gstin ?? ''),
            );
        }
        $hydrated['taxCalculationMethod'] = $model->gst_pricing_mode === 'exclusive' ? 'exclusive' : 'inclusive';
        $hydrated['roundToRupee'] = (bool) ($model->round_to_rupee ?? true);
        if (Schema::hasColumn('stores', 'is_composition_dealer')) {
            $hydrated['isCompositionDealer'] = (bool) ($model->is_composition_dealer ?? ($rawTenant['isCompositionDealer'] ?? false));
        }
        if (Schema::hasColumn('stores', 'default_gst_bps') && $model->default_gst_bps !== null) {
            $hydrated['defaultGstPercent'] = round(((int) $model->default_gst_bps) / 100, 2);
        }
        if (Schema::hasColumn('stores', 'reverse_charge_default')) {
            $hydrated['reverseChargeDefault'] = (bool) ($model->reverse_charge_default ?? ($rawTenant['reverseChargeDefault'] ?? false));
        }
        if (Schema::hasColumn('stores', 'eway_bill_threshold_paise') && $model->eway_bill_threshold_paise !== null) {
            $hydrated['ewayBillThresholdRupees'] = (int) round(((int) $model->eway_bill_threshold_paise) / 100);
        }
        if (Schema::hasColumn('stores', 'enable_einvoice')) {
            $hydrated['enableEinvoice'] = (bool) ($model->enable_einvoice ?? ($rawTenant['enableEinvoice'] ?? false));
        }
        if (Schema::hasColumn('stores', 'pan_number') && $model->pan_number !== null && trim((string) $model->pan_number) !== '') {
            $hydrated['pan'] = strtoupper(trim((string) $model->pan_number));
        }
        if (Schema::hasColumn('stores', 'cin_number') && $model->cin_number !== null && trim((string) $model->cin_number) !== '') {
            $hydrated['cin'] = strtoupper(trim((string) $model->cin_number));
        }
        if (Schema::hasColumn('stores', 'fssai_number') && $model->fssai_number !== null && trim((string) $model->fssai_number) !== '') {
            $hydrated['fssai'] = trim((string) $model->fssai_number);
        }
        if (Schema::hasColumn('stores', 'drug_license_number') && $model->drug_license_number !== null && trim((string) $model->drug_license_number) !== '') {
            $hydrated['drugLicense'] = trim((string) $model->drug_license_number);
        }
        if (Schema::hasColumn('stores', 'timezone') && $model->timezone !== null && trim((string) $model->timezone) !== '') {
            $hydrated['timezone'] = OrderNumberGenerator::sanitizeTimezone((string) $model->timezone) ?? 'Asia/Kolkata';
        }

        $taxCfg = app(OrderTaxCalculator::class)->storeTaxConfig($model);
        $hydrated['taxEnabled'] = $taxCfg['tax_enabled'];
        $hydrated['taxScope'] = $taxCfg['tax_scope'];
        $hydrated['globalTaxRates'] = OrderTaxCalculator::formatGlobalTaxRatesForApi($taxCfg['global_tax_rates']);

        return $hydrated !== [] ? $hydrated : null;
    }

    /**
     * Build the canonical store tax configuration payload returned by `receiptSettings` & `updateReceiptSettings`.
     *
     * @return array{
     *     tax_enabled: bool,
     *     tax_scope: 'global'|'per_product',
     *     global_tax_rates: list<array{name: string, rate_bps: int, rate_percent: float, mode: 'inclusive'|'exclusive'|'inherit'}>,
     *     gstin: ?string,
     *     state_code: ?string,
     *     gst_pricing_mode: 'inclusive'|'exclusive',
     *     default_gst_bps: int,
     *     round_to_rupee: bool,
     *     is_composition_dealer: bool,
     *     reverse_charge_default: bool,
     *     enable_einvoice: bool,
     *     eway_bill_threshold_paise: int,
     *     pan_number: ?string,
     *     cin_number: ?string,
     *     fssai_number: ?string,
     *     drug_license_number: ?string
     * }
     */
    private function buildTaxConfigPayload(Store $model): array
    {
        $calculator = app(OrderTaxCalculator::class);
        $taxCfg = $calculator->storeTaxConfig($model);
        $rawTenant = is_array($model->settings['tenant'] ?? null) ? $model->settings['tenant'] : [];
        $gstin = $model->gstin !== null && trim((string) $model->gstin) !== ''
            ? strtoupper(trim((string) $model->gstin))
            : (! empty($rawTenant['gstin']) ? strtoupper(trim((string) $rawTenant['gstin'])) : null);
        $stateCode = $calculator->normalizeStateCode(
            (string) ($model->state_code ?: ($rawTenant['stateCode'] ?? '')),
            (string) ($gstin ?? ''),
        );
        $taxInclusive = $calculator->isTaxInclusive($model);

        return [
            'tax_enabled' => $taxCfg['tax_enabled'],
            'tax_scope' => $taxCfg['tax_scope'],
            'global_tax_rates' => OrderTaxCalculator::formatGlobalTaxRatesForApi($taxCfg['global_tax_rates']),
            'gstin' => $gstin,
            'state_code' => $stateCode !== '' ? $stateCode : null,
            'gst_pricing_mode' => $taxInclusive ? 'inclusive' : 'exclusive',
            'default_gst_bps' => max(0, (int) ($model->default_gst_bps ?? 0)),
            'round_to_rupee' => (bool) ($model->round_to_rupee ?? true),
            'is_composition_dealer' => (bool) ($model->is_composition_dealer ?? ($rawTenant['isCompositionDealer'] ?? false)),
            'reverse_charge_default' => (bool) ($model->reverse_charge_default ?? ($rawTenant['reverseChargeDefault'] ?? false)),
            'enable_einvoice' => (bool) ($model->enable_einvoice ?? ($rawTenant['enableEinvoice'] ?? false)),
            'eway_bill_threshold_paise' => $model->eway_bill_threshold_paise !== null
                ? (int) $model->eway_bill_threshold_paise
                : (int) round(((float) ($rawTenant['ewayBillThresholdRupees'] ?? 50000)) * 100),
            'pan_number' => $model->pan_number ?: (! empty($rawTenant['pan']) ? strtoupper(trim((string) $rawTenant['pan'])) : null),
            'cin_number' => $model->cin_number ?: (! empty($rawTenant['cin']) ? strtoupper(trim((string) $rawTenant['cin'])) : null),
            'fssai_number' => $model->fssai_number ?: (! empty($rawTenant['fssai']) ? trim((string) $rawTenant['fssai']) : null),
            'drug_license_number' => $model->drug_license_number ?: (! empty($rawTenant['drugLicense']) ? trim((string) $rawTenant['drugLicense']) : null),
        ];
    }

    /**
     * HIGH-01: Keep `online_store.shipping.minOrderAmount` as the canonical SSOT and mirror it
     * to legacy `online_store.basics.minOrderAmount` so all readers and UI surfaces agree 100%.
     *
     * @param  array<string, mixed>  $onlineStore
     * @param  array<string, mixed>|null  $incoming
     * @return array<string, mixed>
     */
    private function reconcileMinOrderAmount(array $onlineStore, ?array $incoming = null): array
    {
        $shipping = is_array($onlineStore['shipping'] ?? null) ? $onlineStore['shipping'] : [];
        $basics = is_array($onlineStore['basics'] ?? null) ? $onlineStore['basics'] : [];

        $incomingShipping = is_array($incoming['shipping'] ?? null) ? $incoming['shipping'] : [];
        $incomingBasics = is_array($incoming['basics'] ?? null) ? $incoming['basics'] : [];

        $hasIncomingShipping = array_key_exists('minOrderAmount', $incomingShipping)
            && $incomingShipping['minOrderAmount'] !== null
            && $incomingShipping['minOrderAmount'] !== '';
        $hasIncomingBasics = array_key_exists('minOrderAmount', $incomingBasics)
            && $incomingBasics['minOrderAmount'] !== null
            && $incomingBasics['minOrderAmount'] !== '';

        $resolved = null;
        if ($hasIncomingShipping) {
            $resolved = max(0.0, (float) $incomingShipping['minOrderAmount']);
        } elseif ($hasIncomingBasics) {
            $resolved = max(0.0, (float) $incomingBasics['minOrderAmount']);
        } elseif (array_key_exists('minOrderAmount', $shipping) && $shipping['minOrderAmount'] !== null && $shipping['minOrderAmount'] !== '') {
            $resolved = max(0.0, (float) $shipping['minOrderAmount']);
        } elseif (array_key_exists('minOrderAmount', $basics) && $basics['minOrderAmount'] !== null && $basics['minOrderAmount'] !== '') {
            $resolved = max(0.0, (float) $basics['minOrderAmount']);
        }

        if ($resolved !== null) {
            $normalized = (fmod($resolved, 1.0) === 0.0) ? (int) $resolved : round($resolved, 2);
            $shipping['minOrderAmount'] = $normalized;
            $basics['minOrderAmount'] = $normalized;
            $onlineStore['shipping'] = $shipping;
            $onlineStore['basics'] = $basics;
        }

        return $onlineStore;
    }

    private function isPrimaryStoreForTenant(Store $model): bool
    {
        if ((bool) $model->is_default) {
            return true;
        }

        $primaryId = Store::query()
            ->where('tenant_id', $model->tenant_id)
            ->where(function ($q): void {
                $q->whereNull('location_role')->orWhere('location_role', 'store');
            })
            ->orderByDesc('is_default')
            ->orderBy('created_at')
            ->value('id');

        if ($primaryId === null) {
            $primaryId = Store::query()
                ->where('tenant_id', $model->tenant_id)
                ->orderByDesc('is_default')
                ->orderBy('created_at')
                ->value('id');
        }

        return (string) $primaryId === (string) $model->id;
    }

    /**
     * Strip supervisor PIN secret hashes before returning POS settings in API responses.
     *
     * @param  array<string, mixed>|null  $pos
     * @return array<string, mixed>
     */
    private function sanitizePosSettings(?array $pos): array
    {
        $clean = is_array($pos) ? $pos : [];
        $hasSupervisorPin = ! empty($clean['supervisor_pin_hash']);
        unset($clean['supervisor_pin_hash'], $clean['posSupervisorPin'], $clean['clear_supervisor_pin']);
        $clean['has_supervisor_pin'] = $hasSupervisorPin;
        $clean['has_pos_pin'] = $hasSupervisorPin;

        return $clean;
    }

    /**
     * Build a clean diff snapshot of all store receipt, POS, printer, online store, tax, and localization settings.
     *
     * @return array<string, mixed>
     */
    private function receiptSettingsAuditSnapshot(Store $model): array
    {
        $rawSettings = is_array($model->settings) ? $model->settings : [];
        $posSettings = is_array($rawSettings['pos'] ?? null) ? $rawSettings['pos'] : [];
        $pinHash = $posSettings['supervisor_pin_hash'] ?? null;
        $cleanSettings = $rawSettings;
        if (is_array($cleanSettings['pos'] ?? null)) {
            $cleanSettings['pos'] = $this->sanitizePosSettings($cleanSettings['pos']);
            if ($pinHash !== null && $pinHash !== '') {
                $cleanSettings['pos']['supervisor_pin'] = (string) $pinHash;
            }
        }

        return [
            'name' => $model->name,
            'public_slug' => $model->public_slug,
            'gstin' => $model->gstin,
            'state_code' => $model->state_code,
            'gst_pricing_mode' => $model->gst_pricing_mode,
            'default_gst_bps' => $model->default_gst_bps,
            'round_to_rupee' => (bool) $model->round_to_rupee,
            'order_prefix' => $model->order_prefix,
            'timezone' => $model->timezone,
            'settings' => $cleanSettings,
        ];
    }
}
