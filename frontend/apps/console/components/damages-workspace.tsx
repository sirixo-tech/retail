"use client";

import { todayDateIST } from "@selfx/types";
import { confirmAction, DatePicker, DateRangePicker, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Ban,
  Check,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Search,
  Trash2,
  Truck,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { IconActionButton } from "./procurement/icon-action-button";

type StoreOption = { id: string; name: string; type?: string };
type SupplierOption = { id: string; name: string };
type BatchOpt = {
  id: string;
  batch_number: string;
  expiry_date?: string | null;
  qty_remaining: number;
};

type ProductOption = {
  id: string;
  name?: string;
  name_override?: string;
  sku?: string;
  on_hand?: number;
  stock?: number;
  cost_paise?: number;
  batches?: BatchOpt[];
};

type DamageRow = {
  id: string;
  return_number?: string;
  reference_no?: string;
  supplier_name?: string;
  store_name?: string;
  item_name?: string;
  sku?: string;
  request_type?: string;
  resolution_type?: string;
  status: string;
  qty: number;
  unit_cost_paise?: number;
  total_paise?: number;
  debit_note_number?: string | null;
  po_number?: string | null;
  reason?: string;
  notes?: string;
  created_at: string;
};

type DamageDraftLine = {
  store_item_id: string;
  name: string;
  sku: string;
  stock: number;
  qty: number;
  unit_cost_paise: number;
  batch_id?: string;
  batches?: BatchOpt[];
};

type DamageResolutionKind = "return" | "replacement" | "internal_spoilage";

type RetailerReturnStatus =
  | "dispatched_back"
  | "replacement_received"
  | "debit_note_issued"
  | "resolved"
  | "rejected";

const STATUS_LABELS: Record<string, string> = {
  requested: "Requested",
  written_off: "Written Off (Internal Spoilage)",
  supplier_acknowledged: "Supplier Acknowledged",
  pickup_scheduled: "Pickup Scheduled",
  dispatched_back: "Dispatched Back",
  replacement_dispatched: "Replacement Dispatched",
  replacement_received: "Replacement Received",
  debit_note_issued: "Debit Note Issued",
  resolved: "Resolved",
  rejected: "Rejected",
};

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format((paise || 0) / 100);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function normalizeRequestType(d: Pick<DamageRow, "request_type" | "resolution_type">): DamageResolutionKind {
  const raw = String(d.request_type || d.resolution_type || "return").toLowerCase();
  if (raw === "internal_spoilage") return "internal_spoilage";
  return raw === "replacement" ? "replacement" : "return";
}

function statusPillClasses(status: string): string {
  switch ((status || "requested").toLowerCase()) {
    case "resolved":
    case "replacement_received":
    case "debit_note_issued":
      return "bg-ok-soft text-ok";
    case "rejected":
    case "written_off":
      return "bg-danger-soft text-danger";
    case "dispatched_back":
    case "replacement_dispatched":
    case "pickup_scheduled":
    case "supplier_acknowledged":
      return "bg-info-soft text-info";
    default:
      return "bg-warn-soft text-warn";
  }
}

export function DamagesWorkspace({
  breadcrumb = "Inventory / Damages & Returns",
  defaultStoreId,
}: {
  breadcrumb?: string;
  defaultStoreId?: string;
}) {
  const [tab, setTab] = useState<"create" | "list">("list");
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [damages, setDamages] = useState<DamageRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Create form state
  const [date, setDate] = useState(() => todayDateIST());
  const [storeId, setStoreId] = useState(defaultStoreId || "");
  const [supplierId, setSupplierId] = useState("");
  const [supplierError, setSupplierError] = useState<string | null>(null);
  const [linkedPoId, setLinkedPoId] = useState<string | null>(null);
  const [resolutionType, setResolutionType] = useState<DamageResolutionKind>("return");
  const [segregateFromSellable, setSegregateFromSellable] = useState(true);
  const [note, setNote] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [productResults, setProductResults] = useState<ProductOption[]>([]);
  const [lines, setLines] = useState<DamageDraftLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // List filters
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [filterStore, setFilterStore] = useState("");
  const [filterSupplier, setFilterSupplier] = useState("");
  const [filterResolution, setFilterResolution] = useState<"" | DamageResolutionKind>("");
  const [filterStatus, setFilterStatus] = useState("");
  const [filterSearch, setFilterSearch] = useState("");

  const resolutionCounts = useMemo(() => {
    let returns = 0;
    let replacements = 0;
    let spoilage = 0;
    for (const d of damages) {
      const k = normalizeRequestType(d);
      if (k === "replacement") replacements++;
      else if (k === "internal_spoilage") spoilage++;
      else returns++;
    }
    return { all: damages.length, returns, replacements, spoilage };
  }, [damages]);

  const filteredDamages = useMemo(() => {
    return damages.filter((d) => {
      const day = String(d.created_at || "").slice(0, 10);
      if (filterFrom && day < filterFrom) return false;
      if (filterTo && day > filterTo) return false;
      if (filterStore && (d.store_name || "") !== filterStore) return false;
      if (filterSupplier && (d.supplier_name || "") !== filterSupplier) return false;
      if (filterResolution && normalizeRequestType(d) !== filterResolution) return false;
      if (filterStatus && (d.status || "requested") !== filterStatus) return false;
      if (filterSearch.trim()) {
        const q = filterSearch.toLowerCase();
        return (
          (d.return_number || "").toLowerCase().includes(q) ||
          (d.reference_no || "").toLowerCase().includes(q) ||
          (d.debit_note_number || "").toLowerCase().includes(q) ||
          (d.item_name || "").toLowerCase().includes(q) ||
          (d.sku || "").toLowerCase().includes(q) ||
          (d.supplier_name || "").toLowerCase().includes(q) ||
          (d.reason || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [
    damages,
    filterFrom,
    filterTo,
    filterStore,
    filterSupplier,
    filterResolution,
    filterStatus,
    filterSearch,
  ]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [whRes, stRes, supRes, dmgRes] = await Promise.all([
        fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/suppliers", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/procurement/return-replacements", {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);
      const whJson = whRes.ok ? await whRes.json() : null;
      const stJson = stRes.ok ? await stRes.json() : null;
      const whList: StoreOption[] = Array.isArray(whJson?.data?.warehouses)
        ? whJson.data.warehouses
        : Array.isArray(whJson?.data)
          ? whJson.data
          : [];
      const stList: StoreOption[] = Array.isArray(stJson?.data?.stores)
        ? stJson.data.stores
        : Array.isArray(stJson?.data)
          ? stJson.data
          : [];
      const locMap = new Map<string, StoreOption>();
      for (const w of whList) locMap.set(w.id, { ...w, type: "warehouse" });
      for (const s of stList) if (!locMap.has(s.id)) locMap.set(s.id, { ...s, type: "store" });
      const mergedLocs = Array.from(locMap.values());
      setStores(mergedLocs);
      if (mergedLocs.length > 0) {
        setStoreId((prev) => prev || defaultStoreId || mergedLocs[0].id);
      }
      if (supRes.ok) {
        const j = await supRes.json();
        const list: SupplierOption[] = Array.isArray(j?.data) ? j.data : j?.data?.suppliers ?? [];
        setSuppliers(list);
        if (list.length > 0) {
          setSupplierId((prev) => prev || list[0].id);
        }
      }
      if (dmgRes.ok) {
        const j = await dmgRes.json();
        const list: DamageRow[] = Array.isArray(j?.data) ? j.data : j?.data?.items ?? [];
        setDamages(list);
      } else {
        const j = await dmgRes.json().catch(() => null);
        notify.error(j?.error?.message || j?.message || "Could not load damage & return claims.");
      }
    } catch {
      notify.error("Network error while loading damage & return records.");
    } finally {
      setLoading(false);
    }
  }, [defaultStoreId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Support deep link ?po_id=... from Purchase Orders list
  useEffect(() => {
    if (typeof window === "undefined") return;
    const poParam = new URLSearchParams(window.location.search).get("po_id");
    if (!poParam) return;
    setLinkedPoId(poParam);
    setTab("create");
    void fetch(`/api/v1/purchases/${poParam}`, { credentials: "include", headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        const po = j?.data?.purchase ?? j?.data;
        if (!po) return;
        if (po.store_id) setStoreId(String(po.store_id));
        if (po.supplier_id) {
          setSupplierId(String(po.supplier_id));
          setSupplierError(null);
        }
        if (po.number) setNote(`Damaged items reported against ${po.number}`);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!storeId || productQuery.trim().length < 1) {
      setProductResults([]);
      return;
    }
    const ctrl = new AbortController();
    const term = encodeURIComponent(productQuery.trim());
    const timer = window.setTimeout(() => {
      fetch(`/api/v1/stores/${storeId}/items?q=${term}&search=${term}&per_page=20`, {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal: ctrl.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((j) => {
          const items: ProductOption[] = Array.isArray(j?.data) ? j.data : j?.data?.data ?? j?.data?.items ?? [];
          setProductResults(items);
        })
        .catch(() => {});
    }, 200);
    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [storeId, productQuery]);

  function addProduct(p: ProductOption) {
    if (lines.some((l) => l.store_item_id === p.id)) {
      setLines((prev) => prev.map((l) => (l.store_item_id === p.id ? { ...l, qty: l.qty + 1 } : l)));
    } else {
      const initialBatches = Array.isArray(p.batches) ? p.batches : [];
      setLines((prev) => [
        ...prev,
        {
          store_item_id: p.id,
          name: p.name_override || p.name || p.sku || "Product",
          sku: p.sku || "",
          stock: Number(p.on_hand ?? p.stock ?? 0),
          qty: 1,
          unit_cost_paise: Number(p.cost_paise ?? 0),
          batch_id: "",
          batches: initialBatches,
        },
      ]);
      if (initialBatches.length === 0) {
        fetch(`/api/v1/inventory/items/${encodeURIComponent(p.id)}/batches`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((body) => {
            const rows = Array.isArray(body?.data) ? body.data : [];
            const active: BatchOpt[] = rows
              .filter(
                (b: any) =>
                  String(b.status ?? "active").toLowerCase() === "active" &&
                  Number(b.qty_remaining ?? 0) > 0,
              )
              .map((b: any) => ({
                id: String(b.id),
                batch_number: String(b.batch_number || "BATCH"),
                expiry_date: b.expiry_date ?? null,
                qty_remaining: Number(b.qty_remaining ?? 0),
              }));
            if (active.length > 0) {
              setLines((prev) =>
                prev.map((l) =>
                  l.store_item_id === p.id ? { ...l, batches: active } : l,
                ),
              );
            }
          })
          .catch(() => {});
      }
    }
    setProductQuery("");
    setProductResults([]);
  }

  async function onCreateDamage(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const isInternalSpoilage = resolutionType === "internal_spoilage";

    if (!storeId) {
      const msg = "Select a warehouse or store location.";
      setError(msg);
      notify.error(msg);
      return;
    }
    if (!isInternalSpoilage && !supplierId) {
      const msg = "Select a supplier — supplier return/replacement claims require a valid supplier (or choose Internal Store Spoilage).";
      setSupplierError(msg);
      setError(msg);
      notify.error(msg);
      return;
    }
    setSupplierError(null);

    if (!lines.length) {
      const msg = "Add at least one damaged product.";
      setError(msg);
      notify.error(msg);
      return;
    }

    setSaving(true);
    let submittedCount = 0;
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      for (const line of lines) {
        const res = await fetch("/api/v1/procurement/return-replacements", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": getCsrf(),
          },
          body: JSON.stringify({
            store_id: storeId,
            supplier_id: isInternalSpoilage ? null : supplierId,
            purchase_order_id: isInternalSpoilage ? null : linkedPoId || null,
            store_item_id: line.store_item_id,
            batch_id: line.batch_id || null,
            request_type: resolutionType,
            qty: line.qty,
            unit_cost_paise: line.unit_cost_paise,
            reason: note.trim() || `${isInternalSpoilage ? "Internal store spoilage" : "Damaged stock"} reported on ${date}`,
            segregate_from_sellable: segregateFromSellable,
          }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok) {
          const detail =
            j?.error?.message ||
            j?.message ||
            `Could not record damage for "${line.name}" (HTTP ${res.status}).`;
          const fullMsg =
            submittedCount > 0
              ? `Recorded ${submittedCount} of ${lines.length} item(s), then failed on "${line.name}": ${detail}`
              : detail;
          if (submittedCount > 0) {
            setLines((prev) => prev.slice(submittedCount));
            await loadData();
          }
          setError(fullMsg);
          notify.error(fullMsg);
          return;
        }
        submittedCount++;
      }

      const okMsg =
        lines.length === 1
          ? "Damage claim saved and routed for supplier return/replacement."
          : `${lines.length} damage claims saved and routed for supplier return/replacement.`;
      setLines([]);
      setNote("");
      setSuccess(okMsg);
      notify.success(okMsg);
      setTab("list");
      await loadData();
    } catch {
      const msg =
        submittedCount > 0
          ? `Network error after recording ${submittedCount} of ${lines.length} item(s). Remaining lines are still in the form.`
          : "Network error while recording damage. Please try again.";
      if (submittedCount > 0) {
        setLines((prev) => prev.slice(submittedCount));
        await loadData();
      }
      setError(msg);
      notify.error(msg);
    } finally {
      setSaving(false);
    }
  }

  async function updateDamageStatus(row: DamageRow, nextStatus: RetailerReturnStatus) {
    if (nextStatus === "rejected") {
      const ref = row.return_number || row.reference_no || row.id.slice(0, 8).toUpperCase();
      const confirmed = await confirmAction({
        title: "Reject damage claim?",
        message: `Reject claim ${ref} for ${row.item_name || "this item"}? This cannot be undone.`,
        confirmLabel: "Reject Claim",
        tone: "danger",
      });
      if (!confirmed) return;
    }

    setBusyId(row.id);
    setError(null);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/procurement/return-replacements/${row.id}/status`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      const body = await res.json().catch(() => null);
      if (res.ok) {
        const ref = row.return_number || row.reference_no || row.id.slice(0, 8).toUpperCase();
        const label = STATUS_LABELS[nextStatus] || nextStatus.replace(/_/g, " ");
        notify.success(`Claim ${ref} updated to "${label}".`);
        await loadData();
      } else {
        const msg =
          body?.error?.message ||
          body?.message ||
          `Could not update claim status to "${nextStatus.replace(/_/g, " ")}" (HTTP ${res.status}).`;
        setError(msg);
        notify.error(msg);
      }
    } catch {
      const msg = "Network error while updating claim status. Please try again.";
      setError(msg);
      notify.error(msg);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-[12px] font-medium text-ink-2">{breadcrumb}</p>
          <h1 className="text-[22px] font-bold tracking-tight text-ink">
            {tab === "create" ? "Create Damage Claim" : "Damages & Returns"}
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-xl border border-line bg-surface p-1">
            <button
              type="button"
              onClick={() => setTab("list")}
              className={`rounded-lg px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer ${
                tab === "list" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              All Damages ({damages.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("create")}
              className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold cursor-pointer ${
                tab === "create" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              <Plus className="h-3.5 w-3.5" />
              Create Damage
            </button>
          </div>
          <button
            type="button"
            onClick={() => void loadData()}
            aria-label="Refresh damage claims"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12.5px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-[13px] font-medium text-danger">
          {error}
        </div>
      ) : null}
      {success ? (
        <div className="rounded-xl border border-ok/30 bg-ok-soft px-4 py-3 text-[13px] font-medium text-ok">
          {success}
        </div>
      ) : null}

      {tab === "create" ? (
        <form onSubmit={onCreateDamage} className="space-y-5" noValidate>
          <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs sm:grid-cols-2 lg:grid-cols-4">
            <div className="block text-[12px] font-semibold text-ink">
              <span className="text-danger">*</span> Date
              <div className="mt-1">
                <DatePicker value={date} onChange={(v) => setDate(v)} placeholder="Select date" />
              </div>
            </div>
            <label className="block text-[12px] font-semibold text-ink">
              <span className="text-danger">*</span> Warehouse / Store
              <select
                required
                value={storeId}
                onChange={(e) => setStoreId(e.target.value)}
                className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
              >
                <option value="">Choose Warehouse / Store</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[12px] font-semibold text-ink">
              {resolutionType === "internal_spoilage" ? (
                <span className="text-ink-2">Supplier (Not Required)</span>
              ) : (
                <>
                  <span className="text-danger">*</span> Supplier
                </>
              )}
              <select
                required={resolutionType !== "internal_spoilage"}
                disabled={resolutionType === "internal_spoilage"}
                aria-invalid={Boolean(supplierError)}
                value={resolutionType === "internal_spoilage" ? "" : supplierId}
                onChange={(e) => {
                  setSupplierId(e.target.value);
                  if (e.target.value) setSupplierError(null);
                }}
                className={`mt-1 h-10 w-full rounded-xl border bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent disabled:opacity-55 ${
                  supplierError ? "border-danger" : "border-line"
                }`}
              >
                <option value="">
                  {resolutionType === "internal_spoilage"
                    ? "Internal Write-Off (No Supplier)"
                    : "Choose Supplier"}
                </option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {supplierError ? (
                <span className="mt-1 block text-[11px] font-medium text-danger">{supplierError}</span>
              ) : null}
            </label>
            <label className="block text-[12px] font-semibold text-ink">
              Resolution
              <select
                value={resolutionType}
                onChange={(e) => {
                  const next = e.target.value as DamageResolutionKind;
                  setResolutionType(next);
                  if (next === "internal_spoilage") setSupplierError(null);
                }}
                className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
              >
                <option value="return">Return to Supplier (Debit Note)</option>
                <option value="replacement">Request Replacement</option>
                <option value="internal_spoilage">Internal Store Spoilage / Damage (No Supplier)</option>
              </select>
            </label>
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-warn/30 bg-warn-soft/70 px-4 py-3 text-xs text-ink">
            <input
              type="checkbox"
              checked={segregateFromSellable}
              onChange={(e) => setSegregateFromSellable(e.target.checked)}
              className="mt-0.5 cursor-pointer accent-amber-600"
            />
            <span>
              <strong className="font-semibold">Segregate damaged stock now</strong> — automatically move damaged units
              out of sellable stock into the damaged condition bucket when creating this claim (recommended when stock
              wasn&apos;t already flagged damaged at GRN).
            </span>
          </label>

          {/* Product Search + Table */}
          <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
              <input
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="Scan/Search Product by Code Or Name"
                className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent focus:bg-surface"
              />
              {productResults.length > 0 ? (
                <div className="absolute z-20 mt-1 max-h-60 w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
                  {productResults.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => addProduct(p)}
                      className="flex w-full items-center justify-between px-4 py-2.5 text-left text-[13px] hover:bg-accent-soft cursor-pointer"
                    >
                      <span>
                        <span className="font-semibold text-ink">{p.name_override || p.name}</span>
                        {p.sku ? <span className="ml-2 text-[11.5px] text-ink-2">{p.sku}</span> : null}
                      </span>
                      <span className="text-[12px] font-medium text-ink-2">
                        Stock: {p.on_hand ?? p.stock ?? 0}
                      </span>
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/60 text-[12px] font-semibold text-ink">
                    <th className="px-3 py-2.5">Product Name</th>
                    <th className="w-48 px-3 py-2.5">Batch # (Optional)</th>
                    <th className="w-28 px-3 py-2.5">Stock</th>
                    <th className="w-32 px-3 py-2.5">Quantity</th>
                    <th className="w-20 px-3 py-2.5 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {!lines.length ? (
                    <tr>
                      <td colSpan={5} className="py-12 text-center text-ink-2">
                        <Package className="mx-auto mb-2 h-8 w-8 text-ink-3" />
                        No data Available
                      </td>
                    </tr>
                  ) : (
                    lines.map((l) => (
                      <tr key={l.store_item_id}>
                        <td className="px-3 py-2.5 font-medium text-ink">
                          {l.name}
                          {l.sku ? <div className="text-[11px] text-ink-2">{l.sku}</div> : null}
                        </td>
                        <td className="px-3 py-2.5">
                          {l.batches && l.batches.length > 0 ? (
                            <select
                              value={l.batch_id || ""}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((x) =>
                                    x.store_item_id === l.store_item_id
                                      ? { ...x, batch_id: e.target.value }
                                      : x,
                                  ),
                                )
                              }
                              className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-xs text-ink outline-none focus:border-accent"
                            >
                              <option value="">Auto / None</option>
                              {l.batches.map((b) => (
                                <option key={b.id} value={b.id}>
                                  {b.batch_number} ({b.qty_remaining}
                                  {b.expiry_date ? ` · ${b.expiry_date.slice(0, 10)}` : ""})
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-xs text-ink-3">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-ink-2">{l.stock}</td>
                        <td className="px-3 py-2.5">
                          <input
                            type="number"
                            min="1"
                            step="any"
                            value={l.qty}
                            onChange={(e) =>
                              setLines((prev) =>
                                prev.map((x) =>
                                  x.store_item_id === l.store_item_id
                                    ? { ...x, qty: Math.max(1, Number(e.target.value) || 1) }
                                    : x,
                                ),
                              )
                            }
                            className="h-9 w-24 rounded-lg border border-line bg-bg px-2 text-[13px] text-ink outline-none focus:border-accent"
                          />
                        </td>
                        <td className="px-3 py-2.5 text-center">
                          <button
                            type="button"
                            onClick={() => setLines((prev) => prev.filter((x) => x.store_item_id !== l.store_item_id))}
                            aria-label={`Remove ${l.name}`}
                            className="rounded-lg p-1.5 text-danger hover:bg-danger-soft cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Note + Submit/Cancel */}
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <label className="block text-[12px] font-semibold text-ink">
              Note
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="A few words describing the damage or transit issue..."
                className="mt-1 w-full rounded-xl border border-line bg-bg p-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-6 text-[13px] font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-50 cursor-pointer"
            >
              {saving ? "Submitting..." : "Submit"}
            </button>
            <button
              type="button"
              onClick={() => setTab("list")}
              className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-5 text-[13px] font-semibold text-ink hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {/* Resolution Quick Filter Tabs (backed by request_type) */}
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "", label: "All Claims", count: resolutionCounts.all },
                { id: "return", label: "Return (Debit Note)", count: resolutionCounts.returns },
                { id: "replacement", label: "Replacement", count: resolutionCounts.replacements },
                { id: "internal_spoilage", label: "Internal Spoilage", count: resolutionCounts.spoilage },
              ] as const
            ).map((chip) => {
              const active = filterResolution === chip.id;
              return (
                <button
                  key={chip.id || "all"}
                  type="button"
                  onClick={() => setFilterResolution(chip.id)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    active
                      ? "border-accent bg-accent text-accent-ink"
                      : "border-line bg-surface text-ink-2 hover:bg-surface-muted hover:text-ink"
                  }`}
                >
                  <span>{chip.label}</span>
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10.5px] tabular-nums ${
                      active ? "bg-white/20 text-accent-ink" : "bg-surface-muted text-ink-2"
                    }`}
                  >
                    {chip.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Platform Filter Bar */}
          <div className="grid gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs sm:grid-cols-2 lg:grid-cols-5">
            <div className="block text-[11.5px] font-medium text-ink-2">
              Date Range
              <DateRangePicker
                from={filterFrom}
                to={filterTo}
                onChange={({ from, to }) => {
                  setFilterFrom(from);
                  setFilterTo(to);
                }}
                placeholder="Select date range"
                className="mt-1"
              />
            </div>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Warehouse / Store
              <select
                value={filterStore}
                onChange={(e) => setFilterStore(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Locations</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Supplier
              <select
                value={filterSupplier}
                onChange={(e) => setFilterSupplier(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Suppliers</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Resolution
              <select
                value={filterResolution}
                onChange={(e) => setFilterResolution(e.target.value as "" | DamageResolutionKind)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Resolutions</option>
                <option value="return">Return (Debit Note)</option>
                <option value="replacement">Replacement</option>
                <option value="internal_spoilage">Internal Store Spoilage</option>
              </select>
            </label>
            <label className="block text-[11.5px] font-medium text-ink-2">
              Status
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-[12.5px] text-ink outline-none focus:border-accent"
              >
                <option value="">All Statuses</option>
                <option value="requested">Requested</option>
                <option value="written_off">Written Off (Internal Spoilage)</option>
                <option value="supplier_acknowledged">Supplier Acknowledged</option>
                <option value="pickup_scheduled">Pickup Scheduled</option>
                <option value="dispatched_back">Dispatched Back</option>
                <option value="replacement_dispatched">Replacement Dispatched</option>
                <option value="replacement_received">Replacement Received</option>
                <option value="debit_note_issued">Debit Note Issued</option>
                <option value="resolved">Resolved</option>
                <option value="rejected">Rejected</option>
              </select>
            </label>
          </div>

          <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
              <div className="relative w-full max-w-xs">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
                <input
                  value={filterSearch}
                  onChange={(e) => setFilterSearch(e.target.value)}
                  placeholder="Search claim #, product, SKU, supplier..."
                  className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent"
                />
              </div>
              {filterFrom ||
              filterTo ||
              filterStore ||
              filterSupplier ||
              filterResolution ||
              filterStatus ||
              filterSearch ? (
                <button
                  type="button"
                  onClick={() => {
                    setFilterFrom("");
                    setFilterTo("");
                    setFilterStore("");
                    setFilterSupplier("");
                    setFilterResolution("");
                    setFilterStatus("");
                    setFilterSearch("");
                  }}
                  className="h-9 rounded-xl border border-line bg-surface px-3 text-[12px] font-semibold text-ink-2 hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  Reset
                </button>
              ) : null}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-line bg-surface-muted/60 text-[11.5px] font-semibold uppercase text-ink-2">
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Claim #</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3">Supplier</th>
                    <th className="px-4 py-3">Qty</th>
                    <th className="px-4 py-3">Resolution</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Value</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {!filteredDamages.length ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-12 text-center text-ink-2">
                        <AlertTriangle className="mx-auto mb-2 h-8 w-8 text-ink-3" />
                        {loading ? "Loading damage records..." : "No damaged purchase items recorded."}
                      </td>
                    </tr>
                  ) : (
                    filteredDamages.map((d) => {
                      const reqType = normalizeRequestType(d);
                      const status = (d.status || "requested").toLowerCase();
                      const claimNumber = d.return_number || d.reference_no || d.id.slice(0, 8).toUpperCase();
                      const canDispatchBack =
                        status === "requested" || status === "supplier_acknowledged" || status === "pickup_scheduled";
                      const canSettle =
                        canDispatchBack || status === "dispatched_back" || status === "replacement_dispatched";
                      const canResolve = status === "replacement_received" || status === "debit_note_issued";

                      return (
                        <tr key={d.id} className="transition-colors hover:bg-surface-muted/40">
                          <td className="px-4 py-3 text-ink-2 whitespace-nowrap">
                            {new Date(d.created_at).toLocaleDateString("en-IN")}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="font-semibold text-accent">{claimNumber}</span>
                            {d.debit_note_number ? (
                              <div className="text-[11px] font-mono text-ink-2">{d.debit_note_number}</div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 font-medium text-ink">
                            {d.item_name || d.sku || "Item"}
                            {d.reason ? (
                              <div className="max-w-[200px] truncate text-[11px] text-ink-2">{d.reason}</div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3 text-ink">
                            {reqType === "internal_spoilage" ? (
                              <span className="text-xs italic text-ink-2">Internal Store Write-Off</span>
                            ) : (
                              d.supplier_name || "—"
                            )}
                          </td>
                          <td className="px-4 py-3 font-semibold text-ink tabular-nums">{d.qty}</td>
                          <td className="px-4 py-3 text-ink-2 whitespace-nowrap">
                            {reqType === "replacement"
                              ? "Replacement"
                              : reqType === "internal_spoilage"
                                ? "Internal Spoilage"
                                : "Return (Debit Note)"}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusPillClasses(status)}`}
                            >
                              {STATUS_LABELS[status] || status.replace(/_/g, " ")}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-ink tabular-nums whitespace-nowrap">
                            {inr(d.total_paise || 0)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {canDispatchBack ? (
                                <IconActionButton
                                  label="Dispatch Back"
                                  tone="indigo"
                                  disabled={busyId === d.id}
                                  icon={<Truck className="h-3.5 w-3.5" />}
                                  onClick={() => void updateDamageStatus(d, "dispatched_back")}
                                />
                              ) : null}

                              {canSettle ? (
                                <>
                                  <IconActionButton
                                    label={reqType === "replacement" ? "Replacement Received" : "Issue Debit Note"}
                                    tone="emerald"
                                    disabled={busyId === d.id}
                                    icon={
                                      reqType === "replacement" ? (
                                        <RefreshCw className="h-3.5 w-3.5" />
                                      ) : (
                                        <Receipt className="h-3.5 w-3.5" />
                                      )
                                    }
                                    onClick={() =>
                                      void updateDamageStatus(
                                        d,
                                        reqType === "replacement" ? "replacement_received" : "debit_note_issued",
                                      )
                                    }
                                  />
                                  <IconActionButton
                                    label={`Reject ${claimNumber}`}
                                    tone="rose"
                                    disabled={busyId === d.id}
                                    icon={<Ban className="h-3.5 w-3.5" />}
                                    onClick={() => void updateDamageStatus(d, "rejected")}
                                  />
                                </>
                              ) : canResolve ? (
                                <IconActionButton
                                  label="Resolve Claim"
                                  tone="accent"
                                  disabled={busyId === d.id}
                                  icon={<Check className="h-3.5 w-3.5" />}
                                  onClick={() => void updateDamageStatus(d, "resolved")}
                                />
                              ) : status === "resolved" ? (
                                <span className="text-[11.5px] font-semibold text-ok">Resolved</span>
                              ) : status === "written_off" ? (
                                <span className="text-[11.5px] font-semibold text-danger">Written Off</span>
                              ) : status === "rejected" ? (
                                <span className="text-[11.5px] font-semibold text-danger">Rejected</span>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
