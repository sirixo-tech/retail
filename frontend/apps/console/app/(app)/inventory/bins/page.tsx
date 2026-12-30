"use client";

import { buildCode128SvgMarkup } from "@/app/lib/barcode-utils";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import {
  RackFloorCanvas,
  formatQty,
  getRackStatus,
  type BinBalanceItem,
  type BinRow,
  type BinsViewMode,
  type GhostRackPreview,
  type RackStatusKey,
} from "@/components/warehouse-rack-wall";
import { Button, Modal, confirmAction, notify } from "@selfx/ui";
import { AnimatePresence, motion } from "framer-motion";
import {
  Archive,
  ArrowDownToLine,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  History,
  Inbox,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  MapPin,
  Maximize2,
  Minimize2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Store,
  Warehouse,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";

interface LocationOpt {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
  warehouse_type?: string | null;
  linked_stores?: Array<{ id: string; name: string }>;
}

interface UnbinnedItemRow {
  store_item_id: string;
  sku: string;
  name: string;
  unit_short?: string;
  on_hand: number;
  binned_qty: number;
  unbinned_qty: number;
  image_url?: string | null;
}

interface PutawayRow {
  id: string;
  bin_id: string;
  bin_code: string;
  zone: string;
  store_item_id: string;
  sku: string;
  item_name?: string | null;
  qty: number;
  scanned_barcode?: string | null;
  notes?: string | null;
  created_at: string;
}

interface StoreItemOpt {
  id: string;
  sku: string;
  barcode?: string | null;
  name: string;
  unit_short?: string | null;
  on_hand: string | number;
  image_url?: string | null;
  thumbnail_url?: string | null;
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

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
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

function normalizeUnbinned(rawList: unknown[]): UnbinnedItemRow[] {
  return rawList
    .map((entry) => {
      const u = (entry ?? {}) as Record<string, unknown>;
      const onHand = Number(u.on_hand ?? 0);
      const binned = Number(u.binned_qty ?? 0);
      const unbinned =
        u.unbinned_qty !== undefined && u.unbinned_qty !== null
          ? Number(u.unbinned_qty)
          : Math.max(0, Number((onHand - binned).toFixed(3)));
      return {
        store_item_id: String(u.store_item_id ?? u.id ?? ""),
        sku: String(u.sku ?? ""),
        name: String(u.name ?? u.item_name ?? u.name_override ?? u.sku ?? "Item"),
        unit_short: u.unit_short ? String(u.unit_short) : "pcs",
        on_hand: onHand,
        binned_qty: binned,
        unbinned_qty: unbinned,
        image_url: typeof u.image_url === "string" ? u.image_url : null,
      };
    })
    .filter((u) => u.store_item_id && u.unbinned_qty > 0.0001);
}

function suggestNextRackCode(existingCodes: Set<string>, prefix = "R"): string {
  let num = 1;
  while (existingCodes.has(`${prefix}${num}`)) num += 1;
  return `${prefix}${num}`;
}

export default function WarehouseBinsAndPutawayPage() {
  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [storeId, setStoreId] = useState("");
  const [bins, setBins] = useState<BinRow[]>([]);
  const [serverUnbinned, setServerUnbinned] = useState<UnbinnedItemRow[] | null>(null);
  const [putaways, setPutaways] = useState<PutawayRow[]>([]);
  const [items, setItems] = useState<StoreItemOpt[]>([]);
  const [loading, setLoading] = useState(true);

  // Architectural Blueprint Toolbar States
  const [zoneFilter, setZoneFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | RackStatusKey>("all");
  const [viewMode, setViewMode] = useState<BinsViewMode>("floor");
  const [editLayout, setEditLayout] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [showAisles, setShowAisles] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [showGrid, setShowGrid] = useState(true);

  // Glowing Newly-Added / Updated Rack IDs (pure border-only trace auto-expires after 3.3s)
  const [glowingBinIds, setGlowingBinIds] = useState<Set<string>>(new Set());
  const glowTimersRef = useRef<Map<string, number>>(new Map());

  // On-Demand Slide-Over Drawers
  const [selectedBinId, setSelectedBinId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [unbinnedDrawerOpen, setUnbinnedDrawerOpen] = useState(false);
  const [unbinnedSearch, setUnbinnedSearch] = useState("");

  // Live Slide-Over Add / Edit Rack Panel (non-blocking so user sees Ghost Preview on Canvas!)
  const [rackPanelOpen, setRackPanelOpen] = useState(false);
  const [editingBin, setEditingBin] = useState<BinRow | null>(null);
  const [zone, setZone] = useState("ZONE-A");
  const [binCode, setBinCode] = useState("");
  const [aisle, setAisle] = useState("");
  const [rack, setRack] = useState("");
  const [shelf, setShelf] = useState("");
  const [binStatus, setBinStatus] = useState<"active" | "inactive">("active");
  const [maxCapacity, setMaxCapacity] = useState("");
  const [batchMode, setBatchMode] = useState(false);
  const [batchPrefix, setBatchPrefix] = useState("A");
  const [batchCount, setBatchCount] = useState(4);
  const [savingBin, setSavingBin] = useState(false);

  // Putaway Modal
  const [putawayOpen, setPutawayOpen] = useState(false);
  const [pwBinId, setPwBinId] = useState("");
  const [pwItemId, setPwItemId] = useState("");
  const [pwQty, setPwQty] = useState("");
  const [pwBarcode, setPwBarcode] = useState("");
  const [pwNotes, setPwNotes] = useState("");
  const [savingPutaway, setSavingPutaway] = useState(false);

  // Move / Re-Slot Modal
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveFromBinId, setMoveFromBinId] = useState("");
  const [moveToBinId, setMoveToBinId] = useState("");
  const [moveItemId, setMoveItemId] = useState("");
  const [moveQty, setMoveQty] = useState("");
  const [moveNotes, setMoveNotes] = useState("");
  const [movingStock, setMovingStock] = useState(false);
  const [deletingBinId, setDeletingBinId] = useState<string | null>(null);

  // Full Activity Ledger Modal
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerSearch, setLedgerSearch] = useState("");

  const triggerGlow = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setGlowingBinIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) next.add(id);
      return next;
    });
    for (const id of ids) {
      const prevTimer = glowTimersRef.current.get(id);
      if (prevTimer) window.clearTimeout(prevTimer);
      const timer = window.setTimeout(() => {
        setGlowingBinIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        glowTimersRef.current.delete(id);
      }, 3300);
      glowTimersRef.current.set(id, timer);
    }
  }, []);

  useEffect(() => {
    const timers = glowTimersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
    };
  }, []);

  const loadAll = useCallback(async (sid: string): Promise<BinRow[]> => {
    if (!sid) return [];
    setLoading(true);
    try {
      const [binsRes, pwRes, itemsRes] = await Promise.all([
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/bins`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/putaways`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
        fetch(`/api/v1/stores/${encodeURIComponent(sid)}/items?per_page=200`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        }),
      ]);

      let normalizedBins: BinRow[] = [];
      if (binsRes.ok) {
        const j = (await binsRes.json().catch(() => ({}))) as {
          data?: BinRow[] | { bins?: BinRow[]; unbinned_items?: unknown[] };
          bins?: BinRow[];
          meta?: { unbinned_items?: unknown[] };
          unbinned_items?: unknown[];
        };
        const binRows: BinRow[] = Array.isArray(j?.data)
          ? j.data
          : Array.isArray(j?.data?.bins)
            ? j.data.bins
            : Array.isArray(j?.bins)
              ? j.bins
              : [];
        normalizedBins = binRows.map((b) => ({
          ...b,
          total_qty: Number(b.total_units ?? b.total_qty ?? 0),
          total_units: Number(b.total_units ?? b.total_qty ?? 0),
          max_capacity_units:
            b.max_capacity_units !== undefined && b.max_capacity_units !== null
              ? Number(b.max_capacity_units)
              : null,
        }));
        setBins(normalizedBins);

        const rawUnbinned =
          (!Array.isArray(j?.data) ? j?.data?.unbinned_items : undefined) ??
          j?.meta?.unbinned_items ??
          j?.unbinned_items;
        setServerUnbinned(Array.isArray(rawUnbinned) ? normalizeUnbinned(rawUnbinned) : null);
      } else {
        setBins([]);
        setServerUnbinned(null);
      }

      if (pwRes.ok) {
        const j = (await pwRes.json().catch(() => ({}))) as { data?: PutawayRow[] };
        setPutaways(Array.isArray(j.data) ? j.data : []);
      } else {
        setPutaways([]);
      }

      if (itemsRes.ok) {
        const j = (await itemsRes.json().catch(() => ({}))) as {
          data?: StoreItemOpt[] | { items?: StoreItemOpt[]; data?: StoreItemOpt[] };
        };
        const rows = Array.isArray(j.data)
          ? j.data
          : Array.isArray(j.data?.items)
            ? j.data.items
            : Array.isArray(j.data?.data)
              ? j.data.data
              : [];
        setItems(rows);
      } else {
        setItems([]);
      }

      return normalizedBins;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.all([
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
    ])
      .then(([wh, st]) => {
        const whList: LocationOpt[] = Array.isArray(wh?.data?.warehouses)
          ? wh.data.warehouses
          : Array.isArray(wh?.data)
            ? wh.data
            : [];
        const stList: LocationOpt[] = Array.isArray(st?.data?.stores)
          ? st.data.stores
          : Array.isArray(st?.data)
            ? st.data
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
        const initial =
          merged.find((l) => l.location_role === "warehouse" && l.warehouse_type !== "in_store_hub")?.id ||
          merged.find((l) => l.location_role === "warehouse")?.id ||
          merged[0]?.id ||
          "";
        setStoreId(initial);
        if (initial) void loadAll(initial);
        else setLoading(false);
      })
      .catch(() => setLoading(false));
  }, [loadAll]);

  const groupedLocs = useMemo(() => groupLocations(locations), [locations]);
  const activeLocation = useMemo(
    () => locations.find((l) => l.id === storeId) ?? null,
    [locations, storeId],
  );

  const existingCodeSet = useMemo(
    () => new Set(bins.map((b) => b.bin_code.trim().toUpperCase())),
    [bins],
  );

  const pickOrderMap = useMemo(() => {
    const sorted = [...bins].sort((a, b) =>
      `${a.zone}-${a.aisle || ""}-${a.rack || ""}-${a.shelf || ""}-${a.bin_code}`.localeCompare(
        `${b.zone}-${b.aisle || ""}-${b.rack || ""}-${b.shelf || ""}-${b.bin_code}`,
        undefined,
        { numeric: true },
      ),
    );
    const map = new Map<string, number>();
    sorted.forEach((b, idx) => map.set(b.id, idx + 1));
    return map;
  }, [bins]);

  // Zone counts (Row 1 pills, matching Floor live's `test 4 | Outside Ground 3`)
  const zoneCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of bins) {
      const z = b.zone?.trim() || "ZONE-A";
      map.set(z, (map.get(z) ?? 0) + 1);
    }
    return Array.from(map.entries()).sort(([a], [b]) => {
      const aTail = a.replace(/^ZONE[-_\s]*/i, "");
      const bTail = b.replace(/^ZONE[-_\s]*/i, "");
      const aAlpha = /^[A-Z]/i.test(aTail);
      const bAlpha = /^[A-Z]/i.test(bTail);
      if (aAlpha !== bAlpha) return aAlpha ? -1 : 1;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
    });
  }, [bins]);

  // Zone-scoped bins
  const zoneScopedBins = useMemo(() => {
    const list = zoneFilter ? bins.filter((b) => b.zone === zoneFilter) : bins;
    return [...list].sort((a, b) => (pickOrderMap.get(a.id) ?? 9999) - (pickOrderMap.get(b.id) ?? 9999));
  }, [bins, zoneFilter, pickOrderMap]);

  // Status counts for Row 2 pills (`All | Empty | Stocked | Near Full | Full | Inactive`)
  const statusCounts = useMemo(() => {
    const counts: Record<"all" | RackStatusKey, number> = {
      all: zoneScopedBins.length,
      empty: 0,
      stocked: 0,
      near_full: 0,
      full: 0,
      inactive: 0,
    };
    for (const b of zoneScopedBins) {
      counts[getRackStatus(b).key] += 1;
    }
    return counts;
  }, [zoneScopedBins]);

  const visibleBins = useMemo(() => {
    if (statusFilter === "all") return zoneScopedBins;
    return zoneScopedBins.filter((b) => getRackStatus(b).key === statusFilter);
  }, [zoneScopedBins, statusFilter]);

  // Unbinned Stock Queue
  const binnedByItemMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of bins) {
      for (const it of b.items ?? []) {
        map.set(it.store_item_id, Number(((map.get(it.store_item_id) ?? 0) + Number(it.qty || 0)).toFixed(3)));
      }
    }
    return map;
  }, [bins]);

  const unbinnedItems = useMemo<UnbinnedItemRow[]>(() => {
    if (serverUnbinned !== null) return serverUnbinned;
    const list: UnbinnedItemRow[] = [];
    for (const it of items) {
      const onHand = Number(it.on_hand || 0);
      if (onHand <= 0) continue;
      const binned = binnedByItemMap.get(it.id) ?? 0;
      const diff = Number((onHand - binned).toFixed(3));
      if (diff > 0.0001) {
        list.push({
          store_item_id: it.id,
          sku: it.sku,
          name: it.name,
          unit_short: it.unit_short || "pcs",
          on_hand: onHand,
          binned_qty: binned,
          unbinned_qty: diff,
          image_url: it.image_url ?? it.thumbnail_url ?? null,
        });
      }
    }
    return list.sort((a, b) => b.unbinned_qty - a.unbinned_qty);
  }, [serverUnbinned, items, binnedByItemMap]);

  const filteredUnbinned = useMemo(() => {
    const q = unbinnedSearch.trim().toLowerCase();
    if (!q) return unbinnedItems;
    return unbinnedItems.filter((u) => u.name.toLowerCase().includes(q) || u.sku.toLowerCase().includes(q));
  }, [unbinnedItems, unbinnedSearch]);

  const filteredPutaways = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    if (!q) return putaways;
    return putaways.filter(
      (pw) =>
        pw.bin_code.toLowerCase().includes(q) ||
        pw.zone.toLowerCase().includes(q) ||
        pw.sku.toLowerCase().includes(q) ||
        (pw.item_name || "").toLowerCase().includes(q) ||
        (pw.notes || "").toLowerCase().includes(q),
    );
  }, [putaways, ledgerSearch]);

  // Live Ghost Preview Tile displayed on canvas while user is adding a new rack
  const ghostPreview = useMemo<GhostRackPreview | null>(() => {
    if (!rackPanelOpen || editingBin) return null;
    if (batchMode) {
      const pfx = batchPrefix.trim().toUpperCase() || "A";
      const safeCount = Math.min(12, Math.max(1, batchCount));
      return {
        code: `${pfx}1–${pfx}${safeCount}`,
        zone: zone.trim().toUpperCase() || "ZONE-A",
        subtitle: zone.trim().toUpperCase() || "ZONE-A",
        batchCount: safeCount,
      };
    }
    return {
      code: binCode.trim().toUpperCase() || "NEW",
      zone: zone.trim().toUpperCase() || "ZONE-A",
      subtitle: maxCapacity.trim() ? `0 / ${maxCapacity}` : "Empty",
    };
  }, [rackPanelOpen, editingBin, batchMode, batchPrefix, batchCount, binCode, zone, maxCapacity]);

  function openAddRackPanel(defaultZone?: string) {
    setInspectorOpen(false);
    setUnbinnedDrawerOpen(false);
    setEditingBin(null);
    const z = defaultZone || zoneFilter || zoneCounts[0]?.[0] || "ZONE-A";
    setZone(z);
    setBinCode(suggestNextRackCode(existingCodeSet, "A"));
    setAisle("");
    setRack("");
    setShelf("");
    setBinStatus("active");
    setMaxCapacity("");
    setBatchMode(false);
    setBatchPrefix("A");
    setBatchCount(4);
    setRackPanelOpen(true);
  }

  function openEditRackPanel(b: BinRow) {
    setInspectorOpen(false);
    setEditingBin(b);
    setZone(b.zone || "ZONE-A");
    setBinCode(b.bin_code || "");
    setAisle(b.aisle || "");
    setRack(b.rack || "");
    setShelf(b.shelf || "");
    setBinStatus(b.status === "inactive" ? "inactive" : "active");
    setMaxCapacity(b.max_capacity_units ? String(b.max_capacity_units) : "");
    setBatchMode(false);
    setRackPanelOpen(true);
  }

  function openPutawayModal(opts?: { binId?: string; itemId?: string; qty?: string }) {
    setPwBinId(opts?.binId ?? selectedBinId ?? bins[0]?.id ?? "");
    setPwItemId(opts?.itemId ?? "");
    setPwQty(opts?.qty ?? "");
    setPwBarcode("");
    setPwNotes("");
    setPutawayOpen(true);
  }

  function openMoveModal(sourceBin: BinRow, preferredItem?: BinBalanceItem) {
    const firstItem = preferredItem ?? sourceBin.items?.[0];
    const altBin = bins.find((b) => b.id !== sourceBin.id && b.status !== "inactive");
    setMoveFromBinId(sourceBin.id);
    setMoveToBinId(altBin?.id ?? "");
    setMoveItemId(firstItem?.store_item_id ?? "");
    setMoveQty(firstItem ? String(firstItem.qty) : "");
    setMoveNotes("");
    setMoveOpen(true);
  }

  async function handleSaveRack(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !zone.trim() || savingBin) return;
    setSavingBin(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const token = readXsrf();
      const capVal = maxCapacity.trim() ? Number(maxCapacity) : null;
      const safeCap = capVal !== null && Number.isFinite(capVal) && capVal > 0 ? capVal : null;
      const zClean = zone.trim().toUpperCase();

      if (!editingBin && batchMode) {
        const pfx = batchPrefix.trim().toUpperCase() || "A";
        const count = Math.min(12, Math.max(1, batchCount));
        const used = new Set(existingCodeSet);
        const createdIds: string[] = [];
        let num = 1;
        for (let i = 0; i < count; i++) {
          while (used.has(`${pfx}${num}`)) num += 1;
          const code = `${pfx}${num}`;
          used.add(code);
          const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/bins`, {
            method: "POST",
            credentials: "include",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
              "X-XSRF-TOKEN": token,
            },
            body: JSON.stringify({
              zone: zClean,
              aisle: aisle.trim() || null,
              rack: rack.trim() || null,
              shelf: shelf.trim() || null,
              bin_code: code,
              status: "active",
              max_capacity_units: safeCap,
            }),
          });
          if (res.ok) {
            const j = (await res.json().catch(() => ({}))) as { data?: { id?: string } };
            if (j?.data?.id) createdIds.push(j.data.id);
          }
        }
        if (createdIds.length > 0) {
          setRackPanelOpen(false);
          if (zoneFilter && zoneFilter !== zClean) setZoneFilter(zClean);
          if (statusFilter !== "all" && statusFilter !== "empty") setStatusFilter("all");
          const fresh = await loadAll(storeId);
          const idsToGlow =
            createdIds.length > 0
              ? createdIds
              : fresh.filter((b) => b.zone === zClean).slice(-count).map((b) => b.id);
          triggerGlow(idsToGlow);
          notify.success(`Added ${createdIds.length} racks in ${zClean}.`);
        } else {
          notify.error("Could not create batch racks.");
        }
        return;
      }

      if (!binCode.trim()) return;
      const payload = {
        zone: zClean,
        aisle: aisle.trim() || null,
        rack: rack.trim() || null,
        shelf: shelf.trim() || null,
        bin_code: binCode.trim().toUpperCase(),
        status: binStatus,
        max_capacity_units: safeCap,
      };

      const url = editingBin
        ? `/api/v1/stores/${encodeURIComponent(storeId)}/bins/${encodeURIComponent(editingBin.id)}`
        : `/api/v1/stores/${encodeURIComponent(storeId)}/bins`;

      const res = await fetch(url, {
        method: editingBin ? "PUT" : "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { id?: string };
        error?: { message?: string };
        message?: string;
      };
      if (!res.ok) {
        notify.error(body.error?.message || body.message || "Could not save rack.");
        return;
      }

      const wasEdit = Boolean(editingBin);
      const createdId = body?.data?.id;
      setRackPanelOpen(false);
      setEditingBin(null);
      if (!wasEdit) {
        if (zoneFilter && zoneFilter !== zClean) setZoneFilter(zClean);
        if (statusFilter !== "all" && statusFilter !== "empty") setStatusFilter("all");
      }
      const fresh = await loadAll(storeId);
      const targetId =
        createdId ||
        fresh.find((b) => b.bin_code.toUpperCase() === payload.bin_code && b.zone === zClean)?.id;
      if (targetId) triggerGlow([targetId]);
      notify.success(wasEdit ? `Updated rack ${payload.bin_code}.` : `Added rack ${payload.bin_code}.`);
    } finally {
      setSavingBin(false);
    }
  }

  async function handleDeleteBin(b: BinRow) {
    if (!storeId || deletingBinId) return;
    const confirmed = await confirmAction({
      title: `Delete rack ${b.bin_code}?`,
      message:
        Number(b.total_units ?? b.total_qty ?? 0) > 0
          ? `Rack ${b.bin_code} holds ${b.total_units ?? b.total_qty} unit(s). Move stock out first before deleting.`
          : `Permanently delete rack ${b.bin_code} (${b.zone})?`,
      confirmLabel: "Delete Rack",
      tone: "danger",
    });
    if (!confirmed) return;

    setDeletingBinId(b.id);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(
        `/api/v1/stores/${encodeURIComponent(storeId)}/bins/${encodeURIComponent(b.id)}`,
        {
          method: "DELETE",
          credentials: "include",
          headers: { Accept: "application/json", "X-XSRF-TOKEN": readXsrf() },
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      if (!res.ok) {
        notify.error(body.error?.message || body.message || "Could not delete rack.");
        return;
      }
      setInspectorOpen(false);
      setSelectedBinId(null);
      notify.success(`Deleted rack ${b.bin_code}.`);
      await loadAll(storeId);
    } finally {
      setDeletingBinId(null);
    }
  }

  async function handlePostPutaway(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !pwBinId || !pwItemId || !pwQty || savingPutaway) return;
    const qtyNum = Number(pwQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      notify.error("Enter a positive quantity.");
      return;
    }
    setSavingPutaway(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const clientUuid =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `pw-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/putaways`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          client_uuid: clientUuid,
          bin_id: pwBinId,
          store_item_id: pwItemId,
          qty: qtyNum,
          scanned_barcode: pwBarcode.trim() || null,
          notes: pwNotes.trim() || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      if (!res.ok) {
        notify.error(body.error?.message || body.message || "Could not assign stock.");
        return;
      }
      const targetId = pwBinId;
      setPutawayOpen(false);
      setUnbinnedDrawerOpen(false);
      setPwQty("");
      setPwBarcode("");
      setPwNotes("");
      await loadAll(storeId);
      triggerGlow([targetId]);
      notify.success("Stock assigned to rack.");
    } finally {
      setSavingPutaway(false);
    }
  }

  async function handleMoveStock(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !moveFromBinId || !moveToBinId || !moveItemId || !moveQty || movingStock) return;
    if (moveFromBinId === moveToBinId) {
      notify.error("Choose a different destination rack.");
      return;
    }
    const qtyNum = Number(moveQty);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      notify.error("Enter a positive quantity to move.");
      return;
    }
    setMovingStock(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/bins/transfer`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          from_bin_id: moveFromBinId,
          to_bin_id: moveToBinId,
          store_item_id: moveItemId,
          qty: qtyNum,
          notes: moveNotes.trim() || null,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      if (!res.ok) {
        notify.error(body.error?.message || body.message || "Could not move stock.");
        return;
      }
      const destId = moveToBinId;
      setMoveOpen(false);
      await loadAll(storeId);
      triggerGlow([destId]);
      notify.success("Stock moved to destination rack.");
    } finally {
      setMovingStock(false);
    }
  }

  function handlePrintBinLabel(b: BinRow) {
    const pickNo = pickOrderMap.get(b.id) ?? 1;
    const locName = activeLocation?.name || "Warehouse";
    const coords = [b.zone, b.aisle, b.rack, b.shelf].filter(Boolean).join(" · ");
    const win = window.open("", "_blank", "width=460,height=340");
    if (!win) {
      notify.error("Allow pop-ups to print the rack barcode label.");
      return;
    }
    const codeStr = b.bin_code.toUpperCase().trim();
    const barcodeSvg = buildCode128SvgMarkup(codeStr, 54);

    win.document.open();
    win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Rack Barcode — ${escapeHtml(codeStr)}</title>
  <style>
    @page { size: 100mm 60mm; margin: 4mm; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 14px; font-family: ui-sans-serif, system-ui, sans-serif; color: #000000; background: #ffffff; }
    .card { border: 2px solid #000000; border-radius: 10px; padding: 14px 18px 16px; max-width: 360px; margin: 0 auto; text-align: center; }
    .top { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; border-bottom: 1.5px solid #000000; padding-bottom: 6px; margin-bottom: 10px; }
    .pick { border: 1.5px solid #000000; border-radius: 4px; padding: 2px 6px; font-family: ui-monospace, monospace; }
    .code { font-family: ui-monospace, monospace; font-size: 28px; font-weight: 900; letter-spacing: 0.04em; margin: 4px 0 4px; }
    .coords { font-size: 12px; font-weight: 600; margin-bottom: 12px; }
    .barcode { display: flex; flex-direction: column; align-items: center; justify-content: center; width: 100%; }
    .barcode svg { display: block; width: 100%; max-width: 280px; height: 54px; margin: 0 auto; }
    .barcode-caption { margin-top: 4px; font-family: ui-monospace, monospace; font-size: 11px; font-weight: 700; letter-spacing: 0.16em; }
  </style>
</head>
<body>
  <div class="card">
    <div class="top">
      <span>${escapeHtml(locName)}</span>
      <span class="pick">PICK #${pickNo}</span>
    </div>
    <div class="code">${escapeHtml(codeStr)}</div>
    <div class="coords">${escapeHtml(coords)}</div>
    <div class="barcode">
      ${barcodeSvg}
      <div class="barcode-caption">${escapeHtml(codeStr)}</div>
    </div>
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  const moveSourceBin = useMemo(
    () => bins.find((b) => b.id === moveFromBinId) ?? null,
    [bins, moveFromBinId],
  );
  const moveSourceItems = moveSourceBin?.items ?? [];

  const statusPillDefs: Array<{
    key: "all" | RackStatusKey;
    label: string;
    idleClass: string;
    hideIfZero?: boolean;
  }> = [
    { key: "all", label: "All", idleClass: "border-line bg-bg/60 text-ink-2 hover:bg-bg hover:text-ink" },
    {
      key: "empty",
      label: "Empty",
      idleClass:
        "border-emerald-200/80 bg-emerald-50/70 text-emerald-700 hover:bg-emerald-100/70 dark:border-emerald-800/60 dark:bg-emerald-950/35 dark:text-emerald-300",
    },
    {
      key: "stocked",
      label: "Stocked",
      idleClass: "border-accent/25 bg-accent-soft/60 text-accent hover:bg-accent-soft",
    },
    {
      key: "near_full",
      label: "Near Full",
      idleClass:
        "border-amber-200/80 bg-amber-50/70 text-amber-700 hover:bg-amber-100/70 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-300",
    },
    {
      key: "full",
      label: "Full",
      idleClass:
        "border-rose-200/80 bg-rose-50/70 text-rose-700 hover:bg-rose-100/70 dark:border-rose-800/60 dark:bg-rose-950/35 dark:text-rose-300",
    },
    {
      key: "inactive",
      label: "Inactive",
      idleClass: "border-line bg-bg/60 text-ink-3 hover:text-ink",
      hideIfZero: true,
    },
  ];

  const blueprintToggles: Array<{
    key: string;
    label: string;
    checked: boolean;
    onChange: (next: boolean) => void;
  }> = [
    { key: "aisles", label: "Show Aisles", checked: showAisles, onChange: setShowAisles },
    { key: "heatmap", label: "Occupancy Heatmap", checked: showHeatmap, onChange: setShowHeatmap },
    { key: "labels", label: "Labels", checked: showLabels, onChange: setShowLabels },
    { key: "grid", label: "Grid", checked: showGrid, onChange: setShowGrid },
  ];

  return (
    <div className={fullscreen ? "fixed inset-0 z-40 flex flex-col bg-bg p-4" : "space-y-4 pb-10"}>
      {/* CLEAN ARCHITECTURAL HEADER (Left: Title + Location | Center: View Switcher | Right: + Add Rack + Guide) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-lg font-semibold tracking-tight text-ink sm:text-xl">Racks &amp; Bins</h1>
          <div className="inline-flex h-8.5 items-center gap-2 rounded-xl border border-line bg-surface px-2.5 shadow-2xs">
            {activeLocation?.warehouse_type === "in_store_hub" ? (
              <Archive size={13} className="shrink-0 text-amber-600 dark:text-amber-400" />
            ) : activeLocation?.location_role === "warehouse" ? (
              <Warehouse size={13} className="shrink-0 text-accent" />
            ) : (
              <Store size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
            )}
            <select
              value={storeId}
              onChange={(e) => {
                const next = e.target.value;
                setStoreId(next);
                setZoneFilter("");
                setStatusFilter("all");
                setInspectorOpen(false);
                setSelectedBinId(null);
                setEditLayout(false);
                void loadAll(next);
              }}
              aria-label="Storage location"
              className="max-w-[200px] cursor-pointer truncate bg-transparent text-xs font-semibold text-ink focus:outline-none"
            >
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
              {groupedLocs.stores.length > 0 ? (
                <optgroup label="Retail Stores (POS)">
                  {groupedLocs.stores.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {formatLocOption(loc)}
                    </option>
                  ))}
                </optgroup>
              ) : null}
            </select>
          </div>
        </div>

        {/* Center Segmented View Switcher: 2D Floor Plan | Rack View | List View */}
        <div
          role="tablist"
          aria-label="Floor view mode"
          className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-2xs"
        >
          {(
            [
              { key: "floor", label: "2D Floor Plan", icon: LayoutGrid },
              { key: "rack", label: "Rack View", icon: Layers },
              { key: "list", label: "List View", icon: List },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = viewMode === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setViewMode(tab.key);
                  if (tab.key !== "floor") setEditLayout(false);
                }}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "text-ink-2 hover:bg-bg hover:text-ink"
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => openAddRackPanel()}>
            <Plus size={14} />
            Add Rack
          </Button>
          <InventoryFeatureGuideButton pageKey="bins" compact />
        </div>
      </div>

      {/* SINGLE CLEAN WHITE MASTER CARD */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* ROW 1 & ROW 2: ZONE TABS + STATUS FILTER PILLS */}
        <div className="space-y-2.5 border-b border-line px-4 py-3">
          {/* Row 1: Zone Pills (left) + Minimal Icon Controls (right) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoneFilter("")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                  zoneFilter === ""
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "border border-line bg-surface text-ink-2 hover:text-ink"
                }`}
              >
                <span>All Zones</span>
                <span
                  className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums ${
                    zoneFilter === "" ? "bg-white/20 text-accent-ink" : "bg-bg text-ink-3"
                  }`}
                >
                  {bins.length}
                </span>
              </button>

              {zoneCounts.map(([zName, count]) => {
                const active = zoneFilter === zName;
                return (
                  <button
                    key={zName}
                    type="button"
                    onClick={() => setZoneFilter(active ? "" : zName)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? "bg-accent text-accent-ink shadow-2xs"
                        : "border border-line bg-surface text-ink-2 hover:text-ink"
                    }`}
                  >
                    <span>{zName}</span>
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono text-[10.5px] tabular-nums ${
                        active ? "bg-white/20 text-accent-ink" : "bg-bg text-ink-3"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() =>
                  openAddRackPanel(`ZONE-${String.fromCharCode(65 + Math.min(25, zoneCounts.length))}`)
                }
                className="inline-flex cursor-pointer items-center gap-1 rounded-xl border border-dashed border-line px-2.5 py-1.5 text-xs font-medium text-ink-3 transition hover:border-accent/60 hover:text-accent"
              >
                <Plus size={12} />
                Zone
              </button>
            </div>

            {/* Right Minimal Utility Icon Tools */}
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setViewMode("floor");
                  setEditLayout((prev) => !prev);
                }}
                title={editLayout ? "Exit custom drag layout" : "Edit Layout — drag racks freely"}
                aria-label="Toggle edit layout drag mode"
                className={`inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border transition ${
                  editLayout
                    ? "border-accent bg-accent text-accent-ink"
                    : "border-transparent text-ink-2 hover:border-line hover:bg-bg hover:text-ink"
                }`}
              >
                <Pencil size={14} />
              </button>

              <button
                type="button"
                onClick={() => setLedgerOpen(true)}
                title="Storage Activity & Putaway History"
                aria-label="Open putaway history"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-transparent text-ink-2 transition hover:border-line hover:bg-bg hover:text-ink"
              >
                <History size={14} />
              </button>

              <button
                type="button"
                onClick={() => void loadAll(storeId)}
                title="Refresh floor plan"
                aria-label="Refresh floor plan"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-transparent text-ink-2 transition hover:border-line hover:bg-bg hover:text-ink"
              >
                <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
              </button>

              <button
                type="button"
                onClick={() => setFullscreen((f) => !f)}
                title={fullscreen ? "Exit fullscreen" : "Expand fullscreen"}
                aria-label="Toggle fullscreen"
                className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-transparent text-ink-2 transition hover:border-line hover:bg-bg hover:text-ink"
              >
                {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </div>
          </div>

          {/* Row 2: Semantic Status Filter Pills (left) + Clickable Unbinned Pill (right) */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {statusPillDefs.map((pill) => {
                const count = statusCounts[pill.key];
                if (pill.hideIfZero && count === 0 && statusFilter !== pill.key) return null;
                const active = statusFilter === pill.key;
                return (
                  <button
                    key={pill.key}
                    type="button"
                    onClick={() => setStatusFilter(pill.key)}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? "border-accent bg-accent text-accent-ink shadow-2xs"
                        : pill.idleClass
                    }`}
                  >
                    <span>{pill.label}</span>
                    <span
                      className={`font-mono text-[10.5px] tabular-nums ${
                        active ? "text-accent-ink/90" : "opacity-80"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => {
                setRackPanelOpen(false);
                setInspectorOpen(false);
                setUnbinnedDrawerOpen(true);
              }}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1 text-xs font-semibold transition ${
                unbinnedItems.length > 0
                  ? "border-amber-300/80 bg-amber-50/75 text-amber-800 hover:bg-amber-100/75 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                  : "border-line bg-bg/60 text-ink-2 hover:text-ink"
              }`}
            >
              {unbinnedItems.length > 0 ? (
                <Inbox size={12} />
              ) : (
                <CheckCircle2 size={12} className="text-emerald-500" />
              )}
              <span>Unbinned</span>
              <span className="font-mono text-[11px] tabular-nums">{unbinnedItems.length}</span>
            </button>
          </div>
        </div>

        {/* ROW 3: CAD BLUEPRINT LAYER TOGGLES (Shown on 2D Floor Plan & Rack View) */}
        {viewMode !== "list" ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/80 bg-surface px-4 py-2">
            <div className="flex flex-wrap items-center gap-4">
              {blueprintToggles.map((t) => (
                <label
                  key={t.key}
                  className="inline-flex cursor-pointer select-none items-center gap-1.5 text-[11.5px] font-medium text-ink-2 transition hover:text-ink"
                >
                  <input
                    type="checkbox"
                    checked={t.checked}
                    onChange={(e) => t.onChange(e.target.checked)}
                    className="sr-only"
                  />
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-4 w-4 items-center justify-center rounded-[4px] border transition ${
                      t.checked
                        ? "border-accent bg-accent text-accent-ink"
                        : "border-line bg-bg text-transparent"
                    }`}
                  >
                    <Check size={10} strokeWidth={3} />
                  </span>
                  <span>{t.label}</span>
                </label>
              ))}
            </div>
            <span className="hidden font-mono text-[10.5px] text-ink-3 sm:inline">
              {zoneCounts.length} {zoneCounts.length === 1 ? "zone" : "zones"} · {visibleBins.length}{" "}
              {visibleBins.length === 1 ? "rack" : "racks"} shown
            </span>
          </div>
        ) : null}

        {/* ARCHITECTURAL 2D FLOOR PLAN / RACK VIEW / LIST VIEW + DOCKED RACK INSPECTOR */}
        <RackFloorCanvas
          storeId={storeId}
          activeZone={zoneFilter}
          bins={visibleBins}
          allBins={bins}
          allBinsCount={bins.length}
          statusCounts={statusCounts}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          viewMode={viewMode}
          editLayout={editLayout}
          onExitEditLayout={() => setEditLayout(false)}
          fullscreen={fullscreen}
          onToggleFullscreen={() => setFullscreen((f) => !f)}
          showAisles={showAisles}
          showHeatmap={showHeatmap}
          showLabels={showLabels}
          showGrid={showGrid}
          selectedBinId={selectedBinId}
          inspectorOpen={inspectorOpen}
          onCloseInspector={() => setInspectorOpen(false)}
          glowingBinIds={glowingBinIds}
          ghostPreview={ghostPreview}
          pickOrderMap={pickOrderMap}
          onSelectBin={(b) => {
            setRackPanelOpen(false);
            setUnbinnedDrawerOpen(false);
            setSelectedBinId(b.id);
            setInspectorOpen(true);
          }}
          onQuickPutaway={(b) => openPutawayModal({ binId: b.id })}
          onEditBin={openEditRackPanel}
          onMoveBin={(b, item) => openMoveModal(b, item)}
          onPrintLabel={handlePrintBinLabel}
          onDeleteBin={(b) => void handleDeleteBin(b)}
          deletingBinId={deletingBinId}
          onOpenAddRack={(presetZone) => openAddRackPanel(presetZone)}
          onClearFilters={() => {
            setZoneFilter("");
            setStatusFilter("all");
          }}
          loading={loading}
        />
      </div>

      {/* NON-BLOCKING SLIDE-OVER ADD / EDIT RACK PANEL (So Ghost Preview Glows Live on Canvas!) */}
      <AnimatePresence>
        {rackPanelOpen ? (
          <motion.aside
            initial={{ x: 420, opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: 420, opacity: 0 }}
            transition={{ type: "spring", stiffness: 360, damping: 32 }}
            className="fixed bottom-4 right-4 top-20 z-50 flex w-full max-w-[380px] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-accent-soft text-accent">
                  <MapPin size={15} />
                </span>
                <div>
                  <h2 className="text-sm font-semibold text-ink">
                    {editingBin ? `Edit Rack ${editingBin.bin_code}` : "Add Rack / Bin"}
                  </h2>
                  <p className="text-[11px] text-ink-3">
                    {editingBin ? "Update rack label or capacity." : "Preview appears live on the canvas."}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !savingBin && setRackPanelOpen(false)}
                aria-label="Close panel"
                className="cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-bg hover:text-ink"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveRack(e)} className="flex flex-1 flex-col justify-between overflow-y-auto p-5">
              <div className="space-y-4">
                {!editingBin ? (
                  <div className="inline-flex w-full rounded-xl border border-line bg-bg p-1">
                    <button
                      type="button"
                      onClick={() => setBatchMode(false)}
                      className={`flex-1 cursor-pointer rounded-lg py-1.5 text-xs font-semibold transition ${
                        !batchMode ? "bg-surface text-ink shadow-2xs" : "text-ink-2 hover:text-ink"
                      }`}
                    >
                      Single Rack
                    </button>
                    <button
                      type="button"
                      onClick={() => setBatchMode(true)}
                      className={`flex-1 cursor-pointer rounded-lg py-1.5 text-xs font-semibold transition ${
                        batchMode ? "bg-surface text-ink shadow-2xs" : "text-ink-2 hover:text-ink"
                      }`}
                    >
                      Multiple Racks
                    </button>
                  </div>
                ) : null}

                {/* Zone (with quick suggestion chips) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-ink">
                    Zone *
                    <input
                      required
                      value={zone}
                      onChange={(e) => setZone(e.target.value.toUpperCase())}
                      placeholder="e.g. ZONE-A, COLD-ROOM"
                      className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  {zoneCounts.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {zoneCounts.map(([zName]) => (
                        <button
                          key={zName}
                          type="button"
                          onClick={() => setZone(zName)}
                          className={`cursor-pointer rounded-md px-2 py-0.5 font-mono text-[10.5px] font-medium transition ${
                            zone === zName
                              ? "bg-accent-soft text-accent"
                              : "bg-bg text-ink-3 hover:text-ink"
                          }`}
                        >
                          {zName}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>

                {!editingBin && batchMode ? (
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block text-xs font-semibold text-ink">
                      Code Prefix *
                      <input
                        required
                        value={batchPrefix}
                        onChange={(e) => setBatchPrefix(e.target.value.toUpperCase().slice(0, 6))}
                        placeholder="e.g. A, R, B"
                        className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-ink">
                      How Many? (1–12) *
                      <input
                        type="number"
                        min={1}
                        max={12}
                        required
                        value={batchCount}
                        onChange={(e) => setBatchCount(Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
                        className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                  </div>
                ) : (
                  <label className="block text-xs font-semibold text-ink">
                    Rack / Bin Code *
                    <input
                      required
                      value={binCode}
                      onChange={(e) => setBinCode(e.target.value.toUpperCase())}
                      placeholder="e.g. A1, G1, R1-S1"
                      className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                )}

                {/* Optional Compact Details */}
                <div className="grid grid-cols-3 gap-2.5">
                  <label className="block text-xs font-medium text-ink-2">
                    Aisle
                    <input
                      value={aisle}
                      onChange={(e) => setAisle(e.target.value.toUpperCase())}
                      placeholder="Opt."
                      className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-xs font-medium text-ink-2">
                    Rack
                    <input
                      value={rack}
                      onChange={(e) => setRack(e.target.value.toUpperCase())}
                      placeholder="Opt."
                      className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-xs font-medium text-ink-2">
                    Shelf
                    <input
                      value={shelf}
                      onChange={(e) => setShelf(e.target.value.toUpperCase())}
                      placeholder="Opt."
                      className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <label className="block text-xs font-medium text-ink-2">
                    Max Capacity (Units)
                    <input
                      type="number"
                      min="1"
                      step="any"
                      value={maxCapacity}
                      onChange={(e) => setMaxCapacity(e.target.value)}
                      placeholder="Optional"
                      className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  {editingBin ? (
                    <label className="block text-xs font-medium text-ink-2">
                      Status
                      <select
                        value={binStatus}
                        onChange={(e) => setBinStatus(e.target.value === "inactive" ? "inactive" : "active")}
                        className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                      >
                        <option value="active">Active</option>
                        <option value="inactive">Inactive</option>
                      </select>
                    </label>
                  ) : null}
                </div>
              </div>

              <div className="mt-6 flex justify-end gap-2 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setRackPanelOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={savingBin}>
                  {savingBin ? <Loader2 size={14} className="animate-spin" /> : null}
                  {editingBin
                    ? "Save Rack"
                    : batchMode
                      ? `Add ${batchCount} Racks`
                      : "Create Rack"}
                </Button>
              </div>
            </form>
          </motion.aside>
        ) : null}
      </AnimatePresence>

      {/* ON-DEMAND UNBINNED STOCK SLIDE-OVER DRAWER */}
      <AnimatePresence>
        {unbinnedDrawerOpen ? (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setUnbinnedDrawerOpen(false)}
              className="fixed inset-0 z-40 bg-black/20 backdrop-blur-[1px]"
            />
            <motion.aside
              initial={{ x: 420 }}
              animate={{ x: 0 }}
              exit={{ x: 420 }}
              transition={{ type: "spring", stiffness: 360, damping: 32 }}
              className="fixed inset-y-0 right-0 z-50 flex w-full max-w-[420px] flex-col border-l border-line bg-surface shadow-2xl"
            >
              <div className="flex items-center justify-between border-b border-line px-5 py-4">
                <div>
                  <h2 className="text-sm font-semibold text-ink">Unbinned Stock ({unbinnedItems.length})</h2>
                  <p className="text-[11px] text-ink-3">In-stock items waiting to be assigned to a rack.</p>
                </div>
                <button
                  type="button"
                  onClick={() => setUnbinnedDrawerOpen(false)}
                  aria-label="Close unbinned drawer"
                  className="cursor-pointer rounded-lg p-1.5 text-ink-3 transition hover:bg-bg hover:text-ink"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="border-b border-line px-5 py-3">
                <div className="relative">
                  <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
                  <input
                    value={unbinnedSearch}
                    onChange={(e) => setUnbinnedSearch(e.target.value)}
                    placeholder="Search item name or SKU..."
                    className="h-9 w-full rounded-xl border border-line bg-bg pl-8.5 pr-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="flex-1 space-y-2.5 overflow-y-auto p-5">
                {filteredUnbinned.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-10 text-center">
                    <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-500" />
                    <p className="mt-2 text-xs font-semibold text-ink">All stock is assigned to racks</p>
                  </div>
                ) : (
                  filteredUnbinned.map((item) => (
                    <div
                      key={item.store_item_id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 p-3"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-surface">
                          {item.image_url ? (
                            <img src={item.image_url} alt={item.name} className="h-full w-full object-cover" />
                          ) : (
                            <Package size={15} className="text-ink-3" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-semibold text-ink">{item.name}</p>
                          <p className="truncate font-mono text-[10.5px] text-ink-3">{item.sku}</p>
                          <p className="mt-0.5 text-[11px] text-amber-700 dark:text-amber-300">
                            {formatQty(item.unbinned_qty)} {item.unit_short || "pcs"} unbinned
                          </p>
                        </div>
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={bins.length === 0}
                        onClick={() =>
                          openPutawayModal({
                            binId: selectedBinId ?? bins[0]?.id ?? "",
                            itemId: item.store_item_id,
                            qty: String(item.unbinned_qty),
                          })
                        }
                      >
                        Assign
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>

      {/* Record Putaway Modal */}
      <Modal
        open={putawayOpen}
        onClose={() => !savingPutaway && setPutawayOpen(false)}
        title="Assign Stock to Rack"
        eyebrow="STOCK PUTAWAY"
        description="Assign on-hand inventory into a rack or storage bin."
        icon={<ArrowDownToLine size={16} />}
        tone="success"
        size="md"
      >
        <form onSubmit={(e) => void handlePostPutaway(e)} className="space-y-3.5">
          <label className="block text-xs font-semibold text-ink">
            Target Rack *
            <select
              required
              value={pwBinId}
              onChange={(e) => setPwBinId(e.target.value)}
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">Choose target rack...</option>
              {bins.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.bin_code} ({b.zone}
                  {b.max_capacity_units ? ` · ${b.total_units ?? b.total_qty}/${b.max_capacity_units}` : ""})
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-semibold text-ink">
            Product SKU *
            <select
              required
              value={pwItemId}
              onChange={(e) => setPwItemId(e.target.value)}
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">Select item to assign...</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.name} — {it.sku} (On Hand: {it.on_hand})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Quantity *
              <input
                required
                type="number"
                step="any"
                min="0.001"
                value={pwQty}
                onChange={(e) => setPwQty(e.target.value)}
                placeholder="e.g. 20"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Barcode (Optional)
              <input
                value={pwBarcode}
                onChange={(e) => setPwBarcode(e.target.value)}
                placeholder="Scan barcode"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <label className="block text-xs font-semibold text-ink">
            Notes
            <input
              value={pwNotes}
              onChange={(e) => setPwNotes(e.target.value)}
              placeholder="Optional note or GRN reference"
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setPutawayOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingPutaway}>
              {savingPutaway ? <Loader2 size={14} className="animate-spin" /> : null}
              Assign Stock
            </Button>
          </div>
        </form>
      </Modal>

      {/* Move Stock Modal */}
      <Modal
        open={moveOpen}
        onClose={() => !movingStock && setMoveOpen(false)}
        title={moveSourceBin ? `Move Stock from ${moveSourceBin.bin_code}` : "Move Stock"}
        eyebrow="RE-SLOTTING"
        description="Relocate units from one rack to another inside this location."
        icon={<ArrowRightLeft size={16} />}
        tone="info"
        size="md"
      >
        <form onSubmit={(e) => void handleMoveStock(e)} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              From Rack
              <input
                disabled
                value={moveSourceBin ? `${moveSourceBin.bin_code} (${moveSourceBin.zone})` : ""}
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface-muted px-3 font-mono text-xs text-ink-2"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              To Rack *
              <select
                required
                value={moveToBinId}
                onChange={(e) => setMoveToBinId(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              >
                <option value="">Choose destination rack...</option>
                {bins
                  .filter((b) => b.id !== moveFromBinId && b.status !== "inactive")
                  .map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bin_code} ({b.zone})
                    </option>
                  ))}
              </select>
            </label>
          </div>

          <label className="block text-xs font-semibold text-ink">
            Item *
            <select
              required
              value={moveItemId}
              onChange={(e) => {
                setMoveItemId(e.target.value);
                const found = moveSourceItems.find((i) => i.store_item_id === e.target.value);
                if (found) setMoveQty(String(found.qty));
              }}
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">Select item...</option>
              {moveSourceItems.map((it) => (
                <option key={it.store_item_id} value={it.store_item_id}>
                  {it.name_override || it.item_name || it.sku} — {it.sku} ({it.qty})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Quantity *
              <input
                required
                type="number"
                step="any"
                min="0.001"
                max={moveSourceItems.find((i) => i.store_item_id === moveItemId)?.qty}
                value={moveQty}
                onChange={(e) => setMoveQty(e.target.value)}
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Notes
              <input
                value={moveNotes}
                onChange={(e) => setMoveNotes(e.target.value)}
                placeholder="Optional reason"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setMoveOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={movingStock}>
              {movingStock ? <Loader2 size={14} className="animate-spin" /> : null}
              Move Stock
            </Button>
          </div>
        </form>
      </Modal>

      {/* Putaway Activity Ledger Modal */}
      <Modal
        open={ledgerOpen}
        onClose={() => setLedgerOpen(false)}
        title="Storage Activity & Putaway Ledger"
        eyebrow="AUDIT TRAIL"
        description={`Complete putaway history for ${activeLocation?.name || "this location"} (${putaways.length} records).`}
        icon={<History size={16} />}
        tone="brand"
        size="xl"
      >
        <div className="space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search rack, SKU, notes..."
                className="h-9 w-64 rounded-xl border border-line bg-bg pl-8 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            <span className="font-mono text-xs text-ink-3 tabular-nums">
              {filteredPutaways.length} entries
            </span>
          </div>

          <div className="max-h-[420px] overflow-auto rounded-xl border border-line">
            <table className="w-full min-w-[600px] text-left text-xs">
              <thead className="sticky top-0 z-10 border-b border-line bg-bg text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                <tr>
                  <th className="px-3.5 py-2.5">Date / Time (IST)</th>
                  <th className="px-3.5 py-2.5">Rack / Zone</th>
                  <th className="px-3.5 py-2.5">Item &amp; SKU</th>
                  <th className="px-3.5 py-2.5 text-right">Qty</th>
                  <th className="px-3.5 py-2.5">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line bg-surface">
                {filteredPutaways.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-ink-3">
                      No putaway records found.
                    </td>
                  </tr>
                ) : (
                  filteredPutaways.map((pw) => (
                    <tr key={pw.id} className="hover:bg-bg/50">
                      <td className="px-3.5 py-2.5 font-mono text-[11px] text-ink-2">
                        {new Date(pw.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span className="rounded bg-accent-soft px-2 py-0.5 font-mono font-semibold text-accent">
                          {pw.bin_code}
                        </span>
                        <span className="ml-1.5 text-[11px] text-ink-3">{pw.zone}</span>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <div className="font-semibold text-ink">{pw.item_name || pw.sku}</div>
                        <div className="font-mono text-[11px] text-ink-3">{pw.sku}</div>
                      </td>
                      <td className="num px-3.5 py-2.5 text-right font-mono font-semibold text-ink">
                        {formatQty(pw.qty)}
                      </td>
                      <td className="px-3.5 py-2.5 text-ink-2">{pw.notes || "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Modal>
    </div>
  );
}
