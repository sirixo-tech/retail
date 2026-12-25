<?php

declare(strict_types=1);

namespace App\Modules\Pos\Services;

use App\Modules\Integrations\Support\TenantIntegrationStore;
use App\Modules\Tenancy\Models\Store;
use App\Support\SafeHttpClient;
use App\Support\Tenancy\TenantContext;
use App\Support\UrlResolver;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;

/**
 * Masked & Branded Delivery Calling (Click-to-Call Bridge).
 * Supports pluggable Exotel, Knowlarity, and Twilio Click-to-Call bridges with per-tenant
 * encrypted credentials stored in tenant_integrations, post-delivery grace windows,
 * inbound callback routing, and CDR audit logs.
 */
class MaskedCallingService
{
    public const PROVIDERS = ['exotel', 'knowlarity', 'twilio'];

    /** @var list<string> */
    public const ALLOWED_EXOTEL_SUBDOMAINS = [
        'api.exotel.com',
        'api.in.exotel.com',
    ];

    public const MASKED_SENTINEL = '••••••••';

    /** @var list<string> */
    public const TERMINAL_ORDER_STATUSES = [
        'delivered',
        'picked_up',
        'completed',
        'cancelled',
        'rejected',
        'voided',
        'returned',
        'refunded',
    ];

    /** @var list<string> */
    public const CLOSED_NON_DELIVERED_STATUSES = [
        'cancelled',
        'rejected',
        'voided',
        'returned',
        'refunded',
    ];

    /**
     * Raw decrypted voice calling configuration merged with defaults (server-side use only).
     *
     * @return array<string, mixed>
     */
    public function getConfig(?string $tenantId = null): array
    {
        $resolvedTenantId = trim((string) ($tenantId ?? '')) ?: (string) (app(TenantContext::class)->id() ?? '');
        if ($resolvedTenantId === '') {
            return $this->defaultConfig();
        }

        $tenantContext = app(TenantContext::class);
        $record = ($tenantContext->isBypassed() || $tenantContext->id() === $resolvedTenantId)
            ? TenantIntegrationStore::get($resolvedTenantId, 'voice_calling')
            : $tenantContext->actingAsTenant(
                $resolvedTenantId,
                static fn (): array => TenantIntegrationStore::get($resolvedTenantId, 'voice_calling'),
            );

        if ($record === []) {
            return $this->defaultConfig();
        }

        $secrets = TenantIntegrationStore::decryptSecrets($record);
        $fields = is_array($record['fields'] ?? null) ? $record['fields'] : [];

        $defaults = $this->defaultConfig();
        $provider = strtolower(trim((string) ($fields['provider'] ?? $defaults['provider'])));
        if (! in_array($provider, self::PROVIDERS, true)) {
            $provider = 'exotel';
        }

        $exotelRaw = is_array($fields['exotel'] ?? null) ? $fields['exotel'] : [];
        $knowRaw = is_array($fields['knowlarity'] ?? null) ? $fields['knowlarity'] : [];
        $twilioRaw = is_array($fields['twilio'] ?? null) ? $fields['twilio'] : [];

        $rawStoredSubdomain = trim((string) ($exotelRaw['subdomain'] ?? ($fields['exotel_subdomain'] ?? '')));

        return [
            'enabled' => array_key_exists('enabled', $record)
                ? (bool) $record['enabled']
                : (bool) ($fields['enabled'] ?? false),
            'provider' => $provider,
            'brand_caller_id' => trim((string) ($fields['brand_caller_id'] ?? '')) ?: $defaults['brand_caller_id'],
            'grace_window_minutes' => max(0, min(240, (int) ($fields['grace_window_minutes'] ?? $defaults['grace_window_minutes']))),
            'record_calls' => (bool) ($fields['record_calls'] ?? false),
            'webhook_token' => trim((string) ($secrets['webhook_token'] ?? '')),
            'exotel' => [
                'account_sid' => trim((string) ($exotelRaw['account_sid'] ?? ($fields['exotel_account_sid'] ?? ''))),
                'api_key' => trim((string) ($exotelRaw['api_key'] ?? ($fields['exotel_api_key'] ?? ''))),
                'api_token' => trim((string) ($secrets['exotel_api_token'] ?? '')),
                'subdomain' => $rawStoredSubdomain !== '' ? $rawStoredSubdomain : 'api.in.exotel.com',
                'exophone' => trim((string) ($exotelRaw['exophone'] ?? ($exotelRaw['caller_id'] ?? ($fields['exotel_exophone'] ?? '')))),
            ],
            'knowlarity' => [
                'sr_api_key' => trim((string) ($secrets['knowlarity_sr_api_key'] ?? '')),
                'auth_token' => trim((string) ($secrets['knowlarity_auth_token'] ?? '')),
                'sr_number' => trim((string) ($knowRaw['sr_number'] ?? ($knowRaw['virtual_number'] ?? ($fields['knowlarity_sr_number'] ?? '')))),
            ],
            'twilio' => [
                'account_sid' => trim((string) ($twilioRaw['account_sid'] ?? ($fields['twilio_account_sid'] ?? ''))),
                'auth_token' => trim((string) ($secrets['twilio_auth_token'] ?? '')),
                'caller_id' => trim((string) ($twilioRaw['caller_id'] ?? ($fields['twilio_caller_id'] ?? ''))),
            ],
        ];
    }

