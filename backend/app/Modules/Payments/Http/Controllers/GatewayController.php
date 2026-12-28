<?php

namespace App\Modules\Payments\Http\Controllers;

use App\Modules\Tenancy\Models\Store;
use App\Support\ActivityLogger;
use App\Support\ApiResponse;
use App\Support\SettingsDiffHelper;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class GatewayController
{
    /** @var list<string> */
    public const OFFLINE = ['cod'];

    /** @var list<string> */
    public const PREPAID = ['razorpay', 'phonepe', 'paytm', 'stripe'];

    /** @var list<string> */
    private const SECRET_CONFIG_KEYS = [
        'key_secret',
        'keySecret',
        'salt_key',
        'saltKey',
        'webhook_secret',
        'webhookSecret',
        'merchant_key',
        'merchantKey',
        'secret_key',
        'secretKey',
        'client_secret',
        'clientSecret',
        'api_secret',
        'apiSecret',
        'auth_token',
        'access_token',
        'private_key',
    ];

    public function index(Request $request): JsonResponse
    {
        $storeId = $this->defaultStoreId($request);
        if (! $storeId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }

        foreach (self::PREPAID as $provider) {
            $this->reconcileGateway($storeId, $provider);
        }

        return ApiResponse::ok($this->rows($storeId));
    }

    public function update(Request $request, string $provider): JsonResponse
    {
        if (! in_array($provider, [...self::OFFLINE, ...self::PREPAID], true)) {
            return ApiResponse::error('validation.failed', 'Unknown gateway.', 422);
        }
        $data = $request->validate([
            'status' => ['required', 'in:active,disabled'],
            'mode' => ['nullable', 'in:test,live'],
            'config' => ['nullable', 'array'],
        ]);
        $storeId = $this->defaultStoreId($request);
        if (! $storeId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $existing = $this->providerRow($storeId, $provider);
        $beforeStore = Store::query()->find($storeId);
        $beforeGwCfg = is_array($beforeStore?->settings['gateway_configs'][$provider] ?? null)
            ? $this->stripSecretConfigKeys($beforeStore->settings['gateway_configs'][$provider])
            : [];
        $beforeSnapshot = [
            'provider' => $provider,
            'status' => $existing?->status ?? 'disabled',
            'mode' => $existing?->mode ?? 'live',
            'config' => $beforeGwCfg,
        ];
        $mode = $data['mode'] ?? ($existing?->mode ?? (app()->environment('testing') ? 'test' : 'live'));
        if (in_array($provider, self::PREPAID, true) && $data['status'] === 'active' && ! $this->hasCredentials($storeId, $provider)) {
            return ApiResponse::error('validation.failed', 'Save the merchant id and secret before turning this gateway on.', 422);
        }

        if ($existing) {
            DB::table('payment_gateways')->where('id', $existing->id)->update([
                'status' => $data['status'],
                'mode' => $mode,
                'updated_at' => now(),
            ]);
            $this->dropDuplicateGatewayRows($storeId, $provider, (string) $existing->id);
        } else {
            DB::table('payment_gateways')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $request->session()->get('tenant_id'),
                'store_id' => $storeId,
                'provider' => $provider,
                'mode' => $mode,
                'status' => $data['status'],
                'is_default' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }

        if (isset($data['config']) && is_array($data['config'])) {
            if (in_array($provider, self::PREPAID, true)) {
                $targetRow = $this->providerRow($storeId, $provider);
                if ($targetRow && $targetRow->credentials_ciphertext) {
                    $decodedCreds = $this->decryptCredentials($targetRow);
                    $existingCfg = is_array($decodedCreds['config'] ?? null) ? $decodedCreds['config'] : [];
                    $mergedSecretCfg = $this->mergeConfigPreservingSecrets($existingCfg, $data['config']);
                    $decodedCreds['config'] = $mergedSecretCfg;
                    DB::table('payment_gateways')->where('id', $targetRow->id)->update([
                        'credentials_ciphertext' => Crypt::encryptString(json_encode($decodedCreds)),
                        'updated_at' => now(),
                    ]);
                }
            }

            $storeModel = Store::query()->find($storeId);
            if ($storeModel) {
                $settings = $storeModel->settings ?? [];
                $gwConfigs = is_array($settings['gateway_configs'] ?? null) ? $settings['gateway_configs'] : [];
                $sanitizedIncoming = $this->stripSecretConfigKeys($data['config']);
                $gwConfigs[$provider] = $this->stripSecretConfigKeys(array_merge($gwConfigs[$provider] ?? [], $sanitizedIncoming));
                $settings['gateway_configs'] = $gwConfigs;
                if ($provider === 'upi_qr') {
                    $vpa = trim((string) ($data['config']['upi_vpa'] ?? ''));
                    $payee = trim((string) ($data['config']['payee_name'] ?? ''));
                    if (! isset($settings['online_store']['payments']['upiQr'])) {
                        $settings['online_store']['payments']['upiQr'] = [
                            'enabled' => $data['status'] === 'active',
                            'displayName' => 'Instant UPI QR Payment',
                            'vpa' => $vpa,
                            'merchantName' => $payee,
                        ];
                    } else {
                        $settings['online_store']['payments']['upiQr']['vpa'] = $vpa;
                        if ($payee !== '') {
                            $settings['online_store']['payments']['upiQr']['merchantName'] = $payee;
                        }
                        $settings['online_store']['payments']['upiQr']['enabled'] = ($data['status'] === 'active');
                    }
                } elseif ($provider === 'cod') {
                    if (isset($settings['online_store']['payments']['cod'])) {
                        $settings['online_store']['payments']['cod']['enabled'] = ($data['status'] === 'active');
                    }
                }
                $storeModel->settings = $settings;
                $storeModel->save();
            }
        }

        $afterStore = Store::query()->find($storeId);
        $afterGwCfg = is_array($afterStore?->settings['gateway_configs'][$provider] ?? null)
            ? $this->stripSecretConfigKeys($afterStore->settings['gateway_configs'][$provider])
            : $beforeGwCfg;
        $afterSnapshot = [
            'provider' => $provider,
            'status' => $data['status'],
            'mode' => $mode,
            'config' => $afterGwCfg,
        ];
        $diff = SettingsDiffHelper::diff($beforeSnapshot, $afterSnapshot);

        ActivityLogger::record(
            tenantId: (string) $request->session()->get('tenant_id'),
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'gateway.updated',
            entityType: 'payment_gateway',
            entityId: (string) ($existing?->id ?? $storeId),
            entityLabel: strtoupper($provider),
            before: $diff['before'],
            after: $diff['after'],
            metadata: ['provider' => $provider, 'status' => $data['status'] ?? null, 'mode' => $mode],
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok($this->rows($storeId));
    }

    public function credentials(Request $request, string $provider): JsonResponse
    {
        if ($request->session()->get('impersonator_id')) {
            return ApiResponse::error('impersonation.denied', 'Payment keys are blocked while viewing a store.', 403);
        }
        if (! in_array($provider, self::PREPAID, true)) {
            return ApiResponse::error('validation.failed', 'That gateway does not take keys.', 422);
        }
        $data = $request->validate([
            'key_id' => ['required', 'string', 'max:120'],
            'key_secret' => ['nullable', 'string', 'max:200'],
            'mode' => ['nullable', 'in:test,live'],
            'config' => ['nullable', 'array'],
        ]);
        $storeId = $this->defaultStoreId($request);
        if (! $storeId) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $existing = $this->providerRow($storeId, $provider);
        $previous = $this->decryptCredentials($existing);
        $secret = trim((string) ($data['key_secret'] ?? ''));
        if ($secret === '') {
            $secret = (string) ($previous['key_secret'] ?? '');
        }
        if (strlen($secret) < 8) {
            return ApiResponse::error('validation.failed', 'Enter the secret key. It must be at least 8 characters.', 422);
        }
        if (app()->environment('testing') && ($data['mode'] ?? null) === 'live') {
            return ApiResponse::error('validation.failed', 'Live keys are not accepted yet. Save test keys.', 422);
        }
        $mode = $data['mode'] ?? ($existing?->mode ?? (app()->environment('testing') ? 'test' : 'live'));
        $previousConfig = is_array($previous['config'] ?? null) ? $previous['config'] : [];
        $mergedEncryptedConfig = $this->mergeConfigPreservingSecrets(
            $previousConfig,
            is_array($data['config'] ?? null) ? $data['config'] : [],
        );
        $ciphertext = Crypt::encryptString(json_encode([
            'key_id' => $data['key_id'],
            'key_secret' => $secret,
            'config' => $mergedEncryptedConfig,
        ]));
        if ($existing) {
            $this->dropDuplicateGatewayRows($storeId, $provider, (string) $existing->id);
            DB::table('payment_gateways')->where('id', $existing->id)->update([
                'credentials_ciphertext' => $ciphertext,
                'mode' => $mode,
                'updated_at' => now(),
            ]);
        } else {
            DB::table('payment_gateways')->insert([
                'id' => (string) Str::uuid7(),
                'tenant_id' => $request->session()->get('tenant_id'),
                'store_id' => $storeId,
                'provider' => $provider,
                'mode' => $mode,
                'credentials_ciphertext' => $ciphertext,
                'status' => 'disabled',
                'is_default' => false,
                'created_at' => now(),
                'updated_at' => now(),
            ]);
        }
        $storeModel = Store::query()->find($storeId);
        if ($storeModel) {
            $settings = $storeModel->settings ?? [];
            $gwConfigs = is_array($settings['gateway_configs'] ?? null) ? $settings['gateway_configs'] : [];
            $publicConfig = $this->stripSecretConfigKeys(is_array($data['config'] ?? null) ? $data['config'] : []);
            $gwConfigs[$provider] = $this->stripSecretConfigKeys(array_merge($gwConfigs[$provider] ?? [], $publicConfig, [
                'key_id' => $data['key_id'],
                'key_id_hint' => substr($data['key_id'], 0, 8).'••••',
                'mode' => $mode,
            ]));
            $settings['gateway_configs'] = $gwConfigs;
            $storeModel->settings = $settings;
            $storeModel->save();
        }
        $beforeCredSnapshot = [
            'provider' => $provider,
            'mode' => $existing?->mode ?? null,
            'key_id' => $previous['key_id'] ?? null,
            'key_secret' => $previous['key_secret'] ?? null,
            'config' => $previousConfig,
        ];
        $afterCredSnapshot = [
            'provider' => $provider,
            'mode' => $mode,
            'key_id' => $data['key_id'],
            'key_secret' => $secret,
            'config' => $mergedEncryptedConfig,
        ];
        $credDiff = SettingsDiffHelper::diff($beforeCredSnapshot, $afterCredSnapshot);

        ActivityLogger::record(
            tenantId: (string) $request->session()->get('tenant_id'),
            actorId: $request->user()?->id ? (string) $request->user()->id : null,
            module: 'settings',
            action: 'gateway.credentials_saved',
            entityType: 'payment_gateway',
            entityId: (string) ($existing?->id ?? $storeId),
            entityLabel: strtoupper($provider),
            before: $credDiff['before'],
            after: $credDiff['after'],
            severity: 'warning',
            metadata: ['provider' => $provider, 'mode' => $mode],
            request: $request,
            storeId: $storeId,
        );

        return ApiResponse::ok($this->rows($storeId));
    }

    public function publicIndex(string $slug): JsonResponse
    {
        $store = Store::resolvePublic($slug);
        if (! $store) {
            return ApiResponse::error('resource.not_found', 'Store not found.', 404);
        }
        $allowed = array_merge(self::OFFLINE, self::PREPAID);
        $providers = DB::table('payment_gateways')
            ->where('store_id', $store->id)
            ->whereIn('provider', $allowed)
            ->where('status', 'active')
            ->where(function ($q): void {
                $q->whereIn('provider', self::OFFLINE)
                    ->orWhereNotNull('credentials_ciphertext');
            })
            ->pluck('provider')
            ->unique()
            ->values();

        return ApiResponse::ok($providers);
    }

    /**
     * @return list<array{provider: string, status: string, mode: string, has_credentials: bool, config?: array<string, mixed>}>
     */
    private function rows(string $storeId): array
    {
        $saved = DB::table('payment_gateways')->where('store_id', $storeId)->get();
        $storeModel = Store::query()->find($storeId);
        $gwConfigs = is_array($storeModel?->settings['gateway_configs'] ?? null) ? $storeModel->settings['gateway_configs'] : [];
        $rows = [];
        foreach ([...self::OFFLINE, ...self::PREPAID] as $provider) {
            $matches = $saved->filter(fn ($item) => $item->provider === $provider);
            $row = $matches->sortByDesc(function ($item) {
                $cred = $item->credentials_ciphertext ? '1' : '0';
                $active = $item->status === 'active' ? '1' : '0';

                return $active.$cred.(string) $item->updated_at;
            })->first();
            $decoded = $this->decryptCredentials($row);
            $config = $this->stripSecretConfigKeys(is_array($gwConfigs[$provider] ?? null) ? $gwConfigs[$provider] : []);
            if (! empty($decoded['key_id'])) {
                $config['key_id'] = $decoded['key_id'];
            }
            $rows[] = [
                'provider' => $provider,
                'status' => $row !== null ? $row->status : 'disabled',
                'mode' => $row !== null ? $row->mode : 'live',
                'has_credentials' => $row !== null && $row->credentials_ciphertext !== null,
                'key_id' => $decoded['key_id'] ?? ($config['key_id'] ?? null),
                'config' => $config,
            ];
        }

        return $rows;
    }

    private function defaultStoreId(Request $request): ?string
    {
        $tenantId = $request->session()->get('tenant_id');
        $sessionStore = $request->query('store_id')
            ?: ($request->session()->get('active_store_id') ?: $request->session()->get('store_id'));
        if (is_string($sessionStore) && $sessionStore !== '') {
            $owns = DB::table('stores')->where('id', $sessionStore)->where('tenant_id', $tenantId)->exists();
            if ($owns) {
                return $sessionStore;
            }
        }

        return DB::table('stores')->where('tenant_id', $tenantId)->where('is_default', true)->orderBy('created_at')->value('id')
            ?? DB::table('stores')->where('tenant_id', $tenantId)->orderBy('created_at')->value('id');
    }

    private function providerRow(string $storeId, string $provider): ?object
    {
        return DB::table('payment_gateways')
            ->where('store_id', $storeId)
            ->where('provider', $provider)
            ->orderByRaw('CASE WHEN credentials_ciphertext IS NULL THEN 1 ELSE 0 END')
            ->orderByDesc('updated_at')
            ->first();
    }

    private function hasCredentials(string $storeId, string $provider): bool
    {
        return DB::table('payment_gateways')
            ->where('store_id', $storeId)
            ->where('provider', $provider)
            ->whereNotNull('credentials_ciphertext')
            ->exists();
    }

    private function reconcileGateway(string $storeId, string $provider): void
    {
        $rows = DB::table('payment_gateways')->where('store_id', $storeId)->where('provider', $provider)->get();
        if ($rows->count() < 2) {
            return;
        }
        $keep = $rows->sortBy(fn ($row) => $row->credentials_ciphertext ? 0 : 1)->first();
        if (! $keep) {
            return;
        }
        $wasActive = $rows->contains(fn ($row) => $row->status === 'active');
        if ($wasActive && $keep->credentials_ciphertext && $keep->status !== 'active') {
            DB::table('payment_gateways')->where('id', $keep->id)->update([
                'status' => 'active',
                'updated_at' => now(),
            ]);
        }
        $this->dropDuplicateGatewayRows($storeId, $provider, (string) $keep->id);
    }

    private function dropDuplicateGatewayRows(string $storeId, string $provider, string $keepId): void
    {
        DB::table('payment_gateways')
            ->where('store_id', $storeId)
            ->where('provider', $provider)
            ->where('id', '!=', $keepId)
            ->delete();
    }

    /**
     * @return array{key_id?: string, key_secret?: string, config?: array<string, mixed>}
     */
    private function decryptCredentials(?object $row): array
    {
        if (! $row || ! $row->credentials_ciphertext) {
            return [];
        }
        try {
            $decoded = json_decode(Crypt::decryptString($row->credentials_ciphertext), true);
        } catch (\Throwable) {
            return [];
        }

        return is_array($decoded) ? $decoded : [];
    }

    /**
     * @param  array<string, mixed>  $config
     * @return array<string, mixed>
     */
    private function stripSecretConfigKeys(array $config): array
    {
        $secretLower = array_map('strtolower', self::SECRET_CONFIG_KEYS);
        $clean = [];
        foreach ($config as $key => $value) {
            $keyStr = (string) $key;
            $lower = strtolower($keyStr);
            if (
                in_array($lower, $secretLower, true)
                || preg_match('/(secret|salt_?key|merchant_?key|private_?key|auth_?token|access_?token)/i', $keyStr) === 1
            ) {
                continue;
            }
            $clean[$key] = is_array($value) ? $this->stripSecretConfigKeys($value) : $value;
        }

        return $clean;
    }

    /**
     * @param  array<string, mixed>  $existing
     * @param  array<string, mixed>  $incoming
     * @return array<string, mixed>
     */
    private function mergeConfigPreservingSecrets(array $existing, array $incoming): array
    {
        $merged = $existing;
        foreach ($incoming as $key => $value) {
            if (is_string($value) && (trim($value) === '' || str_contains($value, '••••') || str_contains($value, '****'))) {
                if (array_key_exists($key, $existing)) {
                    continue;
                }
            }
            $merged[$key] = $value;
        }

        return $merged;
    }
}
