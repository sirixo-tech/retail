"use client";

import { Button, HeaderKpiChips, Modal, PageHeader, StatusBadge, confirmAction, notify } from "@selfx/ui";
import {
  Archive,
  ArrowDownToLine,
  ArrowRight,
  ArrowRightLeft,
  Boxes,
  History,
  Inbox,
  Layers,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Store,
  Trash2,
  Warehouse,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

interface LocationOpt {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
  warehouse_type?: string | null;
  linked_stores?: Array<{ id: string; name: string }>;
}

interface BinBalanceItem {
  store_item_id: string;
  sku: string;
  name_override?: string | null;
  item_name?: string | null;
  qty: number;
}

interface BinRow {
  id: string;
  zone: string;
  aisle?: string | null;
  rack?: string | null;
  shelf?: string | null;
  bin_code: string;
  status: string;
  total_qty: number;
  total_units?: number;
  max_capacity_units?: number | null;
  items?: BinBalanceItem[];
}

interface UnbinnedItemRow {
  store_item_id: string;
  sku: string;
  name: string;
  unit_short?: string;
  on_hand: number;
  binned_qty: number;
  unbinned_qty: number;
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

function normalizeUnbinned(rawList: any[]): UnbinnedItemRow[] {
  return rawList
    .map((u) => {
      const onHand = Number(u?.on_hand ?? 0);
      const binned = Number(u?.binned_qty ?? 0);
      const unbinned =
        u?.unbinned_qty !== undefined && u?.unbinned_qty !== null
          ? Number(u.unbinned_qty)
          : Math.max(0, Number((onHand - binned).toFixed(3)));
      return {
        store_item_id: String(u?.store_item_id ?? u?.id ?? ""),
        sku: String(u?.sku ?? ""),
        name: String(u?.name ?? u?.item_name ?? u?.name_override ?? u?.sku ?? "Item"),
        unit_short: u?.unit_short ? String(u.unit_short) : "pcs",
        on_hand: onHand,
        binned_qty: binned,
        unbinned_qty: unbinned,
      };
    })
    .filter((u) => u.store_item_id && u.unbinned_qty > 0.0001);
}

export default function WarehouseBinsAndPutawayPage() {
  const [locations, setLocations] = useState<LocationOpt[]>([]);
  const [storeId, setStoreId] = useState("");
  const [bins, setBins] = useState<BinRow[]>([]);
  const [serverUnbinned, setServerUnbinned] = useState<UnbinnedItemRow[] | null>(null);
  const [putaways, setPutaways] = useState<PutawayRow[]>([]);
  const [items, setItems] = useState<StoreItemOpt[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"bins" | "unbinned" | "putaways">("bins");
  const [search, setSearch] = useState("");
  const [zoneFilter, setZoneFilter] = useState("");
  const [unbinnedSearch, setUnbinnedSearch] = useState("");
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerZoneFilter, setLedgerZoneFilter] = useState("");

  // Create / Edit Bin Modal
  const [binModalOpen, setBinModalOpen] = useState(false);
  const [editingBin, setEditingBin] = useState<BinRow | null>(null);
  const [zone, setZone] = useState("ZONE-A");
  const [aisle, setAisle] = useState("A1");
  const [rack, setRack] = useState("R1");
  const [shelf, setShelf] = useState("S1");
  const [binCode, setBinCode] = useState("");
  const [binStatus, setBinStatus] = useState<"active" | "inactive">("active");
  const [maxCapacity, setMaxCapacity] = useState("");
  const [savingBin, setSavingBin] = useState(false);

  // Putaway Modal
  const [putawayOpen, setPutawayOpen] = useState(false);
  const [pwBinId, setPwBinId] = useState("");
  const [pwItemId, setPwItemId] = useState("");
  const [pwQty, setPwQty] = useState("");
  const [pwBarcode, setPwBarcode] = useState("");
  const [pwNotes, setPwNotes] = useState("");
  const [savingPutaway, setSavingPutaway] = useState(false);

  // Move / Re-Slot Modal (POST /api/v1/stores/{store}/bins/transfer)
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveFromBinId, setMoveFromBinId] = useState("");
  const [moveToBinId, setMoveToBinId] = useState("");
  const [moveItemId, setMoveItemId] = useState("");
  const [moveQty, setMoveQty] = useState("");
  const [moveNotes, setMoveNotes] = useState("");
  const [movingStock, setMovingStock] = useState(false);
  const [deletingBinId, setDeletingBinId] = useState<string | null>(null);

  const loadAll = useCallback(async (sid: string) => {
    if (!sid) return;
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

      if (binsRes.ok) {
        const j = (await binsRes.json().catch(() => ({}))) as any;
        const binRows: BinRow[] = Array.isArray(j?.data)
          ? j.data
          : Array.isArray(j?.data?.bins)
            ? j.data.bins
            : Array.isArray(j?.bins)
              ? j.bins
              : [];
        setBins(
          binRows.map((b) => ({
            ...b,
            total_qty: Number(b.total_units ?? b.total_qty ?? 0),
            total_units: Number(b.total_units ?? b.total_qty ?? 0),
            max_capacity_units:
              b.max_capacity_units !== undefined && b.max_capacity_units !== null
                ? Number(b.max_capacity_units)
                : null,
          })),
        );

        const rawUnbinned = j?.data?.unbinned_items ?? j?.meta?.unbinned_items ?? j?.unbinned_items;
        if (Array.isArray(rawUnbinned)) {
          setServerUnbinned(normalizeUnbinned(rawUnbinned));
        } else {
          setServerUnbinned(null);
        }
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

  // Unbinned Stock Queue: uses backend unbinned_items when provided, with accurate fallback
  const unbinnedItems = useMemo<UnbinnedItemRow[]>(() => {
    if (serverUnbinned !== null) return serverUnbinned;
    const binnedByItem = new Map<string, number>();
    for (const b of bins) {
      for (const it of b.items ?? []) {
        binnedByItem.set(it.store_item_id, (binnedByItem.get(it.store_item_id) ?? 0) + Number(it.qty || 0));
      }
    }
    const list: UnbinnedItemRow[] = [];
    for (const it of items) {
      const onHand = Number(it.on_hand || 0);
      if (onHand <= 0) continue;
      const binned = Number((binnedByItem.get(it.id) ?? 0).toFixed(3));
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
        });
      }
    }
    return list.sort((a, b) => b.unbinned_qty - a.unbinned_qty);
  }, [serverUnbinned, bins, items]);

  const filteredUnbinned = useMemo(() => {
    const q = unbinnedSearch.trim().toLowerCase();
    if (!q) return unbinnedItems;
    return unbinnedItems.filter(
      (u) => u.name.toLowerCase().includes(q) || u.sku.toLowerCase().includes(q),
    );
  }, [unbinnedItems, unbinnedSearch]);

  const zones = useMemo(
    () => Array.from(new Set(bins.map((b) => b.zone).filter(Boolean))).sort(),
    [bins],
  );

  const ledgerZones = useMemo(
    () => Array.from(new Set(putaways.map((p) => p.zone).filter(Boolean))).sort(),
    [putaways],
  );

  // Pick-path sorted bins (Zone → Aisle → Rack → Shelf → Bin Code) with global pick rank
  const pickOrderMap = useMemo(() => {
    const sorted = [...bins].sort((a, b) =>
      `${a.zone}-${a.aisle || ""}-${a.rack || ""}-${a.shelf || ""}-${a.bin_code}`.localeCompare(
        `${b.zone}-${b.aisle || ""}-${b.rack || ""}-${b.shelf || ""}-${b.bin_code}`,
      ),
    );
    const map = new Map<string, number>();
    sorted.forEach((b, idx) => map.set(b.id, idx + 1));
    return map;
  }, [bins]);

  const filteredBins = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...bins]
      .filter((b) => {
        if (zoneFilter && b.zone !== zoneFilter) return false;
        if (!q) return true;
        return (
          b.bin_code.toLowerCase().includes(q) ||
          b.zone.toLowerCase().includes(q) ||
          (b.aisle || "").toLowerCase().includes(q) ||
          (b.rack || "").toLowerCase().includes(q) ||
          (b.shelf || "").toLowerCase().includes(q) ||
          (b.items ?? []).some(
            (i) =>
              i.sku.toLowerCase().includes(q) ||
              (i.name_override || i.item_name || "").toLowerCase().includes(q),
          )
        );
      })
      .sort((a, b) => (pickOrderMap.get(a.id) ?? 9999) - (pickOrderMap.get(b.id) ?? 9999));
  }, [bins, search, zoneFilter, pickOrderMap]);

  // Group bins by Zone / Aisle for visual rack map
  const groupedRackSections = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        zone: string;
        aisle: string;
        bins: BinRow[];
        totalUnits: number;
      }
    >();
    for (const b of filteredBins) {
      const aisleLabel = b.aisle?.trim() ? `Aisle ${b.aisle.trim()}` : "General";
      const key = `${b.zone}::${aisleLabel}`;
      const existing = map.get(key);
      const units = Number(b.total_units ?? b.total_qty ?? 0);
      if (existing) {
        existing.bins.push(b);
        existing.totalUnits = Number((existing.totalUnits + units).toFixed(3));
      } else {
        map.set(key, {
          key,
          zone: b.zone,
          aisle: aisleLabel,
          bins: [b],
          totalUnits: units,
        });
      }
    }
    return Array.from(map.values());
  }, [filteredBins]);

  const filteredPutaways = useMemo(() => {
    const q = ledgerSearch.trim().toLowerCase();
    return putaways.filter((pw) => {
      if (ledgerZoneFilter && pw.zone !== ledgerZoneFilter) return false;
      if (!q) return true;
      return (
        pw.bin_code.toLowerCase().includes(q) ||
        pw.zone.toLowerCase().includes(q) ||
        pw.sku.toLowerCase().includes(q) ||
        (pw.item_name || "").toLowerCase().includes(q) ||
        (pw.scanned_barcode || "").toLowerCase().includes(q) ||
        (pw.notes || "").toLowerCase().includes(q)
      );
    });
  }, [putaways, ledgerSearch, ledgerZoneFilter]);

  const totalUnitsStored = useMemo(
    () => Number(bins.reduce((sum, b) => sum + Number(b.total_units ?? b.total_qty ?? 0), 0).toFixed(3)),
    [bins],
  );

  function openCreateBinModal() {
    setEditingBin(null);
    setZone(zones[0] || "ZONE-A");
    setAisle("A1");
    setRack("R1");
    setShelf("S1");
    setBinCode("");
    setBinStatus("active");
    setMaxCapacity("");
    setBinModalOpen(true);
  }

  function openEditBinModal(b: BinRow) {
    setEditingBin(b);
    setZone(b.zone || "ZONE-A");
    setAisle(b.aisle || "");
    setRack(b.rack || "");
    setShelf(b.shelf || "");
    setBinCode(b.bin_code || "");
    setBinStatus(b.status === "inactive" ? "inactive" : "active");
    setMaxCapacity(
      b.max_capacity_units !== undefined && b.max_capacity_units !== null
        ? String(b.max_capacity_units)
        : "",
    );
    setBinModalOpen(true);
  }

  function openPutawayModal(opts?: { binId?: string; itemId?: string; qty?: string }) {
    setPwBinId(opts?.binId ?? bins[0]?.id ?? "");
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

  function handlePrintBinLabel(b: BinRow) {
    const pickNo = pickOrderMap.get(b.id) ?? 1;
    const locName = activeLocation?.name || "Warehouse";
    const coords = [
      b.zone,
      b.aisle ? `Aisle ${b.aisle}` : null,
      b.rack ? `Rack ${b.rack}` : null,
      b.shelf ? `Shelf ${b.shelf}` : null,
    ]
      .filter(Boolean)
      .join(" · ");

    const win = window.open("", "_blank", "width=460,height=340");
    if (!win) {
      notify.error("Allow pop-ups to print the bin rack label.");
      return;
    }

    // Generate deterministic SVG visual barcode strips from bin code characters
    const codeStr = b.bin_code.toUpperCase();
    const bars: string[] = [];
    let x = 10;
    for (let i = 0; i < codeStr.length; i++) {
      const ch = codeStr.charCodeAt(i);
      const w1 = ((ch % 3) + 1) * 2;
      const w2 = (((ch >> 2) % 2) + 1) * 2;
      bars.push(`<rect x="${x}" y="0" width="${w1}" height="46" fill="black" />`);
      x += w1 + 2;
      bars.push(`<rect x="${x}" y="0" width="${w2}" height="46" fill="black" />`);
      x += w2 + 3;
    }
    const svgWidth = Math.max(220, x + 10);

    win.document.open();
    win.document.write(`<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Bin Label — ${escapeHtml(codeStr)}</title>
  <style>
    @page { size: 100mm 60mm; margin: 4mm; }
    body { margin: 0; padding: 14px; font-family: ui-sans-serif, system-ui, sans-serif; color: black; background: white; }
    .card { border: 2px solid black; border-radius: 10px; padding: 14px 16px; max-width: 360px; margin: 0 auto; }
    .top { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; border-bottom: 1.5px solid black; padding-bottom: 6px; margin-bottom: 10px; }
    .pick { border: 1.5px solid black; border-radius: 4px; padding: 2px 6px; font-family: ui-monospace, monospace; }
    .code { font-family: ui-monospace, monospace; font-size: 30px; font-weight: 900; letter-spacing: 0.04em; text-align: center; margin: 4px 0 6px; }
    .coords { text-align: center; font-size: 12px; font-weight: 600; margin-bottom: 10px; }
    .barcode { display: flex; justify-content: center; margin-top: 6px; }
    .cap { text-align: center; font-size: 10px; margin-top: 8px; opacity: 0.75; }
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
      <svg width="${svgWidth}" height="48" viewBox="0 0 ${svgWidth} 48" xmlns="http://www.w3.org/2000/svg">
        ${bars.join("")}
      </svg>
    </div>
    ${b.max_capacity_units ? `<div class="cap">Max Capacity: ${b.max_capacity_units} units</div>` : ""}
  </div>
  <script>window.onload = function () { window.print(); };</script>
</body>
</html>`);
    win.document.close();
  }

  async function handleSaveBin(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !zone.trim() || !binCode.trim() || savingBin) return;
    setSavingBin(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const capVal = maxCapacity.trim() ? Number(maxCapacity) : null;
      const payload = {
        zone: zone.trim(),
        aisle: aisle.trim() || null,
        rack: rack.trim() || null,
        shelf: shelf.trim() || null,
        bin_code: binCode.trim().toUpperCase(),
        status: binStatus,
        max_capacity_units: capVal !== null && Number.isFinite(capVal) && capVal > 0 ? capVal : null,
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
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      if (!res.ok) {
        notify.error(body.error?.message || body.message || "Could not save storage bin.");
        return;
      }
      notify.success(
        editingBin
          ? `Updated bin ${payload.bin_code}.`
          : `Created bin ${payload.bin_code}.`,
      );
      setBinModalOpen(false);
      setEditingBin(null);
      setBinCode("");
      setMaxCapacity("");
      await loadAll(storeId);
    } finally {
      setSavingBin(false);
    }
  }

  async function handleDeleteBin(b: BinRow) {
    if (!storeId || deletingBinId) return;
    const confirmed = await confirmAction({
      title: `Delete bin ${b.bin_code}?`,
      message:
        Number(b.total_units ?? b.total_qty ?? 0) > 0
          ? `Bin ${b.bin_code} still holds ${b.total_units ?? b.total_qty} unit(s). Move stock out first or confirm deletion if allowed.`
          : `Permanently delete storage bin ${b.bin_code} (${b.zone})?`,
      confirmLabel: "Delete Bin",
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
          headers: {
            Accept: "application/json",
            "X-XSRF-TOKEN": readXsrf(),
          },
        },
      );
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string }; message?: string };
      if (!res.ok) {
        notify.error(body.error?.message || body.message || "Could not delete storage bin.");
        return;
      }
      notify.success(`Deleted bin ${b.bin_code}.`);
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
      notify.error("Enter a positive putaway quantity.");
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
        notify.error(body.error?.message || body.message || "Could not record putaway.");
        return;
      }
      notify.success("Stock putaway posted to rack bin.");
      setPutawayOpen(false);
      setPwQty("");
      setPwBarcode("");
      setPwNotes("");
      await loadAll(storeId);
    } finally {
      setSavingPutaway(false);
    }
  }

  async function handleMoveStock(e: FormEvent) {
    e.preventDefault();
    if (!storeId || !moveFromBinId || !moveToBinId || !moveItemId || !moveQty || movingStock) return;
    if (moveFromBinId === moveToBinId) {
      notify.error("Choose a different destination bin.");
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
        notify.error(body.error?.message || body.message || "Could not move stock between bins.");
        return;
      }
      notify.success("Stock re-slotted to target bin.");
      setMoveOpen(false);
      await loadAll(storeId);
    } finally {
      setMovingStock(false);
    }
  }

  const moveSourceBin = useMemo(
    () => bins.find((b) => b.id === moveFromBinId) ?? null,
    [bins, moveFromBinId],
  );
  const moveSourceItems = moveSourceBin?.items ?? [];

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        icon={<MapPin className="h-5 w-5" />}
        title="Racks & Storage Bins"
        description="Map warehouse aisles, racks & shelves for fast put-away and guided order picking"
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5">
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
                  setZoneFilter("");
                  setLedgerZoneFilter("");
                  void loadAll(next);
                }}
                aria-label="Storage location"
                className="bg-transparent text-xs font-semibold text-ink focus:outline-none cursor-pointer"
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
            <Button
              size="sm"
              variant="secondary"
              onClick={() => openPutawayModal()}
              disabled={bins.length === 0}
            >
              <ArrowDownToLine size={14} />
              Record Putaway
            </Button>
            <Button size="sm" onClick={openCreateBinModal}>
              <Plus size={14} />
              Add Bin / Rack
            </Button>
            <button
              type="button"
              onClick={() => void loadAll(storeId)}
              aria-label="Refresh racks and bins"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            </button>
          </div>
        }
      />

      <HeaderKpiChips
        chips={[
          { label: "storage bins", value: bins.length, icon: <MapPin size={13} /> },
          { label: "zones", value: zones.length, icon: <Layers size={13} /> },
          { label: "units binned", value: totalUnitsStored, tone: "ok", icon: <Boxes size={13} /> },
          {
            label: "unbinned SKUs",
            value: unbinnedItems.length,
            tone: unbinnedItems.length > 0 ? "warn" : "neutral",
            icon: <Inbox size={13} />,
          },
          { label: "putaway logs", value: putaways.length, icon: <History size={13} /> },
        ]}
      />

      {/* 3 Clean Studio Tabs + Contextual Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-line bg-surface p-1 shadow-2xs">
          <button
            type="button"
            onClick={() => setTab("bins")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "bins" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
            }`}
          >
            <MapPin size={14} />
            Visual Rack &amp; Bin Map ({bins.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("unbinned")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "unbinned" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
            }`}
          >
            <Inbox size={14} />
            Unbinned Stock Queue ({unbinnedItems.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("putaways")}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === "putaways" ? "bg-accent text-accent-ink" : "text-ink-2 hover:text-ink"
            }`}
          >
            <History size={14} />
            Putaway Ledger ({putaways.length})
          </button>
        </div>

        {tab === "bins" ? (
          <div className="flex flex-wrap items-center gap-2">
            {zones.length > 0 ? (
              <select
                value={zoneFilter}
                onChange={(e) => setZoneFilter(e.target.value)}
                className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                <option value="">All Zones</option>
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            ) : null}
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search bin code, zone, SKU..."
                className="h-9 w-56 rounded-xl border border-line bg-surface pl-8 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
          </div>
        ) : tab === "unbinned" ? (
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              value={unbinnedSearch}
              onChange={(e) => setUnbinnedSearch(e.target.value)}
              placeholder="Search unbinned SKU or product..."
              className="h-9 w-60 rounded-xl border border-line bg-surface pl-8 pr-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {ledgerZones.length > 0 ? (
              <select
                value={ledgerZoneFilter}
                onChange={(e) => setLedgerZoneFilter(e.target.value)}
                className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                <option value="">All Zones</option>
                {ledgerZones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            ) : null}
            <div className="relative">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3" />
              <input
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search bin, SKU, barcode, notes..."
                className="h-9 w-60 rounded-xl border border-line bg-surface pl-8 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
          </div>
        )}
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-10 text-center text-xs text-ink-2">
          Loading racks, storage bins, and putaway ledger...
        </div>
      ) : tab === "bins" ? (
        groupedRackSections.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
            <MapPin className="mx-auto h-9 w-9 text-ink-3" />
            <h3 className="mt-3 text-sm font-semibold text-ink">No storage bins configured yet</h3>
            <p className="mt-1 text-xs text-ink-2">
              Create your first Zone / Aisle / Rack bin to enable guided putaway and FEFO pick paths.
            </p>
            <Button size="sm" className="mt-4" onClick={openCreateBinModal}>
              <Plus size={14} /> Add First Bin / Rack
            </Button>
          </div>
        ) : (
          <div className="space-y-6">
            {groupedRackSections.map((section) => (
              <section key={section.key} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-accent-soft px-2.5 py-1 text-xs font-bold text-accent">
                      <Layers size={12} />
                      {section.zone}
                    </span>
                    <span className="text-xs font-semibold text-ink">{section.aisle}</span>
                    <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                      {section.bins.length} {section.bins.length === 1 ? "slot" : "slots"}
                    </span>
                  </div>
                  <span className="text-xs font-medium text-muted tabular-nums">
                    {section.totalUnits} units stored
                  </span>
                </div>

                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {section.bins.map((b) => {
                    const pickNum = pickOrderMap.get(b.id) ?? 1;
                    const totalUnits = Number(b.total_units ?? b.total_qty ?? 0);
                    const cap = b.max_capacity_units && b.max_capacity_units > 0 ? b.max_capacity_units : null;
                    const pct = cap ? Math.min(100, Math.round((totalUnits / cap) * 100)) : null;
                    const barColor =
                      pct === null
                        ? "bg-accent"
                        : pct >= 95
                          ? "bg-rose-500"
                          : pct >= 75
                            ? "bg-amber-500"
                            : "bg-emerald-500";
                    const hasItems = Array.isArray(b.items) && b.items.length > 0;

                    return (
                      <div
                        key={b.id}
                        className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-4 shadow-2xs space-y-3 transition hover:border-accent/35"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-bold text-accent">
                                  PICK #{pickNum}
                                </span>
                                <h3 className="font-mono text-sm font-bold text-ink">{b.bin_code}</h3>
                              </div>
                              <p className="mt-1 text-[11.5px] text-ink-2">
                                {[
                                  b.zone,
                                  b.aisle && `Aisle ${b.aisle}`,
                                  b.rack && `Rack ${b.rack}`,
                                  b.shelf && `Shelf ${b.shelf}`,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>
                            <StatusBadge status={b.status || "active"} />
                          </div>

                          {/* Visual Capacity Progress Bar */}
                          {cap !== null && pct !== null ? (
                            <div className="space-y-1 rounded-xl border border-line bg-bg/60 p-2.5">
                              <div className="flex items-center justify-between text-[11px]">
                                <span className="font-semibold text-ink-2">Capacity</span>
                                <span className="font-mono font-bold tabular-nums text-ink">
                                  {totalUnits} / {cap}{" "}
                                  <span className="font-normal text-muted">({pct}%)</span>
                                </span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                                <div
                                  className={`h-full rounded-full transition-all ${barColor}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                          ) : null}

                          {/* SKU Chips inside slot */}
                          <div className="space-y-1.5 border-t border-line pt-2.5">
                            {!hasItems ? (
                              <p className="text-[11.5px] italic text-ink-3">
                                Empty rack slot — ready for putaway
                              </p>
                            ) : (
                              b.items!.map((it) => (
                                <div
                                  key={it.store_item_id}
                                  className="flex items-center justify-between gap-2 rounded-lg border border-line/70 bg-bg/70 px-2.5 py-1.5 text-xs"
                                >
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold text-ink">
                                      {it.name_override || it.item_name || it.sku}
                                    </p>
                                    <p className="font-mono text-[10.5px] text-ink-3">{it.sku}</p>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-1.5">
                                    <span className="rounded-md bg-surface px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums text-ink">
                                      {it.qty}
                                    </span>
                                    {bins.length > 1 ? (
                                      <button
                                        type="button"
                                        title={`Move ${it.sku} to another bin`}
                                        onClick={() => openMoveModal(b, it)}
                                        className="cursor-pointer rounded-md p-1 text-muted hover:bg-surface-muted hover:text-accent"
                                      >
                                        <ArrowRightLeft size={12} />
                                      </button>
                                    ) : null}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>

                        {/* Per-Slot Actions Footer */}
                        <div className="space-y-2 border-t border-line pt-2.5">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-ink-2">
                              Total: <strong className="num text-ink">{totalUnits}</strong> units
                            </span>
                            <button
                              type="button"
                              onClick={() => openPutawayModal({ binId: b.id })}
                              className="inline-flex cursor-pointer items-center gap-1 font-semibold text-accent hover:underline"
                            >
                              <Plus size={12} /> Putaway
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-line/70 pt-2">
                            <div className="flex flex-wrap items-center gap-1">
                              {hasItems && bins.length > 1 ? (
                                <button
                                  type="button"
                                  onClick={() => openMoveModal(b)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-bg px-2 py-1 text-[11px] font-medium text-ink hover:border-accent/40 hover:text-accent"
                                >
                                  <ArrowRightLeft size={11} /> Move / Re-Slot
                                </button>
                              ) : null}
                              <button
                                type="button"
                                onClick={() => openEditBinModal(b)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-bg px-2 py-1 text-[11px] font-medium text-ink hover:border-accent/40 hover:text-accent"
                              >
                                <Pencil size={11} /> Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => handlePrintBinLabel(b)}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-line bg-bg px-2 py-1 text-[11px] font-medium text-ink hover:border-accent/40 hover:text-accent"
                              >
                                <Printer size={11} /> Print Label
                              </button>
                            </div>
                            <button
                              type="button"
                              disabled={deletingBinId === b.id}
                              onClick={() => void handleDeleteBin(b)}
                              title="Delete bin"
                              aria-label={`Delete bin ${b.bin_code}`}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-rose-200 bg-rose-50/70 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-300"
                            >
                              <Trash2 size={11} /> Delete
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )
      ) : tab === "unbinned" ? (
        filteredUnbinned.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
            <Inbox className="mx-auto h-9 w-9 text-emerald-500/70" />
            <h3 className="mt-3 text-sm font-semibold text-ink">All on-hand stock is slotted into racks</h3>
            <p className="mt-1 text-xs text-ink-2">
              Fresh GRN arrivals and unslotted stock balances appear here automatically for 1-click rack assignment.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-2xs">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                <tr>
                  <th className="px-4 py-3">Product &amp; SKU</th>
                  <th className="px-4 py-3 text-right">On Hand</th>
                  <th className="px-4 py-3 text-right">Already Binned</th>
                  <th className="px-4 py-3 text-right">Unbinned Qty</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredUnbinned.map((u) => (
                  <tr key={u.store_item_id} className="hover:bg-bg/40">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">{u.name}</div>
                      <div className="font-mono text-[11px] text-ink-3">{u.sku}</div>
                    </td>
                    <td className="num px-4 py-3 text-right font-medium text-ink-2">
                      {u.on_hand} {u.unit_short || "pcs"}
                    </td>
                    <td className="num px-4 py-3 text-right text-ink-2">
                      {u.binned_qty} {u.unit_short || "pcs"}
                    </td>
                    <td className="num px-4 py-3 text-right">
                      <span className="inline-flex rounded-lg bg-amber-50 px-2.5 py-0.5 font-mono font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                        {u.unbinned_qty} {u.unit_short || "pcs"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={bins.length === 0}
                        onClick={() =>
                          openPutawayModal({
                            binId: bins[0]?.id || "",
                            itemId: u.store_item_id,
                            qty: String(u.unbinned_qty),
                          })
                        }
                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg bg-accent px-3 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-45"
                      >
                        Assign to Rack
                        <ArrowRight size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-2xs">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
              <tr>
                <th className="px-4 py-3">Date / Time</th>
                <th className="px-4 py-3">Bin / Zone</th>
                <th className="px-4 py-3">Item &amp; SKU</th>
                <th className="px-4 py-3 text-right">Qty</th>
                <th className="px-4 py-3">Barcode / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filteredPutaways.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-ink-3">
                    No putaway movements match your filters.
                  </td>
                </tr>
              ) : (
                filteredPutaways.map((pw) => (
                  <tr key={pw.id} className="hover:bg-bg/40">
                    <td className="px-4 py-2.5 text-ink-2">
                      {new Date(pw.created_at).toLocaleString("en-IN")}
                    </td>
                    <td className="px-4 py-2.5">
                      <span className="rounded bg-accent-soft px-2 py-0.5 font-mono font-semibold text-accent">
                        {pw.bin_code}
                      </span>
                      <span className="ml-1.5 text-[11px] text-ink-3">{pw.zone}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-ink">{pw.item_name || pw.sku}</div>
                      <div className="font-mono text-[11px] text-ink-3">{pw.sku}</div>
                    </td>
                    <td className="num px-4 py-2.5 text-right font-bold text-ink">{pw.qty}</td>
                    <td className="px-4 py-2.5 text-ink-2">
                      {pw.scanned_barcode ? (
                        <span className="mr-2 font-mono text-[11px] text-ink">{pw.scanned_barcode}</span>
                      ) : null}
                      {pw.notes || "—"}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Add / Edit Bin Modal */}
      <Modal
        open={binModalOpen}
        onClose={() => {
          if (!savingBin) setBinModalOpen(false);
        }}
        title={editingBin ? `Edit Bin ${editingBin.bin_code}` : "Add Storage Bin / Rack"}
        eyebrow="WAREHOUSE TOPOLOGY"
        description={
          editingBin
            ? "Update zone, aisle/rack/shelf coordinates, active status, or max capacity."
            : "Define a pick-path storage bin inside your warehouse or backroom."
        }
        icon={<MapPin size={16} />}
        tone="brand"
        size="sm"
      >
        <form onSubmit={(e) => void handleSaveBin(e)} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Zone *
              <input
                required
                value={zone}
                onChange={(e) => setZone(e.target.value)}
                placeholder="e.g. COLD-1, DRY-A"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Bin Code *
              <input
                required
                value={binCode}
                onChange={(e) => setBinCode(e.target.value.toUpperCase())}
                placeholder="e.g. A1-R1-S1"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="block text-xs font-semibold text-ink">
              Aisle
              <input
                value={aisle}
                onChange={(e) => setAisle(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Rack
              <input
                value={rack}
                onChange={(e) => setRack(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Shelf
              <input
                value={shelf}
                onChange={(e) => setShelf(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Max Capacity (Units)
              <input
                type="number"
                min="1"
                step="any"
                value={maxCapacity}
                onChange={(e) => setMaxCapacity(e.target.value)}
                placeholder="Optional (e.g. 500)"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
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
          </div>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setBinModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingBin}>
              {savingBin ? <Loader2 size={14} className="animate-spin" /> : null}
              {editingBin ? "Save Changes" : "Create Bin"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Putaway Modal */}
      <Modal
        open={putawayOpen}
        onClose={() => {
          if (!savingPutaway) setPutawayOpen(false);
        }}
        title="Record Bin Putaway"
        eyebrow="STOCK PUTAWAY"
        description="Assign received on-hand stock into a warehouse rack/bin location."
        icon={<ArrowDownToLine size={16} />}
        tone="success"
        size="md"
      >
        <form onSubmit={(e) => void handlePostPutaway(e)} className="space-y-3.5">
          <label className="block text-xs font-semibold text-ink">
            Target Bin *
            <select
              required
              value={pwBinId}
              onChange={(e) => setPwBinId(e.target.value)}
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            >
              <option value="">Choose target bin...</option>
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
              <option value="">Select item to put away...</option>
              {items.map((it) => (
                <option key={it.id} value={it.id}>
                  {it.sku} — {it.name} (On Hand: {it.on_hand})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Putaway Quantity *
              <input
                required
                type="number"
                step="any"
                min="0.001"
                value={pwQty}
                onChange={(e) => setPwQty(e.target.value)}
                placeholder="e.g. 24"
                className="num mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Scanned Barcode (Optional)
              <input
                value={pwBarcode}
                onChange={(e) => setPwBarcode(e.target.value)}
                placeholder="Scan item / case barcode"
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
              />
            </label>
          </div>

          <label className="block text-xs font-semibold text-ink">
            Notes
            <input
              value={pwNotes}
              onChange={(e) => setPwNotes(e.target.value)}
              placeholder="GRN reference or pallet note"
              className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
            />
          </label>

          <div className="flex justify-end gap-2 border-t border-line pt-3">
            <Button type="button" variant="secondary" onClick={() => setPutawayOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingPutaway}>
              {savingPutaway ? <Loader2 size={14} className="animate-spin" /> : null}
              Post Putaway
            </Button>
          </div>
        </form>
      </Modal>

      {/* Move / Re-Slot Stock Modal */}
      <Modal
        open={moveOpen}
        onClose={() => {
          if (!movingStock) setMoveOpen(false);
        }}
        title={moveSourceBin ? `Move / Re-Slot from ${moveSourceBin.bin_code}` : "Move Stock Between Bins"}
        eyebrow="BIN RE-SLOTTING"
        description="Relocate binned units to another rack or shelf inside the same warehouse."
        icon={<ArrowRightLeft size={16} />}
        tone="info"
        size="md"
      >
        <form onSubmit={(e) => void handleMoveStock(e)} className="space-y-3.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Source Bin
              <input
                disabled
                value={moveSourceBin ? `${moveSourceBin.bin_code} (${moveSourceBin.zone})` : ""}
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-surface-muted px-3 font-mono text-xs text-ink-2"
              />
            </label>
            <label className="block text-xs font-semibold text-ink">
              Destination Bin *
              <select
                required
                value={moveToBinId}
                onChange={(e) => setMoveToBinId(e.target.value)}
                className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
              >
                <option value="">Choose destination bin...</option>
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
            Item in Source Bin *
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
              <option value="">Select SKU to move...</option>
              {moveSourceItems.map((it) => (
                <option key={it.store_item_id} value={it.store_item_id}>
                  {it.sku} — {it.name_override || it.item_name || it.sku} (In Bin: {it.qty})
                </option>
              ))}
            </select>
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Quantity to Move *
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
              Reason / Notes
              <input
                value={moveNotes}
                onChange={(e) => setMoveNotes(e.target.value)}
                placeholder="e.g. Forward pick consolidation"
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
    </div>
  );
}
