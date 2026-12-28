<?php

namespace App\Modules\Pos\Http\Controllers;

use App\Modules\Plans\Support\Entitlement;
use App\Modules\Pos\Models\TerminalDevice;
use App\Modules\Pos\Support\TerminalHealthService;
use App\Modules\Printing\Services\ReceiptDispatch;
use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use App\Support\Tenancy\TenantContext;
use App\Support\UrlResolver;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Laravel\Sanctum\PersonalAccessToken;

class TerminalController
{
    public static function defaultKioskSettings(?Store $store = null): array
    {
        return [
            'enabled' => true,
            'welcome_title' => $store ? 'Welcome to '.$store->name : 'Self-Ordering Kiosk',
            'welcome_subtitle' => 'Tap anywhere to browse items, pay instantly, and collect at the counter.',
            'banner_url' => 'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=1400&q=80',
            'show_menu_banner' => false,
            'screensaver_urls' => [
                'https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&w=900&q=80',
                'https://images.unsplash.com/photo-1604719312566-8912e9227c6a?auto=format&fit=crop&w=900&q=80',
                'https://images.unsplash.com/photo-1578916171728-46686eac8d58?auto=format&fit=crop&w=900&q=80',
            ],
            'accent_color' => '#ea580c',
            'primary_color' => '#ea580c',
            'secondary_color' => '#16a34a',
            'layout_columns' => '3',
            'show_product_images' => true,
            'show_stock_badges' => true,
            'show_sku_barcode' => true,
            'enable_barcode_scanner' => true,
            'enable_upsell_recommendations' => true,
            'allow_promo_code' => false,
            'order_types' => [
                'in_store' => true,
                'takeaway' => true,
                'express_pickup' => true,
                'delivery' => false,
            ],
            'default_order_type' => 'express_pickup',
            'require_customer_phone' => false,
            'require_customer_name' => false,
            'require_customer_email' => false,
            'enable_table_number' => false,
            'allow_guest_checkout' => true,
            'payment_modes' => [
                'upi_qr' => true,
                'card_tap' => true,
                'pay_at_counter' => false,
            ],
            'default_language' => 'en',
            'supported_languages' => ['en', 'hi', 'te'],
            'allow_language_switcher' => true,
            'tax_display_mode' => 'inclusive',
            'carry_bag_fee_paise' => 0,
            'idle_timeout_seconds' => 90,
            'sound_effects' => true,
            'require_pin_for_settings' => true,
            'printing' => [
                'printer_name' => 'Kiosk Thermal Printer',
                'printer_paper_width' => '80mm',
                'printer_connection_type' => 'browser',
                'printer_ip' => '',
                'auto_print_kiosk_slip' => true,
                'print_validation_qr' => true,
                'qr_size' => 'L',
                'print_queue_token_banner' => true,
                'print_itemized_lines' => true,
                'kiosk_slip_copies' => 1,
                'kiosk_slip_instruction' => 'Scan this QR slip at the counter to validate & collect your items.',
                'auto_print_counter_handover_receipt' => true,
                'counter_receipt_copies' => 1,
                'print_serving_checklist' => true,
                'single_use_qr_redemption' => true,
                'require_paid_status_on_scan' => true,
                'open_drawer_on_unpaid_scan' => true,
                'counter_stamp_text' => 'QR VERIFIED AT COUNTER — READY TO SERVE',
            ],
        ];
    }

    /**
     * Resolve effective store kiosk settings with defaults and synchronized primary/accent colors.
     *
     * @return array<string, mixed>
     */
    public static function resolveKioskSettings(Store $store): array
    {
        $stored = is_array($store->settings['kiosk'] ?? null) ? $store->settings['kiosk'] : [];
        $merged = array_replace_recursive(self::defaultKioskSettings($store), $stored);

        // Keep kiosk.printing aligned with canonical printer.kiosk_printing / printer.channels.kiosk
        $printerCfg = is_array($store->settings['printer'] ?? null) ? $store->settings['printer'] : [];
        if (is_array($printerCfg['kiosk_printing'] ?? null)) {
            $merged['printing'] = array_merge($merged['printing'] ?? [], $printerCfg['kiosk_printing']);
        }
        if (is_array($printerCfg['channels']['kiosk'] ?? null)) {
            $ch = $printerCfg['channels']['kiosk'];
            if (array_key_exists('auto_print', $ch)) {
                $merged['printing']['auto_print_kiosk_slip'] = (bool) $ch['auto_print'];
            }
            if (array_key_exists('copies', $ch)) {
                $merged['printing']['kiosk_slip_copies'] = max(1, min(3, (int) $ch['copies']));
            }
            if (array_key_exists('counter_copies', $ch)) {
                $merged['printing']['counter_receipt_copies'] = max(1, min(3, (int) $ch['counter_copies']));
            }
            if (array_key_exists('validation_receipt_on_scan', $ch)) {
                $merged['printing']['auto_print_counter_handover_receipt'] = (bool) $ch['validation_receipt_on_scan'];
            }
            if (array_key_exists('auto_counter_on_order', $ch)) {
                $merged['printing']['auto_counter_on_order'] = (bool) $ch['auto_counter_on_order'];
            }
            if (array_key_exists('print_validation_qr', $ch)) {
                $merged['printing']['print_validation_qr'] = (bool) $ch['print_validation_qr'];
            }
            if (array_key_exists('qr_size', $ch)) {
                $merged['printing']['qr_size'] = (string) $ch['qr_size'];
            }
            if (array_key_exists('print_queue_token', $ch)) {
                $merged['printing']['print_queue_token_banner'] = (bool) $ch['print_queue_token'];
            }
            if (array_key_exists('print_itemized_lines', $ch)) {
                $merged['printing']['print_itemized_lines'] = (bool) $ch['print_itemized_lines'];
            }
            if (array_key_exists('qr_instruction', $ch) && trim((string) $ch['qr_instruction']) !== '') {
                $merged['printing']['kiosk_slip_instruction'] = (string) $ch['qr_instruction'];
            }
            if (array_key_exists('single_use_qr', $ch)) {
                $merged['printing']['single_use_qr_redemption'] = (bool) $ch['single_use_qr'];
            }
            if (array_key_exists('verify_paid_on_scan', $ch)) {
                $merged['printing']['require_paid_status_on_scan'] = (bool) $ch['verify_paid_on_scan'];
            }
            if (array_key_exists('print_serving_checklist', $ch)) {
                $merged['printing']['print_serving_checklist'] = (bool) $ch['print_serving_checklist'];
            }
            if (array_key_exists('counter_stamp', $ch) && trim((string) $ch['counter_stamp']) !== '') {
                $merged['printing']['counter_stamp_text'] = (string) $ch['counter_stamp'];
            }
        }

        // Expose resolved kiosk channel paper_width_mm (channels.kiosk -> default_paper_width_mm -> activeTemplateTab -> printing.printer_paper_width -> 80)
        $kioskCh = is_array($printerCfg['channels']['kiosk'] ?? null) ? $printerCfg['channels']['kiosk'] : [];
        $resolvedPaperWidthMm = ReceiptDispatch::parsePaperWidthMm($kioskCh['paper_width'] ?? $kioskCh['paper_width_mm'] ?? null)
            ?? ReceiptDispatch::parsePaperWidthMm($printerCfg['default_paper_width_mm'] ?? $printerCfg['activeTemplateTab'] ?? null)
            ?? ReceiptDispatch::parsePaperWidthMm($merged['printing']['printer_paper_width'] ?? null)
            ?? 80;
        $merged['paper_width_mm'] = $resolvedPaperWidthMm;
        $merged['printing']['paper_width_mm'] = $resolvedPaperWidthMm;
        $merged['printing']['printer_paper_width'] = $resolvedPaperWidthMm >= 200 ? 'A4' : ($resolvedPaperWidthMm.'mm');

        $hasStoredPrimary = ! empty($stored['primary_color']) && is_string($stored['primary_color']);
        $hasStoredAccent = ! empty($stored['accent_color']) && is_string($stored['accent_color']);
        if ($hasStoredPrimary && ! $hasStoredAccent) {
            $merged['accent_color'] = $stored['primary_color'];
        } elseif ($hasStoredAccent && ! $hasStoredPrimary) {
            $merged['primary_color'] = $stored['accent_color'];
        }

        return $merged;
    }

