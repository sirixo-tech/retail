"use client";

import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import { formatInr } from "@selfx/types";
import { Button, notify } from "@selfx/ui";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileText,
  Loader2,
  MapPin,
  Navigation,
  Package,
  Phone,
  Plus,
  Radio,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  User,
  Warehouse,
  X,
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

type LocationVisualKind = "warehouse" | "backroom" | "store" | "empty";

interface LocationVisualTheme {
  kind: LocationVisualKind;
  badgeLabel: string;
  cardBorder: string;
  topAccent: string;
  iconBg: string;
  badgeClass: string;
  beaconBg: string;
  beaconRing: string;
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
    ? raw?.warehouse_type ||
      (rawRole === "in_store_hub"
        ? "in_store_hub"
        : rawRole === "dark_store"
          ? "dark_store"
          : linked.length > 0
            ? "in_store_hub"
            : "warehouse")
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

function formatQty(val: number): string {
  if (!Number.isFinite(val)) return "0";
  return String(Number(val.toFixed(3)));
}

function getLocationTheme(loc?: LocationRow): LocationVisualTheme {
  if (!loc) {
    return {
      kind: "empty",
      badgeLabel: "Not Selected",
      cardBorder: "border-line",
      topAccent: "bg-line",
      iconBg: "bg-surface-muted text-muted",
      badgeClass: "border-line bg-surface-muted text-muted",
      beaconBg: "bg-muted",
      beaconRing: "bg-muted/30",
    };
  }
  if (loc.warehouse_type === "in_store_hub") {
    return {
      kind: "backroom",
      badgeLabel: "Backroom Hub",
      cardBorder: "border-amber-300/75 dark:border-amber-800/70",
      topAccent: "bg-amber-500",
      iconBg: "bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300",
      badgeClass:
        "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-300",
      beaconBg: "bg-amber-500",
      beaconRing: "bg-amber-400/50",
    };
  }
  if (loc.location_role === "warehouse") {
    return {
      kind: "warehouse",
      badgeLabel: loc.warehouse_type === "dark_store" ? "Dark Store" : "Warehouse",
      cardBorder: "border-violet-300/75 dark:border-violet-800/70",
      topAccent: "bg-violet-500",
      iconBg: "bg-violet-100 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300",
      badgeClass:
        "border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-800/60 dark:bg-violet-950/50 dark:text-violet-300",
      beaconBg: "bg-violet-500",
      beaconRing: "bg-violet-400/50",
    };
  }
  return {
    kind: "store",
    badgeLabel: "Retail Store",
    cardBorder: "border-emerald-300/75 dark:border-emerald-800/70",
    topAccent: "bg-emerald-500",
    iconBg: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300",
    badgeClass:
      "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300",
    beaconBg: "bg-emerald-500",
    beaconRing: "bg-emerald-400/50",
  };
}

function LocationKindIcon({ loc, className = "h-4 w-4" }: { loc?: LocationRow; className?: string }) {
  if (!loc) return <MapPin className={className} />;
  if (loc.warehouse_type === "in_store_hub") return <Archive className={className} />;
  if (loc.location_role === "warehouse") return <Warehouse className={className} />;
  return <Store className={className} />;
}

const STUDIO_SPRING = { type: "spring", stiffness: 420, damping: 30 } as const;
const STUDIO_EASE = [0.22, 1, 0.36, 1] as const;

function NewStockTransferStudioInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const prefersReducedMotion = Boolean(useReducedMotion());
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
  const [swapCount, setSwapCount] = useState(0);

  // Card 2: Smart Transfer Items
  const [sourceItems, setSourceItems] = useState<StockItemOption[]>([]);
  const [destItems, setDestItems] = useState<StockItemOption[]>([]);
  const [loadingSourceStock, setLoadingSourceStock] = useState(false);
  const [loadingDestStock, setLoadingDestStock] = useState(false);
  const [fillingLowStock, setFillingLowStock] = useState(false);
  const [lowStockToast, setLowStockToast] = useState<{ count: number; id: number } | null>(null);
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

  // Auto-dismiss inline low-stock toast badge
  useEffect(() => {
    if (!lowStockToast) return;
    const timer = window.setTimeout(() => setLowStockToast(null), 4600);
    return () => window.clearTimeout(timer);
  }, [lowStockToast]);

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
  const fromTheme = useMemo(() => getLocationTheme(fromLoc), [fromLoc]);
  const toTheme = useMemo(() => getLocationTheme(toLoc), [toLoc]);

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

  const destLowStockCount = useMemo(
    () => destItems.filter((d) => (d.reorder_point > 0 && d.on_hand <= d.reorder_point) || d.on_hand <= 0).length,
    [destItems],
  );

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
      setLowStockToast({ count: newLines.length, id: Date.now() });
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

  // Live readiness state for 3-step studio rail
  const routeComplete = Boolean(fromId && toId && fromId !== toId);
  const manifestComplete = summary.validCount > 0 && !summary.hasError;
  const fleetConfigured =
    transportMode === "fleet"
      ? Boolean(fleetVehicleId || selectedDriverId || vehicleNumber.trim())
      : Boolean(vehicleNumber.trim() || driverName.trim() || carrierName.trim());
  const readyToSubmit = routeComplete && manifestComplete;

