"use client";

import { HeaderKpiChips, StatusBadge, notify } from "@selfx/ui";
import {
  CheckCircle2,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Warehouse,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import {
  centralSupplyFetch,
  type CentralSupplyOverview,
  type MemberEnrollmentRow,
} from "../_central-supply/central-supply-api";

function StoreEnrollmentsInner() {
  const params = useSearchParams();
  const whQuery = params.get("warehouse") || "all";

  const [data, setData] = useState<CentralSupplyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, MemberEnrollmentRow>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [filterMode, setFilterMode] = useState<"all" | "enrolled" | "independent">("all");
  const [search, setSearch] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>("/api/v1/organization/central-supply/overview");
      setData(ov);
      const next: Record<string, MemberEnrollmentRow> = {};
      for (const m of ov.member_stores) next[m.member_store_id] = m;
      setDrafts(next);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Could not load member store enrollments.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const members = useMemo(() => data?.member_stores ?? [], [data]);
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      const d = drafts[m.member_store_id] ?? m;
      if (filterMode === "enrolled" && d.enrollment_mode === "own_only") return false;
      if (filterMode === "independent" && d.enrollment_mode !== "own_only") return false;
      if (whQuery !== "all" && d.enrollment_mode !== "own_only" && d.org_warehouse_id !== whQuery) return false;
      if (!q) return true;
      return (
        m.member_store_name.toLowerCase().includes(q) ||
        m.member_business_name.toLowerCase().includes(q) ||
        (m.member_city || "").toLowerCase().includes(q) ||
        (m.member_gstin || "").toLowerCase().includes(q)
      );
    });
  }, [members, drafts, filterMode, whQuery, search]);

  async function saveRow(storeId: string) {
    const row = drafts[storeId];
    if (!row) return;
    const whId = row.org_warehouse_id || data?.warehouses[0]?.id;
    if (!whId) {
      notify.error("Create at least one Organization Central Warehouse first.");
      return;
    }
    setSavingId(storeId);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>("/api/v1/organization/central-supply/enrollments", {
        method: "PUT",
        body: JSON.stringify({
          org_warehouse_id: whId,
          member_tenant_id: row.member_tenant_id,
          member_store_id: row.member_store_id,
          enrollment_mode: row.enrollment_mode,
          pricing_mode: row.pricing_mode,
          markup_bps: Number(row.markup_bps || 0),
          auto_approve_indents: Boolean(row.auto_approve_indents),
        }),
      });
      setData(ov);
      const next: Record<string, MemberEnrollmentRow> = {};
      for (const m of ov.member_stores) next[m.member_store_id] = m;
      setDrafts(next);
      notify.success(`Saved warehouse enrollment for ${row.member_store_name}.`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not save store enrollment.");
    } finally {
      setSavingId(null);
    }
  }

  const regimeBadge = (cls: string) => {
    if (cls === "delivery_challan") return <StatusBadge status="active" label="Delivery Challan · 0% GST" />;
    if (cls === "distinct_person_igst") return <StatusBadge status="warning" label="Distinct Person · IGST" />;
    return <StatusBadge status="info" label="Inter-Entity B2B GST" />;
  };

  return (
    <div className="space-y-5">
      {/* Unified Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Store size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              Member Store Enrollment
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">
              Select which member stores opt into Organization Central Warehouses (replenishment, direct online fulfillment, or both) while keeping remaining stores 100% independent.
            </p>
            <HeaderKpiChips
              chips={[
                { label: "member stores", value: data?.stats.total_member_stores ?? 0, icon: <Store size={12} />, tone: "neutral" },
                { label: "opted-in", value: data?.stats.enrolled_member_stores ?? 0, icon: <CheckCircle2 size={12} />, tone: "ok" },
                { label: "own warehouse", value: data?.stats.independent_member_stores ?? 0, icon: <ShieldCheck size={12} />, tone: "warn" },
                { label: "central hubs", value: data?.stats.warehouses ?? 0, icon: <Warehouse size={12} />, tone: "accent" },
              ]}
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Refresh
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
        <div className="inline-flex rounded-xl border border-line bg-bg p-1">
          {(
            [
              ["all", `All Stores (${members.length})`],
              ["enrolled", "Opted-In"],
              ["independent", "Own Warehouse Only"],
            ] as const
          ).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setFilterMode(k)}
              className={`h-8 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                filterMode === k ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="relative flex-1 max-w-sm">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search store name, city, GSTIN..."
            className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
          />
        </div>
      </div>

      {/* Enrollment Matrix Table */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {data && data.warehouses.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-semibold text-ink">No Central Warehouses available yet</p>
            <p className="text-xs text-muted">
              Create at least one Organization Central Warehouse before enrolling member stores.
            </p>
            <Link
              href="/organization/warehouses"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink"
            >
              Create Central Warehouse
            </Link>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  <th className="px-4 py-3">Member Store</th>
                  <th className="px-4 py-3">Auto Indian GST Regime</th>
                  <th className="px-4 py-3">Supply Mode</th>
                  <th className="px-4 py-3">Assigned Central Hub</th>
                  <th className="px-4 py-3">Transfer Pricing</th>
                  <th className="px-4 py-3 text-center">Auto-Approve</th>
                  <th className="px-4 py-3 text-right">Save</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {loading && filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-xs text-muted">
                      Loading member stores...
                    </td>
                  </tr>
                ) : filtered.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-10 text-center text-xs text-muted">
                      No member stores linked to this organization match this filter.
                    </td>
                  </tr>
                ) : (
                  filtered.map((m) => {
                    const row = drafts[m.member_store_id] ?? m;
                    const isOwn = row.enrollment_mode === "own_only";
                    return (
                      <tr key={m.member_store_id} className="align-middle hover:bg-surface-muted/30 transition">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-ink">{m.member_store_name}</div>
                          <div className="text-[11px] text-muted">
                            {m.member_business_name} · {m.member_state_code || "—"} {m.member_gstin ? `· ${m.member_gstin}` : ""}
                          </div>
                        </td>
                        <td className="px-4 py-3">{regimeBadge(m.gst_regime.classification)}</td>
                        <td className="px-4 py-3">
                          <select
                            value={row.enrollment_mode}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [m.member_store_id]: {
                                  ...row,
                                  enrollment_mode: e.target.value as MemberEnrollmentRow["enrollment_mode"],
                                },
                              }))
                            }
                            className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-2.5 text-xs font-medium text-ink outline-none focus:border-accent"
                          >
                            <option value="own_only">Own Warehouse Only (Independent)</option>
                            <option value="org_replenishment">Org Replenishment (Indents)</option>
                            <option value="org_online_fulfillment">Direct Online Fulfillment</option>
                            <option value="both">Both (Indents + Direct Online)</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <select
                            disabled={isOwn}
                            value={row.org_warehouse_id ?? data?.warehouses[0]?.id ?? ""}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [m.member_store_id]: { ...row, org_warehouse_id: e.target.value },
                              }))
                            }
                            className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent disabled:opacity-50"
                          >
                            {(data?.warehouses ?? []).map((w) => (
                              <option key={w.id} value={w.id}>
                                {w.name} ({w.code})
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-1.5">
                            <select
                              disabled={isOwn}
                              value={row.pricing_mode}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [m.member_store_id]: {
                                    ...row,
                                    pricing_mode: e.target.value as MemberEnrollmentRow["pricing_mode"],
                                  },
                                }))
                              }
                              className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent disabled:opacity-50"
                            >
                              <option value="at_cost">At Cost</option>
                              <option value="cost_plus_markup">Cost + Markup</option>
                              <option value="wholesale_price">Wholesale Price</option>
                            </select>
                            {row.pricing_mode === "cost_plus_markup" && !isOwn && (
                              <input
                                type="number"
                                min={0}
                                max={100}
                                step={0.5}
                                value={(row.markup_bps / 100).toString()}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [m.member_store_id]: {
                                      ...row,
                                      markup_bps: Math.round(Number(e.target.value || 0) * 100),
                                    },
                                  }))
                                }
                                title="Markup %"
                                className="h-9 w-16 rounded-xl border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent"
                              />
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-center">
                          <input
                            type="checkbox"
                            disabled={isOwn}
                            checked={Boolean(row.auto_approve_indents)}
                            onChange={(e) =>
                              setDrafts((prev) => ({
                                ...prev,
                                [m.member_store_id]: { ...row, auto_approve_indents: e.target.checked },
                              }))
                            }
                            className="h-4 w-4 cursor-pointer accent-accent"
                          />
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            disabled={savingId === m.member_store_id}
                            onClick={() => void saveRow(m.member_store_id)}
                            className="inline-flex h-8.5 cursor-pointer items-center rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
                          >
                            {savingId === m.member_store_id ? "Saving..." : "Save"}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function OrganizationEnrollmentsPage() {
  return (
    <Suspense fallback={<div className="p-8 text-sm text-muted">Loading store enrollments...</div>}>
      <StoreEnrollmentsInner />
    </Suspense>
  );
}