    private function resolveTenantId(Request $request): string
    {
        $fromToken = (string) ($request->attributes->get('token_tenant_id') ?? '');
        if ($fromToken !== '') {
            return $fromToken;
        }
        $fromSession = $request->hasSession() ? (string) ($request->session()->get('tenant_id') ?? '') : '';
        if ($fromSession !== '') {
            return $fromSession;
        }
        $fromCtx = (string) (app(TenantContext::class)->id() ?? '');
        if ($fromCtx !== '') {
            return $fromCtx;
        }
        if ($request->user()) {
            if ($request->user() instanceof TerminalDevice) {
                return (string) $request->user()->tenant_id;
            }

            return (string) (DB::table('staff_profiles')->where('user_id', $request->user()->id)->value('tenant_id') ?? '');
        }

        return '';
    }

    public function index(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $kindFilter = $request->query('kind');
        $query = DB::table('counters')
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->orderBy('code');

        if (is_string($kindFilter) && in_array($kindFilter, ['pos', 'kiosk'], true)) {
            $query->where('kind', $kindFilter);
        }

        $terminals = $query->get();

        $printersById = DB::table('printers')
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get(['id', 'name', 'transport', 'status'])
            ->keyBy('id');

        $terminalIds = $terminals->pluck('id')->map(fn ($id) => (string) $id)->all();
        $lastEventMap = TerminalHealthService::lastEventSummariesFor($tenantId, $terminalIds);

        $rows = $terminals->map(fn ($row) => $this->presentTerminal($row, $store, $printersById, $lastEventMap[(string) $row->id] ?? null));

        $kioskSettings = self::resolveKioskSettings($store);

        $counterLimit = app(Entitlement::class)->value($tenantId, 'limit.counters');

        return ApiResponse::ok([
            'terminals' => $rows->values(),
            'pos_terminals' => $rows->where('kind', 'pos')->values(),
            'kiosks' => $rows->where('kind', 'kiosk')->values(),
            'kiosk_settings' => $kioskSettings,
            'stats' => [
                'total' => $rows->count(),
                'paired' => $rows->filter(fn ($t) => $t['is_paired'])->count(),
                'unpaired' => $rows->filter(fn ($t) => ! $t['is_paired'])->count(),
                'with_pin' => $rows->filter(fn ($t) => $t['has_pin'])->count(),
                'plan_limit' => $counterLimit > 0 ? $counterLimit : ($counterLimit === -1 ? 'unlimited' : 1),
                'store_id' => $tenantId,
                'branch_id' => $store->id,
                'branch_name' => $store->name,
                'branch_code' => $store->code,
            ],
        ]);
    }

    public function health(Request $request, string $storeId, string $counterId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $counter = DB::table('counters')
            ->where('id', $counterId)
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $printersById = DB::table('printers')
            ->where('store_id', $store->id)
            ->where('tenant_id', $tenantId)
            ->whereNull('deleted_at')
            ->get(['id', 'name', 'transport', 'status'])
            ->keyBy('id');

        $limit = max(1, min(200, (int) $request->query('limit', 50)));
        $events = TerminalHealthService::historyFor($tenantId, (string) $counter->id, $limit);
        $lastSummary = $events[0]['summary'] ?? null;

        return ApiResponse::ok([
            'terminal' => $this->presentTerminal($counter, $store, $printersById, $lastSummary),
            'events' => $events,
        ]);
    }

    public function store(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $counterLimit = app(Entitlement::class)->value($tenantId, 'limit.counters');
        if ($counterLimit === 0) {
            $hasSubscription = DB::table('subscriptions')
                ->where('tenant_id', $tenantId)
                ->whereIn('status', ['active', 'trialing', 'past_due', 'grace'])
                ->exists();
            if (! $hasSubscription) {
                $counterLimit = 2;
            }
        }
        $currentCounters = DB::table('counters')->where('tenant_id', $tenantId)->count();
        if ($counterLimit >= 0 && $currentCounters >= $counterLimit) {
            return ApiResponse::error(
                'plan.limit_reached',
                "Your plan limit of {$counterLimit} counter/kiosk terminal(s) has been reached. Please upgrade your subscription plan to add more terminals.",
                422,
                [
                    'feature' => 'limit.counters',
                    'limit' => $counterLimit,
                    'current' => $currentCounters,
                ]
            );
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:80'],
            'code' => ['nullable', 'string', 'max:20'],
            'kind' => ['nullable', 'string', 'in:pos,kiosk'],
            'pin' => ['nullable', 'digits:4'],
            'receipt_printer_id' => ['nullable', 'uuid'],
            'auto_lock_enabled' => ['sometimes', 'boolean'],
            'auto_lock_minutes' => ['sometimes', 'integer', 'min:1', 'max:120'],
        ]);

        $receiptPrinterId = ! empty($data['receipt_printer_id']) ? (string) $data['receipt_printer_id'] : null;
        if ($receiptPrinterId !== null) {
            $validPrinter = DB::table('printers')
                ->where('id', $receiptPrinterId)
                ->where('store_id', $store->id)
                ->where('tenant_id', $tenantId)
                ->whereNull('deleted_at')
                ->exists();
            if (! $validPrinter) {
                return ApiResponse::error('validation.failed', 'Selected receipt printer does not belong to this store.', 422);
            }
        }

        $kind = $data['kind'] ?? 'pos';
        $prefix = $kind === 'kiosk' ? 'K' : 'T';
        $code = strtoupper(trim($data['code'] ?? ''));
        if ($code === '') {
            $existing = DB::table('counters')->where('store_id', $store->id)->where('kind', $kind)->count();
            $code = $prefix.($existing + 1);
            while (DB::table('counters')->where('store_id', $store->id)->where('code', $code)->exists()) {
                $existing++;
                $code = $prefix.($existing + 1);
            }
        }

        $id = (string) Str::uuid7();
        $autoLockEnabled = (bool) ($data['auto_lock_enabled'] ?? false);
        $autoLockMinutes = max(1, min(120, (int) ($data['auto_lock_minutes'] ?? 5)));
        $insertRow = [
            'id' => $id,
            'store_id' => $store->id,
            'tenant_id' => $tenantId,
            'name' => $data['name'],
            'code' => $code,
            'kind' => $kind,
            'pin_hash' => ! empty($data['pin']) ? Hash::make((string) $data['pin']) : null,
            'status' => 'active',
            'created_at' => now(),
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('counters', 'receipt_printer_id')) {
            $insertRow['receipt_printer_id'] = $receiptPrinterId;
        }
        if (Schema::hasColumn('counters', 'auto_lock_enabled')) {
            $insertRow['auto_lock_enabled'] = $autoLockEnabled;
        }
        if (Schema::hasColumn('counters', 'auto_lock_minutes')) {
            $insertRow['auto_lock_minutes'] = $autoLockMinutes;
        }
        DB::table('counters')->insert($insertRow);

        if ($receiptPrinterId !== null) {
            Store::query()->withoutGlobalScopes()->where('id', $store->id)->update(['updated_at' => now()]);
        }

        if (! empty($data['pin'])) {
            TerminalHealthService::recordEvent([
                'tenant_id' => $tenantId,
                'store_id' => $store->id,
                'terminal_type' => $kind === 'kiosk' ? 'kiosk' : 'pos',
                'terminal_id' => $id,
                'event' => 'pin_updated',
                'initiated_by' => 'web',
                'actor_name' => $request->user()?->name,
                'ip_address' => $request->ip(),
                'reason' => 'Initial 4-digit PIN configured',
            ]);
        }