    /**
     * Sanitized configuration safe to return to the Tenant Integrations UI (never exposes raw secrets).
     *
     * @return array<string, mixed>
     */
    public function getTenantConfig(string $tenantId): array
    {
        $cfg = $this->getConfig($tenantId);

        $exotelTokenSet = $cfg['exotel']['api_token'] !== '';
        $knowApiKeySet = $cfg['knowlarity']['sr_api_key'] !== '';
        $knowAuthSet = $cfg['knowlarity']['auth_token'] !== '';
        $twilioAuthSet = $cfg['twilio']['auth_token'] !== '';
        $webhookTokenSet = $cfg['webhook_token'] !== '';
        $credsReady = $this->hasConfiguredCredentials($cfg);
        $enabled = (bool) $cfg['enabled'];
        $status = ($enabled && $credsReady)
            ? 'connected'
            : ($credsReady ? 'configured' : 'disconnected');

        $exotelOut = [
            'account_sid' => $cfg['exotel']['account_sid'],
            'api_key' => $cfg['exotel']['api_key'],
            'api_token' => $exotelTokenSet ? self::MASKED_SENTINEL : '',
            'api_token_configured' => $exotelTokenSet,
            'subdomain' => $cfg['exotel']['subdomain'],
            'exophone' => $cfg['exotel']['exophone'],
        ];

        $knowlarityOut = [
            'sr_api_key' => $knowApiKeySet ? self::MASKED_SENTINEL : '',
            'sr_api_key_configured' => $knowApiKeySet,
            'auth_token' => $knowAuthSet ? self::MASKED_SENTINEL : '',
            'auth_token_configured' => $knowAuthSet,
            'sr_number' => $cfg['knowlarity']['sr_number'],
        ];

        $twilioOut = [
            'account_sid' => $cfg['twilio']['account_sid'],
            'auth_token' => $twilioAuthSet ? self::MASKED_SENTINEL : '',
            'auth_token_configured' => $twilioAuthSet,
            'caller_id' => $cfg['twilio']['caller_id'],
        ];

        return [
            'enabled' => $enabled,
            'status' => $status,
            'provider' => (string) $cfg['provider'],
            'brand_caller_id' => (string) $cfg['brand_caller_id'],
            'grace_window_minutes' => (int) $cfg['grace_window_minutes'],
            'record_calls' => (bool) $cfg['record_calls'],
            'webhook_token' => $webhookTokenSet ? self::MASKED_SENTINEL : '',
            'webhook_token_configured' => $webhookTokenSet,
            'credentials_configured' => $credsReady,
            'exotel' => $exotelOut,
            'knowlarity' => $knowlarityOut,
            'twilio' => $twilioOut,
            'providers' => [
                'exotel' => $exotelOut,
                'knowlarity' => $knowlarityOut,
                'twilio' => $twilioOut,
            ],
            'webhook_urls' => [
                'exotel' => UrlResolver::webhookUrl('/api/v1/webhooks/telephony/exotel'),
                'knowlarity' => UrlResolver::webhookUrl('/api/v1/webhooks/telephony/knowlarity'),
                'twilio' => UrlResolver::webhookUrl('/api/v1/webhooks/telephony/twilio'),
            ],
        ];
    }

    /**
     * Backwards-compatible alias delegating to per-tenant sanitized configuration.
     *
     * @return array<string, mixed>
     */
    public function getAdminConfig(?string $tenantId = null): array
    {
        return $this->getTenantConfig($tenantId ?: (string) (app(TenantContext::class)->id() ?? ''));
    }

    /**
     * Save Tenant voice calling settings into `tenant_integrations` (provider `voice_calling`)
     * with encrypted secret persistence. Preserves already saved secrets when incoming values
     * are blank or masked (`••••`).
     *
     * @param  array<string, mixed>  $incoming
     * @return array<string, mixed>
     */
    public function saveTenantConfig(string $tenantId, array $incoming, ?string $storeId = null): array
    {
        $existing = $this->getConfig($tenantId);
        $providersIn = is_array($incoming['providers'] ?? null) ? $incoming['providers'] : [];

        $inExotel = array_merge(
            is_array($providersIn['exotel'] ?? null) ? $providersIn['exotel'] : [],
            is_array($incoming['exotel'] ?? null) ? $incoming['exotel'] : [],
        );
        $inKnow = array_merge(
            is_array($providersIn['knowlarity'] ?? null) ? $providersIn['knowlarity'] : [],
            is_array($incoming['knowlarity'] ?? null) ? $incoming['knowlarity'] : [],
        );
        $inTwilio = array_merge(
            is_array($providersIn['twilio'] ?? null) ? $providersIn['twilio'] : [],
            is_array($incoming['twilio'] ?? null) ? $incoming['twilio'] : [],
        );

        $provider = strtolower(trim((string) ($incoming['provider'] ?? $existing['provider'])));
        if (! in_array($provider, self::PROVIDERS, true)) {
            $provider = 'exotel';
        }

        $graceRaw = $incoming['grace_window_minutes']
            ?? $incoming['grace_minutes']
            ?? $existing['grace_window_minutes'];

        $recordRaw = array_key_exists('record_calls', $incoming)
            ? $incoming['record_calls']
            : (array_key_exists('recording_enabled', $incoming) ? $incoming['recording_enabled'] : $existing['record_calls']);

        // CRIT-05: Always ensure a mandatory cryptographically strong webhook_token is persisted.
        $resolvedWebhookToken = $this->resolveSecret(
            $incoming['webhook_token'] ?? null,
            (string) ($existing['webhook_token'] ?? ''),
        );
        if ($resolvedWebhookToken === '') {
            $resolvedWebhookToken = bin2hex(random_bytes(32));
        }

        // CRIT-05: Strictly validate Exotel subdomain against *.exotel.com allowlist to eliminate SSRF.
        $incomingSubdomainRaw = array_key_exists('subdomain', $inExotel)
            ? trim((string) ($inExotel['subdomain'] ?? ''))
            : '';
        if ($incomingSubdomainRaw !== '') {
            $validatedSubdomain = $this->validateExotelSubdomain($incomingSubdomainRaw);
            if ($validatedSubdomain === null) {
                throw ValidationException::withMessages([
                    'exotel.subdomain' => ['Exotel subdomain must be a valid *.exotel.com host (for example api.in.exotel.com or api.exotel.com).'],
                ]);
            }
        } else {
            $validatedSubdomain = $this->validateExotelSubdomain((string) ($existing['exotel']['subdomain'] ?? ''))
                ?? 'api.in.exotel.com';
        }

        $updated = [
            'enabled' => array_key_exists('enabled', $incoming) ? (bool) $incoming['enabled'] : (bool) $existing['enabled'],
            'provider' => $provider,
            'brand_caller_id' => trim((string) ($incoming['brand_caller_id'] ?? $existing['brand_caller_id'])) ?: 'SelfX Delivery Partner',
            'grace_window_minutes' => max(0, min(240, (int) $graceRaw)),
            'record_calls' => (bool) $recordRaw,
            'webhook_token' => $resolvedWebhookToken,
            'exotel' => [
                'account_sid' => array_key_exists('account_sid', $inExotel)
                    ? trim((string) $inExotel['account_sid'])
                    : (string) $existing['exotel']['account_sid'],
                'api_key' => array_key_exists('api_key', $inExotel)
                    ? trim((string) $inExotel['api_key'])
                    : (string) $existing['exotel']['api_key'],
                'api_token' => $this->resolveSecret(
                    $inExotel['api_token'] ?? null,
                    (string) $existing['exotel']['api_token'],
                ),
                'subdomain' => $validatedSubdomain,
                'exophone' => array_key_exists('exophone', $inExotel) || array_key_exists('caller_id', $inExotel) || array_key_exists('virtual_number', $inExotel)
                    ? trim((string) ($inExotel['exophone'] ?? $inExotel['caller_id'] ?? $inExotel['virtual_number'] ?? ''))
                    : (string) $existing['exotel']['exophone'],
            ],
            'knowlarity' => [
                'sr_api_key' => $this->resolveSecret(
                    $inKnow['sr_api_key'] ?? ($inKnow['api_key'] ?? null),
                    (string) $existing['knowlarity']['sr_api_key'],
                ),
                'auth_token' => $this->resolveSecret(
                    $inKnow['auth_token'] ?? null,
                    (string) $existing['knowlarity']['auth_token'],
                ),
                'sr_number' => array_key_exists('sr_number', $inKnow) || array_key_exists('virtual_number', $inKnow) || array_key_exists('caller_id', $inKnow)
                    ? trim((string) ($inKnow['sr_number'] ?? $inKnow['virtual_number'] ?? $inKnow['caller_id'] ?? ''))
                    : (string) $existing['knowlarity']['sr_number'],
            ],
            'twilio' => [
                'account_sid' => array_key_exists('account_sid', $inTwilio)
                    ? trim((string) $inTwilio['account_sid'])
                    : (string) $existing['twilio']['account_sid'],
                'auth_token' => $this->resolveSecret(
                    $inTwilio['auth_token'] ?? null,
                    (string) $existing['twilio']['auth_token'],
                ),
                'caller_id' => array_key_exists('caller_id', $inTwilio) || array_key_exists('from', $inTwilio) || array_key_exists('virtual_number', $inTwilio)
                    ? trim((string) ($inTwilio['caller_id'] ?? $inTwilio['from'] ?? $inTwilio['virtual_number'] ?? ''))
                    : (string) $existing['twilio']['caller_id'],
            ],
        ];

        $virtualNumber = $this->virtualNumber($updated, $provider) ?? '';
        $fields = [
            'enabled' => (bool) $updated['enabled'],
            'provider' => $updated['provider'],
            'brand_caller_id' => $updated['brand_caller_id'],
            'grace_window_minutes' => $updated['grace_window_minutes'],
            'record_calls' => $updated['record_calls'],
            'virtual_number' => $virtualNumber,
            'exotel' => [
                'account_sid' => $updated['exotel']['account_sid'],
                'api_key' => $updated['exotel']['api_key'],
                'subdomain' => $updated['exotel']['subdomain'],
                'exophone' => $updated['exotel']['exophone'],
            ],
            'knowlarity' => [
                'sr_number' => $updated['knowlarity']['sr_number'],
            ],
            'twilio' => [
                'account_sid' => $updated['twilio']['account_sid'],
                'caller_id' => $updated['twilio']['caller_id'],
            ],
        ];

        $secretsToEncrypt = array_filter([
            'exotel_api_token' => $updated['exotel']['api_token'],
            'knowlarity_sr_api_key' => $updated['knowlarity']['sr_api_key'],
            'knowlarity_auth_token' => $updated['knowlarity']['auth_token'],
            'twilio_auth_token' => $updated['twilio']['auth_token'],
            'webhook_token' => $updated['webhook_token'],
        ], static fn (string $v): bool => $v !== '');

        $encryptedSecret = $secretsToEncrypt === [] ? '' : encrypt(json_encode($secretsToEncrypt));

        $credsReady = $this->hasConfiguredCredentials($updated);
        $status = ($updated['enabled'] && $credsReady)
            ? 'connected'
            : ($credsReady ? 'configured' : 'disconnected');

        TenantIntegrationStore::put($tenantId, 'voice_calling', [
            'enabled' => (bool) $updated['enabled'],
            'status' => $status,
            'fields' => $fields,
            'secret' => $encryptedSecret,
        ], $storeId);

        return $this->getTenantConfig($tenantId);
    }

