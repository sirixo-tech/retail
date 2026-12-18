<?php

namespace App\Modules\Integrations\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class TenantIntegrationStore
{
    /**
     * Load a single provider record for a tenant, falling back to store JSON if not yet in tenant_integrations.
     *
     * @return array<string, mixed>
     */
    public static function get(string $tenantId, string $provider, ?string $fallbackStoreId = null): array
    {
        if (Schema::hasTable('tenant_integrations')) {
            $row = DB::table('tenant_integrations')
                ->where('tenant_id', $tenantId)
                ->where('provider', $provider)
                ->first();

            if ($row) {
                return [
                    'provider' => $row->provider,
                    'enabled' => (bool) $row->enabled,
                    'status' => (string) ($row->status ?? 'disconnected'),
                    'fields' => self::decodeJson($row->fields_json),
                    'secret' => (string) ($row->secrets_encrypted ?? ''),
                    'tuning' => self::decodeJson($row->tuning_json),
                    'events' => self::decodeJson($row->events_json),
                    'templates' => self::decodeJson($row->templates_json),
                    'remote' => self::decodeJson($row->remote_json),
                    'last_tested_at' => $row->last_tested_at,
                    'last_synced_at' => $row->last_synced_at,
                    'last_error' => $row->last_error,
                ];
            }
        }

        // Fallback to stores.settings['integrations']
        if ($fallbackStoreId !== null && Schema::hasTable('stores')) {
            $raw = DB::table('stores')->where('id', $fallbackStoreId)->value('settings');
            $settings = is_string($raw) ? json_decode($raw, true) : $raw;
            if (is_array($settings) && is_array($settings['integrations'][$provider] ?? null)) {
                return $settings['integrations'][$provider];
            }
        } elseif (Schema::hasTable('stores')) {
            $raw = DB::table('stores')->where('tenant_id', $tenantId)->orderBy('created_at')->value('settings');
            $settings = is_string($raw) ? json_decode($raw, true) : $raw;
            if (is_array($settings) && is_array($settings['integrations'][$provider] ?? null)) {
                return $settings['integrations'][$provider];
            }
        }

        return [];
    }

    /**
     * Load all integration records for a tenant keyed by provider.
     *
     * @return array<string, array<string, mixed>>
     */
    public static function allForTenant(string $tenantId): array
    {
        if (! Schema::hasTable('tenant_integrations')) {
            return [];
        }

        $rows = DB::table('tenant_integrations')
            ->where('tenant_id', $tenantId)
            ->get();

        $out = [];
        foreach ($rows as $row) {
            $out[$row->provider] = [
                'provider' => $row->provider,
                'enabled' => (bool) $row->enabled,
                'status' => (string) ($row->status ?? 'disconnected'),
                'fields' => self::decodeJson($row->fields_json),
                'secret' => (string) ($row->secrets_encrypted ?? ''),
                'tuning' => self::decodeJson($row->tuning_json),
                'events' => self::decodeJson($row->events_json),
                'templates' => self::decodeJson($row->templates_json),
                'remote' => self::decodeJson($row->remote_json),
                'last_tested_at' => $row->last_tested_at,
                'last_synced_at' => $row->last_synced_at,
                'last_error' => $row->last_error,
            ];
        }

        return $out;
    }

    /**
     * Persist a provider record into tenant_integrations.
     *
     * @param  array<string, mixed>  $record
     */
    public static function put(string $tenantId, string $provider, array $record, ?string $storeId = null): void
    {
        if (! Schema::hasTable('tenant_integrations')) {
            return;
        }

        $now = now();
        $existing = DB::table('tenant_integrations')
            ->where('tenant_id', $tenantId)
            ->where('provider', $provider)
            ->first();

        $payload = [
            'store_id' => $storeId ?? ($existing->store_id ?? null),
            'enabled' => array_key_exists('enabled', $record) ? (bool) $record['enabled'] : true,
            'status' => (string) ($record['status'] ?? ($existing->status ?? 'disconnected')),
            'fields_json' => json_encode(is_array($record['fields'] ?? null) ? $record['fields'] : []),
            'secrets_encrypted' => is_string($record['secret'] ?? null) && $record['secret'] !== '' ? $record['secret'] : null,
            'tuning_json' => isset($record['tuning']) && is_array($record['tuning']) ? json_encode($record['tuning']) : null,
            'events_json' => isset($record['events']) && is_array($record['events']) ? json_encode($record['events']) : null,
            'templates_json' => isset($record['templates']) && is_array($record['templates']) ? json_encode($record['templates']) : null,
            'remote_json' => isset($record['remote']) && is_array($record['remote']) ? json_encode($record['remote']) : null,
            'last_tested_at' => $record['last_tested_at'] ?? ($existing->last_tested_at ?? null),
            'last_synced_at' => $record['last_synced_at'] ?? ($existing->last_synced_at ?? null),
            'last_error' => $record['last_error'] ?? null,
            'updated_at' => $now,
        ];

        if ($existing) {
            DB::table('tenant_integrations')->where('id', $existing->id)->update($payload);
        } else {
            DB::table('tenant_integrations')->insert(array_merge($payload, [
                'id' => (string) Str::uuid(),
                'tenant_id' => $tenantId,
                'provider' => $provider,
                'created_at' => $now,
            ]));
        }
    }

