<?php

declare(strict_types=1);

namespace App\Modules\Reporting\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Modules\Identity\Support\PermissionResolver;
use App\Support\ApiResponse;
use App\Support\IsoTime;
use App\Support\SettingsDiffHelper;
use App\Support\SpreadsheetSanitizer;
use App\Support\Tenancy\TenantContext;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ActivityController extends Controller
{
    /** @var list<string> */
    private const array FINANCIAL_MODULES = [
        'billing',
        'sales',
        'orders',
        'pos',
        'payments',
        'expenses',
        'purchases',
        'gift_cards',
        'promotions',
        'loyalty',
    ];

    public function index(Request $request): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $assignedStoreIds = $this->assignedStoreIds($request, $tenantId);
        $requestedStoreId = trim((string) $request->query('store_id', ''));
        if (
            $requestedStoreId !== ''
            && strtoupper($requestedStoreId) !== 'ALL'
            && $assignedStoreIds !== null
            && ! in_array($requestedStoreId, $assignedStoreIds, true)
        ) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to view activity logs for this store branch.',
                403,
                ['store_id' => $requestedStoreId],
            );
        }

        $perPage = min(100, max(10, (int) $request->query('per_page', 25)));
        $page = max(1, (int) $request->query('page', 1));
        $cols = $this->auditColumns();
        $storeTz = $this->resolveTenantTimezone($tenantId);

        $query = $this->buildQuery($request, $tenantId, $storeTz, $cols, $assignedStoreIds);
        $total = (clone $query)->count();
        $summary = $this->buildSummary($query, $total, $cols);

        $rows = $query
            ->orderByDesc('a.created_at')
            ->offset(($page - 1) * $perPage)
            ->limit($perPage)
            ->get()
            ->map(fn ($r) => $this->presentRow($r));

        $modules = isset($cols['module'])
            ? DB::table('audit_logs')
                ->where('tenant_id', $tenantId)
                ->whereNotNull('module')
                ->distinct()
                ->orderBy('module')
                ->pluck('module')
                ->values()
            : collect();

        $actors = DB::table('audit_logs as a')
            ->join('users as u', 'u.id', '=', 'a.actor_id')
            ->where('a.tenant_id', $tenantId)
            ->distinct()
            ->get(['u.id', 'u.name', 'u.email']);

        $storesQuery = DB::table('stores')
            ->where('tenant_id', $tenantId)
            ->orderBy('name');
        if ($assignedStoreIds !== null) {
            $storesQuery->whereIn('id', $assignedStoreIds);
        }
        $stores = $storesQuery->get(['id', 'name', 'code']);

        $channels = isset($cols['channel'])
            ? DB::table('audit_logs')
                ->where('tenant_id', $tenantId)
                ->whereNotNull('channel')
                ->distinct()
                ->orderBy('channel')
                ->pluck('channel')
                ->values()
            : collect();

        return ApiResponse::ok([
            'items' => $rows,
            'meta' => [
                'total' => $total,
                'page' => $page,
                'per_page' => $perPage,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
            'summary' => $summary,
            'filters' => [
                'modules' => $modules,
                'actors' => $actors,
                'stores' => $stores,
                'channels' => $channels,
            ],
        ]);
    }

    public function show(Request $request, string $id): JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        if (! Str::isUuid($id)) {
            return ApiResponse::error('activity.not_found', 'Activity log entry not found.', 404);
        }

        $cols = $this->auditColumns();
        $row = $this->baseSelectQuery($tenantId, $cols)
            ->where('a.id', $id)
            ->first();

        if ($row === null) {
            return ApiResponse::error('activity.not_found', 'Activity log entry not found.', 404);
        }

        $assignedStoreIds = $this->assignedStoreIds($request, $tenantId);
        $entryStoreId = isset($row->store_id) && is_string($row->store_id) && $row->store_id !== ''
            ? $row->store_id
            : null;
        if (
            $assignedStoreIds !== null
            && $entryStoreId !== null
            && ! in_array($entryStoreId, $assignedStoreIds, true)
        ) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to view this branch activity entry.',
                403,
                ['store_id' => $entryStoreId],
            );
        }

        $before = $this->decodeJson($row->before_values ?? null);
        $after = $this->decodeJson($row->after_values ?? null);
        $metadata = $this->decodeJson($row->metadata ?? null);
        $diffRows = SettingsDiffHelper::buildDiffRows($before, $after);

        $relatedEvents = $this->loadRelatedEvents($row, $tenantId, $cols, $assignedStoreIds);

        return ApiResponse::ok([
            'id' => $row->id,
            'action' => $row->action,
            'module' => $row->module ?? 'general',
            'entity_type' => $row->entity_type ?? null,
            'entity_id' => $row->subject_id ?? null,
            'entity_label' => $row->entity_label ?? null,
            'status' => $row->status ?? 'success',
            'severity' => $row->severity ?? 'info',
            'actor' => [
                'id' => $row->actor_id ?? null,
                'name' => $row->actor_name ?? 'System',
                'email' => $row->actor_email ?? null,
                'role' => $row->actor_role ?? null,
            ],
            'store' => $entryStoreId !== null ? [
                'id' => $entryStoreId,
                'name' => $row->store_name ?? null,
            ] : null,
            'channel' => $row->channel ?? null,
            'request_id' => $row->request_id ?? null,
            'ip_address' => $row->ip_address ?? null,
            'user_agent' => $row->user_agent ?? null,
            'created_at' => IsoTime::toIso($row->created_at),
            'before_values' => $before,
            'after_values' => $after,
            'diff_rows' => $diffRows,
            'metadata' => $metadata,
            'related_events' => $relatedEvents,
        ]);
    }

    public function export(Request $request): StreamedResponse|JsonResponse
    {
        $tenantId = $this->resolveTenantId($request);
        if ($tenantId === '') {
            return ApiResponse::error('auth.unauthorized', 'Active tenant session required.', 401);
        }

        $assignedStoreIds = $this->assignedStoreIds($request, $tenantId);
        $requestedStoreId = trim((string) $request->query('store_id', ''));
        if (
            $requestedStoreId !== ''
            && strtoupper($requestedStoreId) !== 'ALL'
            && $assignedStoreIds !== null
            && ! in_array($requestedStoreId, $assignedStoreIds, true)
        ) {
            return ApiResponse::error(
                'permission.branch_denied',
                'You do not have permission to export activity logs for this store branch.',
                403,
                ['store_id' => $requestedStoreId],
            );
        }

        $cols = $this->auditColumns();
        $storeTz = $this->resolveTenantTimezone($tenantId);
        $rows = $this->buildQuery($request, $tenantId, $storeTz, $cols, $assignedStoreIds)
            ->orderByDesc('a.created_at')
            ->limit(2000)
            ->get();

        return response()->streamDownload(function () use ($rows): void {
            $out = fopen('php://output', 'w');
            fputcsv($out, [
                'Timestamp',
                'Actor',
                'Actor Role',
                'Store',
                'Channel',
                'Module',
                'Action',
                'Entity Type',
                'Entity',
                'Status',
                'Severity',
                'Request ID',
                'IP Address',
            ]);
            foreach ($rows as $r) {
                fputcsv($out, SpreadsheetSanitizer::row([
                    IsoTime::toIso($r->created_at) ?? '',
                    $r->actor_name ?: ($r->actor_email ?: 'System'),
                    $r->actor_role ?? '',
                    $r->store_name ?? '',
                    $r->channel ?? '',
                    $r->module ?? 'general',
                    $r->action,
                    $r->entity_type ?? '',
                    $r->entity_label ?? ($r->subject_id ?? ''),
                    $r->status ?? 'success',
                    $r->severity ?? 'info',
                    $r->request_id ?? '',
                    $r->ip_address ?? '',
                ]));
            }
            fclose($out);
        }, 'activity-log-'.IsoTime::todayLocal($storeTz).'.csv', ['Content-Type' => 'text/csv']);
    }

    /**
     * @param  array<string, true>  $cols
     * @param  list<string>|null  $assignedStoreIds
     */
    private function buildQuery(
        Request $request,
        string $tenantId,
        string $storeTz,
        array $cols,
        ?array $assignedStoreIds,
    ): Builder {
        $hasRich = isset($cols['module']);
        $q = $this->baseSelectQuery($tenantId, $cols);

        if ($assignedStoreIds !== null && isset($cols['store_id'])) {
            $q->where(function ($sub) use ($assignedStoreIds): void {
                $sub->whereIn('a.store_id', $assignedStoreIds)
                    ->orWhereNull('a.store_id');
            });
        }

        if ($actorId = trim((string) $request->query('user_id', ''))) {
            $q->where('a.actor_id', $actorId);
        }
        if ($hasRich && ($module = trim((string) $request->query('module', '')))) {
            $q->where('a.module', $module);
        }
        if ($action = trim((string) $request->query('action', ''))) {
            $q->whereRaw('LOWER(a.action) LIKE ?', ['%'.strtolower($action).'%']);
        }
        if ($hasRich && ($entityType = trim((string) $request->query('entity_type', '')))) {
            $q->where('a.entity_type', $entityType);
        }
        if ($hasRich && ($status = trim((string) $request->query('status', '')))) {
            $q->where('a.status', $status);
        }
        if ($hasRich && ($severity = trim((string) $request->query('severity', '')))) {
            $q->where('a.severity', $severity);
        }
        if (isset($cols['store_id']) && ($storeId = trim((string) $request->query('store_id', ''))) !== '' && strtoupper($storeId) !== 'ALL') {
            if (Str::isUuid($storeId)) {
                $q->where('a.store_id', $storeId);
            } else {
                $q->whereRaw('1 = 0');
            }
        }
        if (isset($cols['channel']) && ($channel = trim((string) $request->query('channel', ''))) !== '' && strtoupper($channel) !== 'ALL') {
            $q->where('a.channel', strtolower($channel));
        }

        $rawFrom = trim((string) $request->query('from', ''));
        $rawTo = trim((string) $request->query('to', ''));
        if ($rawFrom !== '' || $rawTo !== '') {
            $range = IsoTime::dateRangeToUtc(
                $rawFrom !== '' ? $rawFrom : null,
                $rawTo !== '' ? $rawTo : null,
                $storeTz,
            );
            if ($range['from'] !== null) {
                $q->where('a.created_at', '>=', $range['from']->toDateTimeString());
            }
            if ($range['to'] !== null) {
                $q->where('a.created_at', '<=', $range['to']->toDateTimeString());
            }
        }

        if ($search = trim((string) $request->query('q', ''))) {
            $like = '%'.strtolower($search).'%';
            $q->where(function ($sub) use ($like, $hasRich, $cols): void {
                $sub->whereRaw('LOWER(a.action) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(u.name, \'\')) LIKE ?', [$like])
                    ->orWhereRaw('LOWER(COALESCE(u.email, \'\')) LIKE ?', [$like]);
                if ($hasRich) {
                    $sub->orWhereRaw('LOWER(COALESCE(a.entity_label, \'\')) LIKE ?', [$like])
                        ->orWhereRaw('LOWER(COALESCE(a.module, \'\')) LIKE ?', [$like]);
                }
                if (isset($cols['request_id'])) {
                    $sub->orWhereRaw('LOWER(COALESCE(a.request_id, \'\')) LIKE ?', [$like]);
                }
            });
        }

        return $q;
    }

    /**
     * @param  array<string, true>  $cols
     */
    private function baseSelectQuery(string $tenantId, array $cols): Builder
    {
        $select = [
            'a.id',
            'a.actor_id',
            'a.action',
            'a.subject_id',
            'a.created_at',
            'u.name as actor_name',
            'u.email as actor_email',
        ];

        foreach (['module', 'entity_type', 'entity_label', 'before_values', 'after_values', 'status', 'severity', 'ip_address', 'user_agent', 'metadata', 'store_id', 'request_id', 'actor_role', 'channel'] as $col) {
            if (isset($cols[$col])) {
                $select[] = 'a.'.$col;
            }
        }

        $q = DB::table('audit_logs as a')
            ->leftJoin('users as u', 'u.id', '=', 'a.actor_id')
            ->where('a.tenant_id', $tenantId);

        if (isset($cols['store_id'])) {
            $q->leftJoin('stores as s', 's.id', '=', 'a.store_id');
            $select[] = 's.name as store_name';
        }

        return $q->select($select);
    }

    /**
     * @param  array<string, true>  $cols
     * @return array{total: int, settings_changes: int, financial_events: int, critical_events: int}
     */
    private function buildSummary(Builder $query, int $total, array $cols): array
    {
        $hasRich = isset($cols['module']);
        if (! $hasRich || $total === 0) {
            return [
                'total' => $total,
                'settings_changes' => 0,
                'financial_events' => 0,
                'critical_events' => 0,
            ];
        }

        $settingsChanges = (clone $query)
            ->where(function ($sub): void {
                $sub->where('a.module', 'settings')
                    ->orWhere('a.action', 'like', 'settings.%')
                    ->orWhere('a.action', 'like', '%.settings_%');
            })
            ->count();

        $financialEvents = (clone $query)
            ->whereIn('a.module', self::FINANCIAL_MODULES)
            ->count();

        $criticalEvents = (clone $query)
            ->where(function ($sub): void {
                $sub->whereIn('a.severity', ['warning', 'critical', 'error'])
                    ->orWhereIn('a.status', ['failed', 'denied', 'error']);
            })
            ->count();

        return [
            'total' => $total,
            'settings_changes' => $settingsChanges,
            'financial_events' => $financialEvents,
            'critical_events' => $criticalEvents,
        ];
    }

    /**
     * @param  array<string, true>  $cols
     * @param  list<string>|null  $assignedStoreIds
     * @return list<array<string, mixed>>
     */
    private function loadRelatedEvents(object $row, string $tenantId, array $cols, ?array $assignedStoreIds): array
    {
        $subjectId = $row->subject_id ?? null;
        $entityType = $row->entity_type ?? null;
        if ($subjectId === null && ($entityType === null || $entityType === '')) {
            return [];
        }

        $q = $this->baseSelectQuery($tenantId, $cols)
            ->where('a.id', '!=', $row->id);

        if ($assignedStoreIds !== null && isset($cols['store_id'])) {
            $q->where(function ($sub) use ($assignedStoreIds): void {
                $sub->whereIn('a.store_id', $assignedStoreIds)
                    ->orWhereNull('a.store_id');
            });
        }

        if ($subjectId !== null) {
            $q->where('a.subject_id', $subjectId);
        } elseif ($entityType !== null && isset($cols['entity_type'])) {
            $q->where('a.entity_type', $entityType);
            if (isset($row->entity_label) && is_string($row->entity_label) && $row->entity_label !== '' && isset($cols['entity_label'])) {
                $q->where('a.entity_label', $row->entity_label);
            }
        }

        return $q->orderByDesc('a.created_at')
            ->limit(10)
            ->get()
            ->map(function ($r): array {
                $before = $this->decodeJson($r->before_values ?? null);
                $after = $this->decodeJson($r->after_values ?? null);

                return [
                    'id' => $r->id,
                    'action' => $r->action,
                    'module' => $r->module ?? 'general',
                    'entity_type' => $r->entity_type ?? null,
                    'entity_id' => $r->subject_id ?? null,
                    'entity_label' => $r->entity_label ?? null,
                    'actor_id' => $r->actor_id ?? null,
                    'actor_name' => $r->actor_name ?? 'System',
                    'actor_role' => $r->actor_role ?? null,
                    'store_id' => $r->store_id ?? null,
                    'store_name' => $r->store_name ?? null,
                    'channel' => $r->channel ?? null,
                    'status' => $r->status ?? 'success',
                    'severity' => $r->severity ?? 'info',
                    'changed_fields_count' => count(SettingsDiffHelper::buildDiffRows($before, $after)),
                    'created_at' => IsoTime::toIso($r->created_at),
                ];
            })
            ->values()
            ->all();
    }

    /**
     * @return array<string, mixed>
     */
    private function presentRow(object $r): array
    {
        $before = $this->decodeJson($r->before_values ?? null);
        $after = $this->decodeJson($r->after_values ?? null);
        $metadata = $this->decodeJson($r->metadata ?? null);
        $changedFieldsCount = count(SettingsDiffHelper::buildDiffRows($before, $after));

        return [
            'id' => $r->id,
            'actor_id' => $r->actor_id,
            'actor_name' => $r->actor_name ?? 'System',
            'actor_email' => $r->actor_email ?? null,
            'actor_role' => $r->actor_role ?? null,
            'store_id' => $r->store_id ?? null,
            'store_name' => $r->store_name ?? null,
            'request_id' => $r->request_id ?? null,
            'channel' => $r->channel ?? null,
            'module' => $r->module ?? 'general',
            'action' => $r->action,
            'entity_type' => $r->entity_type ?? null,
            'entity_id' => $r->subject_id ?? null,
            'entity_label' => $r->entity_label ?? null,
            'before_values' => $before,
            'after_values' => $after,
            'changed_fields_count' => $changedFieldsCount,
            'status' => $r->status ?? 'success',
            'severity' => $r->severity ?? 'info',
            'ip_address' => $r->ip_address ?? null,
            'user_agent' => $r->user_agent ?? null,
            'metadata' => $metadata,
            'created_at' => IsoTime::toIso($r->created_at),
        ];
    }

    /**
     * @return array<string, mixed>|null
     */
    private function decodeJson(mixed $value): ?array
    {
        if (is_array($value)) {
            return $value;
        }
        if (! is_string($value) || trim($value) === '') {
            return null;
        }
        $decoded = json_decode($value, true);

        return is_array($decoded) ? $decoded : null;
    }

    /**
     * @return array<string, true>
     */
    private function auditColumns(): array
    {
        if (! Schema::hasTable('audit_logs')) {
            return [];
        }

        return array_fill_keys(Schema::getColumnListing('audit_logs'), true);
    }

    private function resolveTenantId(Request $request): string
    {
        return trim((string) (
            ($request->hasSession() ? $request->session()->get('tenant_id') : null)
            ?: $request->attributes->get('tenant_id')
            ?: app(TenantContext::class)->id()
            ?: $request->user()?->tenant_id
            ?: ''
        ));
    }

    private function resolveTenantTimezone(string $tenantId): string
    {
        $raw = DB::table('tenants')->where('id', $tenantId)->value('timezone');
        $clean = is_string($raw) ? trim((string) preg_replace('/\s*\(.*$/', '', trim($raw))) : null;

        return IsoTime::resolveTimezone($clean);
    }

    /**
     * @return list<string>|null
     */
    private function assignedStoreIds(Request $request, string $tenantId): ?array
    {
        if ($tenantId === '' || ! $request->user()) {
            return null;
        }

        return app(PermissionResolver::class)->assignedStoreIdsForRequest($request, $tenantId);
    }
}
