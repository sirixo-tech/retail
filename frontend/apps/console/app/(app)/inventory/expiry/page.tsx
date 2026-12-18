"use client";

import { HeaderKpiChips, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  PackageX,
  RefreshCw,
  Search,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

interface WarehouseOption {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
}

interface BatchRow {
  id: string;
  store_item_id: string;
  product_name: string;
  sku: string;
  batch_number: string;
  mfg_date?: string | null;
  expiry_date?: string | null;
  qty_remaining: number;
  unit_cost_paise?: number;
  days_to_expiry: number | null;
  bucket: "expired" | "critical_7d" | "warning_30d" | "upcoming_90d" | "healthy";
}

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function parseCalendarDay(raw: string): Date | null {
  const isoDay = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw.trim());
  if (isoDay) {
    return new Date(Number(isoDay[1]), Number(isoDay[2]) - 1, Number(isoDay[3]));
  }
  const dt = new Date(raw);
  if (Number.isNaN(dt.getTime())) return null;
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
}

function bucketFromDays(days: number | null): BatchRow["bucket"] {
  if (days === null) return "healthy";
  if (days < 0) return "expired";
  if (days <= 7) return "critical_7d";
  if (days <= 30) return "warning_30d";
  if (days <= 90) return "upcoming_90d";
  return "healthy";
}

function computeBucket(
  expiryDate?: string | null,
  backendDays?: unknown,
): { days: number | null; bucket: BatchRow["bucket"] } {
  if (typeof backendDays === "number" && Number.isFinite(backendDays)) {
    const days = Math.round(backendDays);
    return { days, bucket: bucketFromDays(days) };
  }
  if (!expiryDate) return { days: null, bucket: "healthy" };
  const expDay = parseCalendarDay(expiryDate);
  if (!expDay) return { days: null, bucket: "healthy" };
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diff = Math.round((expDay.getTime() - today.getTime()) / 86400000);
  return { days: diff, bucket: bucketFromDays(diff) };
}