    /**
     * Decrypt the secrets blob of a record.
     *
     * @param  array<string, mixed>  $record
     * @return array<string, string>
     */
    public static function decryptSecrets(array $record): array
    {
        $raw = (string) ($record['secret'] ?? '');
        if ($raw === '') {
            return [];
        }

        try {
            $decoded = json_decode(decrypt($raw), true);

            return is_array($decoded) ? $decoded : [];
        } catch (\Throwable) {
            return [];
        }
    }

    /**
     * Live readiness summary for the 3 tenant communication channels (whatsapp, email, sms).
     *
     * @return array<string, array{configured: bool, connected: bool, status: string, missing_reason: ?string, sender: ?string}>
     */
    public static function channelStatus(string $tenantId, ?string $fallbackStoreId = null): array
    {
        $out = [];

        // WhatsApp Business
        $wa = self::get($tenantId, 'whatsapp', $fallbackStoreId);
        $waFields = is_array($wa['fields'] ?? null) ? $wa['fields'] : [];
        $waSecrets = self::decryptSecrets($wa);
        $waConfigured = trim((string) ($waFields['phone_number_id'] ?? '')) !== ''
            && trim((string) ($waSecrets['access_token'] ?? '')) !== '';
        $out['whatsapp'] = [
            'configured' => $waConfigured,
            'connected' => $waConfigured && (($wa['status'] ?? '') === 'connected' || ($wa['status'] ?? '') === 'configured'),
            'status' => $waConfigured ? (string) ($wa['status'] ?? 'configured') : 'disconnected',
            'missing_reason' => $waConfigured ? null : 'Configure WhatsApp Business (Phone Number ID & Access Token) in Integrations.',
            'sender' => trim((string) ($waFields['sender_number'] ?? $waFields['phone_number_id'] ?? '')) ?: null,
        ];

        // Email (SMTP / Transactional)
        $email = self::get($tenantId, 'email', $fallbackStoreId);
        $emailFields = is_array($email['fields'] ?? null) ? $email['fields'] : [];
        $emailConfigured = trim((string) ($emailFields['host'] ?? '')) !== ''
            && trim((string) ($emailFields['from_email'] ?? '')) !== '';
        $out['email'] = [
            'configured' => $emailConfigured,
            'connected' => $emailConfigured && (($email['status'] ?? '') === 'connected' || ($email['status'] ?? '') === 'configured'),
            'status' => $emailConfigured ? (string) ($email['status'] ?? 'configured') : 'disconnected',
            'missing_reason' => $emailConfigured ? null : 'Configure Email (SMTP host & From address) in Integrations.',
            'sender' => trim((string) ($emailFields['from_email'] ?? '')) ?: null,
        ];

        // SMS Gateway (TRAI DLT)
        $sms = self::get($tenantId, 'sms', $fallbackStoreId);
        $smsFields = is_array($sms['fields'] ?? null) ? $sms['fields'] : [];
        $smsSecrets = self::decryptSecrets($sms);
        $smsProvider = trim((string) ($smsFields['provider'] ?? ''));
        $smsConfigured = $smsProvider !== ''
            && (trim((string) ($smsSecrets['api_key'] ?? '')) !== '' || $smsProvider === 'log');
        $out['sms'] = [
            'configured' => $smsConfigured,
            'connected' => $smsConfigured && (($sms['status'] ?? '') === 'connected' || ($sms['status'] ?? '') === 'configured'),
            'status' => $smsConfigured ? (string) ($sms['status'] ?? 'configured') : 'disconnected',
            'missing_reason' => $smsConfigured ? null : 'Configure SMS Gateway (Provider & API Key) in Integrations.',
            'sender' => trim((string) ($smsFields['sender_header'] ?? '')) ?: null,
        ];

        return $out;
    }

    /**
     * @return array<string, mixed>
     */
    private static function decodeJson(mixed $raw): array
    {
        if (is_array($raw)) {
            return $raw;
        }
        if (is_string($raw) && $raw !== '') {
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : [];
        }

        return [];
    }
}
