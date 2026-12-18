"use client";

import { Button, StatusBadge, notify } from "@selfx/ui";
import { Building2, CheckCircle2, Plus, Truck, Warehouse, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

interface OrgEnrollment {
  id: string;
  org_warehouse_id: string;
  warehouse_name: string;
  warehouse_code: string;
  warehouse_city: string | null;
  enrollment_mode: string;
  pricing_mode: string;
}

interface OrgCatalogRow {
  id: string;
  org_warehouse_id: string;
  sku: string;
  name: string;
  cost_paise: number;
  wholesale_price_paise: number;
  available_qty: number;
}

interface OrgIndentRow {
  id: string;
  indent_number: string;
  status: string;
  supply_classification: string;
  document_number: string | null;
  eway_bill_no: string | null;
  total_paise: number;
  created_at: string;
  lines: Array<{
    id: string;
    sku: string;
    name_snapshot: string;
    requested_qty: number;
    dispatched_qty: number;
    received_qty: number;
  }>;
}

interface MemberOrgSupplyResponse {
  enrolled: boolean;
  organization_name?: string;
  enrollments: OrgEnrollment[];
  catalog: OrgCatalogRow[];
  indents: OrgIndentRow[];
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export function OrgCentralSupplyCard({ onChanged }: { onChanged?: () => void }) {
  const [supply, setSupply] = useState<MemberOrgSupplyResponse | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedWhId, setSelectedWhId] = useState("");
  const [selectedItemId, setSelectedItemId] = useState("");
  const [qty, setQty] = useState("10");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [receivingId, setReceivingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/v1/store/org-supply", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const json = await res.json().catch(() => null);
      const d = json?.data as MemberOrgSupplyResponse | undefined;
      if (!d) return;
      setSupply(d);
      if (d.enrolled && d.enrollments.length > 0) {
        setSelectedWhId((prev) => prev || d.enrollments[0].org_warehouse_id);
      }
      if (d.enrolled && d.catalog.length > 0) {
        setSelectedItemId((prev) => prev || d.catalog[0].id);
      }
    } catch {
      // Silently ignore on standalone stores
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!supply?.enrolled) {
    return null;
  }

  const canIndent = supply.enrollments.some(
    (e) => e.enrollment_mode === "org_replenishment" || e.enrollment_mode === "both",
  );
  const whCatalog = supply.catalog.filter((c) => !selectedWhId || c.org_warehouse_id === selectedWhId);

  async function submitIndent(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedWhId || !selectedItemId) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/store/org-supply/indents", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          org_warehouse_id: selectedWhId,
          notes: notes.trim() || null,
          lines: [{ org_catalog_item_id: selectedItemId, requested_qty: Number(qty || 1) }],
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not create stock indent.");
        return;
      }
      notify.success(`Indent ${json?.data?.indent_number ?? ""} submitted to ${supply?.organization_name ?? "Organization"}.`);
      setModalOpen(false);
      setNotes("");
      setQty("10");
      await load();
      onChanged?.();
    } finally {
      setSubmitting(false);
    }
  }

  async function confirmReceive(indentId: string) {
    setReceivingId(indentId);
    try {
      const res = await fetch(`/api/v1/store/org-supply/indents/${indentId}/receive`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || "Could not confirm GRN receipt.");
        return;
      }
      notify.success("GRN confirmed — stock credited to your store inventory.");
      await load();
      onChanged?.();
    } finally {
      setReceivingId(null);
    }
  }

  return (
    <div className="rounded-2xl border border-accent/30 bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent-ink">
            <Building2 className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-ink">
                Organization Central Warehouse Supply · {supply.organization_name}
              </h2>
              <StatusBadge status="active" label="Enrolled" />
            </div>
            <p className="text-xs text-muted">
              Linked hubs:{" "}
              {supply.enrollments.map((e) => `${e.warehouse_name} (${e.enrollment_mode.replaceAll("_", " ")})`).join(", ")}
            </p>
          </div>
        </div>
        {canIndent && (
          <Button variant="primary" onClick={() => setModalOpen(true)} disabled={supply.catalog.length === 0}>
            <Plus className="h-4 w-4" />
            Request Stock from Org Hub
          </Button>
        )}
      </div>

      {supply.indents.length > 0 && (
        <div className="mt-4 space-y-2 border-t border-line pt-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">
            Recent Organization Indents ({supply.indents.length})
          </p>
          <div className="space-y-2">
            {supply.indents.slice(0, 6).map((ind) => (
              <div
                key={ind.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3.5 py-2.5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-ink">{ind.indent_number}</span>
                    <StatusBadge status={ind.status} />
                    {ind.document_number && (
                      <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-muted">
                        {ind.document_number}
                      </span>
                    )}
                    <span className="text-xs font-semibold text-ink">
                      ₹{(Number(ind.total_paise || 0) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    {ind.lines.map((l) => `${l.name_snapshot} × ${l.requested_qty}`).join(" · ")}
                  </p>
                </div>

                {ind.status === "dispatched" && (
                  <Button
                    variant="primary"
                    disabled={receivingId === ind.id}
                    onClick={() => void confirmReceive(ind.id)}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {receivingId === ind.id ? "Receiving..." : "Confirm GRN Receipt"}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 text-base font-bold text-ink">
                <Warehouse className="h-4 w-4 text-accent-ink" />
                Request Stock from Organization Hub
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer text-muted hover:text-ink">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={submitIndent} className="mt-4 space-y-3">
              <label className="block text-xs font-semibold text-ink">
                Organization Central Warehouse *
                <select
                  required
                  value={selectedWhId}
                  onChange={(e) => {
                    const nextWh = e.target.value;
                    setSelectedWhId(nextWh);
                    const first = supply.catalog.find((c) => c.org_warehouse_id === nextWh);
                    setSelectedItemId(first?.id ?? "");
                  }}
                  className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                >
                  {supply.enrollments.map((enr) => (
                    <option key={enr.org_warehouse_id} value={enr.org_warehouse_id}>
                      {enr.warehouse_name} ({enr.warehouse_code})
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-semibold text-ink">
                Central Catalog Item *
                <select
                  required
                  value={selectedItemId}
                  onChange={(e) => setSelectedItemId(e.target.value)}
                  className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                >
                  {whCatalog.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.sku}) — Avail: {Math.max(0, Number(c.available_qty))}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs font-semibold text-ink">
                Quantity *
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
                  placeholder="Urgent restock for weekend"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={submitting}>
                  <Truck className="h-3.5 w-3.5" />
                  {submitting ? "Submitting..." : "Submit Indent"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
