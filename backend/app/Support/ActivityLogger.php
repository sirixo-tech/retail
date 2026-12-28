<?php

declare(strict_types=1);

namespace App\Support;

use App\Modules\Pos\Models\TerminalDevice;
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
    /** @var array<string, array<string, true>> */
    private static array $columnCache = [];

    /** @var array<string, string|null> */
    private static array $roleCache = [];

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
        ?string $storeId = null,
        ?string $actorRole = null,
        ?string $channel = null,
    ): string {
        $id = (string) Str::uuid7();
        $req = $request ?? (app()->bound('request') ? request() : null);

        $safeTenantId = self::validUuid($tenantId);
        $safeActorId = self::validUuid($actorId);
        $safeSubjectId = self::validUuid($entityId);

        if ($entityId !== null && trim($entityId) !== '' && $safeSubjectId === null) {
            $metadata['raw_subject_id'] = trim($entityId);
            if ($entityLabel === null || trim($entityLabel) === '') {
                $entityLabel = trim($entityId);
            }
        }

        $resolvedStoreId = self::resolveStoreId($storeId, $metadata, $req);
        $resolvedRequestId = self::resolveRequestId($req);
        $resolvedActorRole = self::resolveActorRole($actorRole, $safeTenantId, $safeActorId, $req);
        $resolvedChannel = self::resolveChannel($channel, $req);

        $scrubbedBefore = $before !== null ? ErrorTelemetry::scrubArray($before) : null;
        $scrubbedAfter = $after !== null ? ErrorTelemetry::scrubArray($after) : null;
        $scrubbedMeta = $metadata !== [] ? ErrorTelemetry::scrubArray($metadata) : [];

        $columns = self::auditLogColumns();
        if ($columns === []) {
            return $id;
        }

        $row = [
            'id' => $id,
            'tenant_id' => $safeTenantId,
            'actor_id' => $safeActorId,
            'action' => Str::limit($action, 255, ''),
            'subject_id' => $safeSubjectId,
            'created_at' => now(),
        ];

        if (isset($columns['module'])) {
            $row['module'] = Str::limit($module, 48, '');
        }
        if (isset($columns['entity_type'])) {
            $row['entity_type'] = $entityType !== null ? Str::limit($entityType, 64, '') : null;
        }
        if (isset($columns['entity_label'])) {
            $row['entity_label'] = ($entityLabel !== null && $entityLabel !== '')
                ? Str::limit($entityLabel, 160, '')
                : null;
        }
        if (isset($columns['before_values'])) {
            $row['before_values'] = $scrubbedBefore !== null ? json_encode($scrubbedBefore) : null;
        }
        if (isset($columns['after_values'])) {
            $row['after_values'] = $scrubbedAfter !== null ? json_encode($scrubbedAfter) : null;
        }
        if (isset($columns['status'])) {
            $row['status'] = Str::limit($status, 32, '');
        }
        if (isset($columns['severity'])) {
            $row['severity'] = Str::limit($severity, 16, '');
        }
        if (isset($columns['ip_address'])) {
            $row['ip_address'] = $req?->ip() ? Str::limit((string) $req->ip(), 64, '') : null;
        }
        if (isset($columns['user_agent'])) {
            $row['user_agent'] = $req?->userAgent() ? Str::limit((string) $req->userAgent(), 255, '') : null;
        }
        if (isset($columns['metadata'])) {
            $row['metadata'] = $scrubbedMeta !== [] ? json_encode($scrubbedMeta) : null;
        }
        if (isset($columns['store_id'])) {
            $row['store_id'] = $resolvedStoreId;
        }
        if (isset($columns['request_id'])) {
            $row['request_id'] = $resolvedRequestId !== null ? Str::limit($resolvedRequestId, 64, '') : null;
        }
        if (isset($columns['actor_role'])) {
            $row['actor_role'] = $resolvedActorRole !== null ? Str::limit($resolvedActorRole, 64, '') : null;
        }
        if (isset($columns['channel'])) {
            $row['channel'] = $resolvedChannel !== null ? Str::limit($resolvedChannel, 32, '') : null;
        }

        DB::table('audit_logs')->insert($row);

        return $id;
    }

    public static function resetColumnCache(): void
    {
        self::$columnCache = [];
        self::$roleCache = [];
    }

    /**
     * @return array<string, true>
     */
    private static function auditLogColumns(): array
    {
        try {
            $conn = DB::connection();
            $cacheKey = $conn->getName().':'.(string) $conn->getDatabaseName();
            if (isset(self::$columnCache[$cacheKey])) {
                return self::$columnCache[$cacheKey];
            }

            if (! Schema::hasTable('audit_logs')) {
                return [];
            }

            $cols = array_fill_keys(Schema::getColumnListing('audit_logs'), true);
            if ($cols !== []) {
                self::$columnCache[$cacheKey] = $cols;
            }

            return $cols;
        } catch (\Throwable) {
            return [];
        }
    }

    private static function validUuid(?string $value): ?string
    {
        if ($value === null) {
            return null;
        }
        $trimmed = trim($value);

        return ($trimmed !== '' && Str::isUuid($trimmed)) ? $trimmed : null;
    }

    /**
     * @param  array<string, mixed>  $metadata
     */
    private static function resolveStoreId(?string $explicit, array $metadata, ?Request $req): ?string
    {
        $candidates = [
            $explicit,
            is_string($metadata['store_id'] ?? null) ? $metadata['store_id'] : null,
        ];

        if ($req instanceof Request) {
            $user = $req->user();
            if ($user instanceof TerminalDevice && is_string($user->store_id)) {
                $candidates[] = $user->store_id;
            }
            $candidates[] = is_string($req->attributes->get('store_id')) ? $req->attributes->get('store_id') : null;
            if ($req->hasSession()) {
                $sessStore = $req->session()->get('store_id');
                $candidates[] = is_string($sessStore) ? $sessStore : null;
            }
            $candidates[] = $req->header('X-Store-Id');
            foreach (['store', 'storeId', 'branch'] as $routeParam) {
                $param = $req->route($routeParam);
                if (is_string($param)) {
                    $candidates[] = $param;
                } elseif (is_object($param) && isset($param->id) && is_string($param->id)) {
                    $candidates[] = $param->id;
                }
            }
            $inputStore = $req->input('store_id');
            if (is_string($inputStore)) {
                $candidates[] = $inputStore;
            }
        }

        foreach ($candidates as $candidate) {
            $uuid = self::validUuid(is_string($candidate) ? $candidate : null);
            if ($uuid !== null) {
                return $uuid;
            }
        }

        return null;
    }

    private static function resolveRequestId(?Request $req): ?string
    {
        if (! $req instanceof Request) {
            return null;
        }

        $attr = $req->attributes->get('request_id');
        if (is_string($attr) && trim($attr) !== '') {
            return trim($attr);
        }

        $header = $req->header('X-Request-Id');
        if (is_string($header) && trim($header) !== '') {
            $clean = trim($header);
            $req->attributes->set('request_id', $clean);

            return $clean;
        }

        $generated = (string) Str::uuid7();
        $req->attributes->set('request_id', $generated);

        return $generated;
    }

    private static function resolveActorRole(?string $explicit, ?string $tenantId, ?string $actorId, ?Request $req): ?string
    {
        if ($explicit !== null && trim($explicit) !== '') {
            return trim($explicit);
        }

        if ($req instanceof Request) {
            $user = $req->user();
            if ($user instanceof TerminalDevice) {
                return 'terminal';
            }
            if ($user !== null && ($user->kind ?? null) === 'platform_admin') {
                return 'platform_admin';
            }
            if ($req->hasSession()) {
                foreach (['active_role', 'role'] as $sessKey) {
                    $sessRole = $req->session()->get($sessKey);
                    if (is_string($sessRole) && trim($sessRole) !== '') {
                        return trim($sessRole);
                    }
                }
            }
        }

        if ($actorId !== null && $tenantId !== null) {
            $cacheKey = $tenantId.':'.$actorId;
            if (array_key_exists($cacheKey, self::$roleCache)) {
                return self::$roleCache[$cacheKey];
            }
            try {
                if (Schema::hasTable('model_has_roles') && Schema::hasTable('roles')) {
                    $role = DB::table('model_has_roles as mhr')
                        ->join('roles as r', 'r.id', '=', 'mhr.role_id')
                        ->where('mhr.model_id', $actorId)
                        ->where('mhr.tenant_id', $tenantId)
                        ->orderBy('r.name')
                        ->value('r.name');
                    if (is_string($role) && trim($role) !== '') {
                        self::$roleCache[$cacheKey] = trim($role);

                        return self::$roleCache[$cacheKey];
                    }
                }
            } catch (\Throwable) {
                // Never fail logging due to role lookup issues.
            }
            self::$roleCache[$cacheKey] = null;
        }

        if ($req instanceof Request && $req->user() !== null && is_string($req->user()->kind ?? null)) {
            return (string) $req->user()->kind;
        }

        return $actorId === null ? 'system' : null;
    }

    private static function resolveChannel(?string $explicit, ?Request $req): string
    {
        if ($explicit !== null && trim($explicit) !== '') {
            return strtolower(trim($explicit));
        }

        if (! $req instanceof Request) {
            return 'cron';
        }

        $header = $req->header('X-Client-Channel');
        if (is_string($header) && trim($header) !== '') {
            return strtolower(Str::limit(trim($header), 32, ''));
        }

        if ($req->route() === null && app()->runningInConsole() && ! app()->runningUnitTests()) {
            return 'cron';
        }

        $path = ltrim($req->path(), '/');
        if (str_starts_with($path, 'api/v1/platform') || str_starts_with($path, 'api/v1/auth/platform')) {
            return 'admin';
        }
        if (str_starts_with($path, 'api/v1/pos') || str_starts_with($path, 'api/v1/terminals')) {
            return 'pos';
        }
        if (str_starts_with($path, 'api/v1/kiosk')) {
            return 'kiosk';
        }
        if (str_starts_with($path, 'api/v1/storefront') || str_starts_with($path, 'api/v1/public')) {
            return 'storefront';
        }
        if (str_starts_with($path, 'api/v1/driver')) {
            return 'driver';
        }
        if (
            str_starts_with($path, 'api/v1/portal')
            || str_starts_with($path, 'api/v1/supplier-portal')
            || str_starts_with($path, 'api/v1/franchise-portal')
        ) {
            return 'portal';
        }

        if ($req->bearerToken() && (! $req->hasSession() || ! $req->session()->has('tenant_id'))) {
            return 'api';
        }

        return 'console';
    }
}