  const resolvedVehicleDisplay =
    transportMode === "fleet"
      ? selectedVehicle?.registration_number || selectedVehicle?.code || vehicleNumber || "Assign at dispatch"
      : vehicleNumber || "Not specified";
  const resolvedDriverDisplay =
    transportMode === "fleet"
      ? selectedDriver?.name || selectedVehicle?.assigned_driver_name || "Unassigned"
      : driverName || "Unassigned";
  const resolvedDriverPhoneDisplay =
    transportMode === "fleet"
      ? selectedDriver?.phone || selectedVehicle?.assigned_driver_phone || driverPhone || ""
      : driverPhone || "";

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
    setSwapCount((c) => c + 1);
    const prevFrom = fromId;
    setFromId(toId);
    setToId(prevFrom);
  }

  function scrollToSection(id: string) {
    if (typeof document === "undefined") return;
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", block: "start" });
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

  // Header live status pill descriptor
  const headerStatus = useMemo(() => {
    if (priority === "urgent") {
      return {
        key: "urgent",
        label: "Urgent Dispatch",
        dot: "bg-rose-500",
        pill: "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300",
      };
    }
    if (asDraft) {
      return {
        key: "draft",
        label: "Draft Hold",
        dot: "bg-muted",
        pill: "border-line bg-surface-muted text-muted",
      };
    }
    if (willAutoApprove) {
      return {
        key: "auto",
        label: "Auto-Approve Live",
        dot: "bg-emerald-500",
        pill: "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/50 dark:text-emerald-300",
      };
    }
    if (routeComplete) {
      return {
        key: "route",
        label: "Corridor Active",
        dot: "bg-accent",
        pill: "border-accent/25 bg-accent-soft text-accent",
      };
    }
    return {
      key: "idle",
      label: "Studio Ready",
      dot: "bg-muted",
      pill: "border-line bg-surface-muted text-muted",
    };
  }, [priority, asDraft, willAutoApprove, routeComplete]);

  // 3-step studio rail descriptors
  const progressSteps = useMemo(
    () => [
      {
        num: "01",
        id: "studio-route",
        label: "Route & Locations",
        sub: routeComplete ? `${fromLoc?.code || fromLoc?.name || "Origin"} → ${toLoc?.code || toLoc?.name || "Dest"}` : "Select origin & target",
        complete: routeComplete,
        error: false,
        active: !routeComplete,
      },
      {
        num: "02",
        id: "studio-manifest",
        label: "Transfer Manifest",
        sub: summary.hasError
          ? "Resolve stock alerts"
          : summary.validCount > 0
            ? `${summary.validCount} SKU${summary.validCount === 1 ? "" : "s"} · ${summary.totalUnits} units`
            : "Add SKUs or auto-fill",
        complete: manifestComplete,
        error: summary.hasError,
        active: routeComplete && !manifestComplete,
      },
      {
        num: "03",
        id: "studio-fleet",
        label: "Fleet & Dispatch",
        sub:
          canTrackLiveFleet && createFleetTrip
            ? "Live GPS trip armed"
            : fleetConfigured
              ? resolvedVehicleDisplay
              : readyToSubmit
                ? "Ready to dispatch"
                : "Vehicle & carrier",
        complete: fleetConfigured || (readyToSubmit && asDraft),
        error: false,
        active: readyToSubmit && !fleetConfigured,
      },
    ],
    [
      routeComplete,
      fromLoc,
      toLoc,
      summary.hasError,
      summary.validCount,
      summary.totalUnits,
      manifestComplete,
      canTrackLiveFleet,
      createFleetTrip,
      fleetConfigured,
      resolvedVehicleDisplay,
      readyToSubmit,
      asDraft,
    ],
  );

  return (
    <MotionConfig reducedMotion="user">
      <div className="space-y-5 pb-16">
        {/* Top Breadcrumb */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <div className="flex items-center gap-2">
            <Link
              href="/inventory/transfers"
              className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-muted transition hover:text-ink"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Stock Transfers
            </Link>
            <span className="text-line">/</span>
            <span className="font-semibold text-ink">New Transfer Studio</span>
          </div>
          {routeComplete ? (
            <span className="hidden items-center gap-1.5 text-[11px] font-medium text-muted sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Live stock balances synced
            </span>
          ) : null}
        </div>

        {/* Studio Header Bar */}
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3.5">
            <div className="relative grid size-11 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
              <ArrowLeftRight className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[22px] font-semibold tracking-tight text-ink sm:text-[24px]">
                  New Stock Transfer
                </h1>
                <AnimatePresence mode="wait">
                  <motion.span
                    key={headerStatus.key}
                    initial={{ opacity: 0, scale: 0.9, y: 2 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.9, y: -2 }}
                    transition={{ duration: 0.18, ease: STUDIO_EASE }}
                    className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${headerStatus.pill}`}
                  >
                    <span className="relative flex h-2 w-2">
                      {!prefersReducedMotion && (headerStatus.key === "auto" || headerStatus.key === "urgent") ? (
                        <span
                          className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${headerStatus.dot}`}
                        />
                      ) : null}
                      <span className={`relative inline-flex h-2 w-2 rounded-full ${headerStatus.dot}`} />
                    </span>
                    {headerStatus.label}
                  </motion.span>
                </AnimatePresence>
              </div>
              <p className="mt-0.5 text-sm text-muted">
                Build multi-SKU transfers with live source vs. destination stock visibility, FEFO lot selection, and
                tracked fleet dispatch.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey="transfers-new" />
            <Link
              href="/inventory/transfers"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
            >
              Cancel
            </Link>
          </div>
        </div>

        {/* Interactive 3-Step Live Progress Rail */}
        <nav
          aria-label="Stock transfer progress"
          className="rounded-2xl border border-line bg-surface px-3.5 py-3 shadow-2xs"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:gap-2">
            {progressSteps.map((step, idx) => {
              const beamFilled = idx === 0 ? routeComplete : routeComplete && manifestComplete;
              return (
                <div key={step.id} className="contents">
                  <button
                    type="button"
                    onClick={() => scrollToSection(step.id)}
                    className={`group flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition ${
                      step.error
                        ? "border-rose-300/80 bg-rose-50/50 dark:border-rose-800/70 dark:bg-rose-950/30"
                        : step.complete
                          ? "border-emerald-200/80 bg-emerald-50/45 hover:border-emerald-300 dark:border-emerald-800/60 dark:bg-emerald-950/25"
                          : step.active
                            ? "border-accent/35 bg-accent-soft/45 hover:border-accent/55"
                            : "border-transparent bg-bg/60 hover:border-line hover:bg-surface-muted/60"
                    }`}
                  >
                    <motion.span
                      key={`${step.id}-${step.complete ? "done" : step.error ? "err" : "num"}`}
                      initial={{ scale: 0.72, opacity: 0.6 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={STUDIO_SPRING}
                      className={`grid size-7 shrink-0 place-items-center rounded-lg text-[11px] font-bold tabular-nums transition-colors ${
                        step.error
                          ? "bg-rose-600 text-white"
                          : step.complete
                            ? "bg-emerald-600 text-white shadow-2xs"
                            : step.active
                              ? "bg-accent text-accent-ink"
                              : "bg-surface-muted text-muted"
                      }`}
                    >
                      {step.error ? (
                        <AlertCircle className="h-3.5 w-3.5" />
                      ) : step.complete ? (
                        <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                      ) : (
                        step.num
                      )}
                    </motion.span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-semibold text-muted">{step.num}</span>
                        <span className="truncate text-xs font-semibold text-ink">{step.label}</span>
                      </div>
                      <p
                        className={`truncate text-[11px] ${
                          step.error
                            ? "font-semibold text-rose-700 dark:text-rose-300"
                            : step.complete
                              ? "font-medium text-emerald-700 dark:text-emerald-300"
                              : "text-muted"
                        }`}
                      >
                        {step.sub}
                      </p>
                    </div>
                  </button>

                  {idx < progressSteps.length - 1 ? (
                    <div
                      aria-hidden="true"
                      className="relative hidden h-0.5 w-8 shrink-0 overflow-hidden rounded-full bg-line sm:block lg:w-12"
                    >
                      <motion.div
                        initial={false}
                        animate={{ scaleX: beamFilled ? 1 : 0 }}
                        transition={{ duration: 0.42, ease: STUDIO_EASE }}
                        style={{ transformOrigin: "left center" }}
                        className={`absolute inset-0 rounded-full ${
                          idx === 0
                            ? "bg-emerald-500"
                            : summary.hasError
                              ? "bg-rose-500"
                              : "bg-emerald-500"
                        }`}
                      />
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </nav>

        {loadingInit ? (
          <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
            <div className="space-y-4">
              <div className="h-60 animate-pulse rounded-2xl border border-line bg-surface-muted/50" />
              <div className="h-64 animate-pulse rounded-2xl border border-line bg-surface-muted/50" />
              <div className="h-52 animate-pulse rounded-2xl border border-line bg-surface-muted/50" />
            </div>
            <div className="h-96 animate-pulse rounded-2xl border border-line bg-surface-muted/50" />
          </div>
        ) : (
          <div className="grid items-start gap-6 lg:grid-cols-[1fr_360px]">
            {/* LEFT COLUMN: Structured Studio Cards */}
            <div className="min-w-0 space-y-5">
              {/* 1. ROUTE & LOCATIONS CARD — ANIMATED LIVE LOGISTICS CORRIDOR HERO */}
              <section
                id="studio-route"
                className="scroll-mt-6 space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-7 place-items-center rounded-lg bg-accent-soft font-mono text-xs font-bold text-accent">
                      01
                    </span>
                    <div>
                      <h2 className="text-sm font-semibold text-ink">Route &amp; Locations</h2>
                      <p className="text-[11.5px] text-muted">
                        Connect origin and target across retail stores, dark stores, warehouses, and backrooms.
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <AnimatePresence mode="wait">
                      <motion.span
                        key={`${direction.label}-${priority}`}
                        initial={{ opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.9 }}
                        transition={STUDIO_SPRING}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-semibold ${
                          priority === "urgent"
                            ? "border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                            : "border-accent/25 bg-accent-soft text-accent"
                        }`}
                      >
                        {priority === "urgent" ? (
                          <Zap className="h-3 w-3" />
                        ) : (
                          <ArrowLeftRight className="h-3 w-3" />
                        )}
                        {priority === "urgent" ? "Urgent Stock Transfer" : direction.label}
                      </motion.span>
                    </AnimatePresence>

                    {activeWarehouse ? (
                      <motion.span
                        layout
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
                      </motion.span>
                    ) : null}
                  </div>
                </div>

                {/* 2-Column Location Cards + Live Animated Logistics Route Corridor */}
                <div className="grid items-stretch gap-3 lg:grid-cols-[minmax(0,1fr)_212px_minmax(0,1fr)]">
                  {/* SOURCE LOCATION CARD */}
                  <div
                    className={`relative overflow-hidden rounded-2xl border bg-bg/55 p-4 transition-colors duration-200 ${fromTheme.cardBorder}`}
                  >
                    <div className={`absolute inset-x-0 top-0 h-1 ${fromTheme.topAccent}`} />
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <motion.span
                          key={`from-icon-${fromId || "none"}`}
                          initial={{ scale: 0.78, opacity: 0.5 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={STUDIO_SPRING}
                          className={`grid size-8 shrink-0 place-items-center rounded-xl ${fromTheme.iconBg}`}
                        >
                          <LocationKindIcon loc={fromLoc} className="h-4 w-4" />
                        </motion.span>
                        <div className="min-w-0">
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                            Origin · From <span className="text-danger">*</span>
                          </span>
                          <span
                            className={`mt-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${fromTheme.badgeClass}`}
                          >
                            {fromTheme.badgeLabel}
                          </span>
                        </div>
                      </div>
                      {fromLoc?.code ? (
                        <span className="shrink-0 rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-muted">
                          {fromLoc.code}
                        </span>
                      ) : null}
                    </div>

                    <label className="block">
                      <span className="sr-only">From (Source Location)</span>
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
                        className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none transition focus:border-accent"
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

                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="truncate">
                        {fromLoc?.city ||
                          fromLoc?.linked_stores?.[0]?.name ||
                          (fromLoc ? "Active dispatch origin" : "Pick dispatch source")}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-medium tabular-nums text-ink">
                        {loadingSourceStock ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin text-accent" />
                            Syncing
                          </>
                        ) : fromId ? (
                          `${sourceItems.length} SKUs`
                        ) : (
                          "—"
                        )}
                      </span>
                    </div>
                  </div>

                  {/* LIVE ANIMATED LOGISTICS ROUTE CORRIDOR */}
                  <div
                    className={`relative flex flex-col items-center justify-center gap-2.5 overflow-hidden rounded-2xl border px-3 py-3.5 transition-colors duration-300 ${
                      priority === "urgent"
                        ? "border-rose-300/75 bg-rose-50/45 dark:border-rose-800/60 dark:bg-rose-950/25"
                        : routeComplete && willAutoApprove
                          ? "border-emerald-200/80 bg-emerald-50/30 dark:border-emerald-800/50 dark:bg-emerald-950/20"
                          : routeComplete
                            ? "border-accent/25 bg-accent-soft/25"
                            : "border-dashed border-line bg-bg/40"
                    }`}
                  >
                    {/* Subtle Urgent Ambient Pulse Glow */}
                    <AnimatePresence>
                      {priority === "urgent" ? (
                        <motion.div
                          key="urgent-corridor-glow"
                          aria-hidden="true"
                          initial={{ opacity: 0 }}
                          animate={
                            prefersReducedMotion
                              ? { opacity: 0.35 }
                              : { opacity: [0.22, 0.55, 0.22] }
                          }
                          exit={{ opacity: 0 }}
                          transition={{
                            repeat: prefersReducedMotion ? 0 : Infinity,
                            duration: 2.2,
                            ease: "easeInOut",
                          }}
                          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-rose-500/15 via-amber-500/15 to-rose-500/15"
                        />
                      ) : null}
                    </AnimatePresence>

                    {/* Animated Corridor Track */}
                    <div className="relative flex h-9 w-full items-center px-1">
                      {/* Origin Beacon */}
                      <div className="relative z-10 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                        {routeComplete && !prefersReducedMotion ? (
                          <motion.span
                            animate={{ scale: [1, 2.1], opacity: [0.55, 0] }}
                            transition={{
                              repeat: Infinity,
                              duration: priority === "urgent" ? 1.35 : 2.2,
                              ease: "easeOut",
                            }}
                            className={`absolute h-3 w-3 rounded-full ${
                              priority === "urgent" ? "bg-rose-400/60" : fromTheme.beaconRing
                            }`}
                          />
                        ) : null}
                        <span
                          className={`relative h-2.5 w-2.5 rounded-full ring-2 ring-surface ${
                            priority === "urgent"
                              ? "bg-rose-500"
                              : routeComplete
                                ? fromTheme.beaconBg
                                : "bg-line"
                          }`}
                        />
                      </div>

                      {/* Dashed Flow SVG + Moving Truck Badge */}
                      <div className="relative mx-1 flex-1">
                        <svg
                          viewBox="0 0 140 24"
                          preserveAspectRatio="none"
                          aria-hidden="true"
                          className="h-6 w-full overflow-visible"
                        >
                          <line
                            x1="0"
                            y1="12"
                            x2="140"
                            y2="12"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            className="text-line"
                          />
                          {routeComplete ? (
                            <motion.line
                              x1="0"
                              y1="12"
                              x2="140"
                              y2="12"
                              stroke="currentColor"
                              strokeWidth="2.2"
                              strokeDasharray="6 6"
                              strokeLinecap="round"
                              className={priority === "urgent" ? "text-rose-500" : "text-accent"}
                              animate={prefersReducedMotion ? undefined : { strokeDashoffset: [0, -24] }}
                              transition={{
                                repeat: Infinity,
                                duration: priority === "urgent" ? 0.65 : 1.25,
                                ease: "linear",
                              }}
                            />
                          ) : null}
                        </svg>

                        {/* Gliding Miniature Cargo Truck */}
                        {routeComplete ? (
                          prefersReducedMotion ? (
                            <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
                              <span
                                className={`grid size-6 place-items-center rounded-full border bg-surface shadow-xs ${
                                  priority === "urgent"
                                    ? "border-rose-300 text-rose-600 dark:border-rose-700 dark:text-rose-400"
                                    : "border-accent/35 text-accent"
                                }`}
                              >
                                <Truck className="h-3 w-3" />
                              </span>
                            </div>
                          ) : (
                            <motion.div
                              key={`corridor-truck-${priority}`}
                              initial={{ left: "0%", opacity: 0, scale: 0.88 }}
                              animate={{
                                left: ["0%", "80%"],
                                opacity: [0, 1, 1, 0],
                                scale: [0.88, 1, 1, 0.88],
                              }}
                              transition={{
                                left: {
                                  repeat: Infinity,
                                  duration: priority === "urgent" ? 1.9 : 2.8,
                                  ease: "easeInOut",
                                },
                                opacity: {
                                  repeat: Infinity,
                                  duration: priority === "urgent" ? 1.9 : 2.8,
                                  times: [0, 0.14, 0.86, 1],
                                  ease: "easeInOut",
                                },
                                scale: {
                                  repeat: Infinity,
                                  duration: priority === "urgent" ? 1.9 : 2.8,
                                  times: [0, 0.14, 0.86, 1],
                                  ease: "easeInOut",
                                },
                              }}
                              className="pointer-events-none absolute top-1/2 -translate-y-1/2"
                            >
                              <span
                                className={`grid size-6 place-items-center rounded-full border bg-surface shadow-xs ${
                                  priority === "urgent"
                                    ? "border-rose-300 text-rose-600 dark:border-rose-700 dark:text-rose-400"
                                    : "border-accent/35 text-accent"
                                }`}
                              >
                                <Truck className="h-3 w-3" />
                              </span>
                            </motion.div>
                          )
                        ) : null}
                      </div>

                      {/* Destination Beacon */}
                      <div className="relative z-10 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                        {routeComplete && !prefersReducedMotion ? (
                          <motion.span
                            animate={{ scale: [1, 2.1], opacity: [0.55, 0] }}
                            transition={{
                              repeat: Infinity,
                              duration: priority === "urgent" ? 1.35 : 2.2,
                              delay: 0.75,
                              ease: "easeOut",
                            }}
                            className={`absolute h-3 w-3 rounded-full ${
                              priority === "urgent" ? "bg-amber-400/60" : toTheme.beaconRing
                            }`}
                          />
                        ) : null}
                        <span
                          className={`relative h-2.5 w-2.5 rounded-full ring-2 ring-surface ${
                            priority === "urgent"
                              ? "bg-amber-500"
                              : routeComplete
                                ? toTheme.beaconBg
                                : "bg-line"
                          }`}
                        />
                      </div>
                    </div>

                    {/* Swap Button with 180deg Spring Spin */}
                    <motion.button
                      type="button"
                      onClick={handleSwapLocations}
                      disabled={!routeComplete}
                      title="Swap source and destination"
                      aria-label="Swap source and destination"
                      animate={{ rotate: swapCount * 180 }}
                      whileHover={routeComplete && !prefersReducedMotion ? { scale: 1.08 } : undefined}
                      whileTap={routeComplete && !prefersReducedMotion ? { scale: 0.92 } : undefined}
                      transition={{ type: "spring", stiffness: 320, damping: 20 }}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-muted shadow-2xs transition-colors hover:border-accent/45 hover:text-accent disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ArrowLeftRight className="h-4 w-4" />
                    </motion.button>

                    {/* Center Direction & Auto-Approve Status Pill */}
                    <div className="flex flex-col items-center gap-1 text-center">
                      <AnimatePresence mode="wait">
                        {routeComplete ? (
                          <motion.span
                            key={`pill-${direction.label}-${priority}`}
                            initial={{ opacity: 0, scale: 0.86, y: 4 }}
                            animate={{ opacity: 1, scale: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.86, y: -4 }}
                            transition={STUDIO_SPRING}
                            className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold leading-tight ${
                              priority === "urgent"
                                ? "border-rose-200 bg-rose-100/80 text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/60 dark:text-rose-300"
                                : "border-accent/25 bg-surface text-ink shadow-2xs"
                            }`}
                          >
                            {priority === "urgent" ? <Zap className="h-2.5 w-2.5 text-rose-500" /> : null}
                            <span>{direction.label}</span>
                          </motion.span>
                        ) : (
                          <motion.span
                            key="pill-empty"
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            className="text-[10.5px] font-medium text-muted"
                          >
                            Select both locations
                          </motion.span>
                        )}
                      </AnimatePresence>

                      {routeComplete && willAutoApprove ? (
                        <motion.span
                          initial={{ opacity: 0, y: 3 }}
                          animate={{ opacity: 1, y: 0 }}
                          className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                        >
                          <ShieldCheck className="h-3 w-3" />
                          Verified Auto-Approve
                        </motion.span>
                      ) : null}
                    </div>
                  </div>

                  {/* DESTINATION LOCATION CARD */}
                  <div
                    className={`relative overflow-hidden rounded-2xl border bg-bg/55 p-4 transition-colors duration-200 ${toTheme.cardBorder}`}
                  >
                    <div className={`absolute inset-x-0 top-0 h-1 ${toTheme.topAccent}`} />
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <motion.span
                          key={`to-icon-${toId || "none"}`}
                          initial={{ scale: 0.78, opacity: 0.5 }}
                          animate={{ scale: 1, opacity: 1 }}
                          transition={STUDIO_SPRING}
                          className={`grid size-8 shrink-0 place-items-center rounded-xl ${toTheme.iconBg}`}
                        >
                          <LocationKindIcon loc={toLoc} className="h-4 w-4" />
                        </motion.span>
                        <div className="min-w-0">
                          <span className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                            Target · To <span className="text-danger">*</span>
                          </span>
                          <span
                            className={`mt-0.5 inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${toTheme.badgeClass}`}
                          >
                            {toTheme.badgeLabel}
                          </span>
                        </div>
                      </div>
                      {toLoc?.code ? (
                        <span className="shrink-0 rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[10px] font-semibold text-muted">
                          {toLoc.code}
                        </span>
                      ) : null}
                    </div>

                    <label className="block">
                      <span className="sr-only">To (Destination Location)</span>
                      <select
                        value={toId}
                        onChange={(e) => setToId(e.target.value)}
                        className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink outline-none transition focus:border-accent"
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

                    <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-muted">
                      <span className="truncate">
                        {toLoc?.city ||
                          toLoc?.linked_stores?.[0]?.name ||
                          (toLoc ? "Receiving destination" : "Pick target location")}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-medium tabular-nums">
                        {loadingDestStock ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin text-accent" />
                            Syncing
                          </>
                        ) : toId && destLowStockCount > 0 ? (
                          <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                            {destLowStockCount} low
                          </span>
                        ) : toId ? (
                          <span className="text-ink">{destItems.length} SKUs</span>
                        ) : (
                          "—"
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Priority Sliding Pill & Draft Control Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Priority</span>
                    <div className="inline-flex rounded-xl border border-line bg-surface p-0.5">
                      <button
                        type="button"
                        onClick={() => setPriority("standard")}
                        className={`relative cursor-pointer rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                          priority === "standard" ? "text-accent-ink" : "text-muted hover:text-ink"
                        }`}
                      >
                        {priority === "standard" ? (
                          <motion.span
                            layoutId="transfer-priority-pill"
                            transition={STUDIO_SPRING}
                            className="absolute inset-0 rounded-lg bg-accent shadow-2xs"
                          />
                        ) : null}
                        <span className="relative z-10">Standard</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setPriority("urgent")}
                        className={`relative inline-flex cursor-pointer items-center gap-1 rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                          priority === "urgent" ? "text-white" : "text-muted hover:text-ink"
                        }`}
                      >
                        {priority === "urgent" ? (
                          <motion.span
                            layoutId="transfer-priority-pill"
                            transition={STUDIO_SPRING}
                            className="absolute inset-0 rounded-lg bg-rose-600 shadow-2xs"
                          />
                        ) : null}
                        <span className="relative z-10 inline-flex items-center gap-1">
                          <Zap className="h-3 w-3" />
                          Urgent
                        </span>
                      </button>
                    </div>
                  </div>

                  <label
                    className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      asDraft
                        ? "border-accent/35 bg-accent-soft/55 text-ink"
                        : "border-transparent text-ink hover:bg-surface"
                    }`}
                  >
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

              {/* 2. TRANSFER MANIFEST & LIVE STOCK IMPACT BARS CARD */}
              <section
                id="studio-manifest"
                className="scroll-mt-6 space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-7 place-items-center rounded-lg bg-accent-soft font-mono text-xs font-bold text-accent">
                      02
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-sm font-semibold text-ink">Transfer Manifest</h2>
                        {summary.validCount > 0 ? (
                          <span className="rounded-full bg-surface-muted px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-muted">
                            {summary.validCount} line{summary.validCount === 1 ? "" : "s"}
                          </span>
                        ) : null}
                        <AnimatePresence>
                          {lowStockToast ? (
                            <motion.span
                              key={lowStockToast.id}
                              initial={{ opacity: 0, scale: 0.85, x: -6 }}
                              animate={{ opacity: 1, scale: 1, x: 0 }}
                              exit={{ opacity: 0, scale: 0.9, y: -4 }}
                              transition={STUDIO_SPRING}
                              className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300"
                            >
                              <CheckCircle2 className="h-3 w-3" />+{lowStockToast.count} low-stock SKU
                              {lowStockToast.count === 1 ? "" : "s"} loaded
                            </motion.span>
                          ) : null}
                        </AnimatePresence>
                      </div>
                      <p className="text-[11.5px] text-muted">
                        Compare live source vs. destination stock impact, select FEFO lots, or auto-fill low-stock SKUs.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <motion.button
                      type="button"
                      whileTap={prefersReducedMotion ? undefined : { scale: 0.97 }}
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
                    </motion.button>
                    <button
                      type="button"
                      disabled={!fromId || sourceItems.length === 0}
                      onClick={() =>
                        setDraftLines((prev) => [
                          ...prev,
                          { key: makeLineKey(), store_item_id: "", requested_qty: "1", batch_id: "" },
                        ])
                      }
                      className="inline-flex h-9 cursor-pointer items-center gap-1 rounded-xl border border-line bg-bg px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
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
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setItemSearch("");
                    }}
                    disabled={!fromId || loadingSourceStock}
                    placeholder={
                      loadingSourceStock
                        ? `Loading stock in ${fromLoc?.name || "source"}...`
                        : `Search product name, SKU, or barcode in ${fromLoc?.name || "source"} to add...`
                    }
                    className="h-10.5 w-full rounded-xl border border-line bg-bg pl-10 pr-9 text-xs text-ink outline-none transition focus:border-accent focus:bg-surface disabled:opacity-60"
                  />
                  {itemSearch ? (
                    <button
                      type="button"
                      onClick={() => setItemSearch("")}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer rounded-md p-1 text-muted transition hover:bg-surface-muted hover:text-ink"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}

                  <AnimatePresence>
                    {searchMatches.length > 0 ? (
                      <motion.div
                        initial={{ opacity: 0, y: -6, scale: 0.99 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: -4, scale: 0.99 }}
                        transition={{ duration: 0.16, ease: STUDIO_EASE }}
                        className="absolute z-30 mt-1.5 max-h-72 w-full overflow-y-auto rounded-xl border border-line bg-surface p-1.5 shadow-xl"
                      >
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
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>

                {/* Transfer Lines List */}
                {draftLines.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-10 text-center">
                    <div className="mx-auto grid size-11 place-items-center rounded-2xl border border-line bg-surface text-muted shadow-2xs">
                      <Package className="h-5 w-5" />
                    </div>
                    <p className="mt-3 text-xs font-semibold text-ink">No items added to this transfer yet</p>
                    <p className="mx-auto mt-1 max-w-md text-[11.5px] text-muted">
                      Search above to add SKUs or click{" "}
                      <strong className="text-ink">Fill Low-Stock Items at Destination</strong> for automated restock
                      suggestions.
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto rounded-xl border border-line">
                    <table className="w-full min-w-[780px] text-left text-xs">
                      <thead className="border-b border-line bg-surface-muted/50 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                        <tr>
                          <th className="px-3.5 py-2.5">Product &amp; SKU</th>
                          <th className="px-3 py-2.5">Stock Impact (Before → After)</th>
                          <th className="px-3 py-2.5">Batch / FEFO Lot</th>
                          <th className="px-3 py-2.5 text-right">Qty</th>
                          <th className="px-3 py-2.5 text-right">Unit Cost</th>
                          <th className="px-3 py-2.5 text-right">Line Value</th>
                          <th className="px-3 py-2.5 text-right" />
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        <AnimatePresence initial={false}>
                          {draftLines.map((line, idx) => {
                            const item = line.store_item_id ? sourceItemById.get(line.store_item_id) : undefined;
                            const dest = item ? destLookup.findFor(item) : null;
                            const itemBatches = line.store_item_id ? (batchesByItem[line.store_item_id] ?? []) : [];
                            const qtyNum = Number(line.requested_qty || 0);
                            const validQty = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 0;
                            const lineVal = item && validQty > 0 ? Math.round(validQty * item.cost_paise) : 0;
                            const rowErr = summary.rowErrors[line.key];

                            // Live Before -> After Stock Impact calculation
                            const srcBefore = item ? item.available : 0;
                            const srcAfter = Number((srcBefore - validQty).toFixed(3));
                            const srcOver = Boolean(item && !asDraft && validQty > item.available + 0.0001);
                            const srcAfterPct =
                              item && item.available > 0
                                ? Math.max(0, Math.min(100, (Math.max(0, srcAfter) / item.available) * 100))
                                : 0;

                            const destBefore = dest ? dest.on_hand : 0;
                            const destAfter = Number((destBefore + validQty).toFixed(3));
                            const destLowBefore = Boolean(
                              dest &&
                                ((dest.reorder_point > 0 && dest.on_hand <= dest.reorder_point) || dest.on_hand <= 0),
                            );
                            const destCeiling = Math.max(
                              dest && dest.reorder_point > 0 ? dest.reorder_point * 2 : 0,
                              destAfter,
                              destBefore,
                              1,
                            );
                            const destAfterPct = Math.max(
                              0,
                              Math.min(100, (Math.max(0, destAfter) / destCeiling) * 100),
                            );

                            return (
                              <motion.tr
                                key={line.key}
                                initial={{ opacity: 0, y: 10, scale: 0.985 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, x: -16 }}
                                transition={{
                                  duration: 0.22,
                                  delay: Math.min(idx * 0.03, 0.2),
                                  ease: STUDIO_EASE,
                                }}
                                className="align-top transition-colors hover:bg-surface-muted/25"
                              >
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

                                {/* Before -> After Stock Impact Pills + Animated Fill Indicator */}
                                <td className="px-3 py-3">
                                  {item ? (
                                    <div className="flex min-w-[196px] flex-col gap-1.5">
                                      {/* Source Impact */}
                                      <div
                                        className={`rounded-lg border px-2 py-1 ${
                                          srcOver
                                            ? "border-rose-200 bg-rose-50/70 dark:border-rose-800/60 dark:bg-rose-950/40"
                                            : "border-line bg-bg/70"
                                        }`}
                                        title="Source available stock before and after transfer"
                                      >
                                        <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums">
                                          <span className="font-semibold text-muted">Source</span>
                                          <span
                                            className={`font-mono font-semibold ${
                                              srcOver ? "text-rose-700 dark:text-rose-300" : "text-ink"
                                            }`}
                                          >
                                            {formatQty(srcBefore)} → {formatQty(srcAfter)}
                                          </span>
                                        </div>
                                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-line">
                                          <motion.div
                                            initial={false}
                                            animate={{ width: `${srcOver ? 100 : srcAfterPct}%` }}
                                            transition={{ duration: 0.35, ease: STUDIO_EASE }}
                                            className={`h-full rounded-full ${
                                              srcOver
                                                ? "bg-rose-500"
                                                : srcAfterPct < 20
                                                  ? "bg-amber-500"
                                                  : "bg-violet-500"
                                            }`}
                                          />
                                        </div>
                                      </div>

                                      {/* Destination Impact */}
                                      <div
                                        className={`rounded-lg border px-2 py-1 ${
                                          destLowBefore
                                            ? "border-amber-200/80 bg-amber-50/50 dark:border-amber-800/60 dark:bg-amber-950/30"
                                            : "border-line bg-bg/70"
                                        }`}
                                        title="Destination on-hand stock before and after receiving"
                                      >
                                        <div className="flex items-center justify-between gap-2 text-[10.5px] tabular-nums">
                                          <span className="font-semibold text-muted">
                                            Dest{destLowBefore ? " · Low" : ""}
                                          </span>
                                          <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                                            {formatQty(destBefore)} → {formatQty(destAfter)}
                                          </span>
                                        </div>
                                        <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-line">
                                          <motion.div
                                            initial={false}
                                            animate={{ width: `${destAfterPct}%` }}
                                            transition={{ duration: 0.35, ease: STUDIO_EASE }}
                                            className="h-full rounded-full bg-emerald-500"
                                          />
                                        </div>
                                      </div>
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
                                    <span className="inline-flex rounded-md bg-surface-muted px-2 py-1 text-[11px] font-medium text-muted">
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
                                      className={`h-8.5 w-20 rounded-lg border bg-bg px-2 text-right font-mono text-xs font-semibold tabular-nums text-ink outline-none transition ${
                                        rowErr
                                          ? "border-danger text-danger focus:border-danger"
                                          : "border-line focus:border-accent"
                                      }`}
                                    />
                                    {item ? <span className="text-[10.5px] text-muted">{item.unit_short}</span> : null}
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
                              </motion.tr>
                            );
                          })}
                        </AnimatePresence>
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* 3. ANIMATED FLEET & LIVE GPS TRACKING CARD */}
              <section
                id="studio-fleet"
                className="scroll-mt-6 space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3.5">
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-7 place-items-center rounded-lg bg-accent-soft font-mono text-xs font-bold text-accent">
                      03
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

                  {/* Smooth layoutId Segmented Switcher */}
                  <div className="inline-flex rounded-xl border border-line bg-bg p-1">
                    <button
                      type="button"
                      onClick={() => setTransportMode("fleet")}
                      className={`relative inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        transportMode === "fleet" ? "text-accent-ink" : "text-muted hover:text-ink"
                      }`}
                    >
                      {transportMode === "fleet" ? (
                        <motion.span
                          layoutId="transport-mode-pill"
                          transition={STUDIO_SPRING}
                          className="absolute inset-0 rounded-lg bg-accent shadow-2xs"
                        />
                      ) : null}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        <Truck className="h-3.5 w-3.5" />
                        In-House Fleet
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setTransportMode("external")}
                      className={`relative inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                        transportMode === "external" ? "text-accent-ink" : "text-muted hover:text-ink"
                      }`}
                    >
                      {transportMode === "external" ? (
                        <motion.span
                          layoutId="transport-mode-pill"
                          transition={STUDIO_SPRING}
                          className="absolute inset-0 rounded-lg bg-accent shadow-2xs"
                        />
                      ) : null}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        <Navigation className="h-3.5 w-3.5" />
                        External Carrier / Manual
                      </span>
                    </button>
                  </div>
                </div>

                <AnimatePresence mode="wait">
                  {transportMode === "fleet" ? (
                    <motion.div
                      key="mode-fleet"
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: 10 }}
                      transition={{ duration: 0.2, ease: STUDIO_EASE }}
                      className="space-y-4"
                    >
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

                      {/* Animated Vehicle + Assigned Driver Summary Card */}
                      <AnimatePresence>
                        {selectedVehicle ? (
                          <motion.div
                            key={`veh-card-${selectedVehicle.id}-${selectedDriverId || "default"}`}
                            initial={{ opacity: 0, y: 8, scale: 0.985 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -6, scale: 0.985 }}
                            transition={{ duration: 0.22, ease: STUDIO_EASE }}
                            className="grid gap-3 rounded-xl border border-accent/25 bg-accent-soft/30 p-3.5 sm:grid-cols-2"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-accent shadow-2xs border border-line">
                                <Truck className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
                                    Assigned Vehicle
                                  </p>
                                  {selectedVehicle.status ? (
                                    <span className="rounded-full bg-surface px-1.5 py-0.5 text-[9.5px] font-semibold capitalize text-emerald-700 border border-line dark:text-emerald-300">
                                      {selectedVehicle.status.replace(/_/g, " ")}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                  <span className="rounded-md border border-line bg-surface px-1.5 py-0.5 font-mono text-[11px] font-semibold text-ink">
                                    {selectedVehicle.registration_number || selectedVehicle.code || "Fleet Unit"}
                                  </span>
                                  {selectedVehicle.vehicle_type ? (
                                    <span className="truncate text-[11px] capitalize text-muted">
                                      {selectedVehicle.vehicle_type.replace(/_/g, " ")}
                                    </span>
                                  ) : null}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-3 min-w-0 border-t border-line/70 pt-2.5 sm:border-l sm:border-t-0 sm:pl-3 sm:pt-0">
                              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-surface text-emerald-700 shadow-2xs border border-line dark:text-emerald-300">
                                <User className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <p className="text-[10px] font-bold uppercase tracking-wider text-muted">
                                  Dispatch Driver
                                </p>
                                <p className="truncate text-xs font-semibold text-ink">
                                  {resolvedDriverDisplay}
                                </p>
                                {resolvedDriverPhoneDisplay ? (
                                  <p className="inline-flex items-center gap-1 font-mono text-[10.5px] text-muted">
                                    <Phone className="h-2.5 w-2.5" />
                                    {resolvedDriverPhoneDisplay}
                                  </p>
                                ) : null}
                              </div>
                            </div>
                          </motion.div>
                        ) : null}
                      </AnimatePresence>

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

                      {/* Live GPS & Driver App Fleet Trip Checkbox + Telemetry Preview Strip */}
                      {canTrackLiveFleet ? (
                        <div className="space-y-2.5">
                          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 transition hover:border-emerald-300 dark:border-emerald-800/60 dark:bg-emerald-950/35">
                            <input
                              type="checkbox"
                              checked={createFleetTrip}
                              onChange={(e) => setCreateFleetTrip(e.target.checked)}
                              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer accent-emerald-600"
                            />
                            <div className="min-w-0 flex-1">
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

                          {/* Animated Live Telemetry Preview Strip */}
                          <AnimatePresence initial={false}>
                            {createFleetTrip ? (
                              <motion.div
                                initial={{ opacity: 0, height: 0 }}
                                animate={{ opacity: 1, height: "auto" }}
                                exit={{ opacity: 0, height: 0 }}
                                transition={{ duration: 0.24, ease: STUDIO_EASE }}
                                className="overflow-hidden"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-200/80 bg-surface px-3.5 py-2.5 dark:border-emerald-800/60">
                                  <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11.5px]">
                                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                                      {!prefersReducedMotion ? (
                                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                                      ) : null}
                                      <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                                    </span>
                                    <span className="truncate font-semibold text-ink">
                                      {fromLoc?.name || "Source Hub"} Pickup
                                    </span>
                                    <ArrowRight className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                    <span className="truncate font-semibold text-ink">
                                      {toLoc?.name || "Destination"} Dropoff
                                    </span>
                                  </div>
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-300">
                                    Live in /fleet &amp; driver_app
                                  </span>
                                </div>
                              </motion.div>
                            ) : null}
                          </AnimatePresence>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 rounded-xl border border-line bg-bg/60 px-3.5 py-2.5 text-[11.5px] text-muted">
                          <Radio className="h-3.5 w-3.5 shrink-0 text-accent" />
                          <span>
                            Select a registered fleet vehicle or driver above to enable automatic{" "}
                            <strong className="text-ink">Live GPS &amp; Driver App</strong> trip tracking.
                          </span>
                        </div>
                      )}
                    </motion.div>
                  ) : (
                    <motion.div
                      key="mode-external"
                      initial={{ opacity: 0, x: 10 }}
                      animate={{ opacity: 1, x: 0 }}
                      exit={{ opacity: 0, x: -10 }}
                      transition={{ duration: 0.2, ease: STUDIO_EASE }}
                      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
                    >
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
                    </motion.div>
                  )}
                </AnimatePresence>
              </section>

              {/* 4. SMOOTH ANIMATED COLLAPSIBLE E-WAY BILL & HANDLING ACCORDION */}
              <section className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
                <button
                  type="button"
                  onClick={() => setEwbAccordionOpen((v) => !v)}
                  aria-expanded={ewbAccordionOpen}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left transition hover:bg-surface-muted/35"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="grid size-7 place-items-center rounded-lg bg-surface-muted font-mono text-xs font-bold text-muted">
                      04
                    </span>
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-ink">
                          E-Way Bill &amp; Handling Instructions
                        </span>
                        <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[10px] font-semibold uppercase text-muted">
                          Optional
                        </span>
                        <AnimatePresence>
                          {ewbRecommended ? (
                            <motion.span
                              key="ewb-rec"
                              initial={{ opacity: 0, scale: 0.85 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.85 }}
                              transition={STUDIO_SPRING}
                              className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/60 dark:text-amber-300"
                            >
                              <span className="relative flex h-1.5 w-1.5">
                                {!prefersReducedMotion ? (
                                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-75" />
                                ) : null}
                                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-600 dark:bg-amber-400" />
                              </span>
                              <AlertTriangle className="h-3 w-3" />
                              EWB Recommended (≥ ₹50,000)
                            </motion.span>
                          ) : null}
                        </AnimatePresence>
                        {ewbNo.trim() ? (
                          <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            <Check className="h-3 w-3" />
                            EWB Added
                          </span>
                        ) : null}
                      </div>
                      <p className="text-[11.5px] text-muted">
                        Gate pass notes, 12-digit NIC E-Way Bill #, transporter GSTIN, and distance.
                      </p>
                    </div>
                  </div>
                  <motion.span
                    animate={{ rotate: ewbAccordionOpen ? 180 : 0 }}
                    transition={{ duration: 0.22, ease: STUDIO_EASE }}
                    className="grid size-7 shrink-0 place-items-center rounded-lg bg-bg text-muted"
                  >
                    <ChevronDown className="h-4 w-4" />
                  </motion.span>
                </button>

                <AnimatePresence initial={false}>
                  {ewbAccordionOpen ? (
                    <motion.div
                      key="ewb-content"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.24, ease: STUDIO_EASE }}
                      className="overflow-hidden"
                    >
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
                    </motion.div>
                  ) : null}
                </AnimatePresence>
              </section>
            </div>

            {/* RIGHT COLUMN: Elevated Sticky Transfer Manifest Summary */}
            <aside className="space-y-4 lg:sticky lg:top-6">
              <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-sm">
                {/* Subtle Gradient Top Accent Ribbon */}
                <div
                  className={`h-1.5 w-full transition-colors duration-300 ${
                    priority === "urgent"
                      ? "bg-gradient-to-r from-rose-500 via-amber-500 to-rose-600"
                      : "bg-gradient-to-r from-accent via-violet-500 to-emerald-500"
                  }`}
                />

                <div className="space-y-4 p-5">
                  <div className="flex items-center justify-between border-b border-line pb-3">
                    <div>
                      <h2 className="text-sm font-bold text-ink">Transfer Summary</h2>
                      <p className="text-[11px] text-muted">Live dispatch manifest preview</p>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                        asDraft
                          ? "border-line bg-surface-muted text-muted"
                          : willAutoApprove
                            ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-300"
                            : "border-accent/25 bg-accent-soft text-accent"
                      }`}
                    >
                      <FileText className="h-3 w-3" />
                      {asDraft ? "Draft" : willAutoApprove ? "Auto-Approve" : "Request"}
                    </span>
                  </div>

                  {/* Compact Visual Source -> Dest Mini-Route Card */}
                  <div className="space-y-2 rounded-xl border border-line bg-bg/70 p-3.5 text-xs">
                    <div className="flex items-center gap-2.5">
                      <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${fromTheme.iconBg}`}>
                        <LocationKindIcon loc={fromLoc} className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted">From</p>
                        <p className="truncate font-semibold text-ink">{fromLoc?.name || "Select source"}</p>
                      </div>
                    </div>

                    <div
                      className={`ml-3.5 flex items-center gap-1.5 border-l-2 border-dashed py-0.5 pl-4 text-[11px] font-semibold ${
                        priority === "urgent" ? "border-rose-400 text-rose-600 dark:text-rose-400" : "border-accent/45 text-accent"
                      }`}
                    >
                      <span>↓ {priority === "urgent" ? "Urgent Stock Transfer" : direction.label}</span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <span className={`grid size-7 shrink-0 place-items-center rounded-lg ${toTheme.iconBg}`}>
                        <LocationKindIcon loc={toLoc} className="h-3.5 w-3.5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-muted">To</p>
                        <p className="truncate font-semibold text-ink">{toLoc?.name || "Select destination"}</p>
                      </div>
                    </div>
                  </div>

                  {/* Tabular KPI Tiles with Subtle Scale-Pop */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl border border-line bg-bg/55 p-3">
                      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">SKUs</p>
                      <motion.p
                        key={`kpi-skus-${summary.validCount}`}
                        initial={{ scale: 0.9, opacity: 0.65 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={STUDIO_SPRING}
                        className="mt-1 text-lg font-bold tabular-nums text-ink"
                      >
                        {summary.validCount}
                      </motion.p>
                    </div>
                    <div className="rounded-xl border border-line bg-bg/55 p-3">
                      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">Total Units</p>
                      <motion.p
                        key={`kpi-units-${summary.totalUnits}`}
                        initial={{ scale: 0.9, opacity: 0.65 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={STUDIO_SPRING}
                        className="mt-1 text-lg font-bold tabular-nums text-ink"
                      >
                        {summary.totalUnits}
                      </motion.p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-xl border border-accent/25 bg-accent-soft/50 px-3.5 py-3">
                    <span className="text-xs font-semibold text-ink">Transfer Value</span>
                    <motion.span
                      key={`kpi-val-${summary.totalValuePaise}`}
                      initial={{ scale: 0.92, opacity: 0.65 }}
                      animate={{ scale: 1, opacity: 1 }}
                      transition={STUDIO_SPRING}
                      className="font-mono text-base font-bold tabular-nums text-accent"
                    >
                      {formatInr(summary.totalValuePaise)}
                    </motion.span>
                  </div>

                  {/* Transport & Readiness Checklist */}
                  <div className="space-y-2.5 rounded-xl border border-line bg-bg/55 p-3.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-muted">
                        Dispatch Readiness
                      </span>
                      <span className="font-semibold text-ink">
                        {transportMode === "fleet" ? "In-House Fleet" : "External Carrier"}
                      </span>
                    </div>

                    <div className="space-y-1.5 text-[11.5px]">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-muted">
                          <CheckCircle2
                            className={`h-3.5 w-3.5 ${
                              routeComplete ? "text-emerald-600 dark:text-emerald-400" : "text-line"
                            }`}
                          />
                          Route Corridor
                        </span>
                        <span className={`font-semibold ${routeComplete ? "text-ink" : "text-muted"}`}>
                          {routeComplete ? "Linked" : "Pending"}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-muted">
                          {summary.hasError ? (
                            <AlertCircle className="h-3.5 w-3.5 text-rose-600 dark:text-rose-400" />
                          ) : (
                            <CheckCircle2
                              className={`h-3.5 w-3.5 ${
                                manifestComplete ? "text-emerald-600 dark:text-emerald-400" : "text-line"
                              }`}
                            />
                          )}
                          Stock Manifest
                        </span>
                        <span
                          className={`font-semibold ${
                            summary.hasError
                              ? "text-rose-600 dark:text-rose-400"
                              : manifestComplete
                                ? "text-ink"
                                : "text-muted"
                          }`}
                        >
                          {summary.hasError
                            ? "Check alerts"
                            : manifestComplete
                              ? `${summary.validCount} ready`
                              : "Empty"}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-0.5 border-t border-line pt-2 text-[11.5px] text-muted">
                      <p className="truncate">
                        Vehicle: <strong className="font-mono text-ink">{resolvedVehicleDisplay}</strong>
                      </p>
                      <p className="truncate">
                        Driver: <strong className="text-ink">{resolvedDriverDisplay}</strong>
                      </p>
                      {transportMode === "external" && carrierName ? (
                        <p className="truncate">
                          Carrier: <strong className="text-ink">{carrierName}</strong>
                        </p>
                      ) : null}
                    </div>

                    <AnimatePresence>
                      {canTrackLiveFleet && createFleetTrip ? (
                        <motion.div
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -4 }}
                          transition={{ duration: 0.18 }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/60 dark:text-emerald-300"
                        >
                          <span className="relative flex h-2 w-2">
                            {!prefersReducedMotion ? (
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                            ) : null}
                            <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
                          </span>
                          Live GPS Fleet Trip Enabled
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </div>

                  <AnimatePresence>
                    {ewbRecommended && !ewbNo.trim() ? (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2 }}
                        className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-[11.5px] text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200"
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                        <span>
                          Consignment value exceeds ₹50,000. You can enter E-Way Bill details now or download NIC JSON
                          from the Challan page after creation.
                        </span>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>

                  <AnimatePresence>
                    {summary.hasError ? (
                      <motion.div
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.2 }}
                        className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-[11.5px] font-medium text-rose-700 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>Fix highlighted line quantity errors before submitting.</span>
                      </motion.div>
                    ) : null}
                  </AnimatePresence>

                  {/* Primary CTA with Smooth Loading Shimmer */}
                  <div className="space-y-2 pt-1">
                    <Button
                      type="button"
                      size="lg"
                      onClick={() => void handleSubmit()}
                      disabled={
                        submitting ||
                        !fromId ||
                        !toId ||
                        fromId === toId ||
                        summary.validCount === 0 ||
                        summary.hasError
                      }
                      className="relative w-full justify-center overflow-hidden"
                    >
                      {submitting && !prefersReducedMotion ? (
                        <motion.span
                          aria-hidden="true"
                          initial={{ x: "-100%" }}
                          animate={{ x: "200%" }}
                          transition={{ repeat: Infinity, duration: 1.35, ease: "linear" }}
                          className="pointer-events-none absolute inset-y-0 left-0 w-1/2 -skew-x-12 bg-gradient-to-r from-transparent via-white/25 to-transparent"
                        />
                      ) : null}
                      <span className="relative z-10 inline-flex items-center gap-2">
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
                      </span>
                    </Button>
                    <Link
                      href="/inventory/transfers"
                      className="flex h-9 w-full items-center justify-center rounded-xl border border-line bg-bg text-xs font-semibold text-muted transition hover:text-ink"
                    >
                      Back to Transfers List
                    </Link>
                  </div>
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </MotionConfig>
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
