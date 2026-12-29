"use client";

import { formatInr } from "@selfx/types";
import { Button, PageHeader, notify } from "@selfx/ui";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Loader2,
  Navigation,
  Package,
  Plus,
  Radio,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  User,
  Warehouse,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState } from "react";

interface LocationRow {
  id: string;
  name: string;
  code?: string;
  location_role: "store" | "warehouse";
  warehouse_type?: "warehouse" | "dark_store" | "in_store_hub" | string | null;
  auto_approve_transfers?: boolean;
  linked_stores?: Array<{ id: string; name: string; code?: string }>;
  city?: string | null;
}

interface StockItemOption {
  id: string;
  name: string;
  sku: string;
  barcode?: string | null;
  master_product_id?: string | null;
  unit_short: string;
  on_hand: number;
  reserved: number;
  available: number;
  reorder_point: number;
  cost_paise: number;
  enable_batch_tracking?: boolean;
}

interface BatchOption {
  id: string;
  batch_number: string;
  expiry_date?: string | null;
  qty_remaining: number;
  status?: string;
}

interface FleetVehicleOption {
  id: string;
  code?: string | null;
  registration_number?: string | null;
  name?: string | null;
  vehicle_type?: string | null;
  status?: string | null;
  assigned_driver_id?: string | null;
  assigned_driver_name?: string | null;
  assigned_driver_phone?: string | null;
}

interface DriverOption {
  id: string;
  name: string;
  phone?: string | null;
  status?: string | null;
  vehicle_number?: string | null;
}