export default function BatchExpiryControlPage() {
  const [warehouses, setWarehouses] = useState<WarehouseOption[]>([]);
  const [selectedWh, setSelectedWh] = useState("");
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [bucket, setBucket] = useState<"all" | BatchRow["bucket"]>("all");
  const [search, setSearch] = useState("");
  const [writeOffTarget, setWriteOffTarget] = useState<BatchRow | null>(null);
  const [writeOffQty, setWriteOffQty] = useState("");
  const [writeOffReason, setWriteOffReason] = useState("Expired stock write-off");
  const [writingOff, setWritingOff] = useState(false);
  const [recallTarget, setRecallTarget] = useState<BatchRow | null>(null);
  const [recallReason, setRecallReason] = useState("Manufacturer safety recall");
  const [recalling, setRecalling] = useState(false);

  useEffect(() => {
    void Promise.all([
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([whBody, stBody]) => {
        const whList: WarehouseOption[] = Array.isArray(whBody?.data?.warehouses)
          ? whBody.data.warehouses
          : Array.isArray(whBody?.data)
            ? whBody.data
            : [];
        const stList: WarehouseOption[] = Array.isArray(stBody?.data?.stores)
          ? stBody.data.stores
          : Array.isArray(stBody?.data)
            ? stBody.data
            : [];
        const merged = new Map<string, WarehouseOption>();
        for (const w of whList) merged.set(w.id, { ...w, location_role: "warehouse" });
        for (const s of stList) {
          if (!merged.has(s.id)) merged.set(s.id, { ...s, location_role: s.location_role || "store" });
        }
        const list = Array.from(merged.values());
        if (list.length > 0) {
          setWarehouses(list);
          setSelectedWh(list[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch(() => {
        notify.error("Could not load warehouses and stores.");
        setLoading(false);
      });
  }, []);

  async function loadBatches(whId: string) {
    if (!whId) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/reports/v2/expiry?store_id=${encodeURIComponent(whId)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Could not load batch & expiry ledger.");
        setBatches([]);
        return;
      }
      const rows = body?.data?.rows ?? body?.data?.batches ?? body?.data ?? [];
      if (Array.isArray(rows)) {
        const inactiveStatuses = new Set(["recalled", "quarantined", "depleted", "written_off"]);
        const mapped: BatchRow[] = rows
          .filter((r: any) => {
            const st = String(r.status ?? "active").toLowerCase();
            if (inactiveStatuses.has(st)) return false;
            const qtyRem = Number(r.qty_remaining ?? r.on_hand ?? r.qty ?? 0);
            return qtyRem > 0;
          })
          .map((r: any) => {
            const exp = r.expiry_date ?? r.expires_at ?? null;
            const rawDays =
              typeof r.days_to_expiry === "number"
                ? r.days_to_expiry
                : typeof r.days_left === "number"
                  ? r.days_left
                  : undefined;
            const { days, bucket: computed } = computeBucket(exp, rawDays);
            return {
              id: String(r.id ?? `${r.store_item_id}-${r.batch_number}`),
              store_item_id: String(r.store_item_id ?? r.item_id ?? ""),
              product_name: String(r.product_name ?? r.item_name ?? r.name ?? "Product"),
              sku: String(r.sku ?? ""),
              batch_number: String(r.batch_number ?? r.batch_code ?? "BATCH"),
              mfg_date: r.mfg_date ?? null,
              expiry_date: exp,
              qty_remaining: Number(r.qty_remaining ?? r.on_hand ?? r.qty ?? 0),
              unit_cost_paise: Number(r.unit_cost_paise ?? r.cost_paise ?? 0),
              days_to_expiry: days,
              bucket: computed,
            };
          });
        // Sort FEFO (First Expired, First Out)
        mapped.sort((a, b) => (a.days_to_expiry ?? 99999) - (b.days_to_expiry ?? 99999));
        setBatches(mapped);
      } else {
        setBatches([]);
      }
    } catch {
      notify.error("Network error while loading batch & expiry ledger.");
      setBatches([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (selectedWh) void loadBatches(selectedWh);
  }, [selectedWh]);

  const counts = useMemo(
    () => ({
      expired: batches.filter((b) => b.bucket === "expired").length,
      critical7: batches.filter((b) => b.bucket === "critical_7d").length,
      warn30: batches.filter((b) => b.bucket === "warning_30d").length,
      healthy: batches.filter((b) => b.bucket === "healthy" || b.bucket === "upcoming_90d").length,
    }),
    [batches],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches.filter((b) => {
      if (bucket !== "all" && b.bucket !== bucket) return false;
      if (!q) return true;
      return (
        b.product_name.toLowerCase().includes(q) ||
        b.sku.toLowerCase().includes(q) ||
        b.batch_number.toLowerCase().includes(q)
      );
    });
  }, [batches, bucket, search]);

  async function handleWriteOff() {
    if (!writeOffTarget || !selectedWh || writingOff) return;
    if (!writeOffTarget.store_item_id) {
      notify.error("Batch is missing a linked store item ID. Refresh the page and try again.");
      return;
    }
    const qty = Number(writeOffQty);
    if (!Number.isFinite(qty) || qty <= 0) {
      notify.error("Enter a positive quantity to write off.");
      return;
    }
    if (qty > writeOffTarget.qty_remaining + 0.0001) {
      notify.error(`Quantity cannot exceed remaining batch stock (${writeOffTarget.qty_remaining}).`);
      return;
    }
    setWritingOff(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${selectedWh}/adjustments`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({
          store_item_id: writeOffTarget.store_item_id,
          batch_id: writeOffTarget.id,
          qty_delta: -Math.abs(qty),
          adjustment_type: "waste",
          reason_code: "expired",
          notes: writeOffReason.trim() || "Expired stock write-off",
          reason: `Expiry write-off (${writeOffTarget.batch_number}): ${writeOffReason.trim() || "Expired stock write-off"}`,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        const targetId = writeOffTarget.id;
        const targetBatchNo = writeOffTarget.batch_number;
        const nextRemaining = Math.max(0, Number((writeOffTarget.qty_remaining - qty).toFixed(3)));
        setBatches((prev) =>
          nextRemaining <= 0.0001
            ? prev.filter((item) => item.id !== targetId)
            : prev.map((item) => (item.id === targetId ? { ...item, qty_remaining: nextRemaining } : item)),
        );
        setWriteOffTarget(null);
        notify.success(`Wrote off ${qty} units from batch ${targetBatchNo}.`);
        await loadBatches(selectedWh);
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Could not post batch write-off.");
      }
    } catch {
      notify.error("Network error while posting batch write-off. Please try again.");
    } finally {
      setWritingOff(false);
    }
  }

  async function handleRecall() {
    if (!recallTarget || recalling || !recallReason.trim()) return;
    setRecalling(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/inventory/batches/${recallTarget.id}/recall`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify({ reason: recallReason.trim() }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        const targetId = recallTarget.id;
        const targetBatchNo = recallTarget.batch_number;
        setRecallTarget(null);
        setBatches((prev) => prev.filter((item) => item.id !== targetId));
        notify.success(`Batch ${targetBatchNo} recalled & quarantined from sale.`);
        if (selectedWh) {
          await loadBatches(selectedWh);
        }
      } else {
        notify.error(body?.error?.message ?? body?.message ?? "Could not recall batch.");
      }
    } catch {
      notify.error("Network error while recalling batch. Please try again.");
    } finally {
      setRecalling(false);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Batch & Expiry Control"
        description="Track warehouse batch expiry buckets, enforce FEFO (First-Expired, First-Out) pick order, and process near-expiry write-offs."
        aside={
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5">
              <Warehouse size={14} className="text-ink-2" />
              <select
                value={selectedWh}
                onChange={(e) => setSelectedWh(e.target.value)}
                className="bg-transparent text-xs font-medium text-ink focus:outline-none"
              >
                {warehouses.length === 0 && <option value="">No locations</option>}
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} {w.location_role === "warehouse" ? "(Warehouse)" : "(Store)"}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void loadBatches(selectedWh)}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        }
      />

      <HeaderKpiChips
        chips={[
          { label: "expired", value: counts.expired, tone: counts.expired > 0 ? "danger" : "neutral", icon: <PackageX size={13} /> },
          { label: "expiring ≤ 7 days", value: counts.critical7, tone: counts.critical7 > 0 ? "warn" : "neutral", icon: <AlertTriangle size={13} /> },
          { label: "expiring ≤ 30 days", value: counts.warn30, tone: counts.warn30 > 0 ? "info" : "neutral", icon: <CalendarClock size={13} /> },
          { label: "healthy batches", value: counts.healthy, tone: "ok", icon: <CheckCircle2 size={13} /> },
        ]}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "all", label: "All Batches" },
              { id: "expired", label: "Expired" },
              { id: "critical_7d", label: "≤ 7 Days (FEFO Priority)" },
              { id: "warning_30d", label: "≤ 30 Days" },
              { id: "upcoming_90d", label: "≤ 90 Days" },
              { id: "healthy", label: "Healthy" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setBucket(t.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition cursor-pointer ${
                bucket === t.id ? "bg-accent text-accent-ink" : "bg-bg text-ink-2 hover:text-ink"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search product, SKU, batch..."
            className="h-9 w-56 rounded-xl border border-line bg-bg pl-8 pr-3 text-xs text-ink placeholder:text-ink-3 focus:border-accent focus:outline-none"
          />
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-10 text-center text-sm text-ink-2">
          Loading batch &amp; expiry ledger...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <CalendarClock className="mx-auto h-9 w-9 text-ink-3" />
          <h3 className="mt-3 text-sm font-semibold text-ink">No batches in this bucket</h3>
          <p className="mt-1 text-xs text-ink-2">
            Batches received via GRN with expiry dates appear here sorted by FEFO priority.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-line bg-surface-muted/60 text-[11px] uppercase tracking-wider text-ink-2">
              <tr>
                <th className="px-4 py-3 font-semibold">FEFO Rank</th>
                <th className="px-4 py-3 font-semibold">Product &amp; SKU</th>
                <th className="px-4 py-3 font-semibold">Batch #</th>
                <th className="px-4 py-3 font-semibold">Expiry Date</th>
                <th className="px-4 py-3 font-semibold">Qty Remaining</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.map((b, idx) => (
                <tr key={b.id} className="hover:bg-surface-muted/40">
                  <td className="px-4 py-3 font-mono text-[11px] text-ink-2">#{idx + 1}</td>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-ink">{b.product_name}</div>
                    <div className="text-[11px] text-ink-2">{b.sku}</div>
                  </td>
                  <td className="px-4 py-3 font-mono font-medium text-ink">{b.batch_number}</td>
                  <td className="px-4 py-3 text-ink">
                    {b.expiry_date ? new Date(b.expiry_date).toLocaleDateString("en-IN") : "—"}
                    {b.days_to_expiry !== null && (
                      <span
                        className={`ml-1.5 text-[11px] ${
                          b.days_to_expiry < 0
                            ? "font-semibold text-danger"
                            : b.days_to_expiry === 0
                              ? "font-semibold text-warn"
                              : "text-ink-2"
                        }`}
                      >
                        (
                        {b.days_to_expiry < 0
                          ? `${Math.abs(b.days_to_expiry)}d ago`
                          : b.days_to_expiry === 0
                            ? "Expires today"
                            : `in ${b.days_to_expiry}d`}
                        )
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-semibold text-ink tabular-nums">{b.qty_remaining}</td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      status={
                        b.bucket === "expired"
                          ? "expired"
                          : b.bucket === "critical_7d"
                            ? "expiring_soon"
                            : b.bucket === "warning_30d"
                              ? "in_transit"
                              : "active"
                      }
                      label={
                        b.bucket === "expired"
                          ? "Expired"
                          : b.bucket === "critical_7d"
                            ? b.days_to_expiry === 0
                              ? "Expires Today"
                              : "FEFO Urgent"
                            : b.bucket === "warning_30d"
                              ? "Near Expiry"
                              : b.bucket === "upcoming_90d"
                                ? "≤ 90 Days"
                                : "Healthy"
                      }
                    />
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRecallTarget(b);
                          setRecallReason("Manufacturer safety recall");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-warn/40 bg-warn-soft/50 px-2.5 py-1 text-[11px] font-medium text-warn hover:opacity-90 cursor-pointer"
                      >
                        <AlertTriangle size={12} /> Recall
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWriteOffTarget(b);
                          setWriteOffQty(String(b.qty_remaining));
                          setWriteOffReason("Expired stock write-off");
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-danger/40 bg-danger-soft/50 px-2.5 py-1 text-[11px] font-medium text-danger hover:opacity-90 cursor-pointer"
                      >
                        <Trash2 size={12} /> Write Off
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {writeOffTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-ink">Write Off Batch {writeOffTarget.batch_number}</h2>
              <button
                type="button"
                aria-label="Close write-off dialog"
                onClick={() => setWriteOffTarget(null)}
                className="text-ink-2 hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-ink-2">
              Deducts expired or unsellable stock for <strong className="text-ink">{writeOffTarget.product_name}</strong>{" "}
              from the warehouse ledger.
            </p>
            <label className="block text-xs font-medium text-ink">
              Quantity to Write Off (max {writeOffTarget.qty_remaining})
              <input
                type="number"
                min="0.001"
                step="any"
                max={writeOffTarget.qty_remaining}
                value={writeOffQty}
                onChange={(e) => setWriteOffQty(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-medium text-ink">
              Reason
              <input
                type="text"
                value={writeOffReason}
                onChange={(e) => setWriteOffReason(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={writingOff}
                onClick={() => setWriteOffTarget(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={writingOff}
                onClick={() => void handleWriteOff()}
                className="rounded-xl bg-danger px-4 py-2 text-xs font-semibold text-white hover:opacity-95 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {writingOff ? "Writing off..." : "Confirm Write-Off"}
              </button>
            </div>
          </div>
        </div>
      )}

      {recallTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-ink">Recall Batch {recallTarget.batch_number}</h2>
              <button
                type="button"
                aria-label="Close recall dialog"
                onClick={() => setRecallTarget(null)}
                className="text-ink-2 hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <p className="text-xs text-ink-2">
              Quarantines batch <strong className="text-ink">{recallTarget.batch_number}</strong> (
              {recallTarget.product_name}) and immediately blocks it from POS billing, online store allocation, and FEFO
              picking.
            </p>
            <label className="block text-xs font-medium text-ink">
              Recall Reason *
              <input
                type="text"
                value={recallReason}
                onChange={(e) => setRecallReason(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={recalling}
                onClick={() => setRecallTarget(null)}
                className="rounded-xl border border-line bg-surface px-4 py-2 text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={recalling || !recallReason.trim()}
                onClick={() => void handleRecall()}
                className="rounded-xl bg-danger px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-50 cursor-pointer"
              >
                {recalling ? "Recalling..." : "Confirm Batch Recall"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
