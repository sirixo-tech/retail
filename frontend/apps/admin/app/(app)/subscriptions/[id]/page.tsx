"use client";

import { formatInr } from "@selfx/types";
import { ErrorStateBanner, StatusBadge } from "@selfx/ui";
import {
  ArrowLeft,
  Building2,
  Calendar,
  CreditCard,
  ExternalLink,
  FileText,
  Layers,
  Receipt,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, extractApiError } from "../../../lib/api";

interface SubDetail {
  id: string;
  tenant_id?: string;
  tenant: string;
  tenant_slug?: string;
  plan: string;
  plan_code?: string;
  cycle?: string;
  status: string;
  amount_paise: number;
  current_period_start?: string | null;
  current_period_end?: string | null;
  trial_ends_at?: string | null;
}

interface TenantExtra {
  id: string;
  name: string;
  email: string;
  slug: string;
  status: string;
  billing?: {
    invoiced_paise: number;
    collected_paise: number;
    outstanding_paise: number;
    invoices: { id: string; number: string; status: string; total_paise: number; created_at: string }[];
  };
  usage_limits?: Record<string, { current: number | null; limit: number | null }>;
  feature_access?: string[] | null;
}

function fmtDate(val?: string | null) {
  if (!val) return "—";
  const d = new Date(val);
  return Number.isNaN(d.getTime())
    ? "—"
    : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

export default function SubscriptionDetailPage() {
  const params = useParams();
  const id = String(params?.id ?? "");
  const [sub, setSub] = useState<SubDetail | null>(null);
  const [tenantExtra, setTenantExtra] = useState<TenantExtra | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; code?: string; requestId?: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await api<{ data?: SubDetail[] }>("/api/v1/platform/subscriptions");
      const found = (list?.data ?? []).find((r) => r.id === id) ?? null;
      if (!found) {
        setError({ message: "Subscription not found." });
        return;
      }
      setSub(found);
      if (found.tenant_id) {
        const tRes = await api<{ data?: TenantExtra }>(`/api/v1/platform/tenants/${found.tenant_id}`).catch(
          () => null,
        );
        if (tRes?.data) setTenantExtra(tRes.data);
      }
    } catch (e: unknown) {
      setError(extractApiError(e, "Failed to load subscription details."));
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-5xl space-y-5 pb-14">
      <Link
        href="/subscriptions"
        className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink"
      >
        <ArrowLeft size={14} />
        <span>Back to subscriptions</span>
      </Link>

      {error && (
        <ErrorStateBanner
          title="Could not load subscription"
          message={error.message}
          code={error.code}
          requestId={error.requestId}
          onRetry={() => void load()}
          retrying={loading}
        />
      )}

      {loading && !sub ? (
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-sm text-muted">
          Loading subscription details...
        </div>
      ) : sub ? (
        <>
          {/* Header Hero Card */}
          <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="flex flex-wrap items-start justify-between gap-4 p-6">
              <div className="flex items-center gap-4">
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-base font-semibold text-accent-ink shadow-xs">
                  {(sub.tenant || "T").slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h1 className="text-[22px] font-semibold tracking-tight text-ink">{sub.tenant}</h1>
                    <StatusBadge status={sub.status === "trialing" ? "trial" : sub.status} />
                  </div>
                  <p className="mt-0.5 text-xs text-muted">
                    {tenantExtra?.email || sub.tenant_slug || sub.id}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {sub.tenant_id && (
                  <Link
                    href={`/tenants/${sub.tenant_id}`}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95"
                  >
                    <Building2 size={14} />
                    Manage plan &amp; billing
                    <ExternalLink size={12} />
                  </Link>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 border-t border-line bg-surface-muted/40 px-6 py-4 sm:grid-cols-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Plan</p>
                <p className="mt-1 text-sm font-semibold text-ink">{sub.plan}</p>
                <p className="font-mono text-[11px] text-muted">{sub.plan_code || "—"}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Recurring Amount</p>
                <p className="mt-1 text-base font-semibold tabular-nums text-ink">
                  {formatInr(sub.amount_paise)}
                </p>
                <p className="text-[11px] capitalize text-muted">Billed {sub.cycle || "monthly"}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Trial Ends</p>
                <p className="mt-1 text-sm font-semibold text-ink">{fmtDate(sub.trial_ends_at)}</p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Renewal / Ends At</p>
                <p className="mt-1 text-sm font-semibold text-ink">{fmtDate(sub.current_period_end)}</p>
              </div>
            </div>
          </section>

          {/* Billing Summary + Usage vs Limits */}
          <div className="grid gap-5 lg:grid-cols-2">
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-2">
                <CreditCard size={15} className="text-accent" />
                <h2 className="text-[15px] font-semibold text-ink">Billing &amp; Invoices</h2>
              </div>

              {tenantExtra?.billing ? (
                <>
                  <div className="grid grid-cols-3 gap-3 text-center">
                    <div className="rounded-xl border border-line bg-bg/60 p-3">
                      <p className="text-[10.5px] font-semibold uppercase text-muted">Invoiced</p>
                      <p className="mt-1 text-sm font-semibold tabular-nums text-ink">
                        {formatInr(tenantExtra.billing.invoiced_paise)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg/60 p-3">
                      <p className="text-[10.5px] font-semibold uppercase text-muted">Collected</p>
                      <p className="mt-1 text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-300">
                        {formatInr(tenantExtra.billing.collected_paise)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg/60 p-3">
                      <p className="text-[10.5px] font-semibold uppercase text-muted">Outstanding</p>
                      <p className="mt-1 text-sm font-semibold tabular-nums text-rose-600 dark:text-rose-300">
                        {formatInr(tenantExtra.billing.outstanding_paise)}
                      </p>
                    </div>
                  </div>

                  <div className="divide-y divide-line rounded-xl border border-line">
                    {(tenantExtra.billing.invoices ?? []).slice(0, 8).map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between px-3.5 py-2.5 text-xs">
                        <div>
                          <p className="font-mono font-semibold text-ink">{inv.number}</p>
                          <p className="text-[11px] text-muted">{fmtDate(inv.created_at)}</p>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <StatusBadge status={inv.status} />
                          <span className="font-semibold tabular-nums text-ink">
                            {formatInr(inv.total_paise)}
                          </span>
                        </div>
                      </div>
                    ))}
                    {(tenantExtra.billing.invoices ?? []).length === 0 && (
                      <p className="p-4 text-center text-xs text-muted">No invoices issued yet.</p>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-xs text-muted">Billing ledger summary available via Store account view.</p>
              )}
            </section>

            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-center gap-2">
                <Layers size={15} className="text-accent" />
                <h2 className="text-[15px] font-semibold text-ink">Usage vs Plan Limits</h2>
              </div>

              {tenantExtra?.usage_limits ? (
                <div className="space-y-3">
                  {Object.entries(tenantExtra.usage_limits).map(([key, val]) => {
                    const cur = val?.current ?? 0;
                    const lim = val?.limit;
                    const pct = lim && lim > 0 ? Math.min(100, Math.round((cur / lim) * 100)) : 0;
                    return (
                      <div key={key} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium capitalize text-ink">{key.replace(/_/g, " ")}</span>
                          <span className="tabular-nums text-muted">
                            {cur} / {lim == null ? "Unlimited" : lim}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                          <div
                            className={`h-full rounded-full ${pct >= 90 ? "bg-rose-500" : "bg-accent"}`}
                            style={{ width: `${lim == null ? 15 : pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted">Usage metrics not available for this subscription.</p>
              )}

              {tenantExtra?.feature_access && tenantExtra.feature_access.length > 0 && (
                <div className="border-t border-line pt-3 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
                    <ShieldCheck size={13.5} className="text-emerald-600" />
                    <span>Module entitlements</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {tenantExtra.feature_access.map((m) => (
                      <span
                        key={m}
                        className="rounded-md border border-line bg-bg px-2 py-0.5 font-mono text-[11px] text-ink"
                      >
                        {m}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </section>
          </div>
        </>
      ) : null}
    </div>
  );
}
