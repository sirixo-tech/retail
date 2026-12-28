"use client";

import { formatDateTimeIST } from "@selfx/types";
import { StatusBadge, StatusStrip, notify } from "@selfx/ui";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  FileDiff,
  Globe,
  History,
  Lock,
  Monitor,
  Server,
  Shield,
  User,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  activityStatusBadgeProps,
  formatDiffValue,
  humanizeAction,
  humanizeChannel,
  humanizeModule,
  resolveEntityHref,
  severityBadgeProps,
  type ActivityDetail,
  type ActivityDiffRow,
} from "../activity-helpers";

function DiffCellValue({ field, value, tone }: { field: string; value: unknown; tone: "before" | "after" }) {
  const formatted = formatDiffValue(field, value);

  if (formatted.kind === "empty") {
    return <span className="text-xs italic text-muted">—</span>;
  }

  if (formatted.kind === "redacted") {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-slate-700 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
        <Lock className="h-3 w-3" />
        [REDACTED]
      </span>
    );
  }

  if (formatted.kind === "boolean") {
    return (
      <span
        className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ${
          formatted.boolVal
            ? "bg-emerald-100/80 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-200"
            : "bg-slate-200/70 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300"
        }`}
      >
        {formatted.text}
      </span>
    );
  }

  if (formatted.kind === "json") {
    return (
      <pre
        className={`max-h-44 overflow-auto rounded-lg border px-2.5 py-2 font-mono text-[11.5px] leading-relaxed ${
          tone === "before"
            ? "border-rose-200/80 bg-rose-50/70 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-100"
            : "border-emerald-200/80 bg-emerald-50/70 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-100"
        }`}
      >
        {formatted.text}
      </pre>
    );
  }

  return (
    <span
      className={`inline-block break-words rounded-lg border px-2.5 py-1 text-xs font-medium ${
        tone === "before"
          ? "border-rose-200/70 bg-rose-50/70 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200"
          : "border-emerald-200/70 bg-emerald-50/70 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-200"
      }`}
    >
      {formatted.text}
    </span>
  );
}

function ChangeTypePill({ type }: { type: ActivityDiffRow["change_type"] }) {
  if (type === "added") {
    return (
      <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-200">
        Added
      </span>
    );
  }
  if (type === "removed") {
    return (
      <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-800 dark:border-rose-800/70 dark:bg-rose-950/60 dark:text-rose-200">
        Removed
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/60 dark:text-amber-200">
      Changed
    </span>
  );
}

export default function SettingsActivityDetailPage() {
  const params = useParams<{ id?: string }>();
  const eventId = typeof params?.id === "string" ? params.id : "";

  const [detail, setDetail] = useState<ActivityDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showRawMetadata, setShowRawMetadata] = useState(false);

  const load = useCallback(async () => {
    if (!eventId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/activity/${encodeURIComponent(eventId)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setError(body?.error?.message || "Activity log event could not be found or accessed.");
        setDetail(null);
        return;
      }
      setDetail(body?.data ?? null);
    } catch {
      setError("Network error while loading activity detail.");
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    void load();
  }, [load]);

  function copyValue(key: string, val: string) {
    if (!val) return;
    void navigator.clipboard?.writeText(val).then(() => {
      setCopiedKey(key);
      notify.success("Copied to clipboard.");
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    });
  }

  const shortId = eventId ? eventId.slice(0, 8) : "…";

  if (loading) {
    return (
      <div className="space-y-4 pb-12">
        <div className="h-6 w-56 animate-pulse rounded-lg bg-surface-muted" />
        <div className="h-44 animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="h-64 animate-pulse rounded-2xl border border-line bg-surface" />
      </div>
    );
  }

  if (error || !detail) {
    return (
      <div className="space-y-4 pb-12">
        <Link
          href="/settings/activity"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Activity Log
        </Link>
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-sm font-medium text-rose-800 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          {error || "Activity event not found."}
        </div>
      </div>
    );
  }

  const sev = severityBadgeProps(detail.severity);
  const st = activityStatusBadgeProps(detail.status);
  const entityLink = resolveEntityHref(detail.entity_type, detail.entity_id, detail.module);
  const hasMetadata = Boolean(detail.metadata && Object.keys(detail.metadata).length > 0);

  return (
    <div className="space-y-6 pb-14">
      {/* Breadcrumb + Back */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-muted">
          <Link href="/settings" className="transition hover:text-ink">
            Settings
          </Link>
          <span>&rarr;</span>
          <Link href="/settings/activity" className="transition hover:text-ink">
            Activity Log
          </Link>
          <span>&rarr;</span>
          <span className="font-mono font-semibold text-ink">Event #{shortId}</span>
        </nav>

        <Link
          href="/settings/activity"
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Activity Log
        </Link>
      </div>

      {/* Hero Summary Card */}
      <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <StatusStrip status={sev.status} />
        <div className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={sev.status} label={sev.label} />
                <StatusBadge status={st.status} label={st.label} />
                <span className="rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                  {humanizeModule(detail.module)}
                </span>
              </div>
              <h1 className="text-2xl font-bold tracking-tight text-ink">{humanizeAction(detail.action)}</h1>
              <p className="font-mono text-xs text-muted">{detail.action}</p>
            </div>

            <div className="flex flex-col items-start gap-1.5 rounded-xl border border-line bg-bg/70 px-4 py-3 text-xs sm:items-end">
              <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                <Clock className="h-3.5 w-3.5 text-accent" />
                {formatDateTimeIST(detail.created_at, { showTzSuffix: true })}
              </span>
              <span className="font-mono text-[11px] text-muted">Event ID: {detail.id}</span>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-3 border-t border-line pt-5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-line bg-bg/40 p-3.5">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <User className="h-3.5 w-3.5" />
                Actor
              </p>
              <p className="mt-1 text-sm font-bold text-ink">{detail.actor.name || "System"}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                {detail.actor.role ? (
                  <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 text-[10.5px] font-semibold capitalize text-ink-2">
                    {detail.actor.role.replace(/_/g, " ")}
                  </span>
                ) : null}
                {detail.actor.email ? <span className="truncate">{detail.actor.email}</span> : null}
              </div>
            </div>

            <div className="rounded-xl border border-line bg-bg/40 p-3.5">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Building2 className="h-3.5 w-3.5" />
                Branch / Store
              </p>
              <p className="mt-1 text-sm font-bold text-ink">{detail.store?.name || "Tenant-wide"}</p>
              {detail.store?.id ? (
                <p className="mt-0.5 truncate font-mono text-[11px] text-muted">{detail.store.id}</p>
              ) : (
                <p className="mt-0.5 text-xs text-muted">Applies across workspace</p>
              )}
            </div>

            <div className="rounded-xl border border-line bg-bg/40 p-3.5">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Monitor className="h-3.5 w-3.5" />
                Channel
              </p>
              <p className="mt-1 text-sm font-bold text-ink">{humanizeChannel(detail.channel)}</p>
              <p className="mt-0.5 text-xs text-muted">Originating client surface</p>
            </div>

            <div className="rounded-xl border border-line bg-bg/40 p-3.5">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <Shield className="h-3.5 w-3.5" />
                Target Entity
              </p>
              <p className="mt-1 truncate text-sm font-bold text-ink">
                {detail.entity_label || detail.entity_id || "—"}
              </p>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs">
                <span className="capitalize text-muted">
                  {detail.entity_type ? detail.entity_type.replace(/_/g, " ") : "General"}
                </span>
                {entityLink ? (
                  <Link
                    href={entityLink.href}
                    className="inline-flex items-center gap-1 font-semibold text-accent hover:underline"
                  >
                    {entityLink.label}
                    <ExternalLink className="h-3 w-3" />
                  </Link>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Visual Field-by-Field Diff Table */}
        <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
            <div className="flex items-center gap-2">
              <FileDiff className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-bold text-ink">Field-by-Field Changes</h2>
            </div>
            <span className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-semibold text-ink-2">
              {detail.diff_rows.length} {detail.diff_rows.length === 1 ? "field" : "fields"}
            </span>
          </div>

          {detail.diff_rows.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-line bg-surface-muted/60 text-[11px] font-bold uppercase tracking-wider text-muted">
                  <tr>
                    <th className="px-4 py-3">Field</th>
                    <th className="px-4 py-3">Change</th>
                    <th className="px-4 py-3">Before Value</th>
                    <th className="px-4 py-3">After Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {detail.diff_rows.map((row) => (
                    <tr key={row.field} className="align-top transition hover:bg-surface-muted/30">
                      <td className="px-4 py-3.5">
                        <div className="font-semibold text-ink">{row.label}</div>
                        <div className="mt-0.5 font-mono text-[11px] text-muted">{row.field}</div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        <ChangeTypePill type={row.change_type} />
                      </td>
                      <td className="max-w-[260px] px-4 py-3.5">
                        <DiffCellValue field={row.field} value={row.before} tone="before" />
                      </td>
                      <td className="max-w-[260px] px-4 py-3.5">
                        <DiffCellValue field={row.field} value={row.after} tone="after" />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="p-8 text-center">
              <Activity className="mx-auto h-7 w-7 text-muted/60" />
              <p className="mt-2 text-sm font-semibold text-ink">No field-level diff recorded</p>
              <p className="mt-1 text-xs text-muted">
                This event did not modify tracked settings or before/after snapshot attributes. Check the technical context or metadata panel for additional details.
              </p>
            </div>
          )}
        </section>

        {/* Right Column: Technical Context + Related Events */}
        <div className="space-y-6">
          {/* Request & Technical Context Card */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex items-center gap-2 border-b border-line pb-3">
              <Server className="h-4 w-4 text-accent" />
              <h2 className="text-sm font-bold text-ink">Request &amp; Technical Context</h2>
            </div>

            <dl className="mt-4 space-y-3 text-xs">
              <div>
                <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Request ID</dt>
                <dd className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-line bg-bg/60 px-2.5 py-1.5">
                  <span className="truncate font-mono text-[11.5px] text-ink">
                    {detail.request_id || "—"}
                  </span>
                  {detail.request_id ? (
                    <button
                      type="button"
                      onClick={() => copyValue("request_id", detail.request_id!)}
                      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                    >
                      {copiedKey === "request_id" ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3 text-muted" />
                          Copy
                        </>
                      )}
                    </button>
                  ) : null}
                </dd>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <dt className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-muted">
                    <Globe className="h-3 w-3" />
                    IP Address
                  </dt>
                  <dd className="mt-1 font-mono text-xs font-medium text-ink">{detail.ip_address || "—"}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Entity Type</dt>
                  <dd className="mt-1 font-medium capitalize text-ink">
                    {detail.entity_type ? detail.entity_type.replace(/_/g, " ") : "—"}
                  </dd>
                </div>
              </div>

              {detail.entity_id ? (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">Entity Reference</dt>
                  <dd className="mt-1 flex items-center justify-between gap-2 rounded-lg border border-line bg-bg/60 px-2.5 py-1.5">
                    <span className="truncate font-mono text-[11.5px] text-ink">
                      {detail.entity_label ? `${detail.entity_label} (${detail.entity_id})` : detail.entity_id}
                    </span>
                    {entityLink ? (
                      <Link
                        href={entityLink.href}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
                      >
                        Open
                        <ExternalLink className="h-3 w-3" />
                      </Link>
                    ) : null}
                  </dd>
                </div>
              ) : null}

              {detail.user_agent ? (
                <div>
                  <dt className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                    Device / User Agent
                  </dt>
                  <dd className="mt-1 break-all rounded-lg border border-line bg-bg/50 p-2.5 font-mono text-[11px] leading-relaxed text-muted">
                    {detail.user_agent}
                  </dd>
                </div>
              ) : null}

              {hasMetadata ? (
                <div className="border-t border-line pt-3">
                  <button
                    type="button"
                    onClick={() => setShowRawMetadata((v) => !v)}
                    className="flex w-full cursor-pointer items-center justify-between text-left text-xs font-semibold text-ink hover:text-accent"
                  >
                    <span>Scrubbed Metadata Payload</span>
                    {showRawMetadata ? (
                      <ChevronDown className="h-4 w-4 text-muted" />
                    ) : (
                      <ChevronRight className="h-4 w-4 text-muted" />
                    )}
                  </button>
                  {showRawMetadata ? (
                    <pre className="mt-2 max-h-64 overflow-auto rounded-xl border border-line bg-bg/70 p-3 font-mono text-[11px] leading-relaxed text-ink">
                      {JSON.stringify(detail.metadata, null, 2)}
                    </pre>
                  ) : null}
                </div>
              ) : null}
            </dl>
          </section>

          {/* Related Entity Timeline Card */}
          <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-accent" />
                <h2 className="text-sm font-bold text-ink">Related Entity Timeline</h2>
              </div>
              <span className="text-xs text-muted">{detail.related_events.length}</span>
            </div>

            {detail.related_events.length === 0 ? (
              <p className="mt-4 text-xs text-muted">No other recent audit events recorded for this entity.</p>
            ) : (
              <div className="mt-3 divide-y divide-line">
                {detail.related_events.map((ev) => {
                  const evSev = severityBadgeProps(ev.severity);
                  return (
                    <Link
                      key={ev.id}
                      href={`/settings/activity/${ev.id}`}
                      className="group flex items-start justify-between gap-3 py-3 transition hover:bg-surface-muted/40"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-xs font-semibold text-ink group-hover:text-accent">
                            {humanizeAction(ev.action)}
                          </span>
                          <StatusBadge status={evSev.status} label={evSev.label} className="text-[10px]" />
                        </div>
                        <p className="text-[11px] text-muted">
                          {ev.actor_name || "System"} &middot; {formatDateTimeIST(ev.created_at)}
                        </p>
                        {Number(ev.changed_fields_count ?? 0) > 0 ? (
                          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            {ev.changed_fields_count}{" "}
                            {ev.changed_fields_count === 1 ? "field changed" : "fields changed"}
                          </p>
                        ) : null}
                      </div>
                      <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-muted transition group-hover:translate-x-0.5 group-hover:text-accent" />
                    </Link>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
