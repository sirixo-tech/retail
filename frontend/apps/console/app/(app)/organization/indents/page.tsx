"use client";

import { HeaderKpiChips, StatusBadge, notify } from "@selfx/ui";
import {
  CheckCircle2,
  ClipboardList,
  Plus,
  RefreshCw,
  ShoppingBag,
  Truck,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  centralSupplyFetch,
  formatInr,
  type CentralSupplyOverview,
} from "../_central-supply/central-supply-api";

export default function OrganizationIndentsPage() {
  const [data, setData] = useState<CentralSupplyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [ewayByIndent, setEwayByIndent] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create Indent Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [memberStoreId, setMemberStoreId] = useState("");
  const [catalogId, setCatalogId] = useState("");
  const [qty, setQty] = useState("10");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>("/api/v1/organization/central-supply/overview");
      setData(ov);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Could not load stock indents.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const enrolledMembers = useMemo(
    () => (data?.member_stores ?? []).filter((m) => m.enrollment_mode === "org_replenishment" || m.enrollment_mode === "both"),
    [data],
  );

  const indents = useMemo(() => {
    const list = data?.indents ?? [];
    if (statusFilter === "all") return list;
    return list.filter((i) => i.status === statusFilter);
  }, [data, statusFilter]);

  async function handleCreateIndent(e: FormEvent) {
    e.preventDefault();
    const member = enrolledMembers.find((m) => m.member_store_id === memberStoreId);
    if (!member || !member.org_warehouse_id || !catalogId) {
      notify.error("Choose an enrolled member store and central SKU.");
      return;
    }
    setSaving(true);
    try {
      await centralSupplyFetch("/api/v1/organization/central-supply/indents", {
        method: "POST",
        body: JSON.stringify({
          org_warehouse_id: member.org_warehouse_id,
          member_tenant_id: member.member_tenant_id,
          member_store_id: member.member_store_id,
          notes: notes.trim() || null,
          lines: [{ org_catalog_item_id: catalogId, requested_qty: Number(qty || 1) }],
        }),
      });
      setModalOpen(false);
      setNotes("");
      setQty("10");
      notify.success("Stock indent created.");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not create stock indent.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTransition(indentId: string, status: string) {
    setBusyId(indentId);
    try {
      await centralSupplyFetch(`/api/v1/organization/central-supply/indents/${indentId}/transition`, {
        method: "POST",
        body: JSON.stringify({
          status,
          eway_bill_no: ewayByIndent[indentId]?.trim() || null,
        }),
      });
      notify.success(`Indent moved to ${status}.`);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not transition indent.");
    } finally {
      setBusyId(null);
    }
  }

  const regimeBadge = (cls: string) => {
    if (cls === "delivery_challan") return <StatusBadge status="active" label="Delivery Challan · 0% GST" />;
    if (cls === "distinct_person_igst") return <StatusBadge status="warning" label="Distinct Person · IGST" />;
    return <StatusBadge status="info" label="Inter-Entity B2B GST" />;
  };

  return (
    <div className="space-y-6">
      {/* Unified Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Truck size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              Indents & Direct Orders
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">
              Approve & dispatch GST-compliant member store replenishment indents and monitor direct-to-customer online orders fulfilled from central hubs.
            </p>
            <HeaderKpiChips
              chips={[
                { label: "total indents", value: data?.indents.length ?? 0, icon: <ClipboardList size={12} />, tone: "neutral" },
                { label: "open indents", value: data?.stats.open_indents ?? 0, icon: <Truck size={12} />, tone: "warn" },
                { label: "direct online orders", value: data?.stats.direct_online_orders ?? 0, icon: <ShoppingBag size={12} />, tone: "accent" },
              ]}
            />
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
          <button
            type="button"
            disabled={enrolledMembers.length === 0 || (data?.catalog.length ?? 0) === 0}
            onClick={() => {
              setMemberStoreId(enrolledMembers[0]?.member_store_id ?? "");
              setCatalogId(data?.catalog[0]?.id ?? "");
              setModalOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-50 cursor-pointer"
          >
            <Plus size={15} />
            Create Stock Indent
          </button>
        </div>
      </div>

      {/* Status Filter Strip */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-line bg-surface p-2.5 shadow-2xs">
        {["all", "requested", "approved", "dispatched", "received", "cancelled"].map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`h-8 rounded-xl px-3 text-xs font-semibold capitalize transition cursor-pointer ${
              statusFilter === st ? "bg-accent text-accent-ink shadow-2xs" : "text-muted hover:bg-surface-muted hover:text-ink"
            }`}
          >
            {st}
          </button>
        ))}
      </div>

      {/* Indents List */}
      <div className="space-y-3">
        {loading && indents.length === 0 ? (
          <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-muted">
            Loading stock indents...
          </div>
        ) : indents.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface p-10 text-center text-xs text-muted">
            No stock indents in this state yet. Enroll member stores and create an indent to dispatch stock with automatic Indian GST classification.
          </div>
        ) : (
          indents.map((ind) => (
            <div key={ind.id} className="rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-bold text-ink">{ind.indent_number}</span>
                    <StatusBadge status={ind.status} />
                    {regimeBadge(ind.supply_classification)}
                    {ind.document_number && (
                      <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                        Doc: {ind.document_number}
                      </span>
                    )}
                    {ind.eway_bill_no && (
                      <span className="rounded-md bg-surface-muted px-2 py-0.5 font-mono text-[11px] text-muted">
                        EWB: {ind.eway_bill_no}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-xs text-muted">
                    {ind.org_warehouse_name} → <strong className="text-ink">{ind.member_store_name}</strong> · Subtotal{" "}
                    {formatInr(ind.subtotal_paise)}
                    {ind.igst_paise > 0 ? ` + IGST ${formatInr(ind.igst_paise)}` : ""}
                    {ind.cgst_paise > 0 ? ` + CGST ${formatInr(ind.cgst_paise)} + SGST ${formatInr(ind.sgst_paise)}` : ""}
                    {" · "}Total <strong className="text-ink">{formatInr(ind.total_paise)}</strong>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {ind.status === "requested" && (
                    <button
                      type="button"
                      disabled={busyId === ind.id}
                      onClick={() => void handleTransition(ind.id, "approved")}
                      className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-95"
                    >
                      <CheckCircle2 size={13.5} />
                      Approve
                    </button>
                  )}
                  {["approved", "picking", "packed"].includes(ind.status) && (
                    <>
                      <input
                        value={ewayByIndent[ind.id] ?? ""}
                        onChange={(e) => setEwayByIndent((p) => ({ ...p, [ind.id]: e.target.value }))}
                        placeholder="Optional E-Way Bill #"
                        className="h-8.5 w-40 rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        disabled={busyId === ind.id}
                        onClick={() => void handleTransition(ind.id, "dispatched")}
                        className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-95"
                      >
                        <Truck size={13.5} />
                        Dispatch Stock
                      </button>
                    </>
                  )}
                  {ind.status === "dispatched" && (
                    <button
                      type="button"
                      disabled={busyId === ind.id}
                      onClick={() => void handleTransition(ind.id, "received")}
                      className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                    >
                      <ClipboardList size={13.5} />
                      Confirm GRN Received
                    </button>
                  )}
                  {["requested", "approved", "picking", "packed"].includes(ind.status) && (
                    <button
                      type="button"
                      disabled={busyId === ind.id}
                      onClick={() => void handleTransition(ind.id, "cancelled")}
                      className="inline-flex h-8.5 cursor-pointer items-center rounded-xl border border-line bg-surface px-3 text-xs font-medium text-muted hover:text-rose-600"
                    >
                      Cancel
                    </button>
                  )}
                </div>
              </div>

              {ind.lines.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-2.5">
                  {ind.lines.map((ln) => (
                    <span
                      key={ln.id}
                      className="rounded-lg border border-line bg-bg px-2.5 py-1 text-xs text-ink"
                    >
                      <strong>{ln.name_snapshot}</strong> ({ln.sku}) × {ln.requested_qty} @ {formatInr(ln.unit_transfer_price_paise)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Phase 1B Direct-to-Customer Online Orders */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="border-b border-line px-5 py-4">
          <div className="flex items-center gap-2">
            <ShoppingBag size={16} className="text-accent" />
            <h2 className="text-sm font-bold text-ink">Direct-to-Customer Online Orders Fulfilled by Central Hubs</h2>
          </div>
          <p className="mt-0.5 text-xs text-muted">
            Customer online orders placed at opted-in member stores and fulfilled directly from Organization Central Warehouses with Bill-to-Ship-to settlement.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wide text-muted">
                <th className="px-4 py-2.5">Order #</th>
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Settlement Regime</th>
                <th className="px-4 py-2.5">Settlement Invoice #</th>
                <th className="px-4 py-2.5 text-right">Customer Total</th>
                <th className="px-4 py-2.5 text-right">Org Settlement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {(data?.direct_online_orders ?? []).length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-xs text-muted">
                    No direct online orders routed to Organization Central Warehouses yet.
                  </td>
                </tr>
              ) : (
                (data?.direct_online_orders ?? []).map((o) => (
                  <tr key={o.id} className="hover:bg-surface-muted/30">
                    <td className="px-4 py-3 font-mono font-semibold text-ink">{o.number}</td>
                    <td className="px-4 py-3 text-ink">{o.customer_name || "Customer"}</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={o.status} />
                    </td>
                    <td className="px-4 py-3 text-xs text-muted">{o.org_supply_settlement_type || "—"}</td>
                    <td className="px-4 py-3 font-mono text-xs text-ink">
                      {o.org_settlement_invoice_no || "Same-Entity Direct"}
                    </td>
                    <td className="px-4 py-3 text-right font-medium text-ink num">{formatInr(o.total_paise)}</td>
                    <td className="px-4 py-3 text-right font-bold text-accent num">
                      {formatInr(o.org_settlement_total_paise)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CREATE INDENT MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">Create Member Store Stock Indent</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer text-muted hover:text-ink">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleCreateIndent} className="mt-4 space-y-3">
              <label className="block text-xs font-semibold text-ink">
                Enrolled Member Store *
                <select
                  required
                  value={memberStoreId}
                  onChange={(e) => setMemberStoreId(e.target.value)}
                  className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                >
                  {enrolledMembers.map((m) => (
                    <option key={m.member_store_id} value={m.member_store_id}>
                      {m.member_store_name} ({m.gst_regime.label})
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold text-ink">
                Central Catalog SKU *
                <select
                  required
                  value={catalogId}
                  onChange={(e) => setCatalogId(e.target.value)}
                  className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                >
                  {(data?.catalog ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.canonical_sku}) — Avail: {Math.max(0, Number(c.on_hand) - Number(c.reserved))}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-xs font-semibold text-ink">
                Requested Quantity *
                <input
                  required
                  type="number"
                  min={1}
                  step={1}
                  value={qty}
                  onChange={(e) => setQty(e.target.value)}
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>
              <label className="block text-xs font-semibold text-ink">
                Notes
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Weekly replenishment batch"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-9 items-center rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? "Creating..." : "Create Indent"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
