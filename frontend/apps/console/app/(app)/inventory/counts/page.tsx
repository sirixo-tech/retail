"use client";

import { Button, HeaderKpiChips, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  ClipboardCheck,
  History,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

interface LocationOpt {
  id: string;
  name: string;
  location_role?: string;
}

interface CatalogItem {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  on_hand: string | number;
  reserved?: string | number;
  unit_short?: string | null;
}

interface CountDraftLine {
  store_item_id: string;
  sku: string;
  name: string;
  unit: string;
  expected_qty: number;
  reserved_qty: number;
  counted_qty: string;
}

interface HistoricalCount {
  id: string;
  notes?: string | null;
  status?: string | null;
  created_at: string;
  lines?: Array<{
    id: string;
    store_item_id: string;
    sku?: string;
    item_name?: string;
    expected_qty?: number;
    counted_qty?: number;
    variance_qty?: number;
  }>;
}

function readXsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

export default function StoreCycleCountsPage() {
  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [storeId, setStoreId] = useState("");
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [history, setHistory] = useState<HistoricalCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"new" | "history">("new");

  // Barcode scan + catalog search assist
  const [scanInput, setScanInput] = useState("");
  const [draftLines, setDraftLines] = useState<CountDraftLine[]>([]);
  const [notes, setNotes] = useState("");
  const [posting, setPosting] = useState(false);

  const loadForStore = useCallback(async (sid: string) => {
    if (!sid) return;
    setLoading(true);
    try {
      const [itemsRes, countsRes] = await Promise.all([
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/items`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/counts`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);
      if (itemsRes.ok) {
        const j = (await itemsRes.json().catch(() => ({}))) as { data?: CatalogItem[] };
        setCatalog(Array.isArray(j.data) ? j.data : []);
      } else {
        setCatalog([]);
      }
      if (countsRes.ok) {
        const j = (await countsRes.json().catch(() => ({}))) as {
          data?: HistoricalCount[] | { data?: HistoricalCount[] };
        };
        const list = Array.isArray(j.data)
          ? j.data
          : Array.isArray(j.data?.data)
            ? j.data.data
            : [];
        setHistory(list);
      } else {
        setHistory([]);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.all([
      fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([me, st, wh]) => {
        const stList: LocationOpt[] = Array.isArray(st?.data?.stores)
          ? st.data.stores
          : Array.isArray(st?.data)
            ? st.data
            : [];
        const whList: LocationOpt[] = Array.isArray(wh?.data?.warehouses)
          ? wh.data.warehouses
          : Array.isArray(wh?.data)
            ? wh.data
            : [];
        const map = new Map<string, LocationOpt>();
        for (const s of stList) map.set(s.id, { ...s, location_role: s.location_role || "store" });
        for (const w of whList) {
          if (!map.has(w.id)) map.set(w.id, { ...w, location_role: "warehouse" });
        }
        const merged = Array.from(map.values());
        setLocations(merged);
        const initial = me?.data?.store?.id || merged[0]?.id || "";
        setStoreId(initial);
        if (initial) void loadForStore(initial);
        else setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [loadForStore]);

  const scanMatches = useMemo(() => {
    const q = scanInput.trim().toLowerCase();
    if (!q) return [];
    return catalog
      .filter(
        (it) =>
          it.sku.toLowerCase().includes(q) ||
          (it.barcode || "").toLowerCase().includes(q) ||
          it.name.toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [catalog, scanInput]);

  function addItemToCount(item: CatalogItem, incrementIfExists = false) {
    setDraftLines((prev) => {
      const idx = prev.findIndex((l) => l.store_item_id === item.id);
      if (idx >= 0) {
        if (!incrementIfExists) return prev;
        return prev.map((l, i) =>
          i === idx
            ? { ...l, counted_qty: String((Number(l.counted_qty || 0) || 0) + 1) }
            : l,
        );
      }
      return [
        {
          store_item_id: item.id,
          sku: item.sku,
          name: item.name,
          unit: item.unit_short || "units",
          expected_qty: Number(item.on_hand || 0),
          reserved_qty: Number(item.reserved || 0),
          counted_qty: incrementIfExists ? "1" : String(Number(item.on_hand || 0)),
        },
        ...prev,
      ];
    });
    setScanInput("");
  }

  function handleBarcodeEnter() {
    const q = scanInput.trim().toLowerCase();
    if (!q) return;
    const exact = catalog.find(
      (it) => it.sku.toLowerCase() === q || (it.barcode || "").toLowerCase() === q,
    );
    if (exact) {
      addItemToCount(exact, true);
      notify.ok(`Scanned ${exact.name} (+1 counted).`);
    } else if (scanMatches.length === 1) {
      addItemToCount(scanMatches[0], true);
      notify.ok(`Added ${scanMatches[0].name} (+1 counted).`);
    }
  }

  function loadAllCatalogForFullAudit() {
    const existing = new Set(draftLines.map((l) => l.store_item_id));
    const additions: CountDraftLine[] = catalog
      .filter((it) => !existing.has(it.id))
      .slice(0, 100)
      .map((it) => ({
        store_item_id: it.id,
        sku: it.sku,
        name: it.name,
        unit: it.unit_short || "units",
        expected_qty: Number(it.on_hand || 0),
        reserved_qty: Number(it.reserved || 0),
        counted_qty: String(Number(it.on_hand || 0)),
      }));
    setDraftLines((prev) => [...prev, ...additions]);
    notify.ok(`Loaded ${additions.length} items into cycle count sheet.`);
  }

  const varianceSummary = useMemo(() => {
    let gains = 0;
    let losses = 0;
    let matched = 0;
    let netDelta = 0;
    for (const l of draftLines) {
      const counted = Number(l.counted_qty);
      if (!Number.isFinite(counted)) continue;
      const diff = Number((counted - l.expected_qty).toFixed(3));
      netDelta += diff;
      if (diff > 0.0001) gains++;
      else if (diff < -0.0001) losses++;
      else matched++;
    }
    return { gains, losses, matched, netDelta: Number(netDelta.toFixed(3)) };
  }, [draftLines]);

  async function handlePostCycleCount(e: FormEvent) {
    e.preventDefault();
    if (!storeId || draftLines.length === 0 || posting) return;

    const payloadLines = draftLines.map((l) => ({
      store_item_id: l.store_item_id,
      counted_qty: Math.max(0, Number(l.counted_qty || 0)),
    }));

    setPosting(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/counts`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          notes: notes.trim() || `Cycle count posted (${payloadLines.length} SKUs)`,
          lines: payloadLines,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      if (!res.ok) {
        notify.error(body.error?.message || body.message || "Could not post cycle count.");
        return;
      }
      notify.success(`Cycle count approved & ${payloadLines.length} stock adjustments posted.`);
      setDraftLines([]);
      setNotes("");
      await loadForStore(storeId);
      setTab("history");
    } catch {
      notify.error("Network error while posting cycle count.");
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Store Cycle Counts & Variance Approval"
        description="Scan barcodes or select SKUs to audit physical shelf counts, inspect expected vs counted variance, and post atomic stock adjustments."
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5">
              <Warehouse size={14} className="text-ink-2" />
              <select
                value={storeId}
                onChange={(e) => {
                  const next = e.target.value;
                  setStoreId(next);
                  setDraftLines([]);
                  void loadForStore(next);
                }}
                className="bg-transparent text-xs font-medium text-ink focus:outline-none"
              >
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.location_role === "warehouse" ? "Warehouse" : "Store"})
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={() => void loadForStore(storeId)}
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              Refresh
            </button>
          </div>
        }
      />

      <HeaderKpiChips
        chips={[
          { label: "counted lines", value: draftLines.length, icon: <ClipboardCheck size={13} /> },
          { label: "matched", value: varianceSummary.matched, tone: "ok", icon: <CheckCircle2 size={13} /> },
          { label: "shortages", value: varianceSummary.losses, tone: varianceSummary.losses > 0 ? "danger" : "neutral", icon: <AlertTriangle size={13} /> },
          { label: "excess / found", value: varianceSummary.gains, tone: varianceSummary.gains > 0 ? "info" : "neutral", icon: <Plus size={13} /> },
          { label: "past counts", value: history.length, icon: <History size={13} /> },
        ]}
      />

      {/* Tabs */}
      <div className="inline-flex rounded-xl border border-line bg-surface p-1 shadow-2xs">
        <button
          type="button"
          onClick={() => setTab("new")}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            tab === "new" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
          }`}
        >
          <ClipboardCheck size={14} />
          Active Cycle Count ({draftLines.length})
        </button>
        <button
          type="button"
          onClick={() => setTab("history")}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
            tab === "history" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
          }`}
        >
          <History size={14} />
          Posted Count History ({history.length})
        </button>
      </div>

      {tab === "new" ? (
        <form onSubmit={(e) => void handlePostCycleCount(e)} className="space-y-4">
          {/* Barcode Scan Assist Bar */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[260px]">
                <Barcode
                  size={16}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-accent"
                />
                <input
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleBarcodeEnter();
                    }
                  }}
                  placeholder="Scan barcode or search SKU / product name (Enter increments +1)..."
                  className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                />
                {scanMatches.length > 0 ? (
                  <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
                    {scanMatches.map((it) => (
                      <button
                        key={it.id}
                        type="button"
                        onClick={() => addItemToCount(it, false)}
                        className="flex w-full cursor-pointer items-center justify-between px-3.5 py-2 text-left text-xs hover:bg-accent-soft/50"
                      >
                        <div>
                          <span className="font-semibold text-ink">{it.name}</span>
                          <span className="ml-2 font-mono text-[11px] text-ink-3">{it.sku}</span>
                        </div>
                        <span className="num text-[11px] font-medium text-ink-2">
                          Expected: {Number(it.on_hand || 0)} {it.unit_short || ""}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                onClick={loadAllCatalogForFullAudit}
                disabled={catalog.length === 0}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-bg px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
              >
                <Search size={13} />
                Load Store Catalog ({Math.min(catalog.length, 100)})
              </button>
            </div>
          </div>

          {/* Expected vs Counted Variance Table */}
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-2xs">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                <tr>
                  <th className="px-4 py-3">Product &amp; SKU</th>
                  <th className="px-4 py-3 text-right">Expected On-Hand</th>
                  <th className="px-4 py-3 text-right">Counted Qty</th>
                  <th className="px-4 py-3 text-right">Variance</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {draftLines.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-12 text-center text-ink-2">
                      Scan a barcode or load store SKUs above to begin counting physical inventory.
                    </td>
                  </tr>
                ) : (
                  draftLines.map((l) => {
                    const countedNum = Number(l.counted_qty);
                    const variance = Number.isFinite(countedNum)
                      ? Number((countedNum - l.expected_qty).toFixed(3))
                      : 0;
                    const belowReserved =
                      Number.isFinite(countedNum) && countedNum + 0.0001 < l.reserved_qty;
                    return (
                      <tr key={l.store_item_id} className="hover:bg-bg/40">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-ink">{l.name}</div>
                          <div className="font-mono text-[11px] text-ink-3">
                            {l.sku}
                            {l.reserved_qty > 0 ? ` · Reserved: ${l.reserved_qty}` : ""}
                          </div>
                        </td>
                        <td className="num px-4 py-2.5 text-right font-medium text-ink-2">
                          {l.expected_qty} {l.unit}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <input
                            type="number"
                            step="any"
                            min="0"
                            value={l.counted_qty}
                            onChange={(e) =>
                              setDraftLines((prev) =>
                                prev.map((x) =>
                                  x.store_item_id === l.store_item_id
                                    ? { ...x, counted_qty: e.target.value }
                                    : x,
                                ),
                              )
                            }
                            className={`num h-8.5 w-24 rounded-lg border px-2 text-right text-xs font-semibold text-ink outline-none focus:border-accent ${
                              belowReserved ? "border-rose-500 bg-rose-50/40" : "border-line bg-bg"
                            }`}
                          />
                        </td>
                        <td
                          className={`num px-4 py-2.5 text-right font-bold ${
                            variance > 0
                              ? "text-emerald-600 dark:text-emerald-400"
                              : variance < 0
                                ? "text-rose-600 dark:text-rose-400"
                                : "text-ink-3"
                          }`}
                        >
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                        <td className="px-4 py-2.5">
                          {belowReserved ? (
                            <StatusBadge status="expired" label="Below Reserved" />
                          ) : variance === 0 ? (
                            <StatusBadge status="active" label="Matched" />
                          ) : variance > 0 ? (
                            <StatusBadge status="in_transit" label="Gain" />
                          ) : (
                            <StatusBadge status="expiring_soon" label="Shortage" />
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              setDraftLines((prev) =>
                                prev.filter((x) => x.store_item_id !== l.store_item_id),
                              )
                            }
                            className="cursor-pointer rounded-lg p-1.5 text-ink-3 hover:bg-rose-50 hover:text-rose-600"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Approval Footer */}
          {draftLines.length > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
              <input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Cycle count audit notes (e.g. Monthly Aisle 1–4 blind count)..."
                className="h-10 min-w-[240px] flex-1 rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
              />
              <Button type="submit" disabled={posting}>
                {posting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                Approve &amp; Post {draftLines.length} Adjustments
              </Button>
            </div>
          ) : null}
        </form>
      ) : (
        <div className="space-y-3">
          {loading ? (
            <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-ink-2">
              Loading stock count history...
            </div>
          ) : history.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center text-xs text-ink-2">
              No cycle counts recorded for this location yet.
            </div>
          ) : (
            history.map((hc) => (
              <div
                key={hc.id}
                className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                  <div>
                    <p className="text-xs font-semibold text-ink">
                      {hc.notes || `Stock Count #${hc.id.slice(0, 8).toUpperCase()}`}
                    </p>
                    <p className="text-[11px] text-ink-3">
                      {new Date(hc.created_at).toLocaleString("en-IN")} · {(hc.lines ?? []).length} SKUs audited
                    </p>
                  </div>
                  <StatusBadge status={hc.status || "completed"} />
                </div>
                {hc.lines && hc.lines.length > 0 ? (
                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-surface-muted/50 text-[10.5px] uppercase text-ink-2">
                        <tr>
                          <th className="px-3 py-2">Item</th>
                          <th className="px-3 py-2 text-right">Expected</th>
                          <th className="px-3 py-2 text-right">Counted</th>
                          <th className="px-3 py-2 text-right">Variance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {hc.lines.map((ln) => {
                          const v = Number(ln.variance_qty ?? (Number(ln.counted_qty ?? 0) - Number(ln.expected_qty ?? 0)));
                          return (
                            <tr key={ln.id}>
                              <td className="px-3 py-2 font-medium text-ink">
                                {ln.item_name || ln.sku || ln.store_item_id}
                              </td>
                              <td className="num px-3 py-2 text-right text-ink-2">
                                {ln.expected_qty ?? "—"}
                              </td>
                              <td className="num px-3 py-2 text-right font-semibold text-ink">
                                {ln.counted_qty ?? "—"}
                              </td>
                              <td
                                className={`num px-3 py-2 text-right font-semibold ${
                                  v > 0
                                    ? "text-emerald-600 dark:text-emerald-400"
                                    : v < 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-ink-3"
                                }`}
                              >
                                {v > 0 ? `+${v}` : v}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
