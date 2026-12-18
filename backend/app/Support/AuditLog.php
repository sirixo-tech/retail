<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class AuditLog
{
    /**
     * @param  array<string, mixed>  $meta
     */
    public static function write(?string $tenantId, ?string $actorId, string $action, ?string $subjectId = null, array $meta = []): void
    {
        $uuidSubject = ($subjectId !== null && Str::isUuid($subjectId)) ? $subjectId : null;
        if ($subjectId !== null && $uuidSubject === null) {
            $meta['subject_label'] = $subjectId;
        }

        $insert = [
            'id' => (string) Str::uuid7(),
            'tenant_id' => ($tenantId !== null && Str::isUuid($tenantId)) ? $tenantId : null,
            'actor_id' => ($actorId !== null && Str::isUuid($actorId)) ? $actorId : null,
            'action' => $action,
            'subject_id' => $uuidSubject,
            'created_at' => now(),
        ];
        if (Schema::hasColumn('audit_logs', 'payload')) {
            $enriched = ErrorTelemetry::scrubArray($meta);
            if (app()->bound('request') && request()?->ip()) {
                $enriched['_ip'] = request()->ip();
            }
            if ($enriched !== []) {
                $insert['payload'] = json_encode($enriched);
            }
        }
        DB::table('audit_logs')->insert($insert);
    }

    /**
     * Record privileged platform administrator cross-tenant access.
     */
    public static function privilegedAccess(string $platformAdminId, string $action, ?string $tenantId = null, ?string $subjectId = null): void
    {
        DB::table('audit_logs')->insert([
            'id' => (string) Str::uuid7(),
            'tenant_id' => ($tenantId !== null && Str::isUuid($tenantId)) ? $tenantId : null,
            'actor_id' => Str::isUuid($platformAdminId) ? $platformAdminId : null,
            'action' => 'privileged.'.$action,
            'subject_id' => ($subjectId !== null && Str::isUuid($subjectId)) ? $subjectId : null,
            'created_at' => now(),
        ]);
    }
}