        DB::table('invoice_series')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId,
            'store_id' => $store->id,
            'counter_id' => $id,
            'fiscal_year' => '2026-27',
            'prefix' => $store->code.'-'.$code.'-',
            'next_number' => 1,
            'created_at' => now(),
            'updated_at' => now(),
        ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'pos',
            action: 'terminal.created',
            entityType: 'terminal',
            entityId: $id,
            entityLabel: $data['name'].' ('.$code.')',
            after: [
                'name' => $data['name'],
                'code' => $code,
                'kind' => $kind,
                'has_pin' => ! empty($data['pin']),
                'auto_lock_enabled' => $autoLockEnabled,
                'auto_lock_minutes' => $autoLockMinutes,
                'receipt_printer_id' => $receiptPrinterId,
            ],
            request: $request,
            storeId: (string) $store->id,
        );

        return ApiResponse::ok([
            'id' => $id,
            'store_id' => $tenantId,
            'branch_id' => $store->id,
            'name' => $data['name'],
            'code' => $code,
            'kind' => $kind,
            'has_pin' => ! empty($data['pin']),
            'auto_lock_enabled' => $autoLockEnabled,
            'auto_lock_minutes' => $autoLockMinutes,
            'receipt_printer_id' => $receiptPrinterId,
        ], 201);
    }

    public function update(Request $request, string $storeId, string $counterId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $counter = DB::table('counters')->where('id', $counterId)->where('store_id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:80'],
            'code' => ['sometimes', 'nullable', 'string', 'max:20'],
            'status' => ['sometimes', 'nullable', 'string', 'in:active,inactive'],
            'kind' => ['sometimes', 'nullable', 'string', 'in:pos,kiosk'],
            'pin' => ['sometimes', 'nullable', 'digits:4'],
            'clear_pin' => ['sometimes', 'boolean'],
            'receipt_printer_id' => ['sometimes', 'nullable', 'uuid'],
            'auto_lock_enabled' => ['sometimes', 'boolean'],
            'auto_lock_minutes' => ['sometimes', 'integer', 'min:1', 'max:120'],
        ]);

        $updates = ['updated_at' => now()];
        if (isset($data['name'])) {
            $updates['name'] = $data['name'];
        }
        if (isset($data['code']) && trim((string) $data['code']) !== '') {
            $updates['code'] = strtoupper(trim((string) $data['code']));
        }
        if (isset($data['status'])) {
            $updates['status'] = $data['status'];
        }
        if (isset($data['kind'])) {
            $updates['kind'] = $data['kind'];
        }
        if (! empty($data['clear_pin'])) {
            $updates['pin_hash'] = null;
        } elseif (! empty($data['pin'])) {
            $updates['pin_hash'] = Hash::make((string) $data['pin']);
        }
        if (array_key_exists('auto_lock_enabled', $data) && Schema::hasColumn('counters', 'auto_lock_enabled')) {
            $updates['auto_lock_enabled'] = (bool) $data['auto_lock_enabled'];
        }
        if (array_key_exists('auto_lock_minutes', $data) && Schema::hasColumn('counters', 'auto_lock_minutes')) {
            $updates['auto_lock_minutes'] = max(1, min(120, (int) $data['auto_lock_minutes']));
        }
        if (array_key_exists('receipt_printer_id', $data) && Schema::hasColumn('counters', 'receipt_printer_id')) {
            $printerId = ! empty($data['receipt_printer_id']) ? (string) $data['receipt_printer_id'] : null;
            if ($printerId !== null) {
                $validPrinter = DB::table('printers')
                    ->where('id', $printerId)
                    ->where('store_id', $storeId)
                    ->where('tenant_id', $tenantId)
                    ->whereNull('deleted_at')
                    ->exists();
                if (! $validPrinter) {
                    return ApiResponse::error('validation.failed', 'Selected receipt printer does not belong to this store.', 422);
                }
            }
            $updates['receipt_printer_id'] = $printerId;
        }

        DB::table('counters')->where('id', $counterId)->update($updates);

        if (array_key_exists('receipt_printer_id', $data)) {
            Store::query()->withoutGlobalScopes()->where('id', $storeId)->update(['updated_at' => now()]);
        }

        if (! empty($data['pin'])) {
            TerminalHealthService::recordEvent([
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'terminal_type' => ($data['kind'] ?? $counter->kind ?? 'pos') === 'kiosk' ? 'kiosk' : 'pos',
                'terminal_id' => $counterId,
                'event' => 'pin_updated',
                'initiated_by' => 'web',
                'actor_name' => $request->user()?->name,
                'device_name' => $counter->device_name ?? null,
                'ip_address' => $request->ip(),
            ]);
        }

        $fresh = DB::table('counters')->where('id', $counterId)->first();
        $beforeTerm = [
            'name' => $counter->name ?? null,
            'code' => $counter->code ?? null,
            'status' => $counter->status ?? null,
            'kind' => $counter->kind ?? 'pos',
            'has_pin' => ! empty($counter->pin_hash),
            'receipt_printer_id' => $counter->receipt_printer_id ?? null,
            'auto_lock_enabled' => (bool) ($counter->auto_lock_enabled ?? false),
            'auto_lock_minutes' => (int) ($counter->auto_lock_minutes ?? 5),
        ];
        $afterTerm = [
            'name' => $fresh?->name ?? null,
            'code' => $fresh?->code ?? null,
            'status' => $fresh?->status ?? null,
            'kind' => $fresh?->kind ?? 'pos',
            'has_pin' => ! empty($fresh?->pin_hash),
            'receipt_printer_id' => $fresh?->receipt_printer_id ?? null,
            'auto_lock_enabled' => (bool) ($fresh?->auto_lock_enabled ?? false),
            'auto_lock_minutes' => (int) ($fresh?->auto_lock_minutes ?? 5),
        ];
        $termDiff = SettingsDiffHelper::diff($beforeTerm, $afterTerm);
        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'pos',
            action: 'terminal.updated',
            entityType: 'terminal',
            entityId: $counterId,
            entityLabel: (string) (($fresh?->name ?? $counter->name).' ('.($fresh?->code ?? $counter->code).')'),
            before: $termDiff['before'],
            after: $termDiff['after'],
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok([
            'id' => $counterId,
            'updated' => true,
            'has_pin' => ! empty($fresh?->pin_hash),
            'auto_lock_enabled' => (bool) ($fresh?->auto_lock_enabled ?? false),
            'auto_lock_minutes' => max(1, min(120, (int) ($fresh?->auto_lock_minutes ?? 5))),
        ]);
    }

    public function setPin(Request $request, string $storeId, string $counterId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $counter = DB::table('counters')->where('id', $counterId)->where('store_id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $data = $request->validate([
            'pin' => ['nullable', 'digits:4'],
            'clear' => ['nullable', 'boolean'],
        ]);

        $terminalType = ($counter->kind ?? 'pos') === 'kiosk' ? 'kiosk' : 'pos';

        if (! empty($data['clear'])) {
            DB::table('counters')->where('id', $counterId)->update([
                'pin_hash' => null,
                'updated_at' => now(),
            ]);

            TerminalHealthService::recordEvent([
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'terminal_type' => $terminalType,
                'terminal_id' => $counterId,
                'event' => 'pin_cleared',
                'initiated_by' => 'web',
                'actor_name' => $request->user()?->name,
                'device_name' => $counter->device_name ?? null,
                'ip_address' => $request->ip(),
            ]);

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'pos',
                action: 'terminal.pin_cleared',
                entityType: 'terminal',
                entityId: $counterId,
                entityLabel: (string) ($counter->name.' ('.$counter->code.')'),
                before: ['has_pin' => ! empty($counter->pin_hash)],
                after: ['has_pin' => false],
                severity: 'warning',
                request: $request,
                storeId: $storeId,
            );

            return ApiResponse::ok([
                'id' => $counterId,
                'has_pin' => false,
                'message' => 'Terminal PIN removed.',
            ]);
        }

        if (empty($data['pin'])) {
            return ApiResponse::error('validation.failed', 'Enter a 4-digit PIN.', 422);
        }

        DB::table('counters')->where('id', $counterId)->update([
            'pin_hash' => Hash::make((string) $data['pin']),
            'updated_at' => now(),
        ]);

        TerminalHealthService::recordEvent([
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'terminal_type' => $terminalType,
            'terminal_id' => $counterId,
            'event' => 'pin_updated',
            'initiated_by' => 'web',
            'actor_name' => $request->user()?->name,
            'device_name' => $counter->device_name ?? null,
            'ip_address' => $request->ip(),
        ]);

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'pos',
            action: 'terminal.pin_updated',
            entityType: 'terminal',
            entityId: $counterId,
            entityLabel: (string) ($counter->name.' ('.$counter->code.')'),
            before: ['has_pin' => ! empty($counter->pin_hash)],
            after: ['has_pin' => true],
            severity: 'warning',
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok([
            'id' => $counterId,
            'has_pin' => true,
            'message' => 'Terminal PIN saved.',
        ]);
    }

    public function verifyPin(Request $request, string $storeId, string $counterId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $counter = DB::table('counters')->where('id', $counterId)->where('store_id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $data = $request->validate([
            'pin' => ['required', 'digits:4'],
        ]);

        // SEC-29: 5-attempt 15-min lockout on terminal PIN verification
        $throttleKey = 'terminal_pin:'.$counter->id.':'.(string) $request->ip();
        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $seconds = RateLimiter::availableIn($throttleKey);

            return ApiResponse::error(
                'auth.locked',
                "Too many failed PIN attempts. Try again in {$seconds} seconds.",
                423,
            );
        }

        if (empty($counter->pin_hash)) {
            return ApiResponse::ok([
                'verified' => true,
                'pin_configured' => false,
                'terminal_id' => $counter->id,
                'kind' => $counter->kind ?? 'pos',
            ]);
        }

        if (! Hash::check((string) $data['pin'], (string) $counter->pin_hash)) {
            RateLimiter::hit($throttleKey, 900);

            return ApiResponse::error('auth.invalid_pin', 'That terminal PIN is not valid.', 401);
        }
        RateLimiter::clear($throttleKey);

        if ($request->hasSession()) {
            $request->session()->put('active_terminal_id', $counter->id);
        }

        return ApiResponse::ok([
            'verified' => true,
            'pin_configured' => true,
            'terminal_id' => $counter->id,
            'name' => $counter->name,
            'code' => $counter->code,
            'kind' => $counter->kind ?? 'pos',
        ]);
    }

    public function kioskSettings(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $kioskSettings = self::resolveKioskSettings($store);

        return ApiResponse::ok([
            'store_id' => $tenantId,
            'branch_id' => $store->id,
            'branch_name' => $store->name,
            'kiosk_settings' => $kioskSettings,
        ]);
    }

    public function updateKioskSettings(Request $request, string $storeId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $store = Store::query()->where('id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        $incoming = $request->input('kiosk_settings') ?? $request->all();
        if (! is_array($incoming)) {
            $incoming = [];
        }

        $beforeKiosk = self::resolveKioskSettings($store);
        $settings = is_array($store->settings) ? $store->settings : [];
        $mergedKiosk = array_replace_recursive(
            self::defaultKioskSettings($store),
            is_array($settings['kiosk'] ?? null) ? $settings['kiosk'] : [],
            $incoming,
        );
        if (array_key_exists('primary_color', $incoming) && is_string($incoming['primary_color']) && trim($incoming['primary_color']) !== '' && ! array_key_exists('accent_color', $incoming)) {
            $mergedKiosk['accent_color'] = trim($incoming['primary_color']);
        } elseif (array_key_exists('accent_color', $incoming) && is_string($incoming['accent_color']) && trim($incoming['accent_color']) !== '' && ! array_key_exists('primary_color', $incoming)) {
            $mergedKiosk['primary_color'] = trim($incoming['accent_color']);
        }
        if (isset($incoming['supported_languages']) && is_array($incoming['supported_languages'])) {
            $mergedKiosk['supported_languages'] = array_values($incoming['supported_languages']);
        }
        if (isset($incoming['screensaver_urls']) && is_array($incoming['screensaver_urls'])) {
            $mergedKiosk['screensaver_urls'] = array_values($incoming['screensaver_urls']);
        }

        $settings['kiosk'] = $mergedKiosk;

        // Canonical Kiosk Printing Settings Sync:
        // Mirror `kiosk_settings.printing` into `stores.settings.printer.kiosk_printing` and
        // `stores.settings.printer.channels.kiosk` so `/kiosks` edits are NEVER overwritten by stale printer settings.
        if (isset($incoming['printing']) && is_array($incoming['printing']) && is_array($mergedKiosk['printing'] ?? null)) {
            $kioskPrint = $mergedKiosk['printing'];
            $printerCfg = is_array($settings['printer'] ?? null) ? $settings['printer'] : [];
            $existingKioskPrint = is_array($printerCfg['kiosk_printing'] ?? null) ? $printerCfg['kiosk_printing'] : [];
            $printerCfg['kiosk_printing'] = array_merge($existingKioskPrint, $kioskPrint);

            $channels = is_array($printerCfg['channels'] ?? null) ? $printerCfg['channels'] : [];
            $existingKioskCh = is_array($channels['kiosk'] ?? null) ? $channels['kiosk'] : [];
            $channels['kiosk'] = array_merge($existingKioskCh, [
                'auto_print' => (bool) ($kioskPrint['auto_print_kiosk_slip'] ?? ($existingKioskCh['auto_print'] ?? true)),
                'copies' => max(1, min(3, (int) ($kioskPrint['kiosk_slip_copies'] ?? ($existingKioskCh['copies'] ?? 1)))),
                'counter_copies' => max(1, min(3, (int) ($kioskPrint['counter_receipt_copies'] ?? ($existingKioskCh['counter_copies'] ?? 1)))),
                'validation_receipt_on_scan' => (bool) ($kioskPrint['auto_print_counter_handover_receipt'] ?? ($existingKioskCh['validation_receipt_on_scan'] ?? true)),
                'auto_counter_on_order' => array_key_exists('auto_counter_on_order', $kioskPrint)
                    ? (bool) $kioskPrint['auto_counter_on_order']
                    : (bool) ($existingKioskCh['auto_counter_on_order'] ?? false),
                'print_validation_qr' => (bool) ($kioskPrint['print_validation_qr'] ?? true),
                'qr_size' => (string) ($kioskPrint['qr_size'] ?? 'L'),
                'print_queue_token' => (bool) ($kioskPrint['print_queue_token_banner'] ?? true),
                'print_itemized_lines' => (bool) ($kioskPrint['print_itemized_lines'] ?? true),
                'qr_instruction' => (string) ($kioskPrint['kiosk_slip_instruction'] ?? ''),
                'single_use_qr' => (bool) ($kioskPrint['single_use_qr_redemption'] ?? true),
                'verify_paid_on_scan' => (bool) ($kioskPrint['require_paid_status_on_scan'] ?? true),
                'print_serving_checklist' => (bool) ($kioskPrint['print_serving_checklist'] ?? true),
                'counter_stamp' => (string) ($kioskPrint['counter_stamp_text'] ?? 'QR VERIFIED AT COUNTER — READY TO SERVE'),
            ]);
            $printerCfg['channels'] = $channels;
            $settings['printer'] = $printerCfg;
        }

        $store->settings = $settings;
        $store->save();

        $kioskDiff = SettingsDiffHelper::diff($beforeKiosk, self::resolveKioskSettings($store));
        if ($kioskDiff['changes'] !== []) {
            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'settings',
                action: 'kiosk.settings_updated',
                entityType: 'kiosk_settings',
                entityId: (string) $store->id,
                entityLabel: (string) $store->name,
                before: $kioskDiff['before'],
                after: $kioskDiff['after'],
                request: $request,
                storeId: (string) $store->id,
            );
        }

        return ApiResponse::ok([
            'saved' => true,
            'store_id' => $tenantId,
            'branch_id' => $store->id,
            'kiosk_settings' => $mergedKiosk,
        ]);
    }

    public function destroy(Request $request, string $storeId, string $counterId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $terminalDevice = TerminalDevice::query()
            ->where('id', $counterId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->first();

        if (! $terminalDevice) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $deletedMeta = [
            'name' => $terminalDevice->name ?? null,
            'code' => $terminalDevice->code ?? null,
            'kind' => $terminalDevice->kind ?? 'pos',
        ];
        $terminalDevice->revokeAllTokens();

        $deleted = DB::table('counters')
            ->where('id', $counterId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->delete();

        if (! $deleted) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'pos',
            action: 'terminal.deleted',
            entityType: 'terminal',
            entityId: $counterId,
            entityLabel: (string) (($deletedMeta['name'] ?? 'Terminal').' ('.($deletedMeta['code'] ?? '').')'),
            before: $deletedMeta,
            severity: 'warning',
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok(['deleted' => true]);
    }

    public function pair(Request $request, string $storeId, string $counterId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $counter = DB::table('counters')->where('id', $counterId)->where('store_id', $storeId)->where('tenant_id', $tenantId)->first();
        if (! $counter) {
            return ApiResponse::error('resource.not_found', 'Terminal not found.', 404);
        }

        $data = $request->validate([
            'code' => ['nullable', 'string', 'max:10'],
            'device_name' => ['nullable', 'string', 'max:120'],
        ]);

        $pairingCode = trim($data['code'] ?? '');
        $deviceName = trim($data['device_name'] ?? '');
        $defaultLabel = ($counter->kind ?? 'pos') === 'kiosk'
            ? 'Self-Ordering Kiosk ('.$counter->code.')'
            : 'POS Tablet ('.$counter->code.')';

        if ($pairingCode !== '') {
            $cleaned = preg_replace('/[^0-9]/', '', $pairingCode);
            $wasPaired = ! empty($counter->paired_at);
            $finalDeviceName = $deviceName ?: $defaultLabel;

            $pairUpdate = [
                'pairing_code' => $cleaned,
                'paired_at' => now(),
                'device_name' => $finalDeviceName,
                'device_fingerprint' => 'dev_'.bin2hex(random_bytes(8)),
                'pairing_expires_at' => null,
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('counters', 'last_seen_at')) {
                $pairUpdate['last_seen_at'] = now();
            }
            if (Schema::hasColumn('counters', 'disconnected_at')) {
                $pairUpdate['disconnected_at'] = null;
                $pairUpdate['disconnected_by'] = null;
                $pairUpdate['disconnected_by_name'] = null;
            }
            if (Schema::hasColumn('counters', 'ip_address')) {
                $pairUpdate['ip_address'] = $request->ip();
            }
            DB::table('counters')->where('id', $counterId)->update($pairUpdate);

            TerminalHealthService::recordEvent([
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'terminal_type' => ($counter->kind ?? 'pos') === 'kiosk' ? 'kiosk' : 'pos',
                'terminal_id' => $counterId,
                'event' => $wasPaired ? 'repaired' : 'paired',
                'initiated_by' => 'web',
                'actor_name' => $request->user()?->name,
                'device_name' => $finalDeviceName,
                'ip_address' => $request->ip(),
                'reason' => 'Paired via Web Console',
            ]);

            ActivityLogger::record(
                tenantId: $tenantId,
                actorId: $request->user()?->id ? (string) $request->user()->id : null,
                module: 'pos',
                action: $wasPaired ? 'terminal.repaired' : 'terminal.paired',
                entityType: 'terminal',
                entityId: $counterId,
                entityLabel: (string) ($counter->name.' ('.$counter->code.')'),
                after: ['device_name' => $finalDeviceName, 'kind' => $counter->kind ?? 'pos'],
                request: $request,
                storeId: $storeId,
            );

            return ApiResponse::ok([
                'paired' => true,
                'counter_id' => $counterId,
                'terminal_id' => $counterId,
                'kind' => $counter->kind ?? 'pos',
                'has_pin' => ! empty($counter->pin_hash),
                'auto_lock_enabled' => (bool) ($counter->auto_lock_enabled ?? false),
                'auto_lock_minutes' => max(1, min(120, (int) ($counter->auto_lock_minutes ?? 5))),
                'device_name' => $finalDeviceName,
                'paired_at' => now()->toIso8601String(),
            ]);
        }

        $generatedCode = sprintf('%06d', random_int(100000, 999999));
        DB::table('counters')->where('id', $counterId)->update([
            'pairing_code' => $generatedCode,
            'pairing_expires_at' => now()->addMinutes(10),
            'updated_at' => now(),
        ]);

        return ApiResponse::ok([
            'pairing_code' => substr($generatedCode, 0, 3).'-'.substr($generatedCode, 3, 3),
            'raw_code' => $generatedCode,
            'expires_at' => now()->addMinutes(10)->toIso8601String(),
            'message' => 'Enter this 6-digit code on the terminal screen within 10 minutes.',
        ]);
    }

    public function unpair(Request $request, string $storeId, string $counterId): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        $counter = DB::table('counters')
            ->where('id', $counterId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->first();

        $actorName = trim((string) ($request->user()?->name ?? '')) ?: 'Web Console';
        $update = [
            'paired_at' => null,
            'device_name' => null,
            'device_fingerprint' => null,
            'pairing_code' => null,
            'pairing_expires_at' => null,
            'updated_at' => now(),
        ];
        if (Schema::hasColumn('counters', 'device_token_hash')) {
            $update['device_token_hash'] = null;
        }
        if (Schema::hasColumn('counters', 'disconnected_at')) {
            $update['disconnected_at'] = now();
            $update['disconnected_by'] = 'web';
            $update['disconnected_by_name'] = $actorName;
        }
        DB::table('counters')
            ->where('id', $counterId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->update($update);

        if ($counter) {
            TerminalHealthService::recordEvent([
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'terminal_type' => ($counter->kind ?? 'pos') === 'kiosk' ? 'kiosk' : 'pos',
                'terminal_id' => $counterId,
                'event' => 'unpaired',
                'initiated_by' => 'web',
                'actor_name' => $actorName,
                'device_name' => $counter->device_name ?? null,
                'ip_address' => $request->ip(),
                'reason' => trim((string) ($request->input('reason') ?? '')) ?: 'Unpaired from Web Console',
            ]);
        }

        // Immediately revoke all TerminalDevice and legacy Sanctum personal access tokens for this counter
        $terminalDevice = TerminalDevice::query()
            ->where('id', $counterId)
            ->where('store_id', $storeId)
            ->where('tenant_id', $tenantId)
            ->first();
        if ($terminalDevice) {
            $terminalDevice->revokeAllTokens();
        } elseif (Schema::hasTable('personal_access_tokens')) {
            DB::table('personal_access_tokens')
                ->where('abilities', 'like', '%"counter:'.$counterId.'"%')
                ->orWhere('name', 'like', 'terminal:'.$counterId.'%')
                ->orWhere('name', 'like', 'kiosk:'.$counterId.'%')
                ->delete();
        }

        ActivityLogger::record(
            tenantId: $tenantId,
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'pos',
            action: 'terminal.unpaired',
            entityType: 'terminal',
            entityId: $counterId,
            entityLabel: (string) ($counter ? ($counter->name.' ('.$counter->code.')') : $counterId),
            before: ['device_name' => $counter->device_name ?? null],
            after: ['paired' => false],
            severity: 'warning',
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok(['unpaired' => true]);
    }

    public function publicGeneratePairCode(Request $request): JsonResponse
    {
        $code = sprintf('%06d', random_int(100000, 999999));
        $token = 'pair_'.Str::random(32);

        cache()->put("pos_pair_{$code}", [
            'token' => $token,
            'created_at' => now(),
        ], now()->addMinutes(15));

        return ApiResponse::ok([
            'pairing_code' => substr($code, 0, 3).'-'.substr($code, 3, 3),
            'raw_code' => $code,
            'token' => $token,
            'expires_in_seconds' => 900,
        ]);
    }

    public function publicCheckPairStatusByCode(Request $request, string $code): JsonResponse
    {
        $request->query->set('code', $code);

        return $this->publicCheckPairStatus($request);
    }

    public function publicCheckPairStatus(Request $request): JsonResponse
    {
        $code = preg_replace('/[^0-9]/', '', (string) $request->query('code'));
        if (! $code) {
            return ApiResponse::error('validation.failed', 'Pairing code required.', 422);
        }

        $selectCols = [
            'counters.id as counter_id',
            'counters.id as terminal_id',
            'counters.name as counter_name',
            'counters.code as counter_code',
            'counters.kind as kind',
            'counters.pin_hash as pin_hash',
            'stores.id as store_id',
            'stores.id as branch_id',
            'stores.name as store_name',
            'stores.name as branch_name',
            'tenants.id as tenant_id',
            'tenants.name as tenant_name',
            'tenants.slug as tenant_slug',
        ];
        if (Schema::hasColumn('counters', 'auto_lock_enabled')) {
            $selectCols[] = 'counters.auto_lock_enabled as auto_lock_enabled';
        }
        if (Schema::hasColumn('counters', 'auto_lock_minutes')) {
            $selectCols[] = 'counters.auto_lock_minutes as auto_lock_minutes';
        }

        $counter = DB::table('counters')
            ->join('stores', 'stores.id', '=', 'counters.store_id')
            ->join('tenants', 'tenants.id', '=', 'counters.tenant_id')
            ->where('counters.pairing_code', $code)
            ->whereNotNull('counters.paired_at')
            ->select($selectCols)
            ->first();

        if (! $counter) {
            return ApiResponse::ok(['paired' => false]);
        }

        // FLOW-06: Require poll_token when a pairing session poll token was issued, preventing metadata leaks
        $cached = cache()->get("pos_pair_{$code}");
        if (is_array($cached) && ! empty($cached['token'])) {
            $providedToken = trim((string) (
                $request->query('poll_token')
                ?? $request->query('token')
                ?? $request->header('X-Pairing-Poll-Token')
                ?? ''
            ));
            if ($providedToken === '' || ! hash_equals((string) $cached['token'], $providedToken)) {
                return ApiResponse::error('auth.invalid_pairing', 'Valid pairing poll_token is required.', 401);
            }
        }

        return ApiResponse::ok([
            'paired' => true,
            'counter' => [
                'counter_id' => $counter->counter_id,
                'terminal_id' => $counter->terminal_id,
                'counter_name' => $counter->counter_name,
                'counter_code' => $counter->counter_code,
                'kind' => $counter->kind ?? 'pos',
                'has_pin' => ! empty($counter->pin_hash),
                'auto_lock_enabled' => (bool) ($counter->auto_lock_enabled ?? false),
                'auto_lock_minutes' => max(1, min(120, (int) ($counter->auto_lock_minutes ?? 5))),
                'store_id' => $counter->store_id,
                'branch_id' => $counter->branch_id,
                'store_name' => $counter->store_name,
                'branch_name' => $counter->branch_name,
                'tenant_id' => $counter->tenant_id,
                'tenant_name' => $counter->tenant_name,
                'tenant_slug' => $counter->tenant_slug,
            ],
        ]);
    }

    /**
     * POST /api/v1/public/terminal-pairings/claim
     * Atomically verifies the pairing poll token, issues a scoped Sanctum Device Token for the paired
     * POS/Kiosk terminal, and burns the 6-digit pairing code so it can NEVER be replayed.
     */
    public function publicClaimPairToken(Request $request): JsonResponse
    {
        $data = $request->validate([
            'code' => ['required', 'string', 'max:12'],
            'poll_token' => ['required_without:token', 'nullable', 'string', 'max:120'],
            'token' => ['required_without:poll_token', 'nullable', 'string', 'max:120'],
            'device_name' => ['nullable', 'string', 'max:120'],
            'platform' => ['nullable', 'string', 'max:32'],
            'app_version' => ['nullable', 'string', 'max:40'],
        ]);

        $code = preg_replace('/[^0-9]/', '', (string) $data['code']);
        $providedToken = trim((string) ($data['poll_token'] ?? $data['token'] ?? ''));
        if ($code === '' || $providedToken === '') {
            return ApiResponse::error('validation.failed', 'Pairing code and poll token are required.', 422);
        }

        $cached = cache()->get("pos_pair_{$code}");
        if (! is_array($cached) || empty($cached['token']) || ! hash_equals((string) $cached['token'], $providedToken)) {
            return ApiResponse::error('auth.invalid_pairing', 'Pairing session expired or invalid poll token.', 401);
        }

        $clientIp = $request->ip();

        return app(TenantContext::class)->withoutTenantScope(function () use ($code, $data, $clientIp) {
            $claimSelect = [
                'counters.id as counter_id',
                'counters.name as counter_name',
                'counters.code as counter_code',
                'counters.kind as kind',
                'counters.pin_hash as pin_hash',
                'stores.id as store_id',
                'stores.name as store_name',
                'tenants.id as tenant_id',
                'tenants.name as tenant_name',
                'tenants.slug as tenant_slug',
                'tenants.currency as tenant_currency',
                'tenants.email as tenant_email',
                'tenants.settings as tenant_settings',
            ];
            if (Schema::hasColumn('counters', 'auto_lock_enabled')) {
                $claimSelect[] = 'counters.auto_lock_enabled as auto_lock_enabled';
            }
            if (Schema::hasColumn('counters', 'auto_lock_minutes')) {
                $claimSelect[] = 'counters.auto_lock_minutes as auto_lock_minutes';
            }

            $counter = DB::table('counters')
                ->join('stores', 'stores.id', '=', 'counters.store_id')
                ->join('tenants', 'tenants.id', '=', 'counters.tenant_id')
                ->where('counters.pairing_code', $code)
                ->whereNotNull('counters.paired_at')
                ->select($claimSelect)
                ->first();

            if (! $counter) {
                return ApiResponse::ok(['paired' => false]);
            }

            // SEC-03: Issue Sanctum token directly on dedicated TerminalDevice Authenticatable (decoupled from human Users)
            $terminalDevice = TerminalDevice::query()->findOrFail((string) $counter->counter_id);
            $terminalDevice->revokeAllTokens();

            $deviceName = trim((string) ($data['device_name'] ?? ($counter->counter_name ?: 'POS Terminal')));
            $isKiosk = $terminalDevice->deviceKind() === 'kiosk';
            $devicePerms = $terminalDevice->allowedPermissions();
            if ($isKiosk) {
                $tokenName = "kiosk:{$counter->counter_id}";
                $abilities = array_values(array_unique(array_merge(
                    ['device:kiosk', 'kiosk:order'],
                    $devicePerms,
                    [
                        'tenant:'.$counter->tenant_id,
                        'store:'.$counter->store_id,
                        'counter:'.$counter->counter_id,
                    ],
                )));
            } else {
                $tokenName = "terminal:{$counter->counter_id}:{$deviceName}";
                $abilities = array_values(array_unique(array_merge(
                    ['device:pos_terminal'],
                    $devicePerms,
                    [
                        'tenant:'.$counter->tenant_id,
                        'store:'.$counter->store_id,
                        'counter:'.$counter->counter_id,
                    ],
                )));
            }
            $tokenExpiresAt = now()->addDays(30);
            $sanctum = $terminalDevice->createToken($tokenName, $abilities, $tokenExpiresAt);

            // Burn pairing code + cache session atomically so it can never be claimed twice
            $counterUpdate = [
                'pairing_code' => null,
                'pairing_expires_at' => null,
                'device_name' => $deviceName,
                'updated_at' => now(),
            ];
            if (Schema::hasColumn('counters', 'device_token_hash')) {
                $counterUpdate['device_token_hash'] = hash('sha256', $sanctum->plainTextToken);
            }
            if (Schema::hasColumn('counters', 'last_seen_at')) {
                $counterUpdate['last_seen_at'] = now();
            }
            if (Schema::hasColumn('counters', 'disconnected_at')) {
                $counterUpdate['disconnected_at'] = null;
                $counterUpdate['disconnected_by'] = null;
                $counterUpdate['disconnected_by_name'] = null;
            }
            if (! empty($data['platform']) && Schema::hasColumn('counters', 'platform')) {
                $counterUpdate['platform'] = trim((string) $data['platform']);
            }
            if (! empty($data['app_version']) && Schema::hasColumn('counters', 'app_version')) {
                $counterUpdate['app_version'] = trim((string) $data['app_version']);
            }
            if (Schema::hasColumn('counters', 'ip_address')) {
                $counterUpdate['ip_address'] = $clientIp;
            }
            DB::table('counters')->where('id', $counter->counter_id)->update($counterUpdate);
            cache()->forget("pos_pair_{$code}");

            TerminalHealthService::recordEvent([
                'tenant_id' => (string) $counter->tenant_id,
                'store_id' => (string) $counter->store_id,
                'terminal_type' => $isKiosk ? 'kiosk' : 'pos',
                'terminal_id' => (string) $counter->counter_id,
                'event' => 'paired',
                'initiated_by' => 'app',
                'device_name' => $deviceName,
                'platform' => $data['platform'] ?? null,
                'app_version' => $data['app_version'] ?? null,
                'ip_address' => $clientIp,
                'reason' => 'Device claimed pairing token',
            ]);

            $deviceRole = $isKiosk ? 'kiosk_terminal' : 'pos_terminal';
            $tSettings = is_string($counter->tenant_settings) ? (json_decode($counter->tenant_settings, true) ?: []) : [];

            return ApiResponse::ok([
                'paired' => true,
                'token' => $sanctum->plainTextToken,
                'expires_at' => $tokenExpiresAt->copy()->utc()->toIso8601String(),
                'counter' => [
                    'counter_id' => $counter->counter_id,
                    'terminal_id' => $counter->counter_id,
                    'counter_name' => $counter->counter_name,
                    'counter_code' => $counter->counter_code,
                    'kind' => $counter->kind ?? 'pos',
                    'has_pin' => ! empty($counter->pin_hash),
                    'auto_lock_enabled' => (bool) ($counter->auto_lock_enabled ?? false),
                    'auto_lock_minutes' => max(1, min(120, (int) ($counter->auto_lock_minutes ?? 5))),
                    'store_id' => $counter->store_id,
                    'branch_id' => $counter->store_id,
                    'store_name' => $counter->store_name,
                    'tenant_id' => $counter->tenant_id,
                    'tenant_name' => $counter->tenant_name,
                    'tenant_slug' => $counter->tenant_slug,
                ],
                'user' => [
                    'id' => (string) $terminalDevice->id,
                    'name' => (string) ($counter->counter_name ?: $deviceName),
                    'email' => '',
                    'role' => $deviceRole,
                    'is_owner' => false,
                    'is_terminal_device' => true,
                    'permissions' => $devicePerms,
                ],
                'tenant' => [
                    'id' => (string) $counter->tenant_id,
                    'name' => (string) $counter->tenant_name,
                    'slug' => (string) $counter->tenant_slug,
                    'currency' => (string) ($counter->tenant_currency ?? 'INR'),
                    'logo_url' => $tSettings['brand']['logo_url'] ?? ($tSettings['logo_url'] ?? null),
                ],
            ]);
        });
    }

    /**
     * POST /api/v1/pos/terminal/token/refresh
     * F-20: Rotate a paired POS / Kiosk TerminalDevice Sanctum token with an atomic lock and a 60-second grace window
     * on the superseded token so in-flight heartbeat / sync / checkout calls never fail with spurious 401 logouts.
     */
    public function refreshTerminalToken(Request $request): JsonResponse
    {
        $actor = $request->user();
        if (! $actor instanceof TerminalDevice) {
            return ApiResponse::error(
                'auth.terminal_required',
                'Terminal token refresh is only available for paired POS or Kiosk terminal devices.',
                403,
            );
        }

        if (! $actor->isActivelyPaired()) {
            return ApiResponse::error(
                'auth.terminal_unpaired',
                'This terminal device is unpaired or inactive.',
                401,
            );
        }

        $currentToken = $request->attributes->get('sanctum_token');
        if (! $currentToken instanceof PersonalAccessToken) {
            return ApiResponse::error('auth.unauthorized', 'Active Sanctum bearer token required.', 401);
        }

        $tokenId = (string) $currentToken->id;
        $rotatedCacheKey = 'terminal_token_rotated:'.$tokenId;

        $payload = Cache::lock('terminal_token_refresh:'.$tokenId, 10)->block(5, function () use ($actor, $currentToken, $rotatedCacheKey): array {
            $cached = Cache::get($rotatedCacheKey);
            if (is_array($cached) && ! empty($cached['token']) && ! empty($cached['expires_at'])) {
                return $cached;
            }

            $abilities = is_array($currentToken->abilities) && $currentToken->abilities !== []
                ? $currentToken->abilities
                : ['*'];
            $newExpiresAt = now()->addDays(30);
            $newToken = $actor->createToken((string) $currentToken->name, $abilities, $newExpiresAt);

            // 60-second grace window on superseded token so concurrent requests don't 401
            $graceUntil = now()->addSeconds(60);
            if ($currentToken->expires_at === null || $currentToken->expires_at->greaterThan($graceUntil)) {
                $currentToken->forceFill(['expires_at' => $graceUntil])->save();
            }

            $counterUpdate = ['updated_at' => now()];
            if (Schema::hasColumn('counters', 'device_token_hash')) {
                $counterUpdate['device_token_hash'] = hash('sha256', $newToken->plainTextToken);
            }
            if (Schema::hasColumn('counters', 'last_seen_at')) {
                $counterUpdate['last_seen_at'] = now();
            }
            DB::table('counters')->where('id', $actor->id)->update($counterUpdate);

            $result = [
                'token' => $newToken->plainTextToken,
                'expires_at' => $newExpiresAt->copy()->utc()->toIso8601String(),
                'terminal_id' => (string) $actor->id,
                'grace_seconds' => 60,
            ];

            Cache::put($rotatedCacheKey, $result, now()->addSeconds(60));

            return $result;
        });

        return ApiResponse::ok($payload);
    }

    private function presentTerminal(object $row, Store $store, $printersById = null, ?string $lastEventSummary = null): array
    {
        $isPaired = ! empty($row->paired_at);
        $kind = $row->kind ?? 'pos';
        $customerDisplayUrl = UrlResolver::customerDisplayUrl(
            (string) $row->code,
            (string) ($store->public_slug ?: $store->code),
            (string) $store->tenant_id,
        );

        $receiptPrinterId = ! empty($row->receipt_printer_id) ? (string) $row->receipt_printer_id : null;
        $printerRow = ($receiptPrinterId && $printersById) ? $printersById->get($receiptPrinterId) : null;

        $pairedAt = isset($row->paired_at) && $row->paired_at !== null ? (string) $row->paired_at : null;
        $lastSeenAt = isset($row->last_seen_at) && $row->last_seen_at !== null ? (string) $row->last_seen_at : null;
        $healthStatus = TerminalHealthService::computeHealthStatus($isPaired, $pairedAt, $lastSeenAt);

        return [
            'id' => $row->id,
            'terminal_id' => $row->id,
            'store_id' => $row->tenant_id,
            'branch_id' => $store->id,
            'name' => $row->name,
            'code' => $row->code,
            'kind' => $kind,
            'status' => $row->status,
            'has_pin' => ! empty($row->pin_hash),
            'auto_lock_enabled' => (bool) ($row->auto_lock_enabled ?? false),
            'auto_lock_minutes' => max(1, min(120, (int) ($row->auto_lock_minutes ?? 5))),
            'is_paired' => $isPaired,
            'health_status' => $healthStatus,
            'paired_at' => $pairedAt,
            'last_seen_at' => $lastSeenAt,
            'disconnected_at' => $row->disconnected_at ?? null,
            'disconnected_by' => $row->disconnected_by ?? null,
            'disconnected_by_name' => $row->disconnected_by_name ?? null,
            'app_version' => $row->app_version ?? null,
            'platform' => $row->platform ?? null,
            'ip_address' => $row->ip_address ?? null,
            'printer_online' => isset($row->printer_online) ? (bool) $row->printer_online : null,
            'last_event_summary' => $lastEventSummary ?? TerminalHealthService::fallbackEventSummary($row, $isPaired),
            'device_name' => $row->device_name ?: ($isPaired ? ($kind === 'kiosk' ? 'Paired Kiosk Display' : 'Paired POS Tablet') : null),
            'pairing_code' => $row->pairing_code,
            'pairing_expires_at' => $row->pairing_expires_at,
            'customer_display_url' => $customerDisplayUrl,
            'kiosk_url' => null,
            'pairing_mode' => ($row->kind ?? 'pos') === 'kiosk' ? 'native_app_sanctum' : 'pos_terminal',
            'created_at' => $row->created_at,
            'receipt_printer_id' => $printerRow ? $receiptPrinterId : null,
            'receipt_printer' => $printerRow ? [
                'id' => $printerRow->id,
                'name' => $printerRow->name,
                'transport' => $printerRow->transport,
                'status' => $printerRow->status,
            ] : null,
        ];
    }

    public static function resolvePublicStore(?string $storeId = null, ?string $storeSlug = null, ?string $terminalId = null): ?Store
    {
        return app(TenantContext::class)->withoutTenantScope(function () use ($storeId, $storeSlug, $terminalId): ?Store {
            if ($storeId) {
                $byId = Store::query()->where('id', $storeId)->where('status', 'active')->first();
                if ($byId) {
                    return $byId;
                }
                $byTenant = Store::query()->where('tenant_id', $storeId)->where('status', 'active')->orderByDesc('is_default')->first();
                if ($byTenant) {
                    return $byTenant;
                }
            }
            if ($storeSlug) {
                $bySlug = Store::resolvePublic($storeSlug);
                if ($bySlug) {
                    return $bySlug;
                }
            }
            if ($terminalId) {
                $counterStoreId = DB::table('counters')->where('id', $terminalId)->value('store_id');
                if ($counterStoreId) {
                    $byTerminal = Store::query()->where('id', $counterStoreId)->where('status', 'active')->first();
                    if ($byTerminal) {
                        return $byTerminal;
                    }
                }
            }

            return Store::query()->where('status', 'active')->orderByDesc('is_default')->orderBy('created_at')->first();
        });
    }

    /**
     * @return array{ok: bool, verified: bool, pin_configured: bool, status?: int, terminal?: object|null, message?: string}
     */
    public static function verifyKioskAdminPin(
        Store $store,
        string $pin,
        ?string $terminalId = null,
        ?string $terminalCode = null,
        bool $allowUnconfigured = false,
    ): array {
        $cleanPin = trim($pin);

        $kiosks = DB::table('counters')
            ->where('store_id', $store->id)
            ->where('kind', 'kiosk')
            ->where('status', 'active')
            ->get();

        $targeted = null;
        if ($terminalId) {
            $targeted = $kiosks->firstWhere('id', $terminalId);
        } elseif ($terminalCode) {
            $targeted = $kiosks->first(fn ($c) => strcasecmp((string) $c->code, $terminalCode) === 0);
        }

        // SEC-21: Fail closed (403) when kiosk admin PIN is not configured unless explicitly permitted
        // for a paired device status check.
        if ($targeted && empty($targeted->pin_hash)) {
            if ($allowUnconfigured) {
                return [
                    'ok' => true,
                    'verified' => true,
                    'pin_configured' => false,
                    'terminal' => $targeted,
                ];
            }

            return [
                'ok' => false,
                'verified' => false,
                'pin_configured' => false,
                'status' => 403,
                'terminal' => $targeted,
                'message' => 'Kiosk Admin PIN is not configured for this terminal.',
            ];
        }

        if ($targeted && ! empty($targeted->pin_hash)) {
            if ($cleanPin === '' || ! preg_match('/^\d{4}$/', $cleanPin)) {
                return [
                    'ok' => false,
                    'verified' => false,
                    'pin_configured' => true,
                    'message' => 'Enter a valid 4-digit Kiosk Admin PIN.',
                ];
            }
            if (Hash::check($cleanPin, (string) $targeted->pin_hash)) {
                return [
                    'ok' => true,
                    'verified' => true,
                    'pin_configured' => true,
                    'terminal' => $targeted,
                ];
            }

            return [
                'ok' => false,
                'verified' => false,
                'pin_configured' => true,
                'message' => 'Invalid Kiosk Admin PIN.',
            ];
        }

        $withPins = $kiosks->filter(fn ($c) => ! empty($c->pin_hash));
        if ($withPins->isEmpty()) {
            if ($allowUnconfigured) {
                return [
                    'ok' => true,
                    'verified' => true,
                    'pin_configured' => false,
                    'terminal' => $kiosks->first(),
                ];
            }

            return [
                'ok' => false,
                'verified' => false,
                'pin_configured' => false,
                'status' => 403,
                'terminal' => $kiosks->first(),
                'message' => 'Kiosk Admin PIN is not configured for this store.',
            ];
        }

        if ($cleanPin === '' || ! preg_match('/^\d{4}$/', $cleanPin)) {
            return [
                'ok' => false,
                'verified' => false,
                'pin_configured' => true,
                'message' => 'Enter a valid 4-digit Kiosk Admin PIN.',
            ];
        }

        foreach ($withPins as $candidate) {
            if (Hash::check($cleanPin, (string) $candidate->pin_hash)) {
                return [
                    'ok' => true,
                    'verified' => true,
                    'pin_configured' => true,
                    'terminal' => $candidate,
                ];
            }
        }

        return [
            'ok' => false,
            'verified' => false,
            'pin_configured' => true,
            'message' => 'Invalid Kiosk Admin PIN.',
        ];
    }

    public function publicVerifyTerminalPin(Request $request): JsonResponse
    {
        $headerPin = trim((string) ($request->header('X-Kiosk-Admin-Pin') ?? ''));
        if ($headerPin !== '' && ! $request->filled('pin')) {
            $request->merge(['pin' => $headerPin]);
        }

        $data = $request->validate([
            'store_id' => ['nullable', 'string'],
            'branch_id' => ['nullable', 'string'],
            'store_slug' => ['nullable', 'string'],
            'slug' => ['nullable', 'string'],
            'terminal_id' => ['nullable', 'string'],
            'terminal_code' => ['nullable', 'string'],
            'pin' => ['nullable', 'string', 'regex:/^\d{4}$/'],
        ]);

        $store = self::resolvePublicStore(
            $data['branch_id'] ?? $data['store_id'] ?? null,
            $data['store_slug'] ?? $data['slug'] ?? null,
            $data['terminal_id'] ?? null,
        );
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store branch not found.', 404);
        }

        $throttleKey = 'kiosk_pin:'.$store->id.':'.(string) $request->ip();
        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $seconds = max(1, RateLimiter::availableIn($throttleKey));

            return ApiResponse::error(
                'auth.locked',
                "Too many failed PIN attempts. Try again in {$seconds} seconds.",
                423,
                ['retry_after_seconds' => $seconds],
            )->header('Retry-After', (string) $seconds);
        }

        $authenticatedCounterId = (string) $request->attributes->get('kiosk_authenticated_counter_id', '');
        $allowUnconfigured = $authenticatedCounterId !== ''
            && ! empty($data['terminal_id'])
            && hash_equals($authenticatedCounterId, (string) $data['terminal_id']);

        $check = self::verifyKioskAdminPin(
            $store,
            (string) ($data['pin'] ?? ''),
            $data['terminal_id'] ?? null,
            $data['terminal_code'] ?? null,
            $allowUnconfigured,
        );
        if (! $check['ok']) {
            if (($check['status'] ?? 422) === 403) {
                return ApiResponse::error('auth.pin_not_configured', $check['message'] ?? 'Kiosk Admin PIN is not configured.', 403);
            }
            RateLimiter::hit($throttleKey, 900);

            return ApiResponse::error('auth.invalid_pin', $check['message'] ?? 'Invalid Kiosk Admin PIN.', 422);
        }
        RateLimiter::clear($throttleKey);

        $terminal = $check['terminal'] ?? null;
        if ($terminal && isset($terminal->id)) {
            DB::table('counters')->where('id', $terminal->id)->update(['updated_at' => now()]);
        }

        return ApiResponse::ok([
            'verified' => true,
            'pin_configured' => (bool) ($check['pin_configured'] ?? true),
            'terminal_id' => $terminal?->id,
            'terminal_code' => $terminal?->code ?? ($data['terminal_code'] ?? null),
            'terminal_name' => $terminal?->name ?? 'Kiosk Terminal',
            'store_id' => $store->tenant_id,
            'branch_id' => $store->id,
            'store_name' => $store->name,
        ]);
    }
}
