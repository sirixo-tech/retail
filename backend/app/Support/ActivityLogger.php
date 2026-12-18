<?php

namespace App\Support;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

/**
 * Append-only, tamper-resistant Activity Log writer backed by `audit_logs`.
 * Works across all modules (warehouses, approvals, transfers, GRN, stock, POS offline sync, settings).
 */
final class ActivityLogger
{
    /**
     * @param  array<string, mixed>|null  $before
     * @param  array<string, mixed>|null  $after
     * @param  array<string, mixed>  $metadata
     */
    public static function record(
        ?string $tenantId,
        ?string $actorId,
        string $module,
        string $action,
        ?string $entityType = null,
        ?string $entityId = null,
        ?string $entityLabel = null,
        ?array $before = null,
        ?array $after = null,
        string $status = 'success',
        string $severity = 'info',
        array $metadata = [],
        ?Request $request = null,
    ): string {
        $id = (string) Str::uuid7();
        $req = $request ?? (app()->bound('request') ? request() : null);

        $row = [
            'id' => $id,
            'tenant_id' => $tenantId,
            'actor_id' => $actorId,
            'action' => $action,
            'subject_id' => $entityId,
            'created_at' => now(),
        ];

        if (Schema::hasColumn('audit_logs', 'module')) {
            $row['module'] = $module;
            $row['entity_type'] = $entityType;
            $row['entity_label'] = $entityLabel ? Str::limit($entityLabel, 160, '') : null;
            $row['before_values'] = $before !== null ? json_encode($before) : null;
            $row['after_values'] = $after !== null ? json_encode($after) : null;
            $row['status'] = $status;
            $row['severity'] = $severity;
            $row['ip_address'] = $req?->ip();
            $row['user_agent'] = $req?->userAgent() ? Str::limit((string) $req->userAgent(), 255, '') : null;
            $row['metadata'] = ! empty($metadata) ? json_encode($metadata) : null;
        }

        DB::table('audit_logs')->insert($row);

        return $id;
    }
}