    public function isEnabledForStore(Store $store): bool
    {
        $settings = is_array($store->settings)
            ? $store->settings
            : (is_string($store->settings) ? (json_decode($store->settings, true) ?: []) : []);

        $tenantId = (string) $store->tenant_id;

        return $this->isEnabledForStoreSettings($settings, $this->getConfig($tenantId), $tenantId);
    }

    /**
     * Determine whether masked delivery calling is active for a given store's settings array.
     * Respects the tenant-level master kill-switch `voice_calling.enabled`: when false, masked
     * calling is strictly disabled for every store (a store-level flag can never override tenant disable).
     * When tenant `voice_calling.enabled` is true, masked calling is active unless the store explicitly sets `false`.
     *
     * @param  array<string, mixed>  $storeSettings
     * @param  array<string, mixed>|null  $prefetchedConfig
     */
    public function isEnabledForStoreSettings(array $storeSettings, ?array $prefetchedConfig = null, ?string $tenantId = null): bool
    {
        $cfg = $prefetchedConfig ?? $this->getConfig($tenantId);
        $tenantEnabled = (bool) ($cfg['enabled'] ?? false);
        if (! $tenantEnabled) {
            return false;
        }

        $prefs = is_array($storeSettings['delivery_preferences'] ?? null)
            ? $storeSettings['delivery_preferences']
            : [];
        $hasStoreFlag = array_key_exists('masked_calling_enabled', $prefs) && $prefs['masked_calling_enabled'] !== null;
        $storeFlag = $hasStoreFlag ? (bool) $prefs['masked_calling_enabled'] : null;

        return $storeFlag !== false;
    }

    /**
     * @param  array<string, mixed>|null  $cfg
     */
    public function hasConfiguredCredentials(?array $cfg = null, ?string $providerOverride = null): bool
    {
        $cfg ??= $this->getConfig();
        $provider = $providerOverride ?: (string) ($cfg['provider'] ?? 'exotel');

        return match ($provider) {
            'exotel' => ($cfg['exotel']['account_sid'] ?? '') !== ''
                && ($cfg['exotel']['api_key'] ?? '') !== ''
                && ($cfg['exotel']['api_token'] ?? '') !== ''
                && ($cfg['exotel']['exophone'] ?? '') !== '',
            'knowlarity' => ($cfg['knowlarity']['sr_api_key'] ?? '') !== ''
                && ($cfg['knowlarity']['auth_token'] ?? '') !== ''
                && ($cfg['knowlarity']['sr_number'] ?? '') !== '',
            'twilio' => ($cfg['twilio']['account_sid'] ?? '') !== ''
                && ($cfg['twilio']['auth_token'] ?? '') !== ''
                && ($cfg['twilio']['caller_id'] ?? '') !== '',
            default => false,
        };
    }

