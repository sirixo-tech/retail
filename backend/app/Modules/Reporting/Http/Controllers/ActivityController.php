<?php

namespace App\Modules\Reporting\Http\Controllers;

use App\Http\Controllers\Controller;
use App\Support\ApiResponse;
use App\Support\SpreadsheetSanitizer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Symfony\Component\HttpFoundation\StreamedResponse;

class ActivityController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id);
        $perPage = min(100, max(10, (int) $request->query('per_page', 25)));
        $page = max(1, (int) $request->query('page', 1));

        $query = $this->buildQuery($request, $tenantId);
        $total = (clone $query)->count();
        $rows = $query
            ->orderByDesc('a.created_at')
            ->offset(($page - 1) * $perPage)
            ->limit($perPage)
            ->get()
            ->map(fn ($r) => $this->presentRow($r));

        $modules = Schema::hasColumn('audit_logs', 'module')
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

        return ApiResponse::ok([
            'items' => $rows,
            'meta' => [
                'total' => $total,
                'page' => $page,
                'per_page' => $perPage,
                'last_page' => max(1, (int) ceil($total / $perPage)),
            ],
            'filters' => [
                'modules' => $modules,
                'actors' => $actors,
            ],
        ]);
    }

    public function export(Request $request): StreamedResponse
    {
        $tenantId = (string) ($request->session()->get('tenant_id') ?: $request->user()?->tenant_id);
        $rows = $this->buildQuery($request, $tenantId)
            ->orderByDesc('a.created_at')
            ->limit(2000)
            ->get();

        return response()->streamDownload(function () use ($rows): void {
            $out = fopen('php://output', 'w');
            fputcsv($out, ['Timestamp', 'Actor', 'Module', 'Action', 'Entity Type', 'Entity', 'Status', 'Severity', 'IP Address']);
            foreach ($rows as $r) {
                fputcsv($out, SpreadsheetSanitizer::row([
                    $r->created_at,
                    $r->actor_name ?: ($r->actor_email ?: 'System'),
                    $r->module ?? 'general',
                    $r->action,
                    $r->entity_type ?? '',
                    $r->entity_label ?? ($r->subject_id ?? ''),
                    $r->status ?? 'success',
                    $r->severity ?? 'info',
                    $r->ip_address ?? '',
                ]));
            }
            fclose($out);
        }, 'activity-log-'.now()->format('Y-m-d').'.csv', ['Content-Type' => 'text/csv']);
    }

    private function buildQuery(Request $request, string $tenantId)
    {
        $hasRich = Schema::hasColumn('audit_logs', 'module');
        $select = [
            'a.id',
            'a.actor_id',
            'a.action',
            'a.subject_id',
            'a.created_at',
            'u.name as actor_name',
            'u.email as actor_email',
        ];
        if ($hasRich) {
            $select = array_merge($select, [
                'a.module',
                'a.entity_type',
                'a.entity_label',
                'a.before_values',
                'a.after_values',
                'a.status',
                'a.severity',
                'a.ip_address',
                'a.user_agent',
                'a.metadata',
            ]);
        }

        $q = DB::table('audit_logs as a')
            ->leftJoin('users as u', 'u.id', '=', 'a.actor_id')
            ->where('a.tenant_id', $tenantId)
            ->select($select);

        if ($actorId = trim((string) $request->query('user_id', ''))) {
            $q->where('a.actor_id', $actorId);
        }
        if ($hasRich && ($module = trim((string) $request->query('module', '')))) {
            $q->where('a.module', $module);
        }
        if ($action = trim((string) $request->query('action', ''))) {
            $q->where('a.action', 'like', '%'.$action.'%');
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
        if ($from = trim((string) $request->query('from', ''))) {
            $q->where('a.created_at', '>=', $from.' 00:00:00');
        }
        if ($to = trim((string) $request->query('to', ''))) {
            $q->where('a.created_at', '<=', $to.' 23:59:59');
        }
        if ($search = trim((string) $request->query('q', ''))) {
            $like = '%'.$search.'%';
            $q->where(function ($sub) use ($like, $hasRich): void {
                $sub->where('a.action', 'like', $like)
                    ->orWhere('u.name', 'like', $like)
                    ->orWhere('u.email', 'like', $like);
                if ($hasRich) {
                    $sub->orWhere('a.entity_label', 'like', $like)
                        ->orWhere('a.module', 'like', $like);
                }
            });
        }

        return $q;
    }

    private function presentRow(object $r): array
    {
        return [
            'id' => $r->id,
            'actor_id' => $r->actor_id,
            'actor_name' => $r->actor_name ?? 'System',
            'actor_email' => $r->actor_email ?? null,
            'module' => $r->module ?? 'general',
            'action' => $r->action,
            'entity_type' => $r->entity_type ?? null,
            'entity_id' => $r->subject_id ?? null,
            'entity_label' => $r->entity_label ?? null,
            'before_values' => isset($r->before_values) && is_string($r->before_values)
                ? json_decode($r->before_values, true)
                : ($r->before_values ?? null),
            'after_values' => isset($r->after_values) && is_string($r->after_values)
                ? json_decode($r->after_values, true)
                : ($r->after_values ?? null),
            'status' => $r->status ?? 'success',
            'severity' => $r->severity ?? 'info',
            'ip_address' => $r->ip_address ?? null,
            'user_agent' => $r->user_agent ?? null,
            'metadata' => isset($r->metadata) && is_string($r->metadata)
                ? json_decode($r->metadata, true)
                : ($r->metadata ?? null),
            'created_at' => $r->created_at,
        ];
    }
}