interface TransferDraftLine {
  key: string;
  store_item_id: string;
  requested_qty: string;
  batch_id: string;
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

function normalizeLocation(raw: any): LocationRow {
  const rawRole = String(raw?.location_role ?? "store");
  const isWh = rawRole === "warehouse" || rawRole === "dark_store" || rawRole === "in_store_hub";
  const linked = Array.isArray(raw?.linked_stores) ? raw.linked_stores : [];
  const whType = isWh
    ? (raw?.warehouse_type || (rawRole === "in_store_hub" ? "in_store_hub" : rawRole === "dark_store" ? "dark_store" : linked.length > 0 ? "in_store_hub" : "warehouse"))
    : null;
  return {
    id: String(raw?.id ?? ""),
    name: String(raw?.name ?? "Location"),
    code: raw?.code ? String(raw.code) : undefined,
    location_role: isWh ? "warehouse" : "store",
    warehouse_type: whType,
    auto_approve_transfers: Boolean(raw?.auto_approve_transfers),
    linked_stores: linked,
    city: raw?.city ?? null,
  };
}

function groupLocations(list: LocationRow[]) {
  const stores: LocationRow[] = [];
  const warehouses: LocationRow[] = [];
  const backrooms: LocationRow[] = [];
  for (const loc of list) {
    if (loc.warehouse_type === "in_store_hub") backrooms.push(loc);
    else if (loc.location_role === "warehouse") warehouses.push(loc);
    else stores.push(loc);
  }
  return { stores, warehouses, backrooms };
}

function formatLocationLabel(loc: LocationRow): string {
  if (loc.warehouse_type === "in_store_hub") {
    const linked = loc.linked_stores?.[0]?.name;
    return linked ? `${loc.name} (Backroom · ${linked})` : `${loc.name} (In-Store Backroom)`;
  }
  if (loc.location_role === "warehouse") {
    return loc.code ? `${loc.name} [${loc.code}]` : loc.name;
  }
  return loc.code ? `${loc.name} [${loc.code}]` : loc.name;
}

function formatVehicleOptionLabel(v: FleetVehicleOption): string {
  const plate = (v.registration_number || v.code || "Vehicle").trim();
  const title = (v.name || "").trim();
  const vType = (v.vehicle_type || "").replace(/_/g, " ").trim();
  const base = title && title.toLowerCase() !== plate.toLowerCase() ? `${plate} · ${title}` : plate;
  return vType ? `${base} (${vType})` : base;
}

function deriveDirection(fromLoc?: LocationRow, toLoc?: LocationRow): {
  type: "replenishment" | "reverse_return" | "inter_store";
  label: string;
} {
  if (fromLoc?.location_role === "warehouse" && toLoc?.location_role === "warehouse") {
    return { type: "inter_store", label: "Warehouse → Warehouse" };
  }
  if (fromLoc?.location_role === "warehouse" && toLoc && toLoc.location_role !== "warehouse") {
    return { type: "replenishment", label: "Warehouse → Store Restock" };
  }
  if (fromLoc && fromLoc.location_role !== "warehouse" && toLoc?.location_role === "warehouse") {
    return { type: "reverse_return", label: "Return to Warehouse" };
  }
  return { type: "inter_store", label: "Store → Store Rebalance" };
}

function mapStockItems(body: any): StockItemOption[] {
  const raw = Array.isArray(body?.data)
    ? body.data
    : Array.isArray(body?.data?.items)
      ? body.data.items
      : Array.isArray(body?.data?.data)
        ? body.data.data
        : [];
  return raw.map((it: any) => {
    const onHand = Number(it.on_hand ?? 0);
    const reserved = Math.max(0, Number(it.reserved ?? 0));
    const available =
      it.available !== undefined && it.available !== null
        ? Math.max(0, Number(it.available))
        : Math.max(0, Number((onHand - reserved).toFixed(3)));
    return {
      id: String(it.id ?? it.store_item_id),
      name: String(it.name ?? it.name_override ?? it.sku ?? "Item"),
      sku: String(it.sku ?? ""),
      barcode: it.barcode ? String(it.barcode) : null,
      master_product_id: it.master_product_id ? String(it.master_product_id) : null,
      unit_short: String(it.unit_short || it.unit || "pcs"),
      on_hand: onHand,
      reserved,
      available,
      reorder_point: Number(it.reorder_point ?? 0),
      cost_paise: Math.max(0, Number(it.cost_paise ?? 0)),
      enable_batch_tracking: Boolean(it.enable_batch_tracking),
    };
  });
}

function makeLineKey(): string {
  return `ln-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function NewStockTransferStudioInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialFromParam = searchParams.get("from_store_id") || "";
  const initialToParam = searchParams.get("to_store_id") || "";

  // Locations & Fleet
  const [sourceLocations, setSourceLocations] = useState<LocationRow[]>([]);
  const [destLocations, setDestLocations] = useState<LocationRow[]>([]);
  const [fleetVehicles, setFleetVehicles] = useState<FleetVehicleOption[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [loadingInit, setLoadingInit] = useState(true);

  // Card 1: Route & Locations
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [priority, setPriority] = useState<"standard" | "urgent">("standard");
  const [asDraft, setAsDraft] = useState(false);

  // Card 2: Smart Transfer Items
  const [sourceItems, setSourceItems] = useState<StockItemOption[]>([]);
  const [destItems, setDestItems] = useState<StockItemOption[]>([]);
  const [loadingSourceStock, setLoadingSourceStock] = useState(false);
  const [loadingDestStock, setLoadingDestStock] = useState(false);
  const [fillingLowStock, setFillingLowStock] = useState(false);
  const [itemSearch, setItemSearch] = useState("");
  const [draftLines, setDraftLines] = useState<TransferDraftLine[]>([]);
  const [batchesByItem, setBatchesByItem] = useState<Record<string, BatchOption[]>>({});

  // Card 3: Transport, Vehicle & Live Fleet Tracking
  const [transportMode, setTransportMode] = useState<"fleet" | "external">("fleet");
  const [fleetVehicleId, setFleetVehicleId] = useState("");
  const [selectedDriverId, setSelectedDriverId] = useState("");
  const [createFleetTrip, setCreateFleetTrip] = useState(true);
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [driverName, setDriverName] = useState("");
  const [driverPhone, setDriverPhone] = useState("");
  const [carrierName, setCarrierName] = useState("");
  const [routeName, setRouteName] = useState("");

  // Card 4: E-Way Bill & Handling Accordion
  const [ewbAccordionOpen, setEwbAccordionOpen] = useState(false);
  const [handlingNotes, setHandlingNotes] = useState("");
  const [ewbNo, setEwbNo] = useState("");
  const [transporterGstin, setTransporterGstin] = useState("");
  const [transporterName, setTransporterName] = useState("");
  const [distanceKm, setDistanceKm] = useState("");

  const [submitting, setSubmitting] = useState(false);

  // Bootstrap locations, fleet vehicles, and drivers
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [stRes, whRes, destRes, vehRes, fleetDrvRes, delDrvRes] = await Promise.all([
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
            r.ok ? r.json() : null,
          ),
          fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
          fetch("/api/v1/transfer-destinations", {
            credentials: "include",
            headers: { Accept: "application/json" },
          })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
          fetch("/api/v1/fleet/vehicles", { credentials: "include", headers: { Accept: "application/json" } })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
          fetch("/api/v1/fleet/drivers", { credentials: "include", headers: { Accept: "application/json" } })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
          fetch("/api/v1/delivery/drivers", { credentials: "include", headers: { Accept: "application/json" } })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null),
        ]);
        if (!active) return;

        const rawStores = stRes?.data?.stores ?? stRes?.data ?? [];
        const rawWh = whRes?.data?.warehouses ?? whRes?.data ?? [];
        const srcMap = new Map<string, LocationRow>();
        if (Array.isArray(rawStores)) {
          for (const s of rawStores) {
            const norm = normalizeLocation(s);
            if (norm.id) srcMap.set(norm.id, norm);
          }
        }
        if (Array.isArray(rawWh)) {
          for (const w of rawWh) {
            const norm = normalizeLocation({ ...w, location_role: "warehouse" });
            if (!norm.id) continue;
            const prev = srcMap.get(norm.id);
            srcMap.set(norm.id, {
              ...prev,
              ...norm,
              linked_stores:
                norm.linked_stores && norm.linked_stores.length > 0
                  ? norm.linked_stores
                  : (prev?.linked_stores ?? []),
              warehouse_type: norm.warehouse_type || prev?.warehouse_type || "warehouse",
            });
          }
        }
        const mergedSources = Array.from(srcMap.values());
        setSourceLocations(mergedSources);

        const rawDests =
          destRes?.data?.destinations ??
          destRes?.data?.stores ??
          destRes?.data?.locations ??
          destRes?.data ??
          null;
        const destMap = new Map<string, LocationRow>();
        if (Array.isArray(rawDests) && rawDests.length > 0) {
          for (const d of rawDests) {
            const norm = normalizeLocation(d);
            if (!norm.id) continue;
            const rich = srcMap.get(norm.id);
            destMap.set(norm.id, {
              ...norm,
              auto_approve_transfers: rich?.auto_approve_transfers ?? norm.auto_approve_transfers,
              linked_stores: rich?.linked_stores?.length ? rich.linked_stores : norm.linked_stores,
              warehouse_type: rich?.warehouse_type ?? norm.warehouse_type,
            });
          }
        } else {
          for (const s of mergedSources) destMap.set(s.id, s);
        }
        const mergedDests = Array.from(destMap.values());
        setDestLocations(mergedDests);

        // Fleet vehicles
        const rawVehicles = vehRes?.data?.vehicles ?? vehRes?.data ?? [];
        setFleetVehicles(Array.isArray(rawVehicles) ? rawVehicles : []);

        // Merge drivers from /fleet/drivers & /delivery/drivers
        const drvMap = new Map<string, DriverOption>();
        const fleetDrvs = Array.isArray(fleetDrvRes?.data?.drivers)
          ? fleetDrvRes.data.drivers
          : Array.isArray(fleetDrvRes?.data)
            ? fleetDrvRes.data
            : [];
        for (const d of fleetDrvs) {
          const id = String(d?.driver_id ?? d?.id ?? "");
          if (!id) continue;
          drvMap.set(id, {
            id,
            name: String(d?.name ?? d?.display_name ?? "Driver"),
            phone: d?.phone ? String(d.phone) : null,
            status: d?.status ? String(d.status) : null,
            vehicle_number: d?.assigned_vehicle?.registration_number ?? d?.assigned_vehicle?.code ?? null,
          });
        }
        const delDrvs = Array.isArray(delDrvRes?.data?.drivers)
          ? delDrvRes.data.drivers
          : Array.isArray(delDrvRes?.data)
            ? delDrvRes.data
            : [];
        for (const d of delDrvs) {
          const id = String(d?.id ?? d?.driver_id ?? "");
          if (!id || drvMap.has(id)) continue;
          drvMap.set(id, {
            id,
            name: String(d?.name ?? d?.display_name ?? "Driver"),
            phone: d?.phone ? String(d.phone) : null,
            status: d?.is_online === false ? "offline" : "available",
            vehicle_number: d?.vehicle_number ? String(d.vehicle_number) : null,
          });
        }
        setDrivers(Array.from(drvMap.values()).sort((a, b) => a.name.localeCompare(b.name)));

        // Pick initial From & To
        const defaultFrom =
          (initialFromParam && mergedSources.some((l) => l.id === initialFromParam) ? initialFromParam : "") ||
          mergedSources.find((l) => l.location_role === "warehouse" && l.warehouse_type !== "in_store_hub")?.id ||
          mergedSources.find((l) => l.location_role === "warehouse")?.id ||
          mergedSources[0]?.id ||
          "";

        const defaultTo =
          (initialToParam && initialToParam !== defaultFrom && mergedDests.some((l) => l.id === initialToParam)
            ? initialToParam
            : "") ||
          mergedDests.find((l) => l.id !== defaultFrom && l.location_role === "store")?.id ||
          mergedDests.find((l) => l.id !== defaultFrom)?.id ||
          "";

        setFromId(defaultFrom);
        setToId(defaultTo);
      } finally {
        if (active) setLoadingInit(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [initialFromParam, initialToParam]);

  // Fetch source location stock whenever fromId changes
  useEffect(() => {
    if (!fromId) {
      setSourceItems([]);
      return;
    }
    const ctrl = new AbortController();
    setLoadingSourceStock(true);
    setSourceItems([]);
    setDraftLines([]);
    setBatchesByItem({});
    fetch(`/api/v1/stores/${encodeURIComponent(fromId)}/stock?per_page=200`, {
      credentials: "include",
      headers: { Accept: "application/json" },
      signal: ctrl.signal,
    })
      .then(async (r) => {
        const body = await r.json().catch(() => null);
        if (!r.ok) throw new Error(body?.error?.message ?? "Could not load source stock.");
        return body;
      })
      .then((body) => {
        if (!ctrl.signal.aborted) setSourceItems(mapStockItems(body));
      })
      .catch((err) => {
        if (ctrl.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) return;
        notify.error(err instanceof Error ? err.message : "Could not load source stock.");
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingSourceStock(false);
      });
    return () => ctrl.abort();
  }, [fromId]);

  // Fetch destination stock whenever toId changes (for side-by-side comparison & Fill Low-Stock)
  const fetchDestStock = useCallback(async (destStoreId: string, signal?: AbortSignal): Promise<StockItemOption[]> => {
    if (!destStoreId) {
      setDestItems([]);
      return [];
    }
    setLoadingDestStock(true);
    try {
      const res = await fetch(`/api/v1/stores/${encodeURIComponent(destStoreId)}/items?per_page=200`, {
        credentials: "include",
        headers: { Accept: "application/json" },
        signal,
      });
      if (signal?.aborted) return [];
      if (!res.ok) {
        setDestItems([]);
        return [];
      }
      const body = await res.json().catch(() => null);
      if (signal?.aborted) return [];
      const mapped = mapStockItems(body);
      setDestItems(mapped);
      return mapped;
    } catch {
      if (!signal?.aborted) setDestItems([]);
      return [];
    } finally {
      if (!signal?.aborted) setLoadingDestStock(false);
    }
  }, []);

  useEffect(() => {
    if (!toId) {
      setDestItems([]);
      return;
    }
    const ctrl = new AbortController();
    void fetchDestStock(toId, ctrl.signal);
    return () => ctrl.abort();
  }, [toId, fetchDestStock]);

  // Lazy-fetch batches for an item when added to transfer lines
  const ensureBatchesLoaded = useCallback(
    async (storeItemId: string) => {
      if (!storeItemId || batchesByItem[storeItemId] !== undefined) return;
      // Mark loading sentinel as empty array first to avoid duplicate fetches
      setBatchesByItem((prev) => ({ ...prev, [storeItemId]: [] }));
      try {
        const res = await fetch(`/api/v1/inventory/items/${encodeURIComponent(storeItemId)}/batches`, {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) return;
        const body = await res.json().catch(() => null);
        const rows = Array.isArray(body?.data) ? body.data : [];
        const usable: BatchOption[] = rows
          .filter((b: any) => {
            const st = String(b?.status ?? "active").toLowerCase();
            const rem = Number(b?.qty_remaining ?? b?.on_hand ?? b?.qty ?? 0);
            return st !== "recalled" && st !== "quarantined" && st !== "expired" && rem > 0;
          })
          .map((b: any) => ({
            id: String(b.id),
            batch_number: String(b.batch_number ?? "BATCH"),
            expiry_date: b.expiry_date ?? null,
            qty_remaining: Number(b.qty_remaining ?? b.on_hand ?? b.qty ?? 0),
            status: b.status ?? "active",
          }));
        setBatchesByItem((prev) => ({ ...prev, [storeItemId]: usable }));
      } catch {
        // Non-fatal
      }
    },
    [batchesByItem],
  );

  // Maps & derived values
  const allLocMap = useMemo(() => {
    const m = new Map<string, LocationRow>();
    destLocations.forEach((l) => m.set(l.id, l));
    sourceLocations.forEach((l) => m.set(l.id, l));
    return m;
  }, [sourceLocations, destLocations]);

  const fromLoc = allLocMap.get(fromId);
  const toLoc = allLocMap.get(toId);
  const groupedSources = useMemo(() => groupLocations(sourceLocations), [sourceLocations]);
  const groupedDests = useMemo(
    () => groupLocations(destLocations.filter((l) => l.id !== fromId)),
    [destLocations, fromId],
  );

  const direction = useMemo(() => deriveDirection(fromLoc, toLoc), [fromLoc, toLoc]);
  const effectiveTransferType = priority === "urgent" ? "emergency" : direction.type;

  const activeWarehouse =
    fromLoc?.location_role === "warehouse"
      ? fromLoc
      : toLoc?.location_role === "warehouse"
        ? toLoc
        : null;
  const willAutoApprove = Boolean(activeWarehouse?.auto_approve_transfers && !asDraft);

  // Lookup destination stock by SKU or master_product_id
  const destLookup = useMemo(() => {
    const bySku = new Map<string, StockItemOption>();
    const byMaster = new Map<string, StockItemOption>();
    for (const d of destItems) {
      if (d.sku) bySku.set(d.sku.toLowerCase(), d);
      if (d.master_product_id) byMaster.set(d.master_product_id, d);
    }
    return {
      findFor(src: StockItemOption): StockItemOption | null {
        if (src.sku && bySku.has(src.sku.toLowerCase())) return bySku.get(src.sku.toLowerCase())!;
        if (src.master_product_id && byMaster.has(src.master_product_id)) {
          return byMaster.get(src.master_product_id)!;
        }
        return null;
      },
    };
  }, [destItems]);

  const sourceItemById = useMemo(() => {
    const m = new Map<string, StockItemOption>();
    sourceItems.forEach((i) => m.set(i.id, i));
    return m;
  }, [sourceItems]);

  const searchMatches = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return [];
    return sourceItems
      .filter(
        (it) =>
          it.name.toLowerCase().includes(q) ||
          it.sku.toLowerCase().includes(q) ||
          (it.barcode || "").toLowerCase().includes(q),
      )
      .slice(0, 10);
  }, [sourceItems, itemSearch]);

  function addItemLine(item: StockItemOption, qty = 1) {
    setDraftLines((prev) => {
      const idx = prev.findIndex((l) => l.store_item_id === item.id);
      if (idx >= 0) {
        return prev.map((l, i) =>
          i === idx
            ? {
                ...l,
                requested_qty: String(
                  Math.min(
                    item.available > 0 ? item.available : Number(l.requested_qty || 0) + qty,
                    Number(l.requested_qty || 0) + qty,
                  ),
                ),
              }
            : l,
        );
      }
      const initialQty = item.available > 0 ? Math.min(qty, item.available) : qty;
      return [
        ...prev,
        {
          key: makeLineKey(),
          store_item_id: item.id,
          requested_qty: String(initialQty),
          batch_id: "",
        },
      ];
    });
    void ensureBatchesLoaded(item.id);
    setItemSearch("");
  }

  async function handleFillLowStock() {
    if (!fromId || !toId) {
      notify.error("Select both source and destination locations first.");
      return;
    }
    setFillingLowStock(true);
    try {
      const latestDest = destItems.length > 0 ? destItems : await fetchDestStock(toId);
      const lowDestItems = latestDest.filter(
        (d) => (d.reorder_point > 0 && d.on_hand <= d.reorder_point) || d.on_hand <= 0,
      );
      if (lowDestItems.length === 0) {
        notify.info(`All stocked items at ${toLoc?.name || "destination"} are above their reorder threshold.`);
        return;
      }

      const srcBySku = new Map<string, StockItemOption>();
      const srcByMaster = new Map<string, StockItemOption>();
      for (const s of sourceItems) {
        if (s.sku) srcBySku.set(s.sku.toLowerCase(), s);
        if (s.master_product_id) srcByMaster.set(s.master_product_id, s);
      }

      const existingIds = new Set(draftLines.map((l) => l.store_item_id));
      const newLines: TransferDraftLine[] = [];
      let skippedOutOfStock = 0;

      for (const d of lowDestItems) {
        const src =
          (d.sku ? srcBySku.get(d.sku.toLowerCase()) : undefined) ??
          (d.master_product_id ? srcByMaster.get(d.master_product_id) : undefined);
        if (!src) continue;
        if (existingIds.has(src.id)) continue;
        if (src.available <= 0) {
          skippedOutOfStock++;
          continue;
        }
        const reorderTarget =
          d.reorder_point > 0
            ? Math.max(1, Math.ceil(d.reorder_point * 2 - Math.max(0, d.on_hand)))
            : Math.max(1, Math.ceil(Math.abs(d.on_hand) + 5));
        const suggested = Math.max(
          src.available < 1 ? src.available : 1,
          Math.min(src.available, reorderTarget),
        );
        newLines.push({
          key: makeLineKey(),
          store_item_id: src.id,
          requested_qty: String(Number(suggested.toFixed(3))),
          batch_id: "",
        });
        existingIds.add(src.id);
        void ensureBatchesLoaded(src.id);
      }

      if (newLines.length === 0) {
        notify.info(
          skippedOutOfStock > 0
            ? `Found ${skippedOutOfStock} low-stock SKU(s) at destination, but source has 0 available units.`
            : "All matching low-stock destination items are already in your transfer list.",
        );
        return;
      }

      setDraftLines((prev) => [...prev.filter((l) => l.store_item_id !== ""), ...newLines]);
      notify.success(
        `Added ${newLines.length} low-stock restock line${newLines.length === 1 ? "" : "s"} for ${toLoc?.name || "destination"}.`,
      );
    } finally {
      setFillingLowStock(false);
    }
  }

  // Validation & live financial totals
  const summary = useMemo(() => {
    const totalsByItem = new Map<string, number>();
    for (const l of draftLines) {
      if (!l.store_item_id) continue;
      const qty = Number(l.requested_qty || 0);
      if (Number.isFinite(qty) && qty > 0) {
        totalsByItem.set(l.store_item_id, (totalsByItem.get(l.store_item_id) ?? 0) + qty);
      }
    }

    const rowErrors: Record<string, string> = {};
    let hasError = false;
    let totalUnits = 0;
    let totalValuePaise = 0;
    let validCount = 0;

    for (const l of draftLines) {
      if (!l.store_item_id) continue;
      const item = sourceItemById.get(l.store_item_id);
      const qty = Number(l.requested_qty);
      if (!Number.isFinite(qty) || qty <= 0) {
        rowErrors[l.key] = "Quantity must be greater than 0.";
        hasError = true;
        continue;
      }
      if (item) {
        const combined = totalsByItem.get(l.store_item_id) ?? qty;
        if (!asDraft && item.available <= 0) {
          rowErrors[l.key] = `0 available in ${fromLoc?.name || "source"}.`;
          hasError = true;
        } else if (!asDraft && combined > item.available + 0.0001) {
          rowErrors[l.key] =
            combined !== qty
              ? `Combined qty (${combined}) exceeds available (${item.available}).`
              : `Exceeds source available (${item.available}).`;
          hasError = true;
        } else if (l.batch_id) {
          const chosenBatch = (batchesByItem[l.store_item_id] ?? []).find((b) => b.id === l.batch_id);
          if (chosenBatch && qty > chosenBatch.qty_remaining + 0.0001) {
            rowErrors[l.key] = `Exceeds lot ${chosenBatch.batch_number} qty (${chosenBatch.qty_remaining}).`;
            hasError = true;
          }
        }
        totalValuePaise += Math.round(qty * item.cost_paise);
      }
      totalUnits += qty;
      validCount++;
    }

    return {
      rowErrors,
      hasError,
      validCount,
      totalUnits: Number(totalUnits.toFixed(3)),
      totalValuePaise,
    };
  }, [draftLines, sourceItemById, fromLoc, asDraft, batchesByItem]);

  const selectedVehicle = useMemo(
    () => fleetVehicles.find((v) => v.id === fleetVehicleId) ?? null,
    [fleetVehicles, fleetVehicleId],
  );
  const selectedDriver = useMemo(
    () => drivers.find((d) => d.id === selectedDriverId) ?? null,
    [drivers, selectedDriverId],
  );

  const canTrackLiveFleet = transportMode === "fleet" && Boolean(fleetVehicleId || selectedDriverId);
  const ewbRecommended = summary.totalValuePaise >= 5000000;

  // Handle selecting a vehicle -> auto-fill linked driver & registration plate
  function handleVehicleChange(nextVehId: string) {
    setFleetVehicleId(nextVehId);
    const veh = fleetVehicles.find((v) => v.id === nextVehId);
    if (veh) {
      setVehicleNumber(veh.registration_number || veh.code || "");
      if (veh.assigned_driver_id) {
        setSelectedDriverId(veh.assigned_driver_id);
        setDriverName(veh.assigned_driver_name || "");
        setDriverPhone(veh.assigned_driver_phone || "");
      }
    }
  }

  function handleDriverChange(nextDrvId: string) {
    setSelectedDriverId(nextDrvId);
    const drv = drivers.find((d) => d.id === nextDrvId);
    if (drv) {
      setDriverName(drv.name);
      setDriverPhone(drv.phone || "");
      if (!fleetVehicleId && drv.vehicle_number) {
        setVehicleNumber(drv.vehicle_number);
      }
    } else if (!selectedVehicle?.assigned_driver_id) {
      setDriverName("");
      setDriverPhone("");
    }
  }

  function handleSwapLocations() {
    if (!fromId || !toId) return;
    const canSwap = sourceLocations.some((l) => l.id === toId) && destLocations.some((l) => l.id === fromId);
    if (!canSwap) {
      notify.info("Destination cannot be used as a source for your assigned branch permissions.");
      return;
    }
    const prevFrom = fromId;
    setFromId(toId);
    setToId(prevFrom);
  }

  async function handleSubmit() {
    if (!fromId || !toId || fromId === toId) {
      notify.error("Select different source and destination locations.");
      return;
    }
    const validLines = draftLines.filter((l) => l.store_item_id && Number(l.requested_qty) > 0);
    if (validLines.length === 0) {
      notify.error("Add at least one item line with quantity greater than 0.");
      return;
    }
    if (summary.hasError) {
      notify.error("Resolve stock quantity errors before submitting.");
      return;
    }

    setSubmitting(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);

      const resolvedVehicleNumber =
        transportMode === "fleet"
          ? selectedVehicle?.registration_number || selectedVehicle?.code || vehicleNumber.trim() || null
          : vehicleNumber.trim() || null;
      const resolvedDriverName =
        transportMode === "fleet"
          ? selectedDriver?.name || selectedVehicle?.assigned_driver_name || driverName.trim() || null
          : driverName.trim() || null;
      const resolvedDriverPhone =
        transportMode === "fleet"
          ? selectedDriver?.phone || selectedVehicle?.assigned_driver_phone || driverPhone.trim() || null
          : driverPhone.trim() || null;

      const payload: Record<string, unknown> = {
        to_store_id: toId,
        transfer_type: effectiveTransferType,
        as_draft: asDraft,
        fleet_vehicle_id: transportMode === "fleet" ? fleetVehicleId || null : null,
        driver_id: transportMode === "fleet" ? selectedDriverId || null : null,
        create_fleet_trip: canTrackLiveFleet ? createFleetTrip : false,
        vehicle_number: resolvedVehicleNumber,
        driver_name: resolvedDriverName,
        driver_phone: resolvedDriverPhone,
        carrier_name: transportMode === "external" ? carrierName.trim() || null : null,
        route_name: routeName.trim() || null,
        notes: handlingNotes.trim() || null,
        return_reason: effectiveTransferType === "reverse_return" ? handlingNotes.trim() || null : null,
        eway_bill_no: ewbNo.trim() || null,
        transporter_id: transporterGstin.trim() || null,
        transporter_name:
          (transporterName.trim() || (transportMode === "external" ? carrierName.trim() : "")) || null,
        approx_distance_km: distanceKm.trim() ? Number(distanceKm) : null,
        lines: validLines.map((l) => ({
          store_item_id: l.store_item_id,
          requested_qty: Number(l.requested_qty),
          ...(l.batch_id ? { batch_id: l.batch_id } : {}),
        })),
      };

      const res = await fetch(`/api/v1/stores/${encodeURIComponent(fromId)}/transfer-requests`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": xsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message ?? body?.message ?? "Failed to create stock transfer.");
        return;
      }

      const created = body?.data ?? null;
      const createdId = created?.id ? String(created.id) : "";

      // Resilient fallback: persist E-Way Bill details via dedicated endpoint if entered & not stored directly
      const hasEwbInputs = Boolean(
        ewbNo.trim() || transporterGstin.trim() || transporterName.trim() || distanceKm.trim(),
      );
      if (createdId && hasEwbInputs && !created?.eway_bill_no) {
        await fetch(`/api/v1/transfers/${encodeURIComponent(createdId)}/eway-bill`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": xsrfToken(),
          },
          body: JSON.stringify({
            eway_bill_no: ewbNo.trim() || null,
            transporter_id: transporterGstin.trim() || null,
            transporter_name:
              (transporterName.trim() || (transportMode === "external" ? carrierName.trim() : "")) || null,
            transport_mode: "road",
            vehicle_number: resolvedVehicleNumber,
            approx_distance_km: distanceKm.trim() ? Number(distanceKm) : null,
          }),
        }).catch(() => null);
      }

      notify.success(
        asDraft
          ? "Stock transfer saved as Draft."
          : willAutoApprove
            ? "Stock transfer created & auto-approved!"
            : "Stock transfer submitted for approval.",
      );
      router.push(createdId ? `/warehouse/transfers/${createdId}` : "/inventory/transfers");
    } catch {
      notify.error("Network error while creating stock transfer.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-5 pb-16">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Link
          href="/inventory/transfers"
          className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-muted transition hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Stock Transfers
        </Link>
        <span>/</span>
        <span className="font-semibold text-ink">New Transfer Studio</span>
      </div>

      <PageHeader
        icon={<ArrowLeftRight className="h-5 w-5" />}
        title="New Stock Transfer"
        description="Build multi-SKU transfers with live source vs. destination stock visibility, FEFO lot selection, and tracked fleet dispatch."
        actions={
          <Link
            href="/inventory/transfers"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-surface-muted"
          >
            Cancel
          </Link>
        }
      />

      {loadingInit ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
          <div className="space-y-4">
            <div className="h-44 animate-pulse rounded-2xl border border-line bg-surface-muted/50" />
            <div className="h-64 animate-pulse rounded-2xl border border-line bg-surface-muted/50" />
          </div>
          <div className="h-80 animate-pulse rounded-2xl border border-line bg-surface-muted/50" />
        </div>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[1fr_360px]">
          {/* LEFT COLUMN: Structured Studio Cards */}
          <div className="space-y-5 min-w-0">
            {/* 1. ROUTE & LOCATIONS CARD */}
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                <div className="flex items-center gap-2">
                  <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-xs font-bold text-accent">
                    1
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-ink">Route &amp; Locations</h2>
                    <p className="text-[11.5px] text-muted">
                      Choose source and destination across stores, warehouses, and in-store backrooms.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/25 bg-accent-soft px-3 py-1 text-[11px] font-semibold text-accent">
                    <ArrowLeftRight className="h-3 w-3" />
                    {priority === "urgent" ? "Urgent Stock Transfer" : direction.label}
                  </span>
                  {activeWarehouse ? (
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                        asDraft
                          ? "border-line bg-surface-muted text-muted"
                          : willAutoApprove
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                      }`}
                    >
                      <ShieldCheck className="h-3 w-3" />
                      {asDraft
                        ? "Draft Mode"
                        : willAutoApprove
                          ? "Auto-Approve ON"
                          : "Approval Required"}
                    </span>
                  ) : null}
                </div>
              </div>

              <div className="grid items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
                <label className="block text-xs font-semibold text-ink">
                  From (Source Location) <span className="text-danger">*</span>
                  <select
                    value={fromId}
                    onChange={(e) => {
                      const next = e.target.value;
                      setFromId(next);
                      if (next && next === toId) {
                        const alt = destLocations.find((l) => l.id !== next);
                        setToId(alt?.id ?? "");
                      }
                    }}
                    className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  >
                    <option value="">Select source location...</option>
                    {groupedSources.warehouses.length > 0 ? (
                      <optgroup label="Dark Stores & Warehouses">
                        {groupedSources.warehouses.map((l) => (
                          <option key={l.id} value={l.id}>
                            {formatLocationLabel(l)}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {groupedSources.backrooms.length > 0 ? (
                      <optgroup label="In-Store Backrooms">
                        {groupedSources.backrooms.map((l) => (
                          <option key={l.id} value={l.id}>
                            {formatLocationLabel(l)}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {groupedSources.stores.length > 0 ? (
                      <optgroup label="Retail Stores (POS)">
                        {groupedSources.stores.map((l) => (
                          <option key={l.id} value={l.id}>
                            {formatLocationLabel(l)}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={handleSwapLocations}
                  title="Swap source and destination"
                  aria-label="Swap source and destination"
                  className="mx-auto inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-xl border border-line bg-bg text-muted transition hover:border-accent/40 hover:text-accent"
                >
                  <ArrowLeftRight className="h-4 w-4" />
                </button>

                <label className="block text-xs font-semibold text-ink">
                  To (Destination Location) <span className="text-danger">*</span>
                  <select
                    value={toId}
                    onChange={(e) => setToId(e.target.value)}
                    className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  >
                    <option value="">Select destination location...</option>
                    {groupedDests.stores.length > 0 ? (
                      <optgroup label="Retail Stores (POS)">
                        {groupedDests.stores.map((l) => (
                          <option key={l.id} value={l.id}>
                            {formatLocationLabel(l)}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {groupedDests.warehouses.length > 0 ? (
                      <optgroup label="Dark Stores & Warehouses">
                        {groupedDests.warehouses.map((l) => (
                          <option key={l.id} value={l.id}>
                            {formatLocationLabel(l)}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                    {groupedDests.backrooms.length > 0 ? (
                      <optgroup label="In-Store Backrooms">
                        {groupedDests.backrooms.map((l) => (
                          <option key={l.id} value={l.id}>
                            {formatLocationLabel(l)}
                          </option>
                        ))}
                      </optgroup>
                    ) : null}
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Priority</span>
                  <div className="inline-flex rounded-lg border border-line bg-surface p-0.5">
                    <button
                      type="button"
                      onClick={() => setPriority("standard")}
                      className={`cursor-pointer rounded-md px-3 py-1 text-xs font-semibold transition ${
                        priority === "standard"
                          ? "bg-accent text-accent-ink shadow-2xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      Standard
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriority("urgent")}
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-3 py-1 text-xs font-semibold transition ${
                        priority === "urgent"
                          ? "bg-rose-600 text-white shadow-2xs"
                          : "text-muted hover:text-ink"
                      }`}
                    >
                      <Zap className="h-3 w-3" />
                      Urgent
                    </button>
                  </div>
                </div>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-ink">
                  <input
                    type="checkbox"
                    checked={asDraft}
                    onChange={(e) => setAsDraft(e.target.checked)}
                    className="h-4 w-4 cursor-pointer accent-accent"
                  />
                  <span>Save as Draft (hold submission &amp; approval)</span>
                </label>
              </div>
            </section>

            {/* 2. SMART TRANSFER ITEMS CARD */}
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                <div className="flex items-center gap-2">
                  <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-xs font-bold text-accent">
                    2
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-ink">Smart Transfer Items</h2>
                    <p className="text-[11.5px] text-muted">
                      Compare source available vs. destination on-hand balances, or auto-fill low-stock SKUs.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!fromId || !toId || fillingLowStock || loadingSourceStock || loadingDestStock}
                    onClick={() => void handleFillLowStock()}
                    className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-accent/35 bg-accent-soft px-3.5 text-xs font-semibold text-accent transition hover:bg-accent/15 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {fillingLowStock ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5" />
                    )}
                    Fill Low-Stock Items at Destination
                  </button>
                  <button
                    type="button"
                    disabled={!fromId || sourceItems.length === 0}
                    onClick={() =>
                      setDraftLines((prev) => [
                        ...prev,
                        { key: makeLineKey(), store_item_id: "", requested_qty: "1", batch_id: "" },
                      ])
                    }
                    className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Line
                  </button>
                </div>
              </div>

              {/* Searchable Item Picker */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  disabled={!fromId || loadingSourceStock}
                  placeholder={
                    loadingSourceStock
                      ? `Loading stock in ${fromLoc?.name || "source"}...`
                      : `Search product name, SKU, or barcode in ${fromLoc?.name || "source"} to add...`
                  }
                  className="h-10.5 w-full rounded-xl border border-line bg-bg pl-10 pr-4 text-xs text-ink outline-none focus:border-accent focus:bg-surface disabled:opacity-60"
                />

                {searchMatches.length > 0 ? (
                  <div className="absolute z-30 mt-1.5 max-h-72 w-full overflow-y-auto rounded-xl border border-line bg-surface p-1 shadow-xl">
                    {searchMatches.map((it) => {
                      const dst = destLookup.findFor(it);
                      const dstLow =
                        dst && ((dst.reorder_point > 0 && dst.on_hand <= dst.reorder_point) || dst.on_hand <= 0);
                      return (
                        <button
                          key={it.id}
                          type="button"
                          onClick={() => addItemLine(it, 1)}
                          className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-xs transition hover:bg-accent-soft/50"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">{it.name}</p>
                            <p className="font-mono text-[11px] text-muted">
                              {it.sku}
                              {it.cost_paise > 0 ? ` · Cost ${formatInr(it.cost_paise)}` : ""}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                                it.available > 0
                                  ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                  : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                              }`}
                            >
                              Src Avail: {it.available} {it.unit_short}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                                dstLow
                                  ? "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                                  : "bg-surface-muted text-muted"
                              }`}
                            >
                              Dest: {dst ? `${dst.on_hand} ${dst.unit_short}` : "New"}
                              {dstLow ? " (Low)" : ""}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                ) : null}
              </div>

              {/* Transfer Lines List */}
              {draftLines.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-10 text-center">
                  <Package className="mx-auto h-8 w-8 text-muted/60" />
                  <p className="mt-2 text-xs font-semibold text-ink">No items added to this transfer yet</p>
                  <p className="mt-1 text-[11.5px] text-muted">
                    Search above to add SKUs or click{" "}
                    <strong className="text-ink">Fill Low-Stock Items at Destination</strong> for automated restock suggestions.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full min-w-[740px] text-left text-xs">
                    <thead className="border-b border-line bg-surface-muted/50 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                      <tr>
                        <th className="px-3.5 py-2.5">Product &amp; SKU</th>
                        <th className="px-3 py-2.5 text-center">Source vs. Dest Stock</th>
                        <th className="px-3 py-2.5">Batch / FEFO Lot</th>
                        <th className="px-3 py-2.5 text-right">Qty</th>
                        <th className="px-3 py-2.5 text-right">Unit Cost</th>
                        <th className="px-3 py-2.5 text-right">Line Value</th>
                        <th className="px-3 py-2.5 text-right" />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {draftLines.map((line) => {
                        const item = line.store_item_id ? sourceItemById.get(line.store_item_id) : undefined;
                        const dest = item ? destLookup.findFor(item) : null;
                        const itemBatches = line.store_item_id ? (batchesByItem[line.store_item_id] ?? []) : [];
                        const qtyNum = Number(line.requested_qty || 0);
                        const lineVal = item && Number.isFinite(qtyNum) && qtyNum > 0
                          ? Math.round(qtyNum * item.cost_paise)
                          : 0;
                        const rowErr = summary.rowErrors[line.key];

                        return (
                          <tr key={line.key} className="align-top transition hover:bg-surface-muted/25">
                            <td className="px-3.5 py-3">
                              {item ? (
                                <div>
                                  <p className="font-semibold text-ink">{item.name}</p>
                                  <p className="font-mono text-[11px] text-muted">{item.sku}</p>
                                </div>
                              ) : (
                                <select
                                  value={line.store_item_id}
                                  onChange={(e) => {
                                    const nextId = e.target.value;
                                    setDraftLines((prev) =>
                                      prev.map((l) =>
                                        l.key === line.key
                                          ? { ...l, store_item_id: nextId, batch_id: "" }
                                          : l,
                                      ),
                                    );
                                    if (nextId) void ensureBatchesLoaded(nextId);
                                  }}
                                  className="h-9 w-full min-w-[200px] cursor-pointer rounded-lg border border-line bg-bg px-2.5 text-xs text-ink outline-none focus:border-accent"
                                >
                                  <option value="">Select item from source...</option>
                                  {sourceItems.map((si) => (
                                    <option key={si.id} value={si.id}>
                                      {si.name} ({si.sku}) — Avail: {si.available}
                                    </option>
                                  ))}
                                </select>
                              )}
                              {rowErr ? (
                                <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-danger">
                                  <AlertCircle className="h-3 w-3 shrink-0" />
                                  <span>{rowErr}</span>
                                </p>
                              ) : null}
                            </td>

                            <td className="px-3 py-3 text-center">
                              {item ? (
                                <div className="inline-flex items-center gap-1.5 text-[11px] tabular-nums">
                                  <span
                                    className={`rounded-md px-2 py-0.5 font-semibold ${
                                      item.available > 0
                                        ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                                        : "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                                    }`}
                                    title="Source available stock"
                                  >
                                    Src {item.available}
                                  </span>
                                  <span className="text-muted">→</span>
                                  <span
                                    className={`rounded-md px-2 py-0.5 font-semibold ${
                                      dest &&
                                      ((dest.reorder_point > 0 && dest.on_hand <= dest.reorder_point) ||
                                        dest.on_hand <= 0)
                                        ? "bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
                                        : "bg-surface-muted text-muted"
                                    }`}
                                    title="Destination current on-hand"
                                  >
                                    Dest {dest ? dest.on_hand : "0"}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-muted">—</span>
                              )}
                            </td>

                            <td className="px-3 py-3">
                              {itemBatches.length > 0 ? (
                                <select
                                  value={line.batch_id}
                                  onChange={(e) =>
                                    setDraftLines((prev) =>
                                      prev.map((l) =>
                                        l.key === line.key ? { ...l, batch_id: e.target.value } : l,
                                      ),
                                    )
                                  }
                                  className="h-8.5 w-full max-w-[180px] cursor-pointer rounded-lg border border-line bg-bg px-2 text-[11.5px] text-ink outline-none focus:border-accent"
                                >
                                  <option value="">Auto FEFO (Recommended)</option>
                                  {itemBatches.map((b) => (
                                    <option key={b.id} value={b.id}>
                                      {b.batch_number} · Qty {b.qty_remaining}
                                      {b.expiry_date ? ` · Exp ${String(b.expiry_date).slice(0, 10)}` : ""}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-[11px] text-muted">
                                  {item?.enable_batch_tracking ? "Auto FEFO" : "Standard"}
                                </span>
                              )}
                            </td>

                            <td className="px-3 py-3 text-right">
                              <div className="inline-flex items-center gap-1">
                                <input
                                  type="number"
                                  min="0.001"
                                  max={!asDraft && item && item.available > 0 ? item.available : undefined}
                                  step="any"
                                  value={line.requested_qty}
                                  onChange={(e) =>
                                    setDraftLines((prev) =>
                                      prev.map((l) =>
                                        l.key === line.key ? { ...l, requested_qty: e.target.value } : l,
                                      ),
                                    )
                                  }
                                  aria-label={`Quantity for ${item?.name || "item"}`}
                                  className={`h-8.5 w-20 rounded-lg border bg-bg px-2 text-right font-mono text-xs font-semibold tabular-nums text-ink outline-none ${
                                    rowErr
                                      ? "border-danger text-danger focus:border-danger"
                                      : "border-line focus:border-accent"
                                  }`}
                                />
                                {item ? (
                                  <span className="text-[10.5px] text-muted">{item.unit_short}</span>
                                ) : null}
                              </div>
                            </td>

                            <td className="px-3 py-3 text-right font-mono tabular-nums text-muted">
                              {item ? formatInr(item.cost_paise) : "—"}
                            </td>

                            <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-ink">
                              {formatInr(lineVal)}
                            </td>

                            <td className="px-3 py-3 text-right">
                              <button
                                type="button"
                                aria-label="Remove item"
                                onClick={() =>
                                  setDraftLines((prev) => prev.filter((l) => l.key !== line.key))
                                }
                                className="cursor-pointer rounded-lg p-1.5 text-muted transition hover:bg-rose-50 hover:text-danger dark:hover:bg-rose-950/40"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* 3. ALWAYS-VISIBLE TRANSPORT, VEHICLE & LIVE FLEET TRACKING CARD */}
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
                <div className="flex items-center gap-2">
                  <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-xs font-bold text-accent">
                    3
                  </span>
                  <div>
                    <h2 className="text-sm font-semibold text-ink">
                      Transport, Vehicle &amp; Live Fleet Tracking
                    </h2>
                    <p className="text-[11.5px] text-muted">
                      Assign an in-house fleet vehicle or driver for live GPS tracking, or record an external carrier.
                    </p>
                  </div>
                </div>

                <div className="inline-flex rounded-xl border border-line bg-bg p-1">
                  <button
                    type="button"
                    onClick={() => setTransportMode("fleet")}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      transportMode === "fleet"
                        ? "bg-accent text-accent-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <Truck className="h-3.5 w-3.5" />
                    In-House Fleet
                  </button>
                  <button
                    type="button"
                    onClick={() => setTransportMode("external")}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                      transportMode === "external"
                        ? "bg-accent text-accent-ink shadow-2xs"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <Navigation className="h-3.5 w-3.5" />
                    External Carrier / Manual
                  </button>
                </div>
              </div>

              {transportMode === "fleet" ? (
                <div className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-semibold text-ink">
                        Registered Fleet Vehicle
                        <select
                          value={fleetVehicleId}
                          onChange={(e) => handleVehicleChange(e.target.value)}
                          className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                        >
                          <option value="">
                            {fleetVehicles.length > 0
                              ? "Select vehicle (or assign at dispatch)..."
                              : "No vehicles registered yet"}
                          </option>
                          {fleetVehicles.map((v) => (
                            <option key={v.id} value={v.id}>
                              {formatVehicleOptionLabel(v)}
                              {v.assigned_driver_name ? ` — ${v.assigned_driver_name}` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      {fleetVehicles.length === 0 ? (
                        <div className="mt-2 flex items-center justify-between gap-2 rounded-xl border border-dashed border-line bg-bg/70 px-3 py-2 text-[11px] text-muted">
                          <span>No fleet vehicles registered yet.</span>
                          <Link
                            href="/fleet"
                            className="inline-flex shrink-0 items-center gap-1 font-semibold text-accent hover:underline"
                          >
                            Add in Fleet
                            <ExternalLink className="h-3 w-3" />
                          </Link>
                        </div>
                      ) : null}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-ink">
                        Assigned Driver
                        <select
                          value={selectedDriverId}
                          onChange={(e) => handleDriverChange(e.target.value)}
                          className="mt-1.5 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                        >
                          <option value="">
                            {drivers.length > 0 ? "Select driver (optional)..." : "No drivers found"}
                          </option>
                          {drivers.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.name}
                              {d.phone ? ` · ${d.phone}` : ""}
                              {d.vehicle_number ? ` (${d.vehicle_number})` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      {selectedVehicle?.assigned_driver_name && !selectedDriverId ? (
                        <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                          <User className="h-3 w-3" />
                          Default vehicle driver: {selectedVehicle.assigned_driver_name}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold text-ink">
                      Route / Trip Label (Optional)
                      <input
                        type="text"
                        value={routeName}
                        onChange={(e) => setRouteName(e.target.value)}
                        placeholder="e.g. Morning Store Restock Run #2"
                        className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-ink">
                      Vehicle Reg # Override (Optional)
                      <input
                        type="text"
                        value={vehicleNumber}
                        onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                        placeholder="Auto-filled from selected vehicle"
                        className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                  </div>

                  {/* Live GPS & Driver App Fleet Trip Checkbox */}
                  {canTrackLiveFleet ? (
                    <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 transition hover:border-emerald-300 dark:border-emerald-800/60 dark:bg-emerald-950/35">
                      <input
                        type="checkbox"
                        checked={createFleetTrip}
                        onChange={(e) => setCreateFleetTrip(e.target.checked)}
                        className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-emerald-600"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                          <Radio className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                          <span>Create Tracked Fleet Trip (Live GPS &amp; Driver App)</span>
                        </div>
                        <p className="mt-0.5 text-[11.5px] text-emerald-800/85 dark:text-emerald-300/85">
                          Automatically creates a tracked multi-stop trip in{" "}
                          <strong>Fleet Live Map (/fleet)</strong> and pushes pickup &amp; dropoff stop
                          instructions to <strong>driver_app</strong> with live GPS breadcrumbs.
                        </p>
                      </div>
                    </label>
                  ) : (
                    <div className="flex items-center gap-2 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-[11.5px] text-muted">
                      <Radio className="h-3.5 w-3.5 shrink-0 text-accent" />
                      <span>
                        Select a registered fleet vehicle or driver above to enable automatic{" "}
                        <strong className="text-ink">Live GPS &amp; Driver App</strong> trip tracking.
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <label className="block text-xs font-semibold text-ink">
                    Vehicle #
                    <input
                      type="text"
                      value={vehicleNumber}
                      onChange={(e) => setVehicleNumber(e.target.value.toUpperCase())}
                      placeholder="e.g. KA-01-AB-1234"
                      className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-ink">
                    Driver Name
                    <input
                      type="text"
                      value={driverName}
                      onChange={(e) => setDriverName(e.target.value)}
                      placeholder="Driver / courier contact"
                      className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-ink">
                    Driver Phone
                    <input
                      type="tel"
                      value={driverPhone}
                      onChange={(e) => setDriverPhone(e.target.value)}
                      placeholder="+91 98..."
                      className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-ink">
                    Carrier / Transporter Name
                    <input
                      type="text"
                      value={carrierName}
                      onChange={(e) => setCarrierName(e.target.value)}
                      placeholder="e.g. Porter, VRL Logistics"
                      className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-ink sm:col-span-2">
                    Route Name / Trip Ref
                    <input
                      type="text"
                      value={routeName}
                      onChange={(e) => setRouteName(e.target.value)}
                      placeholder="e.g. Central Hub → South Retail Corridor"
                      className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>
                </div>
              )}
            </section>

            {/* 4. E-WAY BILL & HANDLING ACCORDION (COLLAPSIBLE) */}
            <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
              <button
                type="button"
                onClick={() => setEwbAccordionOpen((v) => !v)}
                aria-expanded={ewbAccordionOpen}
                className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-surface-muted/35"
              >
                <div className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-surface-muted text-xs font-bold text-muted">
                    4
                  </span>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-ink">
                        E-Way Bill &amp; Handling Instructions
                      </span>
                      <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[10px] font-semibold uppercase text-muted">
                        Optional
                      </span>
                      {ewbRecommended ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3" />
                          EWB Recommended (≥ ₹50,000)
                        </span>
                      ) : null}
                    </div>
                    <p className="text-[11.5px] text-muted">
                      Gate pass notes, 12-digit NIC E-Way Bill #, transporter GSTIN, and distance.
                    </p>
                  </div>
                </div>
                {ewbAccordionOpen ? (
                  <ChevronUp className="h-4 w-4 text-muted" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-muted" />
                )}
              </button>

              {ewbAccordionOpen ? (
                <div className="space-y-4 border-t border-line p-5">
                  <label className="block text-xs font-semibold text-ink">
                    {effectiveTransferType === "reverse_return"
                      ? "Return Reason / Handling Notes"
                      : "Gate Pass / Handling Notes"}
                    <textarea
                      rows={2}
                      value={handlingNotes}
                      onChange={(e) => setHandlingNotes(e.target.value)}
                      placeholder="Fragile cartons, cold-chain seal #, gate pass ref, or unloading instructions..."
                      className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs text-ink outline-none focus:border-accent"
                    />
                  </label>

                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="block text-xs font-semibold text-ink">
                      E-Way Bill #
                      <input
                        type="text"
                        value={ewbNo}
                        onChange={(e) => setEwbNo(e.target.value.replace(/\s+/g, "").slice(0, 40))}
                        placeholder="12-digit EWB No."
                        className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-ink">
                      Transporter GSTIN
                      <input
                        type="text"
                        value={transporterGstin}
                        onChange={(e) => setTransporterGstin(e.target.value.toUpperCase())}
                        placeholder="15-char GSTIN"
                        className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-ink">
                      Transporter Name
                      <input
                        type="text"
                        value={transporterName}
                        onChange={(e) => setTransporterName(e.target.value)}
                        placeholder="Self Fleet / Carrier"
                        className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                      />
                    </label>
                    <label className="block text-xs font-semibold text-ink">
                      Distance (km)
                      <input
                        type="number"
                        min="1"
                        max="5000"
                        value={distanceKm}
                        onChange={(e) => setDistanceKm(e.target.value)}
                        placeholder="e.g. 24"
                        className="mt-1.5 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-xs tabular-nums text-ink outline-none focus:border-accent"
                      />
                    </label>
                  </div>
                </div>
              ) : null}
            </section>
          </div>

          {/* RIGHT COLUMN: Sticky Transfer Summary & Submit Panel */}
          <aside className="lg:sticky lg:top-6 space-y-4">
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-xs space-y-4">
              <div className="flex items-center justify-between border-b border-line pb-3">
                <h2 className="text-sm font-bold text-ink">Transfer Summary</h2>
                <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2.5 py-0.5 text-[10.5px] font-semibold text-muted">
                  <FileText className="h-3 w-3" />
                  {asDraft ? "Draft" : willAutoApprove ? "Auto-Approve" : "Request"}
                </span>
              </div>

              {/* Route Preview */}
              <div className="rounded-xl border border-line bg-bg/70 p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300">
                    {fromLoc?.warehouse_type === "in_store_hub" ? (
                      <Archive className="h-3.5 w-3.5" />
                    ) : fromLoc?.location_role === "warehouse" ? (
                      <Warehouse className="h-3.5 w-3.5" />
                    ) : (
                      <Store className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">From</p>
                    <p className="truncate font-semibold text-ink">{fromLoc?.name || "Select source"}</p>
                  </div>
                </div>

                <div className="ml-3 border-l-2 border-dashed border-accent/40 pl-5 text-[11px] font-semibold text-accent">
                  ↓ {priority === "urgent" ? "Urgent Stock Transfer" : direction.label}
                </div>

                <div className="flex items-start gap-2.5">
                  <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    {toLoc?.warehouse_type === "in_store_hub" ? (
                      <Archive className="h-3.5 w-3.5" />
                    ) : toLoc?.location_role === "warehouse" ? (
                      <Warehouse className="h-3.5 w-3.5" />
                    ) : (
                      <Store className="h-3.5 w-3.5" />
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">To</p>
                    <p className="truncate font-semibold text-ink">{toLoc?.name || "Select destination"}</p>
                  </div>
                </div>
              </div>

              {/* Totals Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                <div className="rounded-xl border border-line bg-bg/50 p-3">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">Total SKUs</p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-ink">{summary.validCount}</p>
                </div>
                <div className="rounded-xl border border-line bg-bg/50 p-3">
                  <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">Total Units</p>
                  <p className="mt-1 text-lg font-bold tabular-nums text-ink">{summary.totalUnits}</p>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl border border-accent/25 bg-accent-soft/50 px-3.5 py-3">
                <span className="text-xs font-semibold text-ink">Estimated Value</span>
                <span className="font-mono text-base font-bold tabular-nums text-accent">
                  {formatInr(summary.totalValuePaise)}
                </span>
              </div>

              {/* Transport Summary */}
              <div className="space-y-2 rounded-xl border border-line bg-bg/50 p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Transport</span>
                  <span className="font-semibold text-ink">
                    {transportMode === "fleet" ? "In-House Fleet" : "External Carrier"}
                  </span>
                </div>
                <div className="text-[11.5px] text-muted space-y-0.5">
                  <p className="truncate">
                    Vehicle:{" "}
                    <strong className="font-mono text-ink">
                      {transportMode === "fleet"
                        ? selectedVehicle?.registration_number ||
                          selectedVehicle?.code ||
                          vehicleNumber ||
                          "Assign at dispatch"
                        : vehicleNumber || "Not specified"}
                    </strong>
                  </p>
                  <p className="truncate">
                    Driver:{" "}
                    <strong className="text-ink">
                      {transportMode === "fleet"
                        ? selectedDriver?.name || selectedVehicle?.assigned_driver_name || "Unassigned"
                        : driverName || "Unassigned"}
                    </strong>
                  </p>
                  {transportMode === "external" && carrierName ? (
                    <p className="truncate">
                      Carrier: <strong className="text-ink">{carrierName}</strong>
                    </p>
                  ) : null}
                </div>
                {canTrackLiveFleet && createFleetTrip ? (
                  <div className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <Radio className="h-3 w-3" />
                    Live GPS Fleet Trip Enabled
                  </div>
                ) : null}
              </div>

              {ewbRecommended && !ewbNo.trim() ? (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-[11.5px] text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span>
                    Consignment value exceeds ₹50,000. You can enter E-Way Bill details now or download NIC JSON
                    from the Challan page after creation.
                  </span>
                </div>
              ) : null}

              {summary.hasError ? (
                <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-[11.5px] font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Fix highlighted line quantity errors before submitting.</span>
                </div>
              ) : null}

              <div className="space-y-2 pt-1">
                <Button
                  type="button"
                  onClick={() => void handleSubmit()}
                  disabled={
                    submitting ||
                    !fromId ||
                    !toId ||
                    fromId === toId ||
                    summary.validCount === 0 ||
                    summary.hasError
                  }
                  className="w-full justify-center"
                >
                  {submitting ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  {submitting
                    ? "Creating Transfer..."
                    : asDraft
                      ? "Save Draft"
                      : willAutoApprove
                        ? "Create & Auto-Approve"
                        : "Submit Transfer Request"}
                </Button>
                <Link
                  href="/inventory/transfers"
                  className="flex h-9 w-full items-center justify-center rounded-xl border border-line bg-bg text-xs font-semibold text-muted transition hover:text-ink"
                >
                  Back to Transfers List
                </Link>
              </div>
            </div>
          </aside>
        </div>
      )}
    </div>
  );
}

export default function NewStockTransferStudioPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[320px] items-center justify-center text-xs text-muted">
          Loading Stock Transfer Studio...
        </div>
      }
    >
      <NewStockTransferStudioInner />
    </Suspense>
  );
}