    /**
     * @param  array<string, mixed>|null  $cfg
     */
    public function virtualNumber(?array $cfg = null, ?string $providerOverride = null): ?string
    {
        $cfg ??= $this->getConfig();
        $provider = $providerOverride ?: (string) ($cfg['provider'] ?? 'exotel');

        $num = match ($provider) {
            'exotel' => (string) ($cfg['exotel']['exophone'] ?? ''),
            'knowlarity' => (string) ($cfg['knowlarity']['sr_number'] ?? ''),
            'twilio' => (string) ($cfg['twilio']['caller_id'] ?? ''),
            default => '',
        };

        $trimmed = trim($num);

        return $trimmed !== '' ? $trimmed : null;
    }

    /**
     * @param  array<string, mixed>|null  $cfg
     */
    public function brandCallerId(?array $cfg = null): string
    {
        $cfg ??= $this->getConfig();

        return trim((string) ($cfg['brand_caller_id'] ?? '')) ?: 'SelfX Delivery Partner';
    }

    /**
     * @param  array<string, mixed>|null  $cfg
     */
    public function graceWindowMinutes(?array $cfg = null): int
    {
        $cfg ??= $this->getConfig();

        return max(0, min(240, (int) ($cfg['grace_window_minutes'] ?? 15)));
    }

    public function isTerminalOrder(object $order): bool
    {
        $status = strtolower((string) ($order->status ?? ''));
        $delStatus = strtolower((string) ($order->delivery_status ?? ''));

        return in_array($status, self::TERMINAL_ORDER_STATUSES, true)
            || in_array($delStatus, ['delivered', 'failed'], true);
    }

    public function isWithinPostDeliveryGraceWindow(object $order, ?array $cfg = null): bool
    {
        $status = strtolower((string) ($order->status ?? ''));
        $delStatus = strtolower((string) ($order->delivery_status ?? ''));

        if (in_array($status, self::CLOSED_NON_DELIVERED_STATUSES, true) || $delStatus === 'failed') {
            return false;
        }

        if (! $this->isTerminalOrder($order)) {
            return true;
        }

        $graceMinutes = $this->graceWindowMinutes($cfg);
        if ($graceMinutes <= 0) {
            return false;
        }

        $completedAtRaw = ! empty($order->delivered_at) ? (string) $order->delivered_at : (string) ($order->updated_at ?? '');
        if ($completedAtRaw === '') {
            return false;
        }

        $completedAt = Carbon::parse($completedAtRaw);

        return now()->lte($completedAt->copy()->addMinutes($graceMinutes));
    }

    /**
     * Initiate a masked Click-to-Call bridge (or privacy-compliant direct fallback when unconfigured)
     * between delivery driver and customer for an order.
     *
     * @param  array<string, mixed>  $storeSettings
     * @return array{ok: bool, status: int, code?: string, message?: string, data?: array<string, mixed>}
     */
    public function initiateOrderCall(
        object $order,
        array $storeSettings,
        string $callerRole,
        string $callerPhoneRaw,
        string $calleePhoneRaw,
        bool $driverSharePhone = true,
        bool $allowDirectFallback = true,
    ): array {
        $orderTenantId = (string) ($order->tenant_id ?? '');
        $cfg = $this->getConfig($orderTenantId);
        $brandCallerId = $this->brandCallerId($cfg);
        $callerE164 = $this->normalizePhoneE164($callerPhoneRaw);
        $calleeE164 = $this->normalizePhoneE164($calleePhoneRaw);

        if ($callerE164 === '' || $calleeE164 === '') {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'calling.missing_phone',
                'message' => 'Both caller and callee must have a valid phone number on file.',
            ];
        }

