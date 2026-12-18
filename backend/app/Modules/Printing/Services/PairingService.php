<?php

namespace App\Modules\Printing\Services;

use App\Modules\Printing\Models\PairingSession;
use App\Modules\Printing\Models\Printer;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use RuntimeException;

class PairingService
{
    /**
     * Start a new pairing session by generating a 4-digit code valid for 5 minutes.
     */
    public function initiatePairing(string $storeId, string $agentFingerprint): PairingSession
    {
        // Expire older pending sessions for this store/fingerprint
        PairingSession::query()
            ->where('store_id', $storeId)
            ->where('agent_fingerprint', $agentFingerprint)
            ->where('status', 'pending')
            ->update([
                'status' => 'expired',
            ]);

        // Generate cryptographically secure 4-digit code (0000 - 9999)
        $code = str_pad((string) random_int(0, 9999), 4, '0', STR_PAD_LEFT);

        $tenantId = DB::table('stores')->where('id', $storeId)->value('tenant_id');

        return PairingSession::create([
            'id' => (string) Str::uuid7(),
            'tenant_id' => $tenantId ? (string) $tenantId : null,
            'code' => $code,
            'store_id' => $storeId,
            'agent_fingerprint' => $agentFingerprint,
            'device_token' => null,
            'status' => 'pending',
            'expires_at' => now()->addMinutes(5),
            'created_at' => now(),
        ]);
    }

    /**
     * Validate the 4-digit code entered by staff/POS and issue a device_token.
     * Enforces rate limiting of 5 attempts per IP per hour.
     * If the target store/warehouse has 0 active printers, auto-creates a default Hub Printer row
     * and binds `device_token_hash` to it (zero silent 401 orphan tokens!).
     *
     * @return array{success: bool, device_token: string, session_id: string, agent_fingerprint: string, printer_id: string}
     */
    public function submitPairingCode(string $code, string $storeId, ?string $clientIp = null, ?string $printerId = null): array
    {
        $ip = $clientIp ?? 'unknown';
        $throttleKey = 'printer_pairing:'.$ip;

        if (RateLimiter::tooManyAttempts($throttleKey, 5)) {
            $seconds = RateLimiter::availableIn($throttleKey);
            throw new RuntimeException("Too many pairing attempts. Please retry in {$seconds} seconds.");
        }

        // Clean up expired pending sessions
        PairingSession::query()
            ->where('status', 'pending')
            ->where('expires_at', '<', now())
            ->update(['status' => 'expired']);

        $session = PairingSession::query()
            ->where('code', trim($code))
            ->where('store_id', $storeId)
            ->where('status', 'pending')
            ->where('expires_at', '>=', now())
            ->first();

        if (! $session) {
            RateLimiter::hit($throttleKey, 3600); // 1 hour decay
            throw new RuntimeException('Invalid or expired 4-digit pairing code.');
        }

        // Generate device token & store only its SHA-256 hash on printers (SEC-04)
        $deviceToken = (string) Str::uuid();
        $tokenHash = hash('sha256', $deviceToken);

        $session->update([
            'status' => 'completed',
            'device_token' => $tokenHash,
            'completed_at' => now(),
        ]);

        RateLimiter::clear($throttleKey);

        // Link hashed token to the specified printer, or fall back to the store's default active printer
        $targetPrinter = null;
        if ($printerId) {
            $targetPrinter = Printer::withoutGlobalScopes()
                ->where('id', $printerId)
                ->where('store_id', $storeId)
                ->whereNull('deleted_at')
                ->first();
        }
        if (! $targetPrinter) {
            $targetPrinter = Printer::withoutGlobalScopes()
                ->where('store_id', $storeId)
                ->whereNull('deleted_at')
                ->where('is_active', true)
                ->orderByDesc('is_default')
                ->orderBy('created_at')
                ->first();
        }

        $hasHashCol = Schema::hasColumn('printers', 'device_token_hash');

        if (! $targetPrinter) {
            // Auto-create default Store Hub Printer so the paired device token ALWAYS authenticates cleanly!
            $tenantId = (string) (DB::table('stores')->where('id', $storeId)->value('tenant_id') ?: ($session->tenant_id ?? ''));
            $hubParams = [
                'is_hub' => true,
                'active' => true,
                'is_default' => true,
                'pos_receipt' => true,
                'agent_fingerprint' => $session->agent_fingerprint,
            ];

            $attrs = [
                'id' => (string) Str::uuid7(),
                'tenant_id' => $tenantId,
                'store_id' => $storeId,
                'name' => 'Store Hub Printer',
                'transport' => 'spooler',
                'driver' => 'escpos',
                'connection_params' => $hubParams,
                'device_token' => $hasHashCol ? null : $tokenHash,
                'status' => 'online',
                'is_active' => true,
                'is_default' => true,
                'is_pos_receipt' => true,
                'last_heartbeat_at' => now(),
            ];
            if ($hasHashCol) {
                $attrs['device_token_hash'] = $tokenHash;
            }
            $targetPrinter = Printer::withoutGlobalScopes()->create($attrs);
        } else {
            $existingParams = is_array($targetPrinter->connection_params) ? $targetPrinter->connection_params : [];
            $existingParams['is_hub'] = true;
            if (! empty($session->agent_fingerprint)) {
                $existingParams['agent_fingerprint'] = $session->agent_fingerprint;
            }

            $printerUpdate = [
                'status' => 'online',
                'last_heartbeat_at' => now(),
                'connection_params' => json_encode($existingParams),
                'updated_at' => now(),
            ];
            if ($hasHashCol) {
                $printerUpdate['device_token_hash'] = $tokenHash;
                $printerUpdate['device_token'] = null;
            } else {
                $printerUpdate['device_token'] = $tokenHash;
            }
            DB::table('printers')
                ->where('id', $targetPrinter->id)
                ->where('store_id', $storeId)
                ->update($printerUpdate);
        }

        DB::table('stores')->where('id', $storeId)->update(['updated_at' => now()]);

        return [
            'success' => true,
            'device_token' => $deviceToken,
            'session_id' => $session->id,
            'agent_fingerprint' => $session->agent_fingerprint,
            'printer_id' => (string) $targetPrinter->id,
        ];
    }

    /**
     * Validate a device_token for agent transport (compares SHA-256 hash with legacy fallback).
     */
    public function validateDeviceToken(string $deviceToken, string $storeId): bool
    {
        $hash = hash('sha256', $deviceToken);
        $hasHashCol = Schema::hasColumn('printers', 'device_token_hash');

        $printerExists = Printer::query()
            ->where('store_id', $storeId)
            ->where(function ($q) use ($hash, $deviceToken, $hasHashCol): void {
                if ($hasHashCol) {
                    $q->where('device_token_hash', $hash)
                        ->orWhere('device_token', $deviceToken);
                } else {
                    $q->where('device_token', $hash)->orWhere('device_token', $deviceToken);
                }
            })
            ->exists();

        if ($printerExists) {
            return true;
        }

        return PairingSession::query()
            ->where('store_id', $storeId)
            ->whereIn('device_token', [$hash, $deviceToken])
            ->where('status', 'completed')
            ->exists();
    }
}
