"use client";

import { formatInr } from "@selfx/types";
import { Button, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  AlertTriangle,
  Archive,
  Barcode,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  History,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Store,
  Trash2,
  TrendingDown,
  TrendingUp,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";

interface LocationOpt {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
  warehouse_type?: string | null;
  linked_stores?: Array<{ id: string; name: string }>;
}

interface CatalogItem {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  category?: string | null;
  category_id?: string | null;
  on_hand: string | number;
  reserved?: string | number;
  reorder_point?: string | number;
  cost_paise?: number | null;
  unit_short?: string | null;
}

interface CountDraftLine {
  store_item_id: string;
  sku: string;
  name: string;
  category?: string | null;
  unit: string;
  expected_qty: number;
  reserved_qty: number;
  cost_paise: number;
  counted_qty: string;
}

interface SavedDraftPayload {
  savedAt: string;
  blindMode: boolean;
  notes: string;
  lines: CountDraftLine[];
}

interface HistoricalCountLine {
  id: string;
  store_item_id: string;
  sku?: string;
  item_name?: string;
  on_hand_qty?: number | string | null;
  expected_qty?: number | string | null;
  counted_qty?: number | string | null;
  delta_qty?: number | string | null;
  variance_qty?: number | string | null;
}

interface HistoricalCount {
  id: string;
  notes?: string | null;
  status?: string | null;
  created_at: string;
  lines?: HistoricalCountLine[];
}

type AuditScopePreset = "all" | "category" | "low_negative" | "rapid_scan";

function readXsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function draftStorageKey(storeId: string): string {
  return `selfx_cycle_count_draft_v1:${storeId}`;
}

function readSavedDraft(storeId: string): SavedDraftPayload | null {
  if (typeof window === "undefined" || !storeId) return null;
  try {
    const raw = window.localStorage.getItem(draftStorageKey(storeId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedDraftPayload;
    if (!parsed || !Array.isArray(parsed.lines) || parsed.lines.length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function groupLocations(list: LocationOpt[]) {
  const stores: LocationOpt[] = [];
  const warehouses: LocationOpt[] = [];
  const backrooms: LocationOpt[] = [];
  for (const loc of list) {
    if (loc.warehouse_type === "in_store_hub") backrooms.push(loc);
    else if (loc.location_role === "warehouse") warehouses.push(loc);
    else stores.push(loc);
  }
  return { stores, warehouses, backrooms };
}

function formatLocOption(loc: LocationOpt): string {
  if (loc.warehouse_type === "in_store_hub") {
    const linked = loc.linked_stores?.[0]?.name;
    return linked ? `${loc.name} (Backroom · ${linked})` : `${loc.name} (Backroom)`;
  }
  return loc.code ? `${loc.name} [${loc.code}]` : loc.name;
}

export default function StoreCycleCountsPage() {
  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [storeId, setStoreId] = useState("");
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [history, setHistory] = useState<HistoricalCount[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"new" | "history">("new");

  // Guided Audit Setup Bar state
  const [scopePreset, setScopePreset] = useState<AuditScopePreset>("rapid_scan");
  const [selectedCategory, setSelectedCategory] = useState("");
  const [blindMode, setBlindMode] = useState(false);

  // Rapid Barcode Scan + Draft sheet state
  const [scanInput, setScanInput] = useState("");
  const [lastScannedLabel, setLastScannedLabel] = useState<string | null>(null);
  const [draftLines, setDraftLines] = useState<CountDraftLine[]>([]);
  const [notes, setNotes] = useState("");
  const [posting, setPosting] = useState(false);
  const [savedDraftMeta, setSavedDraftMeta] = useState<SavedDraftPayload | null>(null);
  const scanInputRef = useRef<HTMLInputElement | null>(null);

  const loadForStore = useCallback(async (sid: string) => {
    if (!sid) return;
    setLoading(true);
    try {
      const [itemsRes, countsRes] = await Promise.all([
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/items?per_page=200`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/counts`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);
      if (itemsRes.ok) {
        const j = (await itemsRes.json().catch(() => ({}))) as {
          data?: CatalogItem[] | { items?: CatalogItem[]; data?: CatalogItem[] };
        };
        const rows = Array.isArray(j.data)
          ? j.data
          : Array.isArray(j.data?.items)
            ? j.data.items
            : Array.isArray(j.data?.data)
              ? j.data.data
              : [];
        setCatalog(rows);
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
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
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
        for (const s of stList) {
          const rawRole = String(s.location_role || "store");
          const normRole = rawRole === "dark_store" || rawRole === "in_store_hub" ? "warehouse" : rawRole;
          map.set(s.id, {
            ...s,
            location_role: normRole,
            warehouse_type:
              normRole === "warehouse"
                ? s.warehouse_type || (rawRole === "in_store_hub" ? "in_store_hub" : "warehouse")
                : null,
            linked_stores: Array.isArray(s.linked_stores) ? s.linked_stores : [],
          });
        }
        for (const w of whList) {
          const prev = map.get(w.id);
          const linked =
            Array.isArray(w.linked_stores) && w.linked_stores.length > 0
              ? w.linked_stores
              : (prev?.linked_stores ?? []);
          map.set(w.id, {
            ...prev,
            ...w,
            location_role: "warehouse",
            warehouse_type:
              w.warehouse_type || prev?.warehouse_type || (linked.length > 0 ? "in_store_hub" : "warehouse"),
            linked_stores: linked,
          });
        }
        const merged = Array.from(map.values());
        setLocations(merged);
        const initial = me?.data?.store?.id || merged[0]?.id || "";
        setStoreId(initial);
        if (initial) {
          setSavedDraftMeta(readSavedDraft(initial));
          void loadForStore(initial);
        } else {
          setLoading(false);
        }
      })
      .catch(() => setLoading(false));
  }, [loadForStore]);

  const groupedLocs = useMemo(() => groupLocations(locations), [locations]);
  const activeLocation = useMemo(
    () => locations.find((l) => l.id === storeId) ?? null,
    [locations, storeId],
  );

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const it of catalog) {
      if (it.category?.trim()) set.add(it.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [catalog]);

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

  function toDraftLine(item: CatalogItem, initialCounted: string): CountDraftLine {
    return {
      store_item_id: item.id,
      sku: item.sku,
      name: item.name,
      category: item.category ?? null,
      unit: item.unit_short || "pcs",
      expected_qty: Number(item.on_hand || 0),
      reserved_qty: Number(item.reserved || 0),
      cost_paise: Math.max(0, Number(item.cost_paise || 0)),
      counted_qty: initialCounted,
    };
  }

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
      const startQty = incrementIfExists ? "1" : blindMode ? "" : String(Number(item.on_hand || 0));
      return [toDraftLine(item, startQty), ...prev];
    });
    setScanInput("");
  }

  function handleBarcodeEnter() {
    const q = scanInput.trim().toLowerCase();
    if (!q) return;
    const exact = catalog.find(
      (it) => it.sku.toLowerCase() === q || (it.barcode || "").toLowerCase() === q,
    );
    const chosen = exact ?? (scanMatches.length === 1 ? scanMatches[0] : null);
    if (chosen) {
      addItemToCount(chosen, true);
      setLastScannedLabel(`${chosen.name} (${chosen.sku}) · +1`);
      notify.ok(`Scanned ${chosen.name} (+1 counted).`);
    } else {
      notify.error("No matching SKU or barcode found in this location.");
    }
  }

  function applyScopePreset(preset: AuditScopePreset, categoryOverride?: string) {
    setScopePreset(preset);
    if (preset === "rapid_scan") {
      setTimeout(() => scanInputRef.current?.focus(), 50);
      return;
    }

    const existing = new Set(draftLines.map((l) => l.store_item_id));
    let candidates: CatalogItem[] = [];
    let label = "";

    if (preset === "all") {
      candidates = catalog.slice(0, 200);
      label = "All Catalog";
    } else if (preset === "low_negative") {
      candidates = catalog.filter((it) => {
        const qty = Number(it.on_hand || 0);
        const reorder = Number(it.reorder_point || 0);
        return qty <= 0 || (reorder > 0 && qty <= reorder);
      });
      label = "Low & Negative Stock";
    } else if (preset === "category") {
      const cat = categoryOverride ?? selectedCategory;
      if (!cat) {
        if (categories.length > 0) {
          const firstCat = categories[0];
          setSelectedCategory(firstCat);
          candidates = catalog.filter((it) => (it.category?.trim() || "") === firstCat);
          label = `Category: ${firstCat}`;
        } else {
          notify.info("No product categories found in this location.");
          return;
        }
      } else {
        candidates = catalog.filter((it) => (it.category?.trim() || "") === cat);
        label = `Category: ${cat}`;
      }
    }

    const additions = candidates
      .filter((it) => !existing.has(it.id))
      .map((it) => toDraftLine(it, blindMode ? "" : String(Number(it.on_hand || 0))));

    if (additions.length === 0) {
      notify.info(`No additional items to load for "${label}".`);
      return;
    }
    setDraftLines((prev) => [...prev, ...additions]);
    notify.ok(`Loaded ${additions.length} item${additions.length === 1 ? "" : "s"} (${label}).`);
  }

  function handleSaveDraft() {
    if (!storeId || draftLines.length === 0) {
      notify.info("Add at least one item before saving a draft.");
      return;
    }
    const payload: SavedDraftPayload = {
      savedAt: new Date().toISOString(),
      blindMode,
      notes,
      lines: draftLines,
    };
    try {
      window.localStorage.setItem(draftStorageKey(storeId), JSON.stringify(payload));
      setSavedDraftMeta(payload);
      notify.success(`Saved draft (${draftLines.length} items) for ${activeLocation?.name || "this location"}.`);
    } catch {
      notify.error("Could not save draft to browser storage.");
    }
  }

  function handleRestoreDraft() {
    if (!savedDraftMeta) return;
    setDraftLines(savedDraftMeta.lines);
    setBlindMode(Boolean(savedDraftMeta.blindMode));
    setNotes(savedDraftMeta.notes || "");
    notify.success(`Restored ${savedDraftMeta.lines.length} items from saved draft.`);
  }

  function handleDiscardDraft() {
    if (!storeId) return;
    try {
      window.localStorage.removeItem(draftStorageKey(storeId));
    } catch {
      // ignore
    }
    setSavedDraftMeta(null);
    notify.info("Saved draft cleared.");
  }

  function handleExportCsv() {
    if (draftLines.length === 0) return;
    const headers = blindMode
      ? ["SKU", "Item", "Category", "Unit", "Counted Qty"]
      : ["SKU", "Item", "Category", "Unit", "Expected On-Hand", "Counted Qty", "Variance Qty", "Unit Cost (INR)", "Variance Value (INR)"];
    const rows = draftLines.map((l) => {
      const counted = l.counted_qty.trim() === "" ? "" : Number(l.counted_qty);
      if (blindMode) {
        return [l.sku, l.name, l.category ?? "", l.unit, counted];
      }
      const diff = typeof counted === "number" && Number.isFinite(counted)
        ? Number((counted - l.expected_qty).toFixed(3))
        : "";
      const valInr = typeof diff === "number" ? ((diff * l.cost_paise) / 100).toFixed(2) : "";
      return [
        l.sku,
        l.name,
        l.category ?? "",
        l.unit,
        l.expected_qty,
        counted,
        diff,
        (l.cost_paise / 100).toFixed(2),
        valInr,
      ];
    });
    const csv = [headers, ...rows]
      .map((r) => r.map((v) => `"${String(v).replaceAll('"', '""')}"`).join(","))
      .join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cycle-count-${(activeLocation?.code || "store").toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Live Financial Variance KPI metrics
  const kpis = useMemo(() => {
    let countedLines = 0;
    let uncountedLines = 0;
    let exactMatches = 0;
    let shortageUnits = 0;
    let shortageValuePaise = 0;
    let excessUnits = 0;
    let excessValuePaise = 0;
    let netValuePaise = 0;

    for (const l of draftLines) {
      if (l.counted_qty.trim() === "") {
        uncountedLines++;
        continue;
      }
      const counted = Number(l.counted_qty);
      if (!Number.isFinite(counted)) {
        uncountedLines++;
        continue;
      }
      countedLines++;
      const diff = Number((counted - l.expected_qty).toFixed(3));
      const impactPaise = Math.round(diff * l.cost_paise);
      netValuePaise += impactPaise;
      if (diff < -0.0001) {
        shortageUnits += Math.abs(diff);
        shortageValuePaise += Math.abs(impactPaise);
      } else if (diff > 0.0001) {
        excessUnits += diff;
        excessValuePaise += impactPaise;
      } else {
        exactMatches++;
      }
    }

    return {
      totalLines: draftLines.length,
      countedLines,
      uncountedLines,
      exactMatches,
      shortageUnits: Number(shortageUnits.toFixed(3)),
      shortageValuePaise,
      excessUnits: Number(excessUnits.toFixed(3)),
      excessValuePaise,
      netValuePaise,
    };
  }, [draftLines]);

  async function handlePostCycleCount(e: FormEvent) {
    e.preventDefault();
    if (!storeId || draftLines.length === 0 || posting) return;

    const uncounted = draftLines.filter((l) => l.counted_qty.trim() === "" || !Number.isFinite(Number(l.counted_qty)));
    if (uncounted.length > 0) {
      notify.error(`Enter counted quantities for all ${uncounted.length} remaining item(s) before posting.`);
      return;
    }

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
          notes:
            notes.trim() ||
            `${blindMode ? "Blind cycle count" : "Cycle count"} posted (${payloadLines.length} SKUs)`,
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
      setLastScannedLabel(null);
      try {
        window.localStorage.removeItem(draftStorageKey(storeId));
      } catch {
        // ignore
      }
      setSavedDraftMeta(null);
      await loadForStore(storeId);
      setTab("history");
    } catch {
      notify.error("Network error while posting cycle count.");
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className="space-y-5 pb-14">
      <PageHeader
        icon={<ClipboardCheck className="h-5 w-5" />}
        title="Cycle Counts & Stock Audit Studio"
        description="Run blind or guided shelf audits by category, low stock, or rapid barcode scan with live financial variance tracking."
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="counts" />
            <Button
              size="sm"
              variant="secondary"
              onClick={handleExportCsv}
              disabled={draftLines.length === 0}
            >
              <Download size={14} />
              Export CSV
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={handleSaveDraft}
              disabled={draftLines.length === 0}
            >
              <Save size={14} />
              Save Draft
            </Button>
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

      {/* Guided Audit Setup Bar */}
      <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Grouped Location Selector */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-bg px-3 py-1.5">
              {activeLocation?.warehouse_type === "in_store_hub" ? (
                <Archive size={14} className="text-amber-600 dark:text-amber-400" />
              ) : activeLocation?.location_role === "warehouse" ? (
                <Warehouse size={14} className="text-purple-600 dark:text-purple-400" />
              ) : (
                <Store size={14} className="text-emerald-600 dark:text-emerald-400" />
              )}
              <select
                value={storeId}
                onChange={(e) => {
                  const next = e.target.value;
                  setStoreId(next);
                  setDraftLines([]);
                  setSelectedCategory("");
                  setLastScannedLabel(null);
                  setSavedDraftMeta(readSavedDraft(next));
                  void loadForStore(next);
                }}
                aria-label="Audit location"
                className="bg-transparent text-xs font-semibold text-ink focus:outline-none cursor-pointer"
              >
                {groupedLocs.stores.length > 0 ? (
                  <optgroup label="Retail Stores (POS)">
                    {groupedLocs.stores.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {formatLocOption(loc)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {groupedLocs.warehouses.length > 0 ? (
                  <optgroup label="Dark Stores & Warehouses">
                    {groupedLocs.warehouses.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {formatLocOption(loc)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {groupedLocs.backrooms.length > 0 ? (
                  <optgroup label="In-Store Backrooms">
                    {groupedLocs.backrooms.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {formatLocOption(loc)}
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </div>

            {/* Audit Scope Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: "all", label: `All Catalog (${Math.min(catalog.length, 200)})` },
                  { id: "category", label: "By Category" },
                  { id: "low_negative", label: "Low & Negative Stock Only" },
                  { id: "rapid_scan", label: "Rapid Barcode Scan" },
                ] as const
              ).map((p) => {
                const active = scopePreset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyScopePreset(p.id)}
                    className={`inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                      active
                        ? "border-accent bg-accent-soft text-accent"
                        : "border-line bg-bg text-ink-2 hover:border-accent/40 hover:text-ink"
                    }`}
                  >
                    {p.id === "rapid_scan" ? <Barcode size={13} /> : null}
                    {p.id === "category" ? <Layers size={13} /> : null}
                    {p.id === "low_negative" ? <AlertTriangle size={13} /> : null}
                    {p.id === "all" ? <Search size={13} /> : null}
                    {p.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Blind Count Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={blindMode}
            onClick={() => setBlindMode((v) => !v)}
            className={`inline-flex h-9 cursor-pointer items-center gap-2 rounded-xl border px-3.5 text-xs font-semibold transition ${
              blindMode
                ? "border-indigo-400 bg-indigo-50 text-indigo-800 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-200"
                : "border-line bg-bg text-ink-2 hover:text-ink"
            }`}
          >
            {blindMode ? <EyeOff size={14} /> : <Eye size={14} />}
            <span>Blind Count: {blindMode ? "ON" : "OFF"}</span>
          </button>
        </div>

        {/* Category Picker Row when By Category is selected */}
        {scopePreset === "category" ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <span className="text-xs font-semibold text-muted">Category:</span>
            <select
              value={selectedCategory}
              onChange={(e) => {
                setSelectedCategory(e.target.value);
                if (e.target.value) applyScopePreset("category", e.target.value);
              }}
              className="h-9 cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
            >
              <option value="">Choose category to load...</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
            {selectedCategory ? (
              <button
                type="button"
                onClick={() => applyScopePreset("category", selectedCategory)}
                className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl bg-accent px-3 text-xs font-semibold text-accent-ink"
              >
                <Plus size={13} /> Load Category Items
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Restore Saved Draft Banner */}
      {savedDraftMeta && draftLines.length === 0 && tab === "new" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50/75 px-4 py-3 text-xs text-amber-950 dark:border-amber-700/70 dark:bg-amber-950/35 dark:text-amber-100">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-4.5 w-4.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <span className="font-semibold">
                Saved cycle count draft found ({savedDraftMeta.lines.length} items)
              </span>
              <span className="ml-2 text-[11px] opacity-85">
                Saved {new Date(savedDraftMeta.savedAt).toLocaleString("en-IN")}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDiscardDraft}
              className="cursor-pointer rounded-lg border border-amber-300/80 bg-surface px-3 py-1.5 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              Discard
            </button>
            <button
              type="button"
              onClick={handleRestoreDraft}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              <RotateCcw size={13} />
              Restore Draft
            </button>
          </div>
        </div>
      ) : null}

      {/* Live Financial Variance KPI Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Items Counted</p>
          <p className="mt-1 text-lg font-bold tabular-nums text-ink">
            {kpis.countedLines}
            <span className="text-xs font-medium text-muted"> / {kpis.totalLines}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            {kpis.uncountedLines > 0 ? `${kpis.uncountedLines} pending input` : "Ready to post"}
          </p>
        </div>

        <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/50 p-3.5 shadow-2xs dark:border-emerald-900/50 dark:bg-emerald-950/25">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            Exact Matches
          </p>
          <p className="mt-1 text-lg font-bold tabular-nums text-emerald-800 dark:text-emerald-200">
            {blindMode ? "Hidden" : kpis.exactMatches}
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-700/80 dark:text-emerald-400/80">
            {blindMode ? "Blind count active" : "Zero variance SKUs"}
          </p>
        </div>

        <div className="rounded-2xl border border-rose-200/80 bg-rose-50/50 p-3.5 shadow-2xs dark:border-rose-900/50 dark:bg-rose-950/25">
          <div className="flex items-center justify-between">
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-rose-700 dark:text-rose-400">
              Shortage Units (-₹)
            </p>
            <TrendingDown className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
          </div>
          <p className="mt-1 text-lg font-bold tabular-nums text-rose-800 dark:text-rose-200">
            {blindMode ? "Hidden" : `-${kpis.shortageUnits}`}
          </p>
          <p className="mt-0.5 font-mono text-[11px] font-semibold text-rose-700 dark:text-rose-400">
            {blindMode ? "Reveal on review" : `-${formatInr(kpis.shortageValuePaise)}`}
          </p>
        </div>

        <div className="rounded-2xl border border-sky-200/80 bg-sky-50/50 p-3.5 shadow-2xs dark:border-sky-900/50 dark:bg-sky-950/25">
          <div className="flex items-center justify-between">
            <p className="text-[10.5px] font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">
              Excess Units (+₹)
            </p>
            <TrendingUp className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
          </div>
          <p className="mt-1 text-lg font-bold tabular-nums text-sky-800 dark:text-sky-200">
            {blindMode ? "Hidden" : `+${kpis.excessUnits}`}
          </p>
          <p className="mt-0.5 font-mono text-[11px] font-semibold text-sky-700 dark:text-sky-400">
            {blindMode ? "Reveal on review" : `+${formatInr(kpis.excessValuePaise)}`}
          </p>
        </div>

        <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
          <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Net Variance ₹</p>
          <p
            className={`mt-1 font-mono text-lg font-bold tabular-nums ${
              blindMode
                ? "text-muted"
                : kpis.netValuePaise > 0
                  ? "text-emerald-600 dark:text-emerald-400"
                  : kpis.netValuePaise < 0
                    ? "text-rose-600 dark:text-rose-400"
                    : "text-ink"
            }`}
          >
            {blindMode
              ? "Blind Mode"
              : `${kpis.netValuePaise > 0 ? "+" : kpis.netValuePaise < 0 ? "-" : ""}${formatInr(Math.abs(kpis.netValuePaise))}`}
          </p>
          <p className="mt-0.5 text-[11px] text-muted">
            {blindMode ? "Toggle Blind OFF to audit" : "Live cost impact"}
          </p>
        </div>
      </div>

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
          {/* Rapid Barcode Scan Assist Bar */}
          <div className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative min-w-[260px] flex-1">
                <Barcode
                  size={16}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-accent"
                />
                <input
                  ref={scanInputRef}
                  value={scanInput}
                  onChange={(e) => setScanInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleBarcodeEnter();
                    }
                  }}
                  placeholder="Rapid barcode scan or search SKU / product name (Enter increments +1)..."
                  className="h-10.5 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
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
                          {blindMode
                            ? "Add to blind sheet"
                            : `Expected: ${Number(it.on_hand || 0)} ${it.unit_short || "pcs"}`}
                        </span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {draftLines.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setDraftLines([]);
                    setLastScannedLabel(null);
                  }}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-muted hover:text-danger"
                >
                  <Trash2 size={13} />
                  Clear Sheet
                </button>
              ) : null}
            </div>

            {lastScannedLabel ? (
              <div className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                <CheckCircle2 size={12} />
                Last scanned: {lastScannedLabel}
              </div>
            ) : null}
          </div>

          {/* Expected vs Counted Variance Table */}
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-2xs">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                <tr>
                  <th className="px-4 py-3">Product &amp; SKU</th>
                  {!blindMode ? <th className="px-4 py-3 text-right">Expected On-Hand</th> : null}
                  <th className="px-4 py-3 text-right">Counted Qty</th>
                  {!blindMode ? (
                    <>
                      <th className="px-4 py-3 text-right">Variance</th>
                      <th className="px-4 py-3 text-right">Value Impact</th>
                    </>
                  ) : null}
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {draftLines.length === 0 ? (
                  <tr>
                    <td colSpan={blindMode ? 4 : 7} className="px-4 py-12 text-center text-ink-2">
                      Choose an audit scope preset above or scan barcodes to begin counting physical inventory.
                    </td>
                  </tr>
                ) : (
                  draftLines.map((l) => {
                    const hasCount = l.counted_qty.trim() !== "" && Number.isFinite(Number(l.counted_qty));
                    const countedNum = hasCount ? Number(l.counted_qty) : 0;
                    const variance = hasCount ? Number((countedNum - l.expected_qty).toFixed(3)) : 0;
                    const valueImpactPaise = hasCount ? Math.round(variance * l.cost_paise) : 0;
                    const belowReserved = hasCount && countedNum + 0.0001 < l.reserved_qty;

                    return (
                      <tr key={l.store_item_id} className="hover:bg-bg/40">
                        <td className="px-4 py-2.5">
                          <div className="font-semibold text-ink">{l.name}</div>
                          <div className="font-mono text-[11px] text-ink-3">
                            {l.sku}
                            {l.category ? ` · ${l.category}` : ""}
                            {!blindMode && l.reserved_qty > 0 ? ` · Reserved: ${l.reserved_qty}` : ""}
                          </div>
                        </td>
                        {!blindMode ? (
                          <td className="num px-4 py-2.5 text-right font-medium text-ink-2">
                            {l.expected_qty} {l.unit}
                          </td>
                        ) : null}
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              step="any"
                              min="0"
                              placeholder="Enter qty"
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
                                belowReserved
                                  ? "border-rose-500 bg-rose-50/40 dark:bg-rose-950/30"
                                  : "border-line bg-bg"
                              }`}
                            />
                            <span className="text-[10.5px] text-muted">{l.unit}</span>
                          </div>
                        </td>
                        {!blindMode ? (
                          <>
                            <td
                              className={`num px-4 py-2.5 text-right font-bold ${
                                !hasCount
                                  ? "text-ink-3"
                                  : variance > 0
                                    ? "text-sky-600 dark:text-sky-400"
                                    : variance < 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-emerald-600 dark:text-emerald-400"
                              }`}
                            >
                              {!hasCount ? "—" : variance > 0 ? `+${variance}` : variance}
                            </td>
                            <td
                              className={`num px-4 py-2.5 text-right font-mono font-semibold ${
                                !hasCount
                                  ? "text-ink-3"
                                  : valueImpactPaise > 0
                                    ? "text-sky-600 dark:text-sky-400"
                                    : valueImpactPaise < 0
                                      ? "text-rose-600 dark:text-rose-400"
                                      : "text-muted"
                              }`}
                            >
                              {!hasCount
                                ? "—"
                                : valueImpactPaise === 0
                                  ? "₹0"
                                  : `${valueImpactPaise > 0 ? "+" : "-"}${formatInr(Math.abs(valueImpactPaise))}`}
                            </td>
                          </>
                        ) : null}
                        <td className="px-4 py-2.5">
                          {!hasCount ? (
                            <StatusBadge status="draft" label="Pending" />
                          ) : blindMode ? (
                            <StatusBadge status="active" label="Counted" />
                          ) : belowReserved ? (
                            <StatusBadge status="expired" label="Below Reserved" />
                          ) : variance === 0 ? (
                            <StatusBadge status="active" label="Matched" />
                          ) : variance > 0 ? (
                            <StatusBadge status="in_transit" label="Excess" />
                          ) : (
                            <StatusBadge status="expiring_soon" label="Shortage" />
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            aria-label={`Remove ${l.name}`}
                            onClick={() =>
                              setDraftLines((prev) =>
                                prev.filter((x) => x.store_item_id !== l.store_item_id),
                              )
                            }
                            className="cursor-pointer rounded-lg p-1.5 text-ink-3 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40"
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
              <div className="flex flex-wrap items-center gap-2">
                {blindMode ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setBlindMode(false)}
                  >
                    <Eye size={14} />
                    Reveal Variance &amp; Review
                  </Button>
                ) : null}
                <Button type="submit" disabled={posting || kpis.uncountedLines > 0}>
                  {posting ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                  Approve &amp; Post {draftLines.length} Adjustments
                </Button>
              </div>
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
            history.map((hc) => {
              const hcLines = hc.lines ?? [];
              let hcShortages = 0;
              let hcExcess = 0;
              let hcMatched = 0;
              for (const ln of hcLines) {
                const expectedVal = Number(ln.on_hand_qty ?? ln.expected_qty ?? 0);
                const countedVal = Number(ln.counted_qty ?? 0);
                const deltaVal = Number(
                  ln.delta_qty ?? ln.variance_qty ?? Number((countedVal - expectedVal).toFixed(3)),
                );
                if (deltaVal < -0.0001) hcShortages++;
                else if (deltaVal > 0.0001) hcExcess++;
                else hcMatched++;
              }

              return (
                <div
                  key={hc.id}
                  className="rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
                    <div>
                      <p className="text-xs font-semibold text-ink">
                        {hc.notes || `Stock Count #${hc.id.slice(0, 8).toUpperCase()}`}
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-3">
                        {new Date(hc.created_at).toLocaleString("en-IN")} · {hcLines.length} SKUs audited
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {hcMatched > 0 ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                          {hcMatched} matched
                        </span>
                      ) : null}
                      {hcShortages > 0 ? (
                        <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:bg-rose-950/50 dark:text-rose-300">
                          {hcShortages} shortage
                        </span>
                      ) : null}
                      {hcExcess > 0 ? (
                        <span className="rounded-full bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-700 dark:bg-sky-950/50 dark:text-sky-300">
                          {hcExcess} excess
                        </span>
                      ) : null}
                      <StatusBadge status={hc.status || "completed"} />
                    </div>
                  </div>
                  {hcLines.length > 0 ? (
                    <div className="overflow-x-auto rounded-xl border border-line">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-surface-muted/50 text-[10.5px] uppercase text-ink-2">
                          <tr>
                            <th className="px-3 py-2">Item</th>
                            <th className="px-3 py-2 text-right">Expected</th>
                            <th className="px-3 py-2 text-right">Counted</th>
                            <th className="px-3 py-2 text-right">Variance</th>
                            <th className="px-3 py-2 text-right">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {hcLines.map((ln) => {
                            const rawExpected = ln.on_hand_qty ?? ln.expected_qty;
                            const expectedNum = rawExpected != null ? Number(rawExpected) : null;
                            const countedNum = ln.counted_qty != null ? Number(ln.counted_qty) : null;
                            const rawDelta = ln.delta_qty ?? ln.variance_qty;
                            const v = Number(
                              rawDelta != null
                                ? Number(rawDelta)
                                : Number(((countedNum ?? 0) - (expectedNum ?? 0)).toFixed(3)),
                            );
                            return (
                              <tr key={ln.id}>
                                <td className="px-3 py-2">
                                  <div className="font-medium text-ink">
                                    {ln.item_name || ln.sku || ln.store_item_id}
                                  </div>
                                  {ln.sku && ln.item_name ? (
                                    <div className="font-mono text-[10.5px] text-ink-3">{ln.sku}</div>
                                  ) : null}
                                </td>
                                <td className="num px-3 py-2 text-right text-ink-2">
                                  {expectedNum !== null ? expectedNum : "—"}
                                </td>
                                <td className="num px-3 py-2 text-right font-semibold text-ink">
                                  {countedNum !== null ? countedNum : "—"}
                                </td>
                                <td
                                  className={`num px-3 py-2 text-right font-semibold ${
                                    v > 0
                                      ? "text-sky-600 dark:text-sky-400"
                                      : v < 0
                                        ? "text-rose-600 dark:text-rose-400"
                                        : "text-emerald-600 dark:text-emerald-400"
                                  }`}
                                >
                                  {v > 0 ? `+${v}` : v}
                                </td>
                                <td className="px-3 py-2 text-right">
                                  {v === 0 ? (
                                    <StatusBadge status="active" label="Matched" />
                                  ) : v > 0 ? (
                                    <StatusBadge status="in_transit" label="Excess" />
                                  ) : (
                                    <StatusBadge status="expiring_soon" label="Shortage" />
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