        $statusLower = strtolower((string) ($order->status ?? ''));
        $delStatusLower = strtolower((string) ($order->delivery_status ?? ''));
        if (in_array($statusLower, self::CLOSED_NON_DELIVERED_STATUSES, true) || $delStatusLower === 'failed') {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'calling.order_closed',
                'message' => 'Calling is disabled for cancelled or closed orders.',
            ];
        }

        $isTerminal = $this->isTerminalOrder($order);
        if ($isTerminal && ! $this->isWithinPostDeliveryGraceWindow($order, $cfg)) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'calling.window_expired',
                'message' => 'The post-delivery calling window has expired for this order.',
            ];
        }

        $storePrefs = is_array($storeSettings['delivery_preferences'] ?? null)
            ? $storeSettings['delivery_preferences']
            : [];
        $storeSharePhone = array_key_exists('share_phone', $storePrefs)
            ? (bool) $storePrefs['share_phone']
            : true;
        $storeDemandsMasked = (bool) ($storePrefs['masked_calling_enabled'] ?? false);

        $maskedEnabled = $this->isEnabledForStoreSettings($storeSettings, $cfg, $orderTenantId);
        $credsReady = $this->hasConfiguredCredentials($cfg);

        if ($maskedEnabled && $credsReady) {
            $provider = (string) $cfg['provider'];
            $virtualNumber = $this->virtualNumber($cfg, $provider);
            $direction = $callerRole === 'driver' ? 'driver_to_customer' : 'customer_to_driver';
            $calleeRole = $callerRole === 'driver' ? 'customer' : 'driver';
            $customerPhoneE164 = $callerRole === 'customer' ? $callerE164 : $calleeE164;
            $driverPhoneE164 = $callerRole === 'driver' ? $callerE164 : $calleeE164;

            $sessionId = $this->upsertSession(
                tenantId: (string) $order->tenant_id,
                storeId: ! empty($order->store_id) ? (string) $order->store_id : null,
                orderId: (string) $order->id,
                provider: $provider,
                virtualNumber: $virtualNumber,
                callerRole: $callerRole,
                customerPhoneE164: $customerPhoneE164,
                driverPhoneE164: $driverPhoneE164,
                graceMinutes: $this->graceWindowMinutes($cfg),
            );

            $bridge = $this->dispatchBridgeCall($provider, $cfg, $callerE164, $calleeE164);

            $callLogId = $this->insertCallLog([
                'tenant_id' => (string) $order->tenant_id,
                'store_id' => ! empty($order->store_id) ? (string) $order->store_id : null,
                'order_id' => (string) $order->id,
                'session_id' => $sessionId,
                'provider' => $provider,
                'provider_call_sid' => $bridge['call_sid'] ?? null,
                'direction' => $direction,
                'caller_role' => $callerRole,
                'callee_role' => $calleeRole,
                'virtual_number' => $virtualNumber,
                'status' => $bridge['ok'] ? 'initiated' : 'failed',
                'duration_seconds' => 0,
                'recording_url' => null,
                'started_at' => now(),
                'ended_at' => $bridge['ok'] ? null : now(),
            ]);

            if (! $bridge['ok']) {
                return [
                    'ok' => false,
                    'status' => 502,
                    'code' => 'calling.provider_error',
                    'message' => (string) ($bridge['error'] ?? 'Could not bridge masked call via telephony provider.'),
                ];
            }

            return [
                'ok' => true,
                'status' => 200,
                'data' => [
                    'mode' => 'masked_bridge',
                    'status' => 'connecting',
                    'brand_caller_id' => $brandCallerId,
                    'brand_name' => $brandCallerId,
                    'virtual_number' => $virtualNumber,
                    'fallback_phone' => null,
                    'message' => "Connecting via {$brandCallerId} — answer the incoming call on your mobile to bridge.",
                    'call_log_id' => $callLogId,
                    'session_id' => $sessionId,
                ],
            ];
        }

        // Tenant voice provider is NOT configured/enabled yet: strictly respect privacy policy!
        if ($isTerminal) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'calling.window_expired',
                'message' => 'Direct calling is closed once an order has been delivered.',
            ];
        }

        if ($storeDemandsMasked || ! $allowDirectFallback) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'calling.provider_not_configured',
                'message' => 'Masked calling is enabled for this store, but no telephony provider is configured yet under Integrations → Masked Delivery Calling.',
            ];
        }

        $directAllowed = $callerRole === 'customer'
            ? ($storeSharePhone && $driverSharePhone)
            : true;

        if (! $directAllowed) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'calling.privacy_restricted',
                'message' => 'Direct phone sharing is disabled by privacy settings. Please use in-app delivery chat.',
            ];
        }

        return [
            'ok' => true,
            'status' => 200,
            'data' => [
                'mode' => 'direct',
                'status' => 'ready',
                'brand_caller_id' => $brandCallerId,
                'brand_name' => $brandCallerId,
                'virtual_number' => null,
                'fallback_phone' => $calleeE164,
                'message' => 'Direct calling is enabled for this active delivery.',
                'call_log_id' => null,
            ],
        ];
    }

    /**
     * Trigger a Tenant diagnostic Click-to-Call test bridge.
     *
     * @return array{ok: bool, status: int, code?: string, message?: string, data?: array<string, mixed>}
     */
    public function initiateTestCall(string $tenantId, string $callerPhoneRaw, string $calleePhoneRaw, ?string $providerOverride = null): array
    {
        $cfg = $this->getConfig($tenantId);
        $provider = $providerOverride && in_array(strtolower($providerOverride), self::PROVIDERS, true)
            ? strtolower($providerOverride)
            : (string) $cfg['provider'];

        $callerE164 = $this->normalizePhoneE164($callerPhoneRaw);
        $calleeE164 = $this->normalizePhoneE164($calleePhoneRaw);

        if ($callerE164 === '' || $calleeE164 === '') {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'validation.failed',
                'message' => 'Provide valid 10+ digit caller and callee phone numbers.',
            ];
        }

        if (! $this->hasConfiguredCredentials($cfg, $provider)) {
            return [
                'ok' => false,
                'status' => 422,
                'code' => 'calling.provider_not_configured',
                'message' => 'Configure and save '.ucfirst($provider).' credentials before sending a test masked call.',
            ];
        }

        $bridge = $this->dispatchBridgeCall($provider, $cfg, $callerE164, $calleeE164);
        if (! $bridge['ok']) {
            return [
                'ok' => false,
                'status' => 502,
                'code' => 'calling.provider_error',
                'message' => (string) ($bridge['error'] ?? 'Telephony provider rejected the test call.'),
            ];
        }

        $brand = $this->brandCallerId($cfg);
        $vnum = $this->virtualNumber($cfg, $provider);

        return [
            'ok' => true,
            'status' => 200,
            'data' => [
                'status' => 'connecting',
                'provider' => $provider,
                'provider_call_sid' => $bridge['call_sid'] ?? null,
                'brand_caller_id' => $brand,
                'virtual_number' => $vnum,
                'message' => 'Test masked call initiated via '.ucfirst($provider).". Answer the incoming call from {$brand} ({$vnum}).",
            ],
        ];
    }

    /**
     * Handle inbound CDR status callbacks & virtual number return-call lookups from Exotel / Knowlarity / Twilio.
     * Resolves the owning tenant from the matched call log or active session BEFORE verifying that tenant's
     * webhook token / Twilio signature.
     *
     * @return array{ok: bool, status: int, code?: string, message?: string, data?: array<string, mixed>}
     */
    public function handleWebhook(string $provider, Request $request): array
    {
        $prov = strtolower(trim($provider));
        if (! in_array($prov, self::PROVIDERS, true)) {
            return [
                'ok' => false,
                'status' => 404,
                'code' => 'resource.not_found',
                'message' => 'Unsupported telephony webhook provider.',
            ];
        }

        $input = $request->all();
        $callSid = trim((string) (
            $input['CallSid']
            ?? $input['call_sid']
            ?? $input['Sid']
            ?? $input['sid']
            ?? $input['call_id']
            ?? $input['uuid']
            ?? ''
        ));

        $rawStatus = strtolower(trim((string) (
            $input['Status']
            ?? $input['CallStatus']
            ?? $input['status']
            ?? $input['call_status']
            ?? ''
        )));
        $duration = max(0, (int) (
            $input['Duration']
            ?? $input['CallDuration']
            ?? $input['ConversationDuration']
            ?? $input['duration']
            ?? $input['call_duration']
            ?? 0
        ));
        $recordingUrl = trim((string) (
            $input['RecordingUrl']
            ?? $input['recording_url']
            ?? $input['Recording']
            ?? ''
        ));
        $virtualNumber = trim((string) (
            $input['To']
            ?? $input['CallTo']
            ?? $input['ExoPhone']
            ?? $input['k_number']
            ?? $input['virtual_number']
            ?? ''
        ));
        $callerFrom = trim((string) (
            $input['From']
            ?? $input['CallFrom']
            ?? $input['caller_id']
            ?? $input['from']
            ?? ''
        ));

        return app(TenantContext::class)->withoutTenantScope(function () use (
            $prov,
            $request,
            $callSid,
            $rawStatus,
            $duration,
            $recordingUrl,
            $virtualNumber,
            $callerFrom,
        ): array {
            if (! Schema::hasTable('masked_call_logs') || ! Schema::hasTable('masked_call_sessions')) {
                return [
                    'ok' => false,
                    'status' => 404,
                    'code' => 'telephony.not_ready',
                    'message' => 'Masked calling tables are not initialized.',
                ];
            }

            // 1. CDR Update matching an existing provider_call_sid
            if ($callSid !== '') {
                $existingLog = DB::table('masked_call_logs')
                    ->where('provider', $prov)
                    ->where('provider_call_sid', $callSid)
                    ->first();

                if ($existingLog) {
                    $tenantId = (string) $existingLog->tenant_id;
                    $cfg = $this->getConfig($tenantId);
                    $authError = $this->verifyWebhookAuth($prov, $request, $cfg);
                    if ($authError !== null) {
                        return $authError;
                    }

                    $normalizedStatus = $this->normalizeCallStatus($rawStatus ?: (string) $existingLog->status);
                    $isDone = in_array($normalizedStatus, ['completed', 'failed', 'busy', 'no-answer', 'canceled'], true);

                    $updates = [
                        'status' => $normalizedStatus,
                        'duration_seconds' => max((int) $existingLog->duration_seconds, $duration),
                        'updated_at' => now(),
                    ];
                    if ($recordingUrl !== '') {
                        $updates['recording_url'] = $recordingUrl;
                    }
                    if ($isDone && empty($existingLog->ended_at)) {
                        $updates['ended_at'] = now();
                    }

                    DB::table('masked_call_logs')->where('id', $existingLog->id)->update($updates);

                    return [
                        'ok' => true,
                        'status' => 200,
                        'data' => [
                            'type' => 'cdr_update',
                            'call_log_id' => (string) $existingLog->id,
                            'provider_call_sid' => $callSid,
                            'status' => $normalizedStatus,
                            'duration_seconds' => (int) $updates['duration_seconds'],
                        ],
                    ];
                }
            }

            // 2. Inbound callback routing to active non-expired masked_call_sessions
            if ($virtualNumber !== '' && $callerFrom !== '') {
                $vDigits = $this->tailDigits($virtualNumber, 10);
                $callerDigits = $this->tailDigits($callerFrom, 10);

                if ($vDigits !== '' && $callerDigits !== '') {
                    $sessions = DB::table('masked_call_sessions')
                        ->where('status', 'active')
                        ->where(function ($q): void {
                            $q->whereNull('expires_at')->orWhere('expires_at', '>=', now());
                        })
                        ->orderByDesc('updated_at')
                        ->limit(50)
                        ->get();

                    $matchedSession = null;
                    $inCallerRole = null;
                    $inCalleeRole = null;
                    $routeTo = null;

                    foreach ($sessions as $sess) {
                        if ($this->tailDigits((string) ($sess->virtual_number ?? ''), 10) !== $vDigits) {
                            continue;
                        }
                        if ($this->tailDigits((string) ($sess->customer_phone_e164 ?? ''), 10) === $callerDigits && ! empty($sess->driver_phone_e164)) {
                            $matchedSession = $sess;
                            $inCallerRole = 'customer';
                            $inCalleeRole = 'driver';
                            $routeTo = (string) $sess->driver_phone_e164;
                            break;
                        }
                        if ($this->tailDigits((string) ($sess->driver_phone_e164 ?? ''), 10) === $callerDigits && ! empty($sess->customer_phone_e164)) {
                            $matchedSession = $sess;
                            $inCallerRole = 'driver';
                            $inCalleeRole = 'customer';
                            $routeTo = (string) $sess->customer_phone_e164;
                            break;
                        }
                    }

                    if ($matchedSession && $routeTo !== null) {
                        $tenantId = (string) $matchedSession->tenant_id;
                        $cfg = $this->getConfig($tenantId);
                        $authError = $this->verifyWebhookAuth($prov, $request, $cfg);
                        if ($authError !== null) {
                            return $authError;
                        }

                        $logId = $this->insertCallLog([
                            'tenant_id' => $tenantId,
                            'store_id' => $matchedSession->store_id ? (string) $matchedSession->store_id : null,
                            'order_id' => (string) $matchedSession->order_id,
                            'session_id' => (string) $matchedSession->id,
                            'provider' => $prov,
                            'provider_call_sid' => $callSid !== '' ? $callSid : null,
                            'direction' => 'inbound_callback',
                            'caller_role' => (string) $inCallerRole,
                            'callee_role' => (string) $inCalleeRole,
                            'virtual_number' => (string) $matchedSession->virtual_number,
                            'status' => $this->normalizeCallStatus($rawStatus ?: 'ringing'),
                            'duration_seconds' => $duration,
                            'recording_url' => $recordingUrl !== '' ? $recordingUrl : null,
                            'started_at' => now(),
                            'ended_at' => null,
                        ]);

                        return [
                            'ok' => true,
                            'status' => 200,
                            'data' => [
                                'type' => 'inbound_callback',
                                'session_id' => (string) $matchedSession->id,
                                'order_id' => (string) $matchedSession->order_id,
                                'call_log_id' => $logId,
                                'caller_role' => $inCallerRole,
                                'callee_role' => $inCalleeRole,
                                'route_to_e164' => $routeTo,
                                'virtual_number' => (string) $matchedSession->virtual_number,
                            ],
                        ];
                    }
                }
            }

            return [
                'ok' => false,
                'status' => 404,
                'code' => 'telephony.not_found',
                'message' => 'No matching masked call record or active session found.',
            ];
        });
    }

    public function normalizePhoneE164(?string $raw): string
    {
        $trimmed = trim((string) ($raw ?? ''));
        if ($trimmed === '') {
            return '';
        }
        $digits = preg_replace('/\D+/', '', $trimmed) ?? '';
        if (strlen($digits) < 10 || strlen($digits) > 15) {
            return '';
        }
        if (strlen($digits) === 10 && ! str_starts_with($trimmed, '+')) {
            return '+91'.$digits;
        }
        if (strlen($digits) === 11 && str_starts_with($digits, '0')) {
            return '+91'.substr($digits, 1);
        }

        return '+'.$digits;
    }

    /**
     * Dispatch Click-to-Call request to the active telephony provider.
     *
     * @param  array<string, mixed>  $cfg
     * @return array{ok: bool, call_sid?: ?string, error?: string}
     */
    private function dispatchBridgeCall(string $provider, array $cfg, string $callerE164, string $calleeE164): array
    {
        $recordCalls = (bool) ($cfg['record_calls'] ?? false);

        try {
            if ($provider === 'exotel') {
                $ex = $cfg['exotel'];
                $subdomain = $this->validateExotelSubdomain((string) ($ex['subdomain'] ?? ''));
                if ($subdomain === null) {
                    return [
                        'ok' => false,
                        'error' => 'Invalid Exotel subdomain configured. Only *.exotel.com hosts are allowed.',
                    ];
                }
                $accountSid = rawurlencode((string) $ex['account_sid']);
                $url = "https://{$subdomain}/v1/Accounts/{$accountSid}/Calls/connect.json";

                $statusCallback = UrlResolver::webhookUrl('/api/v1/webhooks/telephony/exotel');
                $webhookToken = trim((string) ($cfg['webhook_token'] ?? ''));
                if ($webhookToken !== '') {
                    $statusCallback .= '?token='.rawurlencode($webhookToken);
                }

                $payload = [
                    'From' => $callerE164,
                    'To' => $calleeE164,
                    'CallerId' => (string) $ex['exophone'],
                    'Record' => $recordCalls ? 'true' : 'false',
                    'StatusCallback' => $statusCallback,
                ];

                $response = SafeHttpClient::client($url, 12, true)
                    ->withBasicAuth((string) $ex['api_key'], (string) $ex['api_token'])
                    ->asForm()
                    ->acceptJson()
                    ->post($url, $payload);

                if (! $response->successful()) {
                    Log::warning('Exotel masked call bridge failed', [
                        'status' => $response->status(),
                        'body' => mb_substr($response->body(), 0, 300),
                    ]);

                    return [
                        'ok' => false,
                        'error' => 'Exotel rejected the Click-to-Call request (HTTP '.$response->status().').',
                    ];
                }

                $json = $response->json();
                $sid = is_array($json)
                    ? ($json['Call']['Sid'] ?? $json['Sid'] ?? $json['sid'] ?? $json['call_sid'] ?? null)
                    : null;

                return [
                    'ok' => true,
                    'call_sid' => is_string($sid) && trim($sid) !== '' ? trim($sid) : 'exotel_'.Str::random(16),
                ];
            }

            if ($provider === 'knowlarity') {
                $kn = $cfg['knowlarity'];
                $url = 'https://kpi.knowlarity.com/Basic/v1/account/call/makecall';

                $response = SafeHttpClient::client($url, 12, true)
                    ->withHeaders([
                        'x-api-key' => (string) $kn['sr_api_key'],
                        'Authorization' => (string) $kn['auth_token'],
                    ])
                    ->acceptJson()
                    ->post($url, [
                        'k_number' => (string) $kn['sr_number'],
                        'agent_number' => $callerE164,
                        'customer_number' => $calleeE164,
                        'caller_id' => (string) $kn['sr_number'],
                    ]);

                if (! $response->successful()) {
                    Log::warning('Knowlarity masked call bridge failed', [
                        'status' => $response->status(),
                        'body' => mb_substr($response->body(), 0, 300),
                    ]);

                    return [
                        'ok' => false,
                        'error' => 'Knowlarity rejected the Click-to-Call request (HTTP '.$response->status().').',
                    ];
                }

                $json = $response->json();
                $sid = is_array($json)
                    ? ($json['success']['call_id'] ?? $json['call_id'] ?? $json['request_id'] ?? $json['sid'] ?? null)
                    : null;

                return [
                    'ok' => true,
                    'call_sid' => is_string($sid) && trim($sid) !== '' ? trim($sid) : 'knowlarity_'.Str::random(16),
                ];
            }

            if ($provider === 'twilio') {
                $tw = $cfg['twilio'];
                $accountSid = rawurlencode((string) $tw['account_sid']);
                $url = "https://api.twilio.com/2010-04-01/Accounts/{$accountSid}/Calls.json";
                $safeCallerId = htmlspecialchars((string) $tw['caller_id'], ENT_XML1 | ENT_QUOTES, 'UTF-8');
                $safeCallee = htmlspecialchars($calleeE164, ENT_XML1 | ENT_QUOTES, 'UTF-8');
                $twiml = "<Response><Dial callerId=\"{$safeCallerId}\">{$safeCallee}</Dial></Response>";

                $response = SafeHttpClient::client($url, 12, true)
                    ->withBasicAuth((string) $tw['account_sid'], (string) $tw['auth_token'])
                    ->asForm()
                    ->acceptJson()
                    ->post($url, [
                        'From' => (string) $tw['caller_id'],
                        'To' => $callerE164,
                        'Twiml' => $twiml,
                        'Record' => $recordCalls ? 'true' : 'false',
                        'StatusCallback' => UrlResolver::webhookUrl('/api/v1/webhooks/telephony/twilio'),
                    ]);

                if (! $response->successful()) {
                    Log::warning('Twilio masked call bridge failed', [
                        'status' => $response->status(),
                        'body' => mb_substr($response->body(), 0, 300),
                    ]);

                    return [
                        'ok' => false,
                        'error' => 'Twilio rejected the Click-to-Call request (HTTP '.$response->status().').',
                    ];
                }

                $json = $response->json();
                $sid = is_array($json) ? ($json['sid'] ?? $json['Sid'] ?? null) : null;

                return [
                    'ok' => true,
                    'call_sid' => is_string($sid) && trim($sid) !== '' ? trim($sid) : 'twilio_'.Str::random(16),
                ];
            }

            return ['ok' => false, 'error' => 'Unsupported telephony provider.'];
        } catch (\Throwable $e) {
            Log::warning('Masked calling bridge exception', [
                'provider' => $provider,
                'error' => $e->getMessage(),
            ]);

            return [
                'ok' => false,
                'error' => 'Unable to reach telephony provider right now. Please retry shortly.',
            ];
        }
    }

    private function upsertSession(
        string $tenantId,
        ?string $storeId,
        string $orderId,
        string $provider,
        ?string $virtualNumber,
        string $callerRole,
        string $customerPhoneE164,
        string $driverPhoneE164,
        int $graceMinutes,
    ): ?string {
        if (! Schema::hasTable('masked_call_sessions')) {
            return null;
        }

        $now = now();
        $expiresAt = $now->copy()->addMinutes(max(30, $graceMinutes + 30));

        $existing = DB::table('masked_call_sessions')
            ->where('tenant_id', $tenantId)
            ->where('order_id', $orderId)
            ->where('status', 'active')
            ->orderByDesc('updated_at')
            ->first();

        if ($existing) {
            DB::table('masked_call_sessions')->where('id', $existing->id)->update([
                'provider' => $provider,
                'virtual_number' => $virtualNumber,
                'caller_role' => $callerRole,
                'customer_phone_e164' => $customerPhoneE164,
                'driver_phone_e164' => $driverPhoneE164,
                'expires_at' => $expiresAt,
                'updated_at' => $now,
            ]);

            return (string) $existing->id;
        }

        $sessionId = (string) Str::uuid7();
        DB::table('masked_call_sessions')->insert([
            'id' => $sessionId,
            'tenant_id' => $tenantId,
            'store_id' => $storeId,
            'order_id' => $orderId,
            'provider' => $provider,
            'virtual_number' => $virtualNumber,
            'caller_role' => $callerRole,
            'customer_phone_e164' => $customerPhoneE164,
            'driver_phone_e164' => $driverPhoneE164,
            'status' => 'active',
            'expires_at' => $expiresAt,
            'ended_at' => null,
            'created_at' => $now,
            'updated_at' => $now,
        ]);

        return $sessionId;
    }

    /**
     * @param  array<string, mixed>  $row
     */
    private function insertCallLog(array $row): ?string
    {
        if (! Schema::hasTable('masked_call_logs')) {
            return null;
        }

        $id = (string) Str::uuid7();
        $now = now();
        DB::table('masked_call_logs')->insert(array_merge($row, [
            'id' => $id,
            'created_at' => $now,
            'updated_at' => $now,
        ]));

        return $id;
    }

    /**
     * @return array<string, mixed>
     */
    private function defaultConfig(): array
    {
        return [
            'enabled' => false,
            'provider' => 'exotel',
            'brand_caller_id' => 'SelfX Delivery Partner',
            'grace_window_minutes' => 15,
            'record_calls' => false,
            'webhook_token' => '',
            'exotel' => [
                'account_sid' => '',
                'api_key' => '',
                'api_token' => '',
                'subdomain' => 'api.in.exotel.com',
                'exophone' => '',
            ],
            'knowlarity' => [
                'sr_api_key' => '',
                'auth_token' => '',
                'sr_number' => '',
            ],
            'twilio' => [
                'account_sid' => '',
                'auth_token' => '',
                'caller_id' => '',
            ],
        ];
    }

    private function resolveSecret(mixed $incoming, string $existing): string
    {
        if ($incoming === null) {
            return $existing;
        }
        $trimmed = trim((string) $incoming);
        if ($trimmed === '' || str_contains($trimmed, '••') || str_contains($trimmed, '****')) {
            return $existing;
        }

        return $trimmed;
    }

    /**
     * Validate an Exotel API host against the strict *.exotel.com allowlist (no schemes, paths,
     * ports, credentials, or non-Exotel domains) to prevent SSRF.
     */
    public function validateExotelSubdomain(string $raw): ?string
    {
        $clean = trim($raw);
        if ($clean === '' || strlen($clean) > 120) {
            return null;
        }
        // Reject explicit plaintext http:// or any URL credentials, ports, query strings, fragments, or whitespace.
        if (preg_match('#^http://#i', $clean) === 1) {
            return null;
        }
        $clean = preg_replace('#^https://#i', '', $clean) ?? $clean;
        $clean = rtrim($clean, '/');
        $clean = strtolower($clean);

        if ($clean === '' || preg_match('/[\s\/\\\\:@?#]/', $clean) === 1) {
            return null;
        }

        if (in_array($clean, self::ALLOWED_EXOTEL_SUBDOMAINS, true)) {
            return $clean;
        }

        if (preg_match('/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+exotel\.com$/', $clean) === 1) {
            return $clean;
        }

        return null;
    }

    private function sanitizeSubdomain(string $raw): string
    {
        return $this->validateExotelSubdomain($raw) ?? 'api.in.exotel.com';
    }

    private function normalizeCallStatus(string $raw): string
    {
        return match (strtolower(trim($raw))) {
            'completed', 'answered', 'connected', 'success' => 'completed',
            'busy' => 'busy',
            'no-answer', 'no_answer', 'unanswered', 'missed' => 'no-answer',
            'failed', 'error' => 'failed',
            'canceled', 'cancelled' => 'canceled',
            'in-progress', 'in_progress', 'bridged' => 'in-progress',
            'ringing', 'queued' => 'ringing',
            default => 'initiated',
        };
    }

    private function tailDigits(string $raw, int $length = 10): string
    {
        $digits = preg_replace('/\D+/', '', $raw) ?? '';
        if ($digits === '') {
            return '';
        }

        return strlen($digits) >= $length ? substr($digits, -$length) : $digits;
    }

    /**
     * Verify per-tenant webhook token or Twilio HMAC signature for an inbound telephony callback.
     * Always fails CLOSED: blank webhook_token NEVER bypasses authentication.
     *
     * @param  array<string, mixed>  $cfg
     * @return array{ok: bool, status: int, code: string, message: string}|null
     */
    private function verifyWebhookAuth(string $prov, Request $request, array $cfg): ?array
    {
        $configuredToken = trim((string) ($cfg['webhook_token'] ?? ''));
        $presentedToken = trim((string) (
            $request->header('X-Telephony-Webhook-Token')
            ?? $request->query('token')
            ?? $request->input('webhook_token')
            ?? ''
        ));

        if ($prov === 'twilio') {
            $twilioAuthToken = trim((string) ($cfg['twilio']['auth_token'] ?? ''));
            if ($twilioAuthToken === '' || ! $this->verifyTwilioSignature($request, $twilioAuthToken)) {
                return [
                    'ok' => false,
                    'status' => 403,
                    'code' => 'auth.invalid_webhook_signature',
                    'message' => 'Invalid or missing Twilio webhook signature.',
                ];
            }

            if ($configuredToken !== '' && $presentedToken !== '' && ! hash_equals($configuredToken, $presentedToken)) {
                return [
                    'ok' => false,
                    'status' => 403,
                    'code' => 'auth.invalid_webhook_token',
                    'message' => 'Invalid telephony webhook verification token.',
                ];
            }

            return null;
        }

        // Exotel, Knowlarity, and all other providers strictly require a non-empty constant-time webhook_token match.
        if ($configuredToken === '' || $presentedToken === '' || ! hash_equals($configuredToken, $presentedToken)) {
            return [
                'ok' => false,
                'status' => 403,
                'code' => 'auth.invalid_webhook_token',
                'message' => 'Invalid telephony webhook verification token.',
            ];
        }

        return null;
    }

    private function verifyTwilioSignature(Request $request, string $authToken): bool
    {
        $sig = trim((string) $request->header('X-Twilio-Signature', ''));
        if ($sig === '') {
            return false;
        }
        $url = $request->fullUrl();
        $params = $request->post();
        if (is_array($params)) {
            ksort($params);
            foreach ($params as $k => $v) {
                $url .= $k.(is_scalar($v) ? (string) $v : '');
            }
        }
        $expected = base64_encode(hash_hmac('sha1', $url, $authToken, true));

        return hash_equals($expected, $sig);
    }
}
