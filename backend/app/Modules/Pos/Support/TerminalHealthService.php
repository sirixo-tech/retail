<?php

declare(strict_types=1);

namespace App\Modules\Pos\Support;

use App\Support\Tenancy\TenantContext;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class TerminalHealthService
{
    /**
     * Record a terminal lifecycle or telemetry event in `terminal_connection_events`.
     *
     * @param  array<string, mixed>  $data
     */
    public static function recordEvent(array $data): ?string
    {
        if (! Schema::hasTable('terminal_connection_events')) {
            return null;
        }

        $tenantId = trim((string) ($data['tenant_id'] ?? ''));
        $terminalId = trim((string) ($data['terminal_id'] ?? ''));
        if ($tenantId === '' || $terminalId === '') {
            return null;
        }

        $id = (string) Str::uuid7();
        $row = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'store_id' => ! empty($data['store_id']) ? (string) $data['store_id'] : null,
            'terminal_type' => self::cleanString($data['terminal_type'] ?? 'pos', 24) ?: 'pos',
            'terminal_id' => $terminalId,
            'event' => self::cleanString($data['event'] ?? 'paired', 32) ?: 'paired',
            'initiated_by' => self::cleanString($data['initiated_by'] ?? 'system', 24) ?: 'system',
            'actor_name' => self::cleanString($data['actor_name'] ?? null, 120),
            'device_name' => self::cleanString($data['device_name'] ?? null, 120),
            'platform' => self::cleanString($data['platform'] ?? null, 32),
            'app_version' => self::cleanString($data['app_version'] ?? null, 40),
            'ip_address' => self::cleanString($data['ip_address'] ?? null, 64),
            'reason' => self::cleanString($data['reason'] ?? null, 255),
            'metadata' => isset($data['metadata'])
                ? (is_string($data['metadata']) ? $data['metadata'] : json_encode($data['metadata']))
                : null,
            'created_at' => $data['created_at'] ?? now(),
        ];

        app(TenantContext::class)->actingAsTenant($tenantId, static function () use ($row): void {
            DB::table('terminal_connection_events')->insert($row);
        });

        return $id;
    }

    /**
     * Compute real-time health status:
     *  - 'unpaired' if not paired
     *  - 'online' if last_seen_at within 3 min (or newly paired within 3 min with null last_seen_at)
     *  - 'idle' if 3–15 min
     *  - 'offline' otherwise
     */
    public static function computeHealthStatus(bool $isPaired, ?string $pairedAt, ?string $lastSeenAt): string
    {
        if (! $isPaired) {
            return 'unpaired';
        }

        if ($lastSeenAt !== null && trim($lastSeenAt) !== '') {
            try {
                $elapsedSec = Carbon::parse($lastSeenAt)->diffInSeconds(now(), false);
                if ($elapsedSec <= 180) {
                    return 'online';
                }
                if ($elapsedSec <= 900) {
                    return 'idle';
                }

                return 'offline';
            } catch (\Throwable) {
                return 'offline';
            }
        }

        if ($pairedAt !== null && trim($pairedAt) !== '') {
            try {
                $elapsedSec = Carbon::parse($pairedAt)->diffInSeconds(now(), false);
                if ($elapsedSec <= 180) {
                    return 'online';
                }
            } catch (\Throwable) {
                // Fall through to offline
            }
        }

        return 'offline';
    }

    public static function shouldLogHeartbeatOnline(?string $previousLastSeenAt): bool
    {
        if ($previousLastSeenAt === null || trim($previousLastSeenAt) === '') {
            return true;
        }

        try {
            return Carbon::parse($previousLastSeenAt)->diffInSeconds(now(), false) > 900;
        } catch (\Throwable) {
            return false;
        }
    }

    /**
     * Return chronological (newest-first) connection history for a terminal.
     *
     * @return list<array<string, mixed>>
     */
    public static function historyFor(string $tenantId, string $terminalId, int $limit = 50): array
    {
        if (! Schema::hasTable('terminal_connection_events')) {
            return [];
        }

        $safeLimit = max(1, min(200, $limit));

        return app(TenantContext::class)->actingAsTenant($tenantId, static function () use ($tenantId, $terminalId, $safeLimit): array {
            $rows = DB::table('terminal_connection_events')
                ->where('tenant_id', $tenantId)
                ->where('terminal_id', $terminalId)
                ->orderByDesc('created_at')
                ->orderByDesc('id')
                ->limit($safeLimit)
                ->get();

            return $rows->map(static function (object $e): array {
                $meta = null;
                if (is_string($e->metadata) && $e->metadata !== '') {
                    $decoded = json_decode($e->metadata, true);
                    $meta = is_array($decoded) ? $decoded : null;
                } elseif (is_array($e->metadata)) {
                    $meta = $e->metadata;
                }

                return [
                    'id' => (string) $e->id,
                    'tenant_id' => (string) $e->tenant_id,
                    'store_id' => $e->store_id ? (string) $e->store_id : null,
                    'terminal_type' => (string) $e->terminal_type,
                    'terminal_id' => (string) $e->terminal_id,
                    'event' => (string) $e->event,
                    'initiated_by' => (string) $e->initiated_by,
                    'actor_name' => $e->actor_name,
                    'device_name' => $e->device_name,
                    'platform' => $e->platform,
                    'app_version' => $e->app_version,
                    'ip_address' => $e->ip_address,
                    'reason' => $e->reason,
                    'metadata' => $meta,
                    'summary' => self::summarizeEvent($e),
                    'created_at' => (string) $e->created_at,
                ];
            })->values()->all();
        });
    }

    /**
     * Batch-load the latest event summary string for a list of terminal IDs.
     *
     * @param  list<string>  $terminalIds
     * @return array<string, string>
     */
    public static function lastEventSummariesFor(string $tenantId, array $terminalIds): array
    {
        if ($terminalIds === [] || ! Schema::hasTable('terminal_connection_events')) {
            return [];
        }

        return app(TenantContext::class)->actingAsTenant($tenantId, static function () use ($tenantId, $terminalIds): array {
            $rows = DB::table('terminal_connection_events')
                ->where('tenant_id', $tenantId)
                ->whereIn('terminal_id', $terminalIds)
                ->orderByDesc('created_at')
                ->orderByDesc('id')
                ->get();

            $map = [];
            foreach ($rows as $row) {
                $tid = (string) $row->terminal_id;
                if (! isset($map[$tid])) {
                    $map[$tid] = self::summarizeEvent($row);
                }
            }

            return $map;
        });
    }

    public static function summarizeEvent(object $e): string
    {
        $source = match ((string) ($e->initiated_by ?? 'system')) {
            'web' => 'Web Console',
            'app' => 'Device App',
            default => 'System',
        };
        $actor = ! empty($e->actor_name) ? ' by '.$e->actor_name : '';
        $device = ! empty($e->device_name) ? ' ('.$e->device_name.')' : '';

        return match ((string) ($e->event ?? '')) {
            'paired' => "Paired via {$source}{$actor}{$device}",
            'repaired' => "Re-paired via {$source}{$actor}{$device}",
            'unpaired' => "Disconnected from {$source}{$actor}{$device}",
            'pin_updated' => "4-digit PIN updated{$actor}",
            'pin_cleared' => "PIN cleared{$actor}",
            'heartbeat_online' => "Device online{$device}",
            default => ucfirst(str_replace('_', ' ', (string) ($e->event ?? 'activity'))),
        };
    }

    public static function fallbackEventSummary(object $row, bool $isPaired): ?string
    {
        if (! $isPaired && ! empty($row->disconnected_at)) {
            $by = ($row->disconnected_by ?? '') === 'app' ? 'Device App' : 'Web Console';
            $who = ! empty($row->disconnected_by_name) ? ' by '.$row->disconnected_by_name : '';

            return "Disconnected from {$by}{$who}";
        }
        if ($isPaired && ! empty($row->paired_at)) {
            $dev = ! empty($row->device_name) ? ' ('.$row->device_name.')' : '';

            return "Paired{$dev}";
        }

        return null;
    }

    private static function cleanString(mixed $value, int $max): ?string
    {
        if ($value === null) {
            return null;
        }
        $trimmed = trim((string) $value);
        if ($trimmed === '') {
            return null;
        }

        return Str::limit($trimmed, $max, '');
    }
}
