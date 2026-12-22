"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Info,
  Layers,
  MapPin,
  Minus,
  Monitor,
  Package,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Route,
  Search,
  SlidersHorizontal,
  Store,
  Trash2,
  Warehouse,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { HeaderKpiChips, Modal, TimePicker, notify } from "@selfx/ui";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useToast } from "../../../components/pos-toast";
import { PinMap } from "../../../components/pin-map";
import { WarehouseOpsPanel, type WarehouseSubTab } from "./warehouse-ops-panel";

type PrinterBrief = {
  id: string;
  name: string;
  transport: string;
  driver: string;
  status: string;
  is_active?: boolean;
  is_default?: boolean;
  is_pos_receipt?: boolean;
  connection_params?: {
    ip?: string;
    port?: string | number;
    paper_width?: string;
  } | null;
};

type WarehouseDepartment = {
  id: string;
  store_id: string;
  tenant_id: string;
  name: string;
  counter_name: string;
  code: string | null;
  zone: string | null;
  printer_id: string | null;
  backup_printer_id?: string | null;
  printer: PrinterBrief | null;
  sort_order: number;
  is_active: boolean;
  is_default: boolean;
  accepts_pos: boolean;
  accepts_online: boolean;
  categories_count: number;
  product_overrides_count: number;
  routed_products_count: number;
  category_ids: string[];
  product_ids: string[];
};

type WarehouseStats = {
  total_departments: number;
  active_departments: number;
  printers_configured: number;
  departments_needing_printer: number;
  categories_routed: number;
  total_categories: number;
  product_overrides: number;
  total_products: number;
};

type BranchMeta = {
  id: string;
  name: string;
  code: string;
  public_slug?: string;
  location_role?: "store" | "dark_store" | "warehouse";
  address_line?: string | null;
  city?: string | null;
  state_code?: string | null;
  pincode?: string | null;
  lat?: number | null;
  lng?: number | null;
  opening_time?: string | null;
  closing_time?: string | null;
  open_time?: string | null;
  close_time?: string | null;
  delivery_radius_km?: number | null;
  service_radius_km?: number | null;
  serviceable_pincodes?: string[] | string | null;
  max_concurrent_orders?: number | null;
  online_routing_priority?: number | null;
  accepts_online_orders?: boolean | null;
  auto_approve_transfers?: boolean | null;
  service_area_notes?: string | null;
  capacity?: string | null;
  format?: string | null;
  manager?: string | null;
  legal_entity_id?: string | null;
  warehouse_type?: "warehouse" | "in_store_hub" | null;
  linked_store_id?: string | null;
  linked_store_ids?: string[];
  linked_store_name?: string | null;
  operator_name?: string | null;
  departments_count?: number;
  routed_categories_count?: number;
  open_orders_count?: number;
  settings?: {
    opening_time?: string | null;
    closing_time?: string | null;
    delivery_radius_km?: number | null;
    serviceable_pincodes?: string[] | string | null;
    warehouse?: {
      open_time?: string | null;
      close_time?: string | null;
      delivery_radius_km?: number | null;
      serviceable_pincodes?: string[] | string | null;
    } | null;
    [key: string]: unknown;
  } | null;
};

type LegalEntityOption = { id: string; name: string; state?: string | null };

type QuickRestockItem = {
  id: string;
  sku: string;
  name: string;
  on_hand: number;
  available: number;
  unit?: string | null;
  category?: string | null;
};

type RoutingCategory = {
  id: string;
  name: string;
  code: string;
  parent_id: string | null;
  items_count: number;
  department_id: string | null;
  department_name: string | null;
  counter_name: string | null;
};

type RoutingProduct = {
  id: string;
  sku: string;
  name: string;
  category_id: string | null;
  category_name: string | null;
  selling_price_paise: number;
  on_hand: number;
  override_department_id: string | null;
  category_department_id: string | null;
  effective_department_id: string | null;
  effective_department_name: string | null;
  effective_counter_name: string | null;
  routing_source?: "override" | "category" | "default" | "unassigned";
  is_override: boolean;
};

function csrf() {
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatPrinterMeta(printer: PrinterBrief | null | undefined): string {
  if (!printer) return "No printer assigned";
  if (printer.transport === "browser_raw") return "USB printer";
  const ip = printer.connection_params?.ip;
  const port = printer.connection_params?.port || "9100";
  return ip ? `LAN ${ip}:${port}` : "LAN / Print Agent";
}

function parseWarehousePincodes(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  );
}

function formatWarehousePincodes(raw: unknown): string {
  if (Array.isArray(raw)) {
    return raw
      .map((p) => String(p).trim())
      .filter(Boolean)
      .join(", ");
  }
  if (typeof raw === "string") return raw;
  return "";
}

export default function WarehousePage() {
  const { showToast } = useToast();

  const [storeId, setStoreId] = useState<string | null>(null);
  const [branch, setBranch] = useState<BranchMeta>({ id: "", name: "", code: "" });
  const [departments, setDepartments] = useState<WarehouseDepartment[]>([]);
  const [stats, setStats] = useState<WarehouseStats>({
    total_departments: 0,
    active_departments: 0,
    printers_configured: 0,
    departments_needing_printer: 0,
    categories_routed: 0,
    total_categories: 0,
    product_overrides: 0,
    total_products: 0,
  });
  const [needingPrinter, setNeedingPrinter] = useState<{ id: string; name: string; counter_name: string; code: string | null }[]>([]);
  const [printers, setPrinters] = useState<PrinterBrief[]>([]);
  const [loading, setLoading] = useState(true);

  const [activeTab, setActiveTab] = useState<"departments" | WarehouseSubTab>("departments");
  const [hubView, setHubView] = useState<"directory" | "workspace">("directory");
  const [dirFilter, setDirFilter] = useState<"all" | "in_store_hub" | "warehouse">("all");
  const [dirSearch, setDirSearch] = useState("");

  // Unified Warehouse Hubs & Online Order Routing state
  const [locations, setLocations] = useState<BranchMeta[]>([]);
  const [legalEntities, setLegalEntities] = useState<LegalEntityOption[]>([]);
  const [fulfillmentSource, setFulfillmentSource] = useState<"stores" | "warehouses" | "smart_auto">("stores");
  const [smartAutoPreference, setSmartAutoPreference] = useState<"nearest_wins" | "warehouse_first">("nearest_wins");
  const [defaultWarehouseId, setDefaultWarehouseId] = useState<string>("");

  // Create / Edit Warehouse Hub Modal state
  const [whModalOpen, setWhModalOpen] = useState(false);
  const [editingWh, setEditingWh] = useState<BranchMeta | null>(null);
  const [whType, setWhType] = useState<"in_store_hub" | "warehouse">("warehouse");
  const [whLinkedStoreIds, setWhLinkedStoreIds] = useState<string[]>([]);
  const [whAutoApproveTransfers, setWhAutoApproveTransfers] = useState(false);
  const [whName, setWhName] = useState("");
  const [whCode, setWhCode] = useState("");
  const [whFormat, setWhFormat] = useState("Central Distribution & Micro-Fulfillment Warehouse");
  const [whCapacity, setWhCapacity] = useState("");
  const [whManager, setWhManager] = useState("");
  const [whAddress, setWhAddress] = useState("");
  const [whCity, setWhCity] = useState(process.env.NEXT_PUBLIC_DEFAULT_CITY?.trim() || "");
  const [whState, setWhState] = useState("KA");
  const [whPincode, setWhPincode] = useState("");
  const [whLat, setWhLat] = useState(12.9716);
  const [whLng, setWhLng] = useState(77.5946);
  const [whOpenTime, setWhOpenTime] = useState("07:00");
  const [whCloseTime, setWhCloseTime] = useState("22:00");
  const [whRadiusKm, setWhRadiusKm] = useState("10");
  const [whPincodes, setWhPincodes] = useState("");
  const [whMaxConcurrentOrders, setWhMaxConcurrentOrders] = useState("");
  const [whRoutingPriority, setWhRoutingPriority] = useState("100");
  const [whNotes, setWhNotes] = useState("");
  const [whLegalEntityId, setWhLegalEntityId] = useState("");
  const [whCloneCatalog, setWhCloneCatalog] = useState(true);
  const [whAcceptsOnline, setWhAcceptsOnline] = useState(false);
  const [whStarterDepts, setWhStarterDepts] = useState<string[]>(["Main Dispatch", "Cold Storage", "Fresh Produce"]);
  const [savingWh, setSavingWh] = useState(false);
  const [whError, setWhError] = useState<string | null>(null);
  const [deleteWhTarget, setDeleteWhTarget] = useState<BranchMeta | null>(null);
  const [deletingWh, setDeletingWh] = useState(false);
  const [deleteWhError, setDeleteWhError] = useState<string | null>(null);
  const [deleteWhBlockers, setDeleteWhBlockers] = useState<Array<{ type: string; count: number; message: string }>>([]);

  // Routing catalog state (used by per-department "Route products" modal)
  const [routingCategories, setRoutingCategories] = useState<RoutingCategory[]>([]);
  const [routingProducts, setRoutingProducts] = useState<RoutingProduct[]>([]);
  const [loadingRouting, setLoadingRouting] = useState(false);

  // Add / Edit Department Modal state
  const [deptModalOpen, setDeptModalOpen] = useState(false);
  const [editingDept, setEditingDept] = useState<WarehouseDepartment | null>(null);
  const [deptName, setDeptName] = useState("");
  const [counterName, setCounterName] = useState("");
  const [deptCode, setDeptCode] = useState("");
  const [deptZone, setDeptZone] = useState("");
  const [deptSortOrder, setDeptSortOrder] = useState(0);
  const [deptActive, setDeptActive] = useState(true);
  const [deptDefault, setDeptDefault] = useState(false);
  const [deptAcceptsPos, setDeptAcceptsPos] = useState(true);
  const [deptAcceptsOnline, setDeptAcceptsOnline] = useState(true);
  const [deptPrinterId, setDeptPrinterId] = useState("");
  const [deptBackupPrinterId, setDeptBackupPrinterId] = useState("");
  const [savingDept, setSavingDept] = useState(false);
  const [deptError, setDeptError] = useState<string | null>(null);

  // Route Products Modal state
  const [routeModalDept, setRouteModalDept] = useState<WarehouseDepartment | null>(null);
  const [routeTab, setRouteTab] = useState<"categories" | "products">("categories");
  const [routeSearch, setRouteSearch] = useState("");
  const [selectedCategoryIds, setSelectedCategoryIds] = useState<string[]>([]);
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [savingRoute, setSavingRoute] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<WarehouseDepartment | null>(null);
  const [deleting, setDeleting] = useState(false);

  // 1-Click Quick Restock Shelf (Backroom → Store) Modal state
  const [quickRestockWh, setQuickRestockWh] = useState<BranchMeta | null>(null);
  const [quickRestockTargetStore, setQuickRestockTargetStore] = useState<{ id: string; name: string; code?: string } | null>(null);
  const [quickRestockItems, setQuickRestockItems] = useState<QuickRestockItem[]>([]);
  const [quickRestockLoading, setQuickRestockLoading] = useState(false);
  const [quickRestockError, setQuickRestockError] = useState<string | null>(null);
  const [quickRestockSearch, setQuickRestockSearch] = useState("");
  const [quickRestockQtys, setQuickRestockQtys] = useState<Record<string, string>>({});
  const [quickRestockNotes, setQuickRestockNotes] = useState("");
  const [quickRestockSubmitting, setQuickRestockSubmitting] = useState(false);

  const loadDepartments = useCallback(async (explicitStoreId?: string) => {
    setLoading(true);
    try {
      const [storesRes, leRes, profRes] = await Promise.all([
        fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/legal-entities", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/tenant/operating-profile", { credentials: "include", headers: { Accept: "application/json" } }),
      ]);

      let storeList: BranchMeta[] = [];
      let activeLocId = "";
      if (storesRes.ok) {
        const storesBody = await storesRes.json();
        storeList = (storesBody.data?.stores ?? []) as BranchMeta[];
        setLocations(storeList);
        activeLocId = storesBody.data?.stats?.active_location_id || "";
      }
      if (leRes.ok) {
        const leBody = await leRes.json();
        setLegalEntities(Array.isArray(leBody?.data) ? leBody.data : []);
      }
      let configuredWhId = "";
      if (profRes.ok) {
        const profBody = await profRes.json();
        const prof = profBody?.data ?? {};
        const rawSource = String(prof.online_fulfillment_source || "stores").trim().toLowerCase();
        const rawPref = String(prof.online_smart_auto_preference || "").trim().toLowerCase();
        if (rawSource === "dark_stores" || rawSource === "warehouses") {
          setFulfillmentSource("warehouses");
          setSmartAutoPreference(
            rawPref === "warehouse_first" || rawPref === "prefer_warehouse_first"
              ? "warehouse_first"
              : "nearest_wins",
          );
        } else if (rawSource === "dark_store_then_store" || rawSource === "warehouse_then_store") {
          setFulfillmentSource("smart_auto");
          setSmartAutoPreference("warehouse_first");
        } else if (rawSource === "smart_auto") {
          setFulfillmentSource("smart_auto");
          setSmartAutoPreference(
            rawPref === "warehouse_first" || rawPref === "prefer_warehouse_first"
              ? "warehouse_first"
              : "nearest_wins",
          );
        } else {
          setFulfillmentSource("stores");
          setSmartAutoPreference(
            rawPref === "warehouse_first" || rawPref === "prefer_warehouse_first"
              ? "warehouse_first"
              : "nearest_wins",
          );
        }
        configuredWhId = String(prof.default_fulfillment_warehouse_id || "");
        setDefaultWarehouseId(configuredWhId);
      }

      const warehouseHubs = storeList.filter((s) => s.location_role === "warehouse" || s.location_role === "dark_store");
      let targetStoreId = explicitStoreId || storeId || "";
      if (!targetStoreId || !warehouseHubs.some((w) => w.id === targetStoreId)) {
        targetStoreId =
          configuredWhId && warehouseHubs.some((w) => w.id === configuredWhId)
            ? configuredWhId
            : warehouseHubs[0]?.id || "";
      }
      if (!targetStoreId) {
        setStoreId(null);
        setDepartments([]);
        setHubView("directory");
        return;
      }
      setStoreId(targetStoreId);

      const res = await fetch(`/api/v1/stores/${targetStoreId}/warehouse/departments`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = await res.json();
        const matchedLoc = storeList.find((s) => s.id === targetStoreId);
        setBranch({ ...(matchedLoc ?? {}), ...(body.data?.branch ?? { id: targetStoreId, name: "", code: "" }) });
        setDepartments(body.data?.departments ?? []);
        if (body.data?.stats) setStats(body.data.stats);
        setNeedingPrinter(body.data?.departments_needing_printer ?? []);
        setPrinters(body.data?.printers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  const loadRouting = useCallback(async (targetStoreId?: string) => {
    const id = targetStoreId || storeId;
    if (!id) return null;
    setLoadingRouting(true);
    try {
      const res = await fetch(`/api/v1/stores/${id}/warehouse/routing`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = await res.json();
        const cats = (body.data?.categories ?? []) as RoutingCategory[];
        const prods = (body.data?.products ?? []) as RoutingProduct[];
        const depts = (body.data?.departments ?? []) as WarehouseDepartment[];
        setRoutingCategories(cats);
        setRoutingProducts(prods);
        if (depts.length > 0 || body.data?.departments) setDepartments(depts);
        return { categories: cats, products: prods, departments: depts };
      }
      return null;
    } finally {
      setLoadingRouting(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadDepartments();
  }, [loadDepartments]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("create") === "1") {
      openCreateWarehouse();
    }
    const whIdParam = params.get("warehouse_id");
    if (whIdParam) {
      setStoreId(whIdParam);
      setHubView("workspace");
      void loadDepartments(whIdParam);
    }
    const tabParam = params.get("tab");
    if (tabParam === "pick_list" || tabParam === "condition_buckets" || tabParam === "transfers") {
      setActiveTab(tabParam);
      setHubView("workspace");
    } else if (tabParam === "routing" || tabParam === "bins_putaway" || tabParam === "departments") {
      setActiveTab("departments");
      setHubView("workspace");
    }
  }, []);

  function openWarehouseWorkspace(targetWhId: string, nextTab: "departments" | WarehouseSubTab = "departments") {
    setStoreId(targetWhId);
    setActiveTab(nextTab);
    setHubView("workspace");
    void loadDepartments(targetWhId);
  }

  function openCreateWarehouse(presetType: "in_store_hub" | "warehouse" = "warehouse") {
    const firstRetail = locations.find((l) => l.location_role !== "warehouse" && l.location_role !== "dark_store");
    setEditingWh(null);
    setWhType(presetType);
    setWhLinkedStoreIds(presetType === "in_store_hub" && firstRetail?.id ? [firstRetail.id] : []);
    setWhName(presetType === "in_store_hub" && firstRetail ? `${firstRetail.name} Backroom` : "");
    setWhCode("");
    setWhFormat(
      presetType === "in_store_hub"
        ? "In-Store Backroom & Fulfillment Hub"
        : "Central Distribution & Fulfillment Warehouse",
    );
    setWhCapacity("");
    setWhManager("");
    setWhAddress(presetType === "in_store_hub" ? (firstRetail?.address_line || "") : "");
    const fallbackCity = process.env.NEXT_PUBLIC_DEFAULT_CITY?.trim() || "";
    setWhCity(presetType === "in_store_hub" ? (firstRetail?.city || fallbackCity) : fallbackCity);
    setWhState(presetType === "in_store_hub" ? (firstRetail?.state_code || "KA") : "KA");
    setWhPincode(presetType === "in_store_hub" ? (firstRetail?.pincode || "") : "");
    setWhLat(typeof firstRetail?.lat === "number" && presetType === "in_store_hub" ? firstRetail.lat : 12.9716);
    setWhLng(typeof firstRetail?.lng === "number" && presetType === "in_store_hub" ? firstRetail.lng : 77.5946);
    setWhOpenTime("07:00");
    setWhCloseTime("22:00");
    setWhRadiusKm("10");
    setWhPincodes("");
    setWhMaxConcurrentOrders("");
    setWhRoutingPriority("100");
    setWhNotes("");
    setWhLegalEntityId("");
    setWhCloneCatalog(true);
    setWhAcceptsOnline(false);
    setWhStarterDepts(["Main Dispatch", "Cold Storage", "Fresh Produce"]);
    setWhError(null);
    setWhModalOpen(true);
  }

  function openEditWarehouse(wh: BranchMeta) {
    setEditingWh(wh);
    const explicitType = wh.warehouse_type === "in_store_hub" ? "in_store_hub" : "warehouse";
    setWhType(explicitType);
    const ids = Array.isArray((wh as any).linked_store_ids)
      ? (wh as any).linked_store_ids
      : Array.isArray((wh as any).linked_stores)
        ? (wh as any).linked_stores.map((s: any) => s.id)
        : [];
    setWhLinkedStoreIds(explicitType === "in_store_hub" ? ids.slice(0, 1) : ids);
    setWhAcceptsOnline(Boolean(wh.accepts_online_orders));
    setWhAutoApproveTransfers(Boolean(wh.auto_approve_transfers));
    setWhName(wh.name || "");
    setWhCode(wh.code || "");
    setWhFormat(wh.format || "Central Distribution & Micro-Fulfillment Warehouse");
    setWhCapacity(wh.capacity || "");
    setWhManager(wh.manager || "");
    setWhAddress(wh.address_line || "");
    setWhCity(wh.city || "");
    setWhState(wh.state_code || "KA");
    setWhPincode(wh.pincode || "");
    setWhLat(typeof wh.lat === "number" && Number.isFinite(wh.lat) ? wh.lat : 12.9716);
    setWhLng(typeof wh.lng === "number" && Number.isFinite(wh.lng) ? wh.lng : 77.5946);
    setWhOpenTime(
      wh.open_time ||
        wh.opening_time ||
        wh.settings?.warehouse?.open_time ||
        wh.settings?.opening_time ||
        "07:00",
    );
    setWhCloseTime(
      wh.close_time ||
        wh.closing_time ||
        wh.settings?.warehouse?.close_time ||
        wh.settings?.closing_time ||
        "22:00",
    );
    const resolvedRadius =
      wh.service_radius_km ??
      wh.delivery_radius_km ??
      wh.settings?.warehouse?.delivery_radius_km ??
      wh.settings?.delivery_radius_km;
    setWhRadiusKm(
      resolvedRadius != null && Number.isFinite(Number(resolvedRadius)) && Number(resolvedRadius) > 0
        ? String(resolvedRadius)
        : "",
    );
    setWhPincodes(
      formatWarehousePincodes(
        wh.serviceable_pincodes ??
          wh.settings?.warehouse?.serviceable_pincodes ??
          wh.settings?.serviceable_pincodes,
      ),
    );
    setWhMaxConcurrentOrders(
      wh.max_concurrent_orders != null && Number.isFinite(Number(wh.max_concurrent_orders))
        ? String(wh.max_concurrent_orders)
        : "",
    );
    setWhRoutingPriority(
      wh.online_routing_priority != null && Number.isFinite(Number(wh.online_routing_priority))
        ? String(wh.online_routing_priority)
        : "100",
    );
    setWhNotes(wh.service_area_notes || "");
    setWhLegalEntityId(wh.legal_entity_id || "");
    setWhCloneCatalog(false);
    setWhError(null);
    setWhModalOpen(true);
  }

  async function saveWarehouseHub(e: FormEvent) {
    e.preventDefault();
    if (!whName.trim()) {
      setWhError("Warehouse name is required.");
      return;
    }
    setSavingWh(true);
    setWhError(null);
    try {
      const parsedRadius =
        whRadiusKm.trim() !== "" && Number.isFinite(Number(whRadiusKm)) && Number(whRadiusKm) > 0
          ? Number(whRadiusKm)
          : null;
      const parsedPincodes = parseWarehousePincodes(whPincodes);
      const parsedMaxConcurrent =
        whMaxConcurrentOrders.trim() !== "" &&
        Number.isFinite(Number(whMaxConcurrentOrders)) &&
        Number(whMaxConcurrentOrders) >= 1
          ? Math.floor(Number(whMaxConcurrentOrders))
          : null;
      const parsedPriority =
        whRoutingPriority.trim() !== "" && Number.isFinite(Number(whRoutingPriority))
          ? Math.min(999, Math.max(1, Math.floor(Number(whRoutingPriority))))
          : 100;
      const cleanOpen = whOpenTime || "07:00";
      const cleanClose = whCloseTime || "22:00";

      const payload = {
        name: whName.trim(),
        code: whCode.trim() || undefined,
        location_role: "warehouse",
        warehouse_type: whType,
        linked_store_ids: whType === "in_store_hub" ? whLinkedStoreIds.slice(0, 1) : whLinkedStoreIds,
        accepts_online_orders: whAcceptsOnline,
        auto_approve_transfers: whAutoApproveTransfers,
        format: whFormat.trim() || null,
        capacity: whCapacity.trim() || null,
        manager: whManager.trim() || null,
        address_line: whAddress.trim() || null,
        city: whCity.trim() || null,
        state_code: whState.trim() || "KA",
        pincode: whPincode.trim() || null,
        lat: Number.isFinite(whLat) ? whLat : null,
        lng: Number.isFinite(whLng) ? whLng : null,
        opening_time: cleanOpen,
        closing_time: cleanClose,
        open_time: cleanOpen,
        close_time: cleanClose,
        service_radius_km: parsedRadius,
        delivery_radius_km: parsedRadius,
        serviceable_pincodes: parsedPincodes,
        max_concurrent_orders: parsedMaxConcurrent,
        online_routing_priority: parsedPriority,
        service_area_notes: whNotes.trim() || null,
        legal_entity_id: whLegalEntityId || null,
        settings: {
          ...(editingWh?.settings ?? {}),
          opening_time: cleanOpen,
          closing_time: cleanClose,
          delivery_radius_km: parsedRadius,
          serviceable_pincodes: parsedPincodes,
          warehouse: {
            ...(editingWh?.settings?.warehouse ?? {}),
            open_time: cleanOpen,
            close_time: cleanClose,
            delivery_radius_km: parsedRadius,
            serviceable_pincodes: parsedPincodes,
          },
        },
        clone_catalog: !editingWh && whCloneCatalog,
        departments: !editingWh ? whStarterDepts : undefined,
      };
      const url = editingWh ? `/api/v1/stores/${editingWh.id}` : "/api/v1/stores";
      const method = editingWh ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: { Accept: "application/json", "Content-Type": "application/json", "X-XSRF-TOKEN": csrf() },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setWhError(body?.error?.message || "Could not save warehouse location.");
        return;
      }
      const savedId = String(body?.data?.id || editingWh?.id || storeId || "");
      setWhModalOpen(false);
      showToast(editingWh ? "Warehouse updated." : "Warehouse created with starter departments & ready for stock receipt.", "ok");
      if (savedId) {
        setStoreId(savedId);
        setHubView("workspace");
        await loadDepartments(savedId);
      } else {
        await loadDepartments();
      }
    } finally {
      setSavingWh(false);
    }
  }

  function openCreateDepartment() {
    setEditingDept(null);
    setDeptName("");
    setCounterName("");
    setDeptCode("");
    setDeptZone("");
    setDeptSortOrder(departments.length);
    setDeptActive(true);
    setDeptDefault(departments.length === 0);
    setDeptAcceptsPos(true);
    setDeptAcceptsOnline(true);
    setDeptPrinterId("");
    setDeptBackupPrinterId("");
    setDeptError(null);
    setDeptModalOpen(true);
  }

  function openEditDepartment(dept: WarehouseDepartment) {
    setEditingDept(dept);
    setDeptName(dept.name);
    setCounterName(dept.counter_name);
    setDeptCode(dept.code || "");
    setDeptZone(dept.zone || "");
    setDeptSortOrder(dept.sort_order ?? 0);
    setDeptActive(dept.is_active);
    setDeptDefault(dept.is_default);
    setDeptAcceptsPos(dept.accepts_pos);
    setDeptAcceptsOnline(dept.accepts_online);
    setDeptPrinterId(dept.printer_id || "");
    setDeptBackupPrinterId(dept.backup_printer_id || "");
    setDeptError(null);
    setDeptModalOpen(true);
  }

  async function saveDepartment(e?: FormEvent, openRoutingAfter = false) {
    if (e) e.preventDefault();
    if (!storeId) return;
    const cleanName = deptName.trim();
    const cleanCounter = counterName.trim() || cleanName;
    if (!cleanName || !cleanCounter) {
      setDeptError("Department name and counter name are required.");
      return;
    }

    setSavingDept(true);
    setDeptError(null);
    try {
      const url = editingDept
        ? `/api/v1/stores/${storeId}/warehouse/departments/${editingDept.id}`
        : `/api/v1/stores/${storeId}/warehouse/departments`;
      const res = await fetch(url, {
        method: editingDept ? "PUT" : "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          name: cleanName,
          counter_name: cleanCounter,
          code: deptCode.trim() ? deptCode.trim().toUpperCase() : null,
          zone: deptZone.trim() || null,
          sort_order: Number(deptSortOrder) || 0,
          is_active: deptActive,
          is_default: deptDefault,
          accepts_pos: deptAcceptsPos,
          accepts_online: deptAcceptsOnline,
          printer_id: deptPrinterId || null,
          backup_printer_id: deptBackupPrinterId || null,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setDeptError(body?.error?.message ?? "Could not save warehouse department.");
        return;
      }

      const savedDept: WarehouseDepartment | null = body?.data ?? null;
      setDeptModalOpen(false);
      showToast(editingDept ? "Department updated." : "Warehouse department created.");
      await loadDepartments(storeId);
      if (openRoutingAfter && savedDept) {
        await openRouteProductsModal(savedDept);
      }
    } catch {
      setDeptError("Failed to save warehouse department.");
    } finally {
      setSavingDept(false);
    }
  }

  async function openRouteProductsModal(dept: WarehouseDepartment) {
    setRouteModalDept(dept);
    setRouteTab("categories");
    setRouteSearch("");
    setSelectedCategoryIds(dept.category_ids ?? []);
    setSelectedProductIds(dept.product_ids ?? []);
    if (storeId) {
      const fresh = await loadRouting(storeId);
      if (fresh) {
        const latestDept = fresh.departments.find((d) => d.id === dept.id);
        if (latestDept) {
          setRouteModalDept(latestDept);
          setSelectedCategoryIds(latestDept.category_ids ?? []);
          setSelectedProductIds(latestDept.product_ids ?? []);
        }
        if (fresh.categories.length === 0 && fresh.products.length > 0) {
          setRouteTab("products");
        }
      }
    }
  }

  async function saveDepartmentRouting() {
    if (!storeId || !routeModalDept) return;
    setSavingRoute(true);
    try {
      const res = await fetch(`/api/v1/stores/${storeId}/warehouse/departments/${routeModalDept.id}/routing`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          category_ids: selectedCategoryIds,
          product_ids: selectedProductIds,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        showToast(body?.error?.message ?? "Could not update product routing.", "error");
        return;
      }
      setRouteModalDept(null);
      showToast(`Routing assigned to ${routeModalDept.counter_name}.`);
      await Promise.all([loadDepartments(storeId), loadRouting(storeId)]);
    } finally {
      setSavingRoute(false);
    }
  }

  async function confirmDeleteDepartment() {
    if (!storeId || !deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/stores/${storeId}/warehouse/departments/${deleteTarget.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": csrf() },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        showToast(body?.error?.message ?? "Could not delete department.", "error");
        return;
      }
      setDeleteTarget(null);
      showToast("Warehouse department removed.");
      await loadDepartments(storeId);
    } finally {
      setDeleting(false);
    }
  }

  // Modal filtered categories & products
  const modalFilteredCategories = useMemo(() => {
    const q = routeSearch.trim().toLowerCase();
    return routingCategories.filter((c) => !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q));
  }, [routingCategories, routeSearch]);

  const modalFilteredProducts = useMemo(() => {
    const q = routeSearch.trim().toLowerCase();
    return routingProducts.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.category_name || "").toLowerCase().includes(q),
    );
  }, [routingProducts, routeSearch]);

  const itemsViaSelectedCategories = useMemo(() => {
    const catSet = new Set(selectedCategoryIds);
    return routingCategories
      .filter((c) => catSet.has(c.id))
      .reduce((acc, c) => acc + (c.items_count || 0), 0);
  }, [routingCategories, selectedCategoryIds]);

  const warehouseLocations = useMemo(
    () => locations.filter((l) => l.location_role === "warehouse" || l.location_role === "dark_store"),
    [locations],
  );
  const retailStoreLocations = useMemo(
    () => locations.filter((l) => l.location_role !== "warehouse" && l.location_role !== "dark_store"),
    [locations],
  );
  const isInStoreHub = (w: BranchMeta) => w.warehouse_type === "in_store_hub";

  const getLinkedStoresList = (w: BranchMeta): Array<{ id: string; name: string; code?: string }> => {
    const raw = (w as any).linked_stores;
    if (Array.isArray(raw) && raw.length > 0) return raw;
    const ids = Array.isArray(w.linked_store_ids) ? w.linked_store_ids : w.linked_store_id ? [w.linked_store_id] : [];
    return ids
      .map((id) => retailStoreLocations.find((s) => s.id === id))
      .filter((s): s is BranchMeta => Boolean(s))
      .map((s) => ({ id: s.id, name: s.name, code: s.code }));
  };

  const filteredDirectoryWarehouses = useMemo(() => {
    const q = dirSearch.trim().toLowerCase();
    return warehouseLocations.filter((w) => {
      const kind = isInStoreHub(w) ? "in_store_hub" : "warehouse";
      if (dirFilter !== "all" && kind !== dirFilter) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        (w.code || "").toLowerCase().includes(q) ||
        (w.city || "").toLowerCase().includes(q) ||
        (w.linked_store_name || "").toLowerCase().includes(q) ||
        (w.operator_name || "").toLowerCase().includes(q)
      );
    });
  }, [warehouseLocations, dirFilter, dirSearch]);
  const currentLocationMeta = useMemo(
    () => warehouseLocations.find((l) => l.id === storeId) ?? branch,
    [warehouseLocations, storeId, branch],
  );
  const selectedModalPrinter = useMemo(() => printers.find((p) => p.id === deptPrinterId) ?? null, [printers, deptPrinterId]);

  const filteredQuickRestockItems = useMemo(() => {
    const q = quickRestockSearch.trim().toLowerCase();
    return quickRestockItems.filter(
      (item) =>
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (item.category || "").toLowerCase().includes(q),
    );
  }, [quickRestockItems, quickRestockSearch]);

  const quickRestockSelectedLines = useMemo(() => {
    const out: Array<{ item: QuickRestockItem; qty: number }> = [];
    for (const item of quickRestockItems) {
      const raw = quickRestockQtys[item.id];
      if (!raw) continue;
      const qty = Number(raw);
      if (Number.isFinite(qty) && qty > 0) {
        out.push({ item, qty: Math.min(qty, item.available) });
      }
    }
    return out;
  }, [quickRestockItems, quickRestockQtys]);

  const quickRestockTotalUnits = useMemo(
    () => quickRestockSelectedLines.reduce((sum, l) => sum + l.qty, 0),
    [quickRestockSelectedLines],
  );

  async function openQuickRestockModal(wh: BranchMeta) {
    const targetStore = getLinkedStoresList(wh)[0] ?? null;
    if (!targetStore) {
      notify.error("Link a retail store to this in-store backroom first.");
      return;
    }
    setQuickRestockWh(wh);
    setQuickRestockTargetStore(targetStore);
    setQuickRestockItems([]);
    setQuickRestockQtys({});
    setQuickRestockSearch("");
    setQuickRestockNotes("");
    setQuickRestockError(null);
    setQuickRestockLoading(true);
    try {
      const res = await fetch(`/api/v1/stores/${wh.id}/items`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setQuickRestockError(body?.error?.message || "Could not load backroom stock items.");
        return;
      }
      const rawList = Array.isArray(body?.data)
        ? body.data
        : Array.isArray(body?.data?.items)
          ? body.data.items
          : [];
      const inStock: QuickRestockItem[] = rawList
        .map((row: any): QuickRestockItem => {
          const onHand = Number(row.on_hand ?? 0);
          const reserved = Number(row.reserved ?? 0);
          const available =
            row.available != null ? Number(row.available) : Math.max(0, onHand - reserved);
          return {
            id: String(row.id),
            sku: String(row.sku || ""),
            name: String(row.name || row.sku || "Item"),
            on_hand: Number.isFinite(onHand) ? onHand : 0,
            available: Number.isFinite(available) ? Math.max(0, available) : 0,
            unit: row.unit_short || row.unit || null,
            category: row.category || null,
          };
        })
        .filter((item: QuickRestockItem) => item.available > 0);
      setQuickRestockItems(inStock);
    } catch {
      setQuickRestockError("Network error while loading backroom items.");
    } finally {
      setQuickRestockLoading(false);
    }
  }

  function toggleQuickRestockItem(item: QuickRestockItem) {
    setQuickRestockQtys((prev) => {
      const next = { ...prev };
      const current = Number(next[item.id] || 0);
      if (current > 0) {
        delete next[item.id];
      } else {
        const defaultQty = item.available >= 1 ? 1 : item.available;
        next[item.id] = String(defaultQty);
      }
      return next;
    });
  }

  function updateQuickRestockQty(item: QuickRestockItem, raw: string) {
    setQuickRestockQtys((prev) => {
      const next = { ...prev };
      if (raw.trim() === "") {
        delete next[item.id];
        return next;
      }
      const parsed = Number(raw);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        delete next[item.id];
        return next;
      }
      const capped = Math.min(parsed, item.available);
      next[item.id] = String(capped);
      return next;
    });
  }

  function stepQuickRestockQty(item: QuickRestockItem, delta: number) {
    const current = Number(quickRestockQtys[item.id] || 0);
    const nextVal = Math.round((current + delta) * 1000) / 1000;
    if (nextVal <= 0) {
      updateQuickRestockQty(item, "");
    } else {
      updateQuickRestockQty(item, String(Math.min(nextVal, item.available)));
    }
  }

  async function submitQuickRestock() {
    if (!quickRestockWh || !quickRestockTargetStore) return;
    if (quickRestockSelectedLines.length === 0) {
      setQuickRestockError("Select at least one item and restock quantity.");
      return;
    }
    setQuickRestockSubmitting(true);
    setQuickRestockError(null);
    try {
      const res = await fetch(`/api/v1/warehouses/${quickRestockWh.id}/quick-restock`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": csrf(),
        },
        body: JSON.stringify({
          target_store_id: quickRestockTargetStore.id,
          lines: quickRestockSelectedLines.map((line) => ({
            store_item_id: line.item.id,
            qty: line.qty,
          })),
          notes: quickRestockNotes.trim() || undefined,
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const msg = body?.error?.message || body?.message || "Could not complete quick restock.";
        setQuickRestockError(msg);
        notify.error(msg);
        return;
      }
      const transferNumber =
        body?.data?.transfer_number ||
        body?.data?.transfer?.transfer_number ||
        body?.transfer_number ||
        "";
      const lineCount = quickRestockSelectedLines.length;
      const targetName = quickRestockTargetStore.name;
      notify.success(
        transferNumber
          ? `Restocked ${targetName} (${lineCount} ${lineCount === 1 ? "item" : "items"}) — Transfer ${transferNumber}`
          : `Restocked ${targetName} (${lineCount} ${lineCount === 1 ? "item" : "items"}) from ${quickRestockWh.name}.`,
      );
      setQuickRestockWh(null);
      setQuickRestockTargetStore(null);
      await loadDepartments(storeId ?? undefined);
    } catch {
      const msg = "Network error while submitting quick restock.";
      setQuickRestockError(msg);
      notify.error(msg);
    } finally {
      setQuickRestockSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">

      {/* ====================================================================
          VIEW A: WAREHOUSE HUB CARDS DIRECTORY (In-House & Outsourced Hubs)
         ==================================================================== */}
      {hubView === "directory" ? (
        <div className="space-y-5">
          {/* Directory Header (unified page header + compact KPI chips) */}
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex min-w-0 flex-1 items-start gap-4">
              <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
                <Warehouse size={22} strokeWidth={1.9} />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">Warehouses</h1>
                <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">
                  Manage your warehouses, store links, online order eligibility, transfer auto-approval, and departments.
                </p>
                <HeaderKpiChips
                  chips={[
                    {
                      label: "total warehouses",
                      value: warehouseLocations.length,
                      icon: <Warehouse size={12} />,
                      tone: "neutral",
                    },
                    {
                      label: "in-store backrooms",
                      value: warehouseLocations.filter((w) => isInStoreHub(w)).length,
                      icon: <Store size={12} />,
                      tone: "ok",
                    },
                    {
                      label: "standalone warehouses",
                      value: warehouseLocations.filter((w) => !isInStoreHub(w)).length,
                      icon: <Building2 size={12} />,
                      tone: "warn",
                    },
                    {
                      label: "departments",
                      value: warehouseLocations.reduce((acc, w) => acc + (w.departments_count ?? 0), 0),
                      icon: <Layers size={12} />,
                      tone: "accent",
                    },
                  ]}
                />
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
              <button
                type="button"
                onClick={() => openCreateWarehouse("warehouse")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
              >
                <Plus size={15} />
                Create Warehouse
              </button>
            </div>
          </div>

          {/* Compact Online Order Fulfillment Routing Status Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-2xs">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex size-6 items-center justify-center rounded-lg bg-accent-soft text-accent">
                <Route size={13} />
              </span>
              <span className="font-semibold text-ink">Online Order Routing:</span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
                <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
                {fulfillmentSource === "warehouses"
                  ? "Warehouses Only"
                  : fulfillmentSource === "smart_auto"
                    ? "Smart Auto — Stores & Warehouses"
                    : "Retail Stores Only"}
              </span>
              {fulfillmentSource === "smart_auto" ? (
                <span className="rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                  {smartAutoPreference === "warehouse_first"
                    ? "Prefer nearby Warehouse first"
                    : "Nearest location wins"}
                </span>
              ) : null}
              {fulfillmentSource !== "stores" && defaultWarehouseId && (
                <span className="text-[11px] text-muted">
                  Primary hub:{" "}
                  <strong className="text-ink">
                    {warehouseLocations.find((w) => w.id === defaultWarehouseId)?.name || defaultWarehouseId}
                  </strong>
                </span>
              )}
            </div>
            <Link
              href="/settings#online-routing"
              className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
            >
              Configure in Store Settings
              <ArrowRight size={13} />
            </Link>
          </div>

          {/* Search & Ownership Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
            <div className="inline-flex rounded-xl border border-line bg-bg p-1">
              {(
                [
                  ["all", `All Warehouses (${warehouseLocations.length})`],
                  ["in_store_hub", "In-Store Backroom (Hub)"],
                  ["warehouse", "Standalone / Central"],
                ] as const
              ).map(([fk, flabel]) => (
                <button
                  key={fk}
                  type="button"
                  onClick={() => setDirFilter(fk)}
                  className={`h-8 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                    dirFilter === fk ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  {flabel}
                </button>
              ))}
            </div>

            <div className="relative flex-1 max-w-sm">
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={dirSearch}
                onChange={(e) => setDirSearch(e.target.value)}
                placeholder="Search warehouse, code, city, linked store..."
                className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
          </div>

          {/* Warehouse Hub Cards Grid */}
          {loading && warehouseLocations.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-12 text-center text-muted">
              <RefreshCw size={20} className="mx-auto animate-spin text-accent" />
              <p className="mt-2 text-xs font-medium">Loading warehouse network...</p>
            </div>
          ) : filteredDirectoryWarehouses.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center space-y-4 shadow-2xs">
              <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-accent/10 text-accent">
                <Warehouse size={26} />
              </div>
              <div>
                <h2 className="text-base font-semibold text-ink">
                  {warehouseLocations.length === 0 ? "No warehouses created yet" : "No warehouses match this filter"}
                </h2>
                <p className="mx-auto mt-1 max-w-md text-xs text-muted">
                  Create an In-Store Backroom (Hub) inside one of your retail stores, or add a Standalone / Central Warehouse for bulk stock and multi-store fulfillment. Retail stores are managed under Branches.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => openCreateWarehouse("in_store_hub")}
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl border border-indigo-200 bg-indigo-50 px-4 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer"
                >
                  <Store size={14} />
                  Create In-Store Backroom
                </button>
                <button
                  type="button"
                  onClick={() => openCreateWarehouse("warehouse")}
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
                >
                  <Building2 size={14} />
                  Create Standalone Warehouse
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {filteredDirectoryWarehouses.map((wh) => {
                const isInHouse = isInStoreHub(wh);
                const isPrimaryRoutingTarget = defaultWarehouseId === wh.id;
                const linkedStores = getLinkedStoresList(wh);
                const primaryLinkedStore = linkedStores[0] ?? null;
                return (
                  <article
                    key={wh.id}
                    className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-surface shadow-xs transition hover:border-accent/45 hover:shadow-md"
                  >
                    {/* Top Accent Stripe */}
                    <div
                      className={`h-1.5 w-full ${
                        isInHouse
                          ? "bg-gradient-to-r from-indigo-500 to-sky-500"
                          : "bg-gradient-to-r from-orange-500 to-amber-500"
                      }`}
                    />

                    <div className="p-5 space-y-4">
                      {/* Title Row + Ownership Pill */}
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`flex size-11 shrink-0 items-center justify-center rounded-xl border ${
                              isInHouse
                                ? "border-indigo-200 bg-indigo-50 text-indigo-600"
                                : "border-orange-200 bg-orange-50 text-orange-600"
                            }`}
                          >
                            {isInHouse ? <Store size={20} /> : <Warehouse size={20} />}
                          </div>
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <h3 className="truncate text-[15px] font-semibold text-ink">{wh.name}</h3>
                              {wh.code && (
                                <span className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted">
                                  {wh.code}
                                </span>
                              )}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5">
                              {isInHouse ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-200">
                                  In-Store Backroom (Hub)
                                  {primaryLinkedStore ? ` · ${primaryLinkedStore.name}` : ""}
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10.5px] font-semibold text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/50 dark:text-amber-200">
                                  Standalone / Central Warehouse
                                  {linkedStores.length > 0
                                    ? ` · ${linkedStores.length} linked store${linkedStores.length === 1 ? "" : "s"}`
                                    : ""}
                                </span>
                              )}
                              {isPrimaryRoutingTarget && (
                                <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-200">
                                  Primary Hub
                                </span>
                              )}
                            </div>
                            {!isInHouse && getLinkedStoresList(wh).length > 0 ? (
                              <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                {getLinkedStoresList(wh).slice(0, 3).map((ls) => (
                                  <span
                                    key={ls.id}
                                    className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-medium text-muted"
                                  >
                                    <Store size={9.5} />
                                    {ls.name}
                                  </span>
                                ))}
                                {getLinkedStoresList(wh).length > 3 ? (
                                  <span className="text-[10px] font-semibold text-muted">
                                    +{getLinkedStoresList(wh).length - 3} more
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>

                      {/* 3 Telemetry Metrics Inside Card */}
                      <div className="grid grid-cols-3 gap-2 rounded-xl border border-line bg-bg/70 p-2.5 text-center">
                        <div>
                          <div className="num text-sm font-bold text-ink">{wh.departments_count ?? 0}</div>
                          <div className="text-[10px] font-medium text-muted">Depts</div>
                        </div>
                        <div>
                          <div className="num text-sm font-bold text-ink">{wh.routed_categories_count ?? 0}</div>
                          <div className="text-[10px] font-medium text-muted">Routed</div>
                        </div>
                        <div>
                          <div className="num text-sm font-bold text-accent">{wh.open_orders_count ?? 0}</div>
                          <div className="text-[10px] font-medium text-muted">Orders</div>
                        </div>
                      </div>

                      {/* Address & Ops Meta */}
                      <div className="space-y-1.5 text-[11.5px] text-muted">
                        <div className="flex items-center gap-1.5">
                          <MapPin size={12} className="shrink-0 text-muted" />
                          <span className="truncate">
                            {[wh.address_line, wh.city, wh.pincode].filter(Boolean).join(", ") || "Location coordinates configured"}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2.5">
                          {wh.manager && <span>Manager: <strong className="text-ink">{wh.manager}</strong></span>}
                          {wh.capacity && <span>Capacity: <strong className="text-ink">{wh.capacity}</strong></span>}
                          {(wh.open_time || wh.opening_time) && (wh.close_time || wh.closing_time) && (
                            <span className="inline-flex items-center gap-1">
                              <Clock size={11} />
                              {wh.open_time || wh.opening_time}–{wh.close_time || wh.closing_time}
                            </span>
                          )}
                          {(wh.service_radius_km ?? wh.delivery_radius_km ?? wh.settings?.warehouse?.delivery_radius_km) ? (
                            <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-semibold text-accent">
                              {wh.service_radius_km ?? wh.delivery_radius_km ?? wh.settings?.warehouse?.delivery_radius_km} km
                            </span>
                          ) : null}
                          <span
                            className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                              wh.accepts_online_orders
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300"
                                : "border-line bg-bg text-muted"
                            }`}
                          >
                            {wh.accepts_online_orders ? "Online ON" : "Storage Only"}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Card Footer Actions — 1-Click Quick Restock Shelf + crisp icon actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface-muted/40 px-4 py-3">
                      {isInHouse && primaryLinkedStore ? (
                        <button
                          type="button"
                          onClick={() => void openQuickRestockModal(wh)}
                          title={`Move items from ${wh.name} to ${primaryLinkedStore.name} shelf in 1 click`}
                          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-[11.5px] font-semibold text-white shadow-2xs transition hover:bg-emerald-700"
                        >
                          <Zap size={13} />
                          <span>Quick Restock Shelf</span>
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-muted">
                          Quick actions
                        </span>
                      )}
                      <div className="flex items-center gap-1.5">
                        <Link
                          href={`/inventory/warehouses/${wh.id}`}
                          title={`Open ${wh.name} Inventory Items`}
                          aria-label={`Open ${wh.name} Inventory Items`}
                          className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-accent/30 bg-accent-soft text-accent transition hover:bg-accent hover:text-accent-ink"
                        >
                          <Boxes size={15} />
                        </Link>
                        <button
                          type="button"
                          title={`Manage Departments & Routing for ${wh.name}`}
                          aria-label={`Manage Departments & Routing for ${wh.name}`}
                          onClick={() => openWarehouseWorkspace(wh.id, "departments")}
                          className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 transition hover:bg-sky-100 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
                        >
                          <Layers size={15} />
                        </button>
                        <button
                          type="button"
                          title={`Edit ${wh.name}`}
                          aria-label={`Edit ${wh.name}`}
                          onClick={() => openEditWarehouse(wh)}
                          className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-ink transition hover:bg-bg"
                        >
                          <Pencil size={14} />
                        </button>
                        <button
                          type="button"
                          title={`Delete ${wh.name}`}
                          aria-label={`Delete ${wh.name}`}
                          onClick={() => {
                            setDeleteWhError(null);
                            setDeleteWhBlockers([]);
                            setDeleteWhTarget(wh);
                          }}
                          className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-700 transition hover:bg-rose-100 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
      {/* ====================================================================
          VIEW B: WAREHOUSE WORKSPACE (Departments, 3D Model, Routing, Ops)
         ==================================================================== */}
      {/* Header (unified page header + compact KPI chips + only Add department CTA) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setHubView("directory")}
            className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink cursor-pointer"
          >
            <ArrowLeft size={14} />
            <span>All Warehouses</span>
          </button>
          <span className="text-[12.5px] text-faint">/</span>
          <span className="text-[13px] font-medium text-ink">{currentLocationMeta.name || "Workspace"}</span>
        </div>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 flex-1 items-start gap-4">
            <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
              <Warehouse size={22} strokeWidth={1.9} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
                  {currentLocationMeta.name || "Warehouse"}
                </h1>
                {isInStoreHub(currentLocationMeta) ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-700 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-200">
                    <Store size={11} />
                    In-Store Backroom (Hub)
                    {getLinkedStoresList(currentLocationMeta)[0] ? ` · ${getLinkedStoresList(currentLocationMeta)[0].name}` : ""}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-200">
                    <Building2 size={11} />
                    Standalone / Central Warehouse
                    {getLinkedStoresList(currentLocationMeta).length > 0
                      ? ` · ${getLinkedStoresList(currentLocationMeta).length} linked store${getLinkedStoresList(currentLocationMeta).length === 1 ? "" : "s"}`
                      : ""}
                  </span>
                )}
              </div>
              <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">
                Manage fulfillment departments, route categories &amp; SKUs per department, and monitor warehouse dispatch.
              </p>
              <HeaderKpiChips
                chips={[
                  {
                    label: stats.total_departments > stats.active_departments ? `departments (${stats.total_departments} total)` : "departments",
                    value: stats.active_departments,
                    icon: <Warehouse size={12} />,
                    tone: "neutral",
                  },
                  {
                    label: "printers set up",
                    value: `${stats.printers_configured}/${stats.active_departments}`,
                    icon: <Printer size={12} />,
                    tone: stats.printers_configured < stats.active_departments ? "warn" : "ok",
                  },
                  {
                    label: stats.product_overrides > 0 ? `categories routed (${stats.product_overrides} overrides)` : "categories routed",
                    value: stats.categories_routed,
                    icon: <Layers size={12} />,
                    tone: "ok",
                  },
                  {
                    label: branch.code ? `branch · ${branch.code}` : "branch",
                    value: branch.name || "—",
                    icon: <MapPin size={12} />,
                    tone: "info",
                  },
                ]}
              />
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
            {isInStoreHub(currentLocationMeta) && getLinkedStoresList(currentLocationMeta)[0] ? (
              <button
                type="button"
                onClick={() => void openQuickRestockModal(currentLocationMeta)}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-[13px] font-semibold text-white shadow-xs transition hover:bg-emerald-700 cursor-pointer"
              >
                <Zap size={14} />
                Quick Restock Shelf
              </button>
            ) : null}
            <button
              type="button"
              onClick={openCreateDepartment}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
            >
              <Plus size={15} />
              Add department
            </button>
          </div>
        </div>
      </div>

      {/* Workspace Tab Navigation Strip (Departments + Inventory Link) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-2 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: "departments", label: "Departments", icon: Layers },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                className={`inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                  active
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "text-muted hover:bg-surface-muted hover:text-ink"
                }`}
              >
                <Icon size={13} />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
        {storeId ? (
          <Link
            href={`/inventory/warehouses/${storeId}`}
            className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-accent/30 bg-accent-soft px-3 text-xs font-semibold text-accent transition hover:bg-accent hover:text-accent-ink"
          >
            <Boxes size={13} />
            <span>Open Warehouse Inventory</span>
            <ArrowRight size={12} />
          </Link>
        ) : null}
      </div>

      {/* Compact Online Order Fulfillment Routing Status Banner (configured in Store Settings) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex size-6 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <Route size={13} />
          </span>
          <span className="font-semibold text-ink">Online Order Routing:</span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent">
            <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
            {fulfillmentSource === "warehouses"
              ? "Warehouses Only"
              : fulfillmentSource === "smart_auto"
                ? "Smart Auto — Stores & Warehouses"
                : "Retail Stores Only"}
          </span>
          {fulfillmentSource === "smart_auto" ? (
            <span className="rounded-full border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
              {smartAutoPreference === "warehouse_first"
                ? "Prefer nearby Warehouse first"
                : "Nearest location wins"}
            </span>
          ) : null}
          {fulfillmentSource !== "stores" && defaultWarehouseId && (
            <span className="text-[11px] text-muted">
              Target hub:{" "}
              <strong className="text-ink">
                {warehouseLocations.find((w) => w.id === defaultWarehouseId)?.name || defaultWarehouseId}
              </strong>
            </span>
          )}
        </div>
        <Link
          href="/settings#online-routing"
          className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
        >
          Configure in Store Settings
          <ArrowRight size={13} />
        </Link>
      </div>

      {/* Informative Banner */}
      <div className="flex items-start gap-3 rounded-xl border border-sky-200 bg-sky-50 p-4 text-xs text-sky-900 shadow-2xs dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
        <Info size={17} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
        <div className="leading-relaxed">
          <span className="font-semibold text-sky-950 dark:text-sky-100">Route products to the right warehouse department.</span>{" "}
          Use <strong>Route products</strong> on any department card to assign categories (with optional per-product overrides). Configure LAN/USB thermal printers and
          Print Agent under{" "}
          <Link href="/printers" className="font-semibold underline">
            Devices &amp; Channels → Printers
          </Link>
          .
        </div>
      </div>

      {/* Warning Banner when departments need a printer */}
      {needingPrinter.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 shadow-2xs dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-start gap-3">
            <AlertTriangle size={17} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="leading-relaxed">
              <span className="font-semibold text-amber-950 dark:text-amber-100">
                {needingPrinter.length} department(s) need a printer.
              </span>{" "}
              Active departments ({needingPrinter.map((d) => d.counter_name).join(", ")}) need a printer assigned before pick/packing tickets can print automatically.
            </div>
          </div>
          <Link
            href="/printers"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 shadow-2xs hover:bg-amber-50 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100"
          >
            <Printer size={13} />
            Open Printers
            <ExternalLink size={11} />
          </Link>
        </div>
      ) : null}

      {/* TAB 1: DEPARTMENTS */}
      {activeTab === "departments" ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-ink">Warehouse departments</h2>
              <p className="text-xs text-muted">
                {branch.name ? `Fulfillment stations at ${branch.name.toUpperCase()}` : "Fulfillment stations"} — route product categories and assign pick/pack printers.
              </p>
            </div>
          </div>

          {loading ? (
            <div className="rounded-xl border border-line bg-surface p-10 text-center text-muted">
              <RefreshCw size={18} className="mx-auto animate-spin text-accent" />
              <p className="mt-2 text-xs">Loading warehouse departments...</p>
            </div>
          ) : departments.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line bg-surface p-10 text-center">
              <Warehouse size={26} className="mx-auto text-muted/60" />
              <p className="mt-2 text-sm font-semibold text-ink">No warehouse departments yet</p>
              <p className="mt-1 text-xs text-muted">
                Create departments like Main Warehouse, Cold Storage, Fresh Produce, or Electronics Dispatch.
              </p>
              <button
                type="button"
                onClick={openCreateDepartment}
                className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-lg bg-orange-600 px-3.5 text-xs font-semibold text-white hover:bg-orange-700 cursor-pointer"
              >
                <Plus size={14} />
                Add department
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {departments.map((dept) => (
                <article
                  key={dept.id}
                  className={`flex flex-col justify-between rounded-2xl border bg-surface p-4 shadow-xs transition-shadow hover:shadow-sm ${
                    dept.is_active ? "border-line" : "border-line opacity-75"
                  }`}
                >
                  <div>
                    {/* Top Row */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-3 min-w-0">
                        <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-orange-200/80 bg-orange-50 text-orange-600 dark:border-orange-900/50 dark:bg-orange-950/40 dark:text-orange-400">
                          <Warehouse size={18} />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h3 className="truncate text-sm font-semibold text-ink">{dept.name}</h3>
                            {dept.is_default ? (
                              <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                                Default
                              </span>
                            ) : null}
                            {!dept.is_active ? (
                              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                Inactive
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-[11.5px] text-muted">
                            Counter name: <span className="font-semibold text-ink">{dept.counter_name}</span>
                          </p>
                          <p className="mt-0.5 text-[11px] text-muted">
                            {dept.categories_count} {dept.categories_count === 1 ? "category" : "categories"} ·{" "}
                            {dept.product_overrides_count} {dept.product_overrides_count === 1 ? "product override" : "product overrides"}
                            {dept.routed_products_count > 0 ? ` · ${dept.routed_products_count} items` : ""}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {dept.code ? (
                          <span className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-semibold text-muted dark:bg-slate-800">
                            {dept.code}
                          </span>
                        ) : null}
                        <Link
                          href={`/store-display?store_id=${encodeURIComponent(storeId ?? "")}&department=${encodeURIComponent(dept.id)}`}
                          target="_blank"
                          className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-blue-600 hover:underline dark:text-blue-400"
                          title="Open Store Display filtered to this department"
                        >
                          <span>SDS</span>
                          <ExternalLink size={10} />
                        </Link>
                      </div>
                    </div>

                    {/* Zone + Channels micro row */}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                      {dept.zone ? (
                        <span className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                          <MapPin size={10} />
                          {dept.zone}
                        </span>
                      ) : null}
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                          dept.accepts_pos
                            ? "border-emerald-200/80 bg-emerald-50/70 text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-300"
                            : "border-line bg-bg text-muted line-through"
                        }`}
                      >
                        POS
                      </span>
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${
                          dept.accepts_online
                            ? "border-sky-200/80 bg-sky-50/70 text-sky-700 dark:border-sky-900/50 dark:bg-sky-950/30 dark:text-sky-300"
                            : "border-line bg-bg text-muted line-through"
                        }`}
                      >
                        Online &amp; Kiosk
                      </span>
                    </div>

                    {/* Printer Status Inset Box */}
                    <div className="mt-3 rounded-xl border border-line bg-bg/70 px-3 py-2.5">
                      {dept.printer ? (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className={`size-2 shrink-0 rounded-full ${
                                dept.printer.status === "online" ? "bg-emerald-500" : "bg-amber-400"
                              }`}
                            />
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-xs font-semibold text-ink truncate">
                                <Printer size={12.5} className="shrink-0 text-violet-600 dark:text-violet-400" />
                                <span className="truncate">{dept.printer.name}</span>
                              </div>
                              <div className="text-[10.5px] text-muted">{formatPrinterMeta(dept.printer)}</div>
                            </div>
                          </div>
                          <Link
                            href={`/printers?highlight_dept=${encodeURIComponent(dept.id)}`}
                            className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-orange-600 hover:underline"
                          >
                            Change
                            <ExternalLink size={10} />
                          </Link>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="size-2 shrink-0 rounded-full bg-slate-300 dark:bg-slate-600" />
                            <div>
                              <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                                <Printer size={12.5} className="shrink-0 text-muted/70" />
                                <span>No printer assigned</span>
                              </div>
                              <Link
                                href={`/printers?highlight_dept=${encodeURIComponent(dept.id)}`}
                                className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                              >
                                Assign a printer
                                <ExternalLink size={10} />
                              </Link>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Card Footer Action Buttons */}
                  <div className="mt-4 flex items-center justify-between gap-2 border-t border-line/70 pt-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openEditDepartment(dept)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink hover:bg-surface-muted dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <SlidersHorizontal size={12} className="text-muted" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void openRouteProductsModal(dept)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-orange-600 px-3 text-xs font-semibold text-white shadow-2xs hover:bg-orange-700 cursor-pointer"
                      >
                        <Layers size={12} />
                        Route products
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(dept)}
                      className="inline-flex h-8 items-center rounded-lg px-2 text-xs font-semibold text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30 cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      ) : (
        <WarehouseOpsPanel storeId={storeId} mode={activeTab} />
      )}
        </>
      )}

      {/* MODAL 1: ADD / EDIT WAREHOUSE DEPARTMENT */}
      {deptModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="relative flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl">
            <div className="flex items-start justify-between border-b border-line px-5 py-4">
              <div className="flex items-start gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-orange-200 bg-orange-50 text-orange-600 dark:border-orange-900/50 dark:bg-orange-950/50 dark:text-orange-400">
                  <Warehouse size={18} />
                </span>
                <div>
                  <h2 className="text-sm font-bold text-ink">{editingDept ? "Edit department" : "Add department"}</h2>
                  <p className="mt-0.5 text-[11.5px] text-muted">
                    {editingDept
                      ? `Update station ${editingDept.name} and its printer settings.`
                      : "Create a warehouse fulfillment bay or dispatch counter for this branch."}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                      Counter name: <strong className="text-ink">{counterName || deptName || "—"}</strong>
                    </span>
                    {deptDefault ? (
                      <span className="rounded-md bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
                        Default
                      </span>
                    ) : null}
                    <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-medium text-muted">
                      {selectedModalPrinter ? selectedModalPrinter.name : "No printer"}
                    </span>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDeptModalOpen(false)}
                className="rounded-lg p-1.5 text-muted hover:bg-bg hover:text-ink cursor-pointer"
                aria-label="Close"
              >
                <X size={16} />
              </button>
            </div>

            <form id="dept-form" onSubmit={(e) => void saveDepartment(e)} className="flex-1 space-y-4 overflow-y-auto p-5">
              {deptError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {deptError}
                </div>
              ) : null}

              {/* Card 1: Department Details */}
              <section className="rounded-2xl border border-line bg-surface p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-ink">
                  <SlidersHorizontal size={13} className="text-orange-600" />
                  <span>Department</span>
                </div>
                <p className="text-[11px] text-muted">
                  Internal name is for staff; counter name appears on customer item tokens, SDS tabs, and packing ticket headers.
                </p>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Department name *</label>
                    <input
                      type="text"
                      required
                      value={deptName}
                      onChange={(e) => setDeptName(e.target.value)}
                      placeholder="Enter department name"
                      className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Counter name *</label>
                    <input
                      type="text"
                      required
                      value={counterName}
                      onChange={(e) => setCounterName(e.target.value)}
                      placeholder="Enter counter display name"
                      className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>

                <div>
                  <p className="text-[11px] text-muted">Shown on item tokens and packing tickets.</p>
                  <button
                    type="button"
                    onClick={() => setCounterName(deptName)}
                    className="mt-0.5 text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400 cursor-pointer"
                  >
                    Use department name as counter
                  </button>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Code</label>
                    <input
                      type="text"
                      maxLength={24}
                      value={deptCode}
                      onChange={(e) => setDeptCode(e.target.value.toUpperCase())}
                      placeholder="Optional code"
                      className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs uppercase text-ink outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Zone / Aisle</label>
                    <input
                      type="text"
                      maxLength={80}
                      value={deptZone}
                      onChange={(e) => setDeptZone(e.target.value)}
                      placeholder="Optional zone or aisle"
                      className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Sort order</label>
                    <input
                      type="number"
                      min={0}
                      max={9999}
                      value={deptSortOrder}
                      onChange={(e) => setDeptSortOrder(Number(e.target.value) || 0)}
                      className="mt-1 h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <p className="text-[10.5px] text-muted">Lower numbers appear first in lists and SDS filters.</p>

                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-bg/60 p-3">
                    <input
                      type="checkbox"
                      checked={deptActive}
                      onChange={(e) => setDeptActive(e.target.checked)}
                      className="mt-0.5 size-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <div>
                      <div className="text-xs font-semibold text-ink">Active</div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-muted">
                        Inactive departments are hidden from routing pickers and skip ticket printing.
                      </p>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-bg/60 p-3">
                    <input
                      type="checkbox"
                      checked={deptDefault}
                      onChange={(e) => setDeptDefault(e.target.checked)}
                      className="mt-0.5 size-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <div>
                      <div className="text-xs font-semibold text-ink">Default department</div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-muted">
                        Used when a product or category has no department assigned.
                      </p>
                    </div>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-bg/40 px-3 py-2 text-xs font-medium text-ink">
                    <input
                      type="checkbox"
                      checked={deptAcceptsPos}
                      onChange={(e) => setDeptAcceptsPos(e.target.checked)}
                      className="size-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <span>POS counter tickets</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-bg/40 px-3 py-2 text-xs font-medium text-ink">
                    <input
                      type="checkbox"
                      checked={deptAcceptsOnline}
                      onChange={(e) => setDeptAcceptsOnline(e.target.checked)}
                      className="size-4 rounded border-slate-300 accent-indigo-600"
                    />
                    <span>Online &amp; Kiosk orders</span>
                  </label>
                </div>
              </section>

              {/* Card 2: Packing Printer */}
              <section className="rounded-2xl border border-line bg-surface p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-ink">
                    <Printer size={13} className="text-violet-600" />
                    <span>Packing / Ticket printer</span>
                  </div>
                  <Link
                    href="/printers"
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    Open Printers
                    <ExternalLink size={10} />
                  </Link>
                </div>
                <p className="text-[11px] text-muted">
                  Printers are managed on the Printers page. Select a printer below or assign this department from Printers.
                </p>
                <select
                  value={deptPrinterId}
                  onChange={(e) => setDeptPrinterId(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-indigo-500"
                >
                  <option value="">No printer assigned</option>
                  {printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {formatPrinterMeta(p)}
                    </option>
                  ))}
                </select>
                <div className="pt-2">
                  <label className="mb-1 block text-[11px] font-semibold text-muted">
                    Failover / Backup Printer (used automatically if primary printer is offline)
                  </label>
                  <select
                    value={deptBackupPrinterId}
                    onChange={(e) => setDeptBackupPrinterId(e.target.value)}
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-indigo-500"
                  >
                    <option value="">No backup printer</option>
                    {printers
                      .filter((p) => p.id !== deptPrinterId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} · {formatPrinterMeta(p)}
                        </option>
                      ))}
                  </select>
                </div>
              </section>

              {/* Card 3: Product Routing Quick Link when editing */}
              {editingDept ? (
                <section className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-4">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-300">
                      <Layers size={15} />
                    </span>
                    <div>
                      <div className="text-xs font-bold text-ink">Product routing</div>
                      <div className="text-[11px] text-muted">
                        {editingDept.categories_count} categories · {editingDept.product_overrides_count} product overrides
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void saveDepartment(undefined, true)}
                    disabled={savingDept}
                    className="inline-flex h-8.5 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
                  >
                    <span>Route products</span>
                    <ArrowRight size={13} />
                  </button>
                </section>
              ) : null}
            </form>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
              <button
                type="button"
                onClick={() => setDeptModalOpen(false)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                form="dept-form"
                disabled={savingDept}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {savingDept ? "Saving..." : editingDept ? "Save" : "Create department"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* MODAL 2: ROUTE PRODUCTS TO DEPARTMENT */}
      {routeModalDept ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="relative flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl">
            <div className="flex items-start justify-between border-b border-line px-5 py-4">
              <div>
                <h2 className="text-base font-bold text-ink">Route products to {routeModalDept.name}</h2>
                <p className="mt-0.5 text-[11.5px] text-muted">
                  Select categories and individual product overrides for counter &ldquo;{routeModalDept.counter_name}&rdquo;. Category selection applies to all products in that category.
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                  <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-ink">
                    {selectedCategoryIds.length} categories
                  </span>
                  <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-ink">
                    {selectedProductIds.length} product overrides
                  </span>
                  <span className="rounded-md border border-line bg-bg px-2 py-0.5 text-[10.5px] font-semibold text-muted">
                    {itemsViaSelectedCategories} items via categories
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRouteModalDept(null)}
                className="rounded-lg p-1.5 text-muted hover:bg-bg hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="border-b border-line px-5 py-3 space-y-2.5">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
                <input
                  type="text"
                  value={routeSearch}
                  onChange={(e) => setRouteSearch(e.target.value)}
                  placeholder="Search categories or products..."
                  className="h-9.5 w-full rounded-xl border border-indigo-400/70 bg-surface pl-8 pr-3 text-xs text-ink outline-none focus:border-indigo-600"
                />
              </div>

              <div className="inline-flex rounded-xl border border-line bg-bg p-0.5">
                <button
                  type="button"
                  onClick={() => setRouteTab("categories")}
                  className={`h-8 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                    routeTab === "categories" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  Categories ({routingCategories.length})
                </button>
                <button
                  type="button"
                  onClick={() => setRouteTab("products")}
                  className={`h-8 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                    routeTab === "products" ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  Product overrides ({routingProducts.length})
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-3">
              {loadingRouting ? (
                <div className="py-10 text-center text-xs text-muted">Loading catalog...</div>
              ) : routeTab === "categories" ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-muted">
                      Checked categories send all their items here (unless overridden per product).
                    </span>
                    <div className="flex shrink-0 items-center gap-2 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setSelectedCategoryIds(routingCategories.map((c) => c.id))}
                        className="text-indigo-600 hover:underline dark:text-indigo-400 cursor-pointer"
                      >
                        Select all
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedCategoryIds([])}
                        className="text-muted hover:text-ink cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-line rounded-xl border border-line">
                    {modalFilteredCategories.length === 0 ? (
                      <div className="p-6 text-center text-xs text-muted">No categories found.</div>
                    ) : (
                      modalFilteredCategories.map((cat) => {
                        const checked = selectedCategoryIds.includes(cat.id);
                        const elsewhere = cat.department_id && cat.department_id !== routeModalDept.id;
                        return (
                          <label
                            key={cat.id}
                            className={`flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition ${
                              checked ? "bg-indigo-50/60 dark:bg-indigo-950/20" : "hover:bg-bg/60"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedCategoryIds((prev) =>
                                    checked ? prev.filter((id) => id !== cat.id) : [...prev, cat.id],
                                  )
                                }
                                className="size-4 shrink-0 rounded border-slate-300 accent-indigo-600"
                              />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-ink">{cat.name}</div>
                                <div className="text-[10.5px] text-muted">{cat.items_count} items</div>
                              </div>
                            </div>
                            {elsewhere && !checked ? (
                              <span className="shrink-0 rounded-full border border-line bg-bg px-2 py-0.5 text-[10px] font-medium text-muted">
                                Currently: {cat.counter_name || cat.department_name}
                              </span>
                            ) : null}
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-muted">
                      Override individual products to route here regardless of category.
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedProductIds([])}
                      className="text-[11px] font-semibold text-muted hover:text-ink cursor-pointer"
                    >
                      Clear overrides
                    </button>
                  </div>

                  <div className="divide-y divide-line rounded-xl border border-line">
                    {modalFilteredProducts.length === 0 ? (
                      <div className="p-6 text-center text-xs text-muted">No products found.</div>
                    ) : (
                      modalFilteredProducts.map((prod) => {
                        const checked = selectedProductIds.includes(prod.id);
                        const elsewhere = prod.override_department_id && prod.override_department_id !== routeModalDept.id;
                        return (
                          <label
                            key={prod.id}
                            className={`flex cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 transition ${
                              checked ? "bg-orange-50/60 dark:bg-orange-950/20" : "hover:bg-bg/60"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setSelectedProductIds((prev) =>
                                    checked ? prev.filter((id) => id !== prod.id) : [...prev, prod.id],
                                  )
                                }
                                className="size-4 shrink-0 rounded border-slate-300 accent-orange-600"
                              />
                              <div className="min-w-0">
                                <div className="truncate text-xs font-semibold text-ink">{prod.name}</div>
                                <div className="text-[10.5px] text-muted">
                                  {prod.sku} · {prod.category_name || "Uncategorized"}
                                </div>
                              </div>
                            </div>
                            {elsewhere && !checked ? (
                              <span className="shrink-0 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
                                Override: {prod.effective_counter_name}
                              </span>
                            ) : !checked && prod.effective_counter_name ? (
                              <span className="shrink-0 text-[10px] text-muted">
                                Via {prod.effective_counter_name}
                              </span>
                            ) : null}
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line px-5 py-3.5">
              <button
                type="button"
                onClick={() => setRouteModalDept(null)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingRoute}
                onClick={() => void saveDepartmentRouting()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 text-xs font-semibold text-white shadow-xs hover:bg-indigo-700 disabled:opacity-50 cursor-pointer"
              >
                {savingRoute ? "Assigning..." : `Assign to ${routeModalDept.counter_name}`}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* MODAL 3: DELETE CONFIRMATION */}
      {deleteTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 text-ink shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400">
                <Trash2 size={18} />
              </span>
              <div>
                <h3 className="text-sm font-bold text-ink">Delete {deleteTarget.name}?</h3>
                <p className="mt-1 text-xs text-muted leading-relaxed">
                  {deleteTarget.categories_count + deleteTarget.product_overrides_count > 0
                    ? `${deleteTarget.categories_count} category route(s) and ${deleteTarget.product_overrides_count} product override(s) will be detached.`
                    : "This fulfillment department will be removed from this branch."}
                  {deleteTarget.is_default ? " Another active department will automatically become the default." : ""}
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="h-9 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void confirmDeleteDepartment()}
                className="h-9 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50 cursor-pointer"
              >
                {deleting ? "Deleting..." : "Delete department"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* MODAL 4: CREATE / EDIT WAREHOUSE HUB WITH MAP */}
      {whModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-line bg-surface text-ink shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-ink">
                  {editingWh ? `Edit Warehouse · ${editingWh.name}` : "Create Warehouse Fulfillment Hub"}
                </h3>
                <p className="text-xs text-muted">
                  Warehouses &amp; Dark Stores are unified — pin exact coordinates on the map and configure delivery coverage.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWhModalOpen(false)}
                className="flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-muted cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={(e) => void saveWarehouseHub(e)} className="flex-1 space-y-4 overflow-y-auto p-5">
              {whError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">
                  {whError}
                </div>
              )}

              {/* Option A: Explicit Physical Warehouse Type Selector (Decoupled from Store Links!) */}
              <div className="space-y-3">
                <div>
                  <span className="mb-1.5 block text-xs font-semibold text-ink">Physical Warehouse Type *</span>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => setWhType("warehouse")}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                        whType === "warehouse"
                          ? "border-accent bg-accent-soft/50 ring-1 ring-accent"
                          : "border-line bg-surface hover:bg-bg"
                      }`}
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                        <Warehouse size={16} />
                      </span>
                      <div>
                        <span className="block text-xs font-bold text-ink">Standalone / Central Warehouse</span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                          Separate facility for bulk supplier stock, inter-branch transfers, and multi-store online fulfillment.
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setWhType("in_store_hub");
                        setWhLinkedStoreIds((prev) => prev.slice(0, 1));
                      }}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                        whType === "in_store_hub"
                          ? "border-accent bg-accent-soft/50 ring-1 ring-accent"
                          : "border-line bg-surface hover:bg-bg"
                      }`}
                    >
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-indigo-50 text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                        <Store size={16} />
                      </span>
                      <div>
                        <span className="block text-xs font-bold text-ink">In-Store Backroom (Hub)</span>
                        <span className="mt-0.5 block text-[11px] leading-snug text-muted">
                          Private storage room inside 1 retail store. Stock stays separate from POS shelves; use 1-Click Quick Restock to move items to the counter.
                        </span>
                      </div>
                    </button>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5">
                  <div>
                    <span className="block text-xs font-semibold text-ink">Accept online orders</span>
                    <span className="block text-[11px] text-muted">
                      Makes this warehouse eligible for Online Order Fulfillment Routing when stock is available.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={whAcceptsOnline}
                    onChange={(e) => setWhAcceptsOnline(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2.5">
                  <div>
                    <span className="block text-xs font-semibold text-ink">Auto-approve transfers</span>
                    <span className="block text-[11px] text-muted">
                      ON: transfers between this warehouse and stores are auto-approved. OFF: transfers start in Draft/Requested and wait for manager approval.
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={whAutoApproveTransfers}
                    onChange={(e) => setWhAutoApproveTransfers(e.target.checked)}
                    className="h-4 w-4 rounded"
                  />
                </label>

                <div className="rounded-xl border border-line bg-bg/50 p-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-ink">
                      {whType === "in_store_hub" ? "Store Linking · Parent Retail Store (1 store)" : "Store Linking · Linked Retail Stores"}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] text-muted">{whLinkedStoreIds.length} linked</span>
                      {whLinkedStoreIds.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => setWhLinkedStoreIds([])}
                          className="text-[11px] font-semibold text-muted hover:text-ink cursor-pointer"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <p className="mb-2 flex items-start gap-1.5 rounded-lg border border-line/80 bg-surface px-2.5 py-1.5 text-[11px] leading-snug text-muted">
                    <Info size={13} className="mt-0.5 shrink-0 text-accent" />
                    <span>
                      Optional — linking sets default replenishment &amp; priority routing. Linking does NOT automatically move stock.
                    </span>
                  </p>
                  {retailStoreLocations.length === 0 ? (
                    <p className="text-[11px] italic text-muted">No retail stores found yet.</p>
                  ) : (
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {retailStoreLocations.map((rs) => {
                        const checked = whLinkedStoreIds.includes(rs.id);
                        return (
                          <label
                            key={rs.id}
                            className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                              checked
                                ? "border-accent bg-accent-soft/50 text-ink font-medium"
                                : "border-line bg-surface text-muted hover:text-ink"
                            }`}
                          >
                            <input
                              type={whType === "in_store_hub" ? "radio" : "checkbox"}
                              name="wh-linked-store"
                              checked={checked}
                              onChange={() =>
                                setWhLinkedStoreIds((prev) =>
                                  whType === "in_store_hub"
                                    ? [rs.id]
                                    : prev.includes(rs.id)
                                      ? prev.filter((id) => id !== rs.id)
                                      : [...prev, rs.id]
                                )
                              }
                            />
                            <span className="truncate">
                              {rs.name} ({rs.code})
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Warehouse Name *</label>
                  <input
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="e.g. Indiranagar Central Hub"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Warehouse Code</label>
                  <input
                    value={whCode}
                    onChange={(e) => setWhCode(e.target.value.toUpperCase())}
                    placeholder="Auto-generated if blank (e.g. WH01)"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-sm uppercase text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Hub Format</label>
                  <input
                    value={whFormat}
                    onChange={(e) => setWhFormat(e.target.value)}
                    placeholder="Micro-fulfillment / Hub"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Capacity</label>
                  <input
                    value={whCapacity}
                    onChange={(e) => setWhCapacity(e.target.value)}
                    placeholder="e.g. 8,000 sq ft"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Manager</label>
                  <input
                    value={whManager}
                    onChange={(e) => setWhManager(e.target.value)}
                    placeholder="Warehouse Manager"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-4">
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-ink">Street Address</label>
                  <input
                    value={whAddress}
                    onChange={(e) => setWhAddress(e.target.value)}
                    placeholder="Plot / Industrial Road / Main Street"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">City</label>
                  <input
                    value={whCity}
                    onChange={(e) => setWhCity(e.target.value)}
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">PIN Code</label>
                  <input
                    value={whPincode}
                    onChange={(e) => setWhPincode(e.target.value)}
                    placeholder="560038"
                    className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Interactive Location Map */}
              <div className="space-y-2.5 rounded-xl border border-line bg-surface-muted/30 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-ink">Warehouse Location Map &amp; GPS Pin</div>
                    <p className="text-[11px] text-muted">Click the map, drag the pin, choose a city, or enter GPS coordinates.</p>
                  </div>
                  <div className="flex items-center gap-2 text-[11px] font-mono">
                    <label className="inline-flex items-center gap-1 text-muted">
                      <span>Lat</span>
                      <input
                        type="number"
                        step="0.000001"
                        value={whLat}
                        onChange={(e) => setWhLat(Number(e.target.value) || 0)}
                        className="h-8 w-28 rounded-lg border border-line bg-surface px-2 text-ink outline-none focus:border-accent"
                        aria-label="Warehouse Latitude"
                      />
                    </label>
                    <label className="inline-flex items-center gap-1 text-muted">
                      <span>Lng</span>
                      <input
                        type="number"
                        step="0.000001"
                        value={whLng}
                        onChange={(e) => setWhLng(Number(e.target.value) || 0)}
                        className="h-8 w-28 rounded-lg border border-line bg-surface px-2 text-ink outline-none focus:border-accent"
                        aria-label="Warehouse Longitude"
                      />
                    </label>
                  </div>
                </div>
                <PinMap
                  lat={whLat}
                  lng={whLng}
                  editable
                  className="h-44 w-full"
                  onChange={({ lat, lng }) => {
                    setWhLat(lat);
                    setWhLng(lng);
                  }}
                />
              </div>

              {/* Proximity & Smart Auto Routing Configuration */}
              <div className="space-y-3.5 rounded-2xl border border-accent/25 bg-accent-soft/20 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex size-7 items-center justify-center rounded-lg bg-accent-soft text-accent">
                      <Route size={14} />
                    </span>
                    <div>
                      <div className="text-xs font-semibold text-ink">
                        Delivery Coverage, Hours &amp; Capacity
                      </div>
                      <p className="text-[11px] text-muted">
                        Used by Proximity &amp; Smart Auto Routing to pick the fastest in-stock hub.
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center rounded-full border border-accent/30 bg-surface px-2.5 py-0.5 text-[10.5px] font-semibold text-accent">
                    Used by Proximity &amp; Smart Auto Routing
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted">
                    Operating hours for this Dark Store / Warehouse (editable freely)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setWhOpenTime("07:00");
                      setWhCloseTime("22:00");
                    }}
                    className="cursor-pointer text-[11px] font-semibold text-accent hover:underline"
                  >
                    Set 7:00 AM – 10:00 PM
                  </button>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Opening Time</label>
                    <TimePicker
                      value={whOpenTime}
                      onChange={setWhOpenTime}
                      placeholder="Open time"
                      triggerClassName="h-9.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Closing Time</label>
                    <TimePicker
                      value={whCloseTime}
                      onChange={setWhCloseTime}
                      placeholder="Close time"
                      triggerClassName="h-9.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Service Radius (km)</label>
                    <input
                      type="number"
                      min="0"
                      max="500"
                      step="0.5"
                      value={whRadiusKm}
                      onChange={(e) => setWhRadiusKm(e.target.value)}
                      placeholder="e.g., 10"
                      className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Legal Entity</label>
                    <select
                      value={whLegalEntityId}
                      onChange={(e) => setWhLegalEntityId(e.target.value)}
                      className="h-9.5 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                    >
                      <option value="">Default</option>
                      {legalEntities.map((le) => (
                        <option key={le.id} value={le.id}>
                          {le.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Max Concurrent Active Orders
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="10000"
                      step="1"
                      value={whMaxConcurrentOrders}
                      onChange={(e) => setWhMaxConcurrentOrders(e.target.value)}
                      placeholder="Unlimited"
                      className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">
                      Routing Priority (1–999)
                    </label>
                    <input
                      type="number"
                      min="1"
                      max="999"
                      step="1"
                      value={whRoutingPriority}
                      onChange={(e) => setWhRoutingPriority(e.target.value)}
                      placeholder="100"
                      className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>

                <div className="grid gap-3.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Serviceable PIN Codes</label>
                    <input
                      value={whPincodes}
                      onChange={(e) => setWhPincodes(e.target.value)}
                      placeholder="e.g. 560038, 560008, 560075"
                      className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Zone / Area Notes</label>
                    <input
                      value={whNotes}
                      onChange={(e) => setWhNotes(e.target.value)}
                      placeholder="Indiranagar, Koramangala, HSR Lanes"
                      className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
              </div>

              {!editingWh && (
                <div className="space-y-3 rounded-xl border border-line bg-bg/60 p-3.5">
                  <div>
                    <div className="text-xs font-semibold text-ink">Starter Fulfillment Departments</div>
                    <p className="text-[11px] text-muted">Select departments to provision automatically inside this warehouse on creation.</p>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {["Main Dispatch", "Cold Storage", "Fresh Produce", "Dry Grocery", "Electronics"].map((preset) => {
                        const selected = whStarterDepts.includes(preset);
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() =>
                              setWhStarterDepts((prev) =>
                                prev.includes(preset)
                                  ? prev.length > 1
                                    ? prev.filter((item) => item !== preset)
                                    : prev
                                  : [...prev, preset],
                              )
                            }
                            className={`rounded-lg border px-2.5 py-1 text-[11.5px] font-semibold transition cursor-pointer ${
                              selected
                                ? "border-accent bg-accent/10 text-accent"
                                : "border-line bg-surface text-muted hover:text-ink"
                            }`}
                          >
                            {selected ? `✓ ${preset}` : `+ ${preset}`}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <label className="flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/50 px-3.5 py-2.5 text-xs font-medium text-emerald-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={whCloneCatalog}
                      onChange={(e) => setWhCloneCatalog(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded accent-emerald-600"
                    />
                    <span>
                      Sync active catalog &amp; price list from default branch with <strong>0 initial stock</strong> (receive warehouse inventory via Purchase GRN or Transfer)
                    </span>
                  </label>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-line pt-3.5">
                <button
                  type="button"
                  onClick={() => setWhModalOpen(false)}
                  className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingWh}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50 cursor-pointer"
                >
                  {savingWh ? "Saving..." : editingWh ? "Save Warehouse Changes" : "Create Warehouse Hub"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      {/* MODAL 5: 1-CLICK QUICK RESTOCK SHELF (BACKROOM → STORE) */}
      <Modal
        open={Boolean(quickRestockWh && quickRestockTargetStore)}
        onClose={() => {
          if (quickRestockSubmitting) return;
          setQuickRestockWh(null);
          setQuickRestockTargetStore(null);
        }}
        title="Quick Restock Shelf (Backroom → Store)"
        description={
          quickRestockWh && quickRestockTargetStore
            ? `Move stock instantly from ${quickRestockWh.name} to ${quickRestockTargetStore.name} POS shelves in 1 click (auto-received internal transfer with full stock ledger audit).`
            : undefined
        }
        size="lg"
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-medium text-muted">
              {quickRestockSelectedLines.length > 0 ? (
                <span>
                  <strong className="text-ink">{quickRestockSelectedLines.length}</strong>{" "}
                  {quickRestockSelectedLines.length === 1 ? "item" : "items"} selected ·{" "}
                  <strong className="num text-ink">{quickRestockTotalUnits}</strong> units to move
                </span>
              ) : (
                <span>Select one or more items above to restock</span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={quickRestockSubmitting}
                onClick={() => {
                  setQuickRestockWh(null);
                  setQuickRestockTargetStore(null);
                }}
                className="h-9 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={quickRestockSubmitting || quickRestockSelectedLines.length === 0}
                onClick={() => void submitQuickRestock()}
                className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {quickRestockSubmitting ? (
                  <>
                    <RefreshCw size={13} className="animate-spin" />
                    Restocking...
                  </>
                ) : (
                  <>
                    <Zap size={13} />
                    Restock Shelf Now
                  </>
                )}
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {quickRestockWh && quickRestockTargetStore ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-bg/70 px-3.5 py-2.5 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-200">
                <Warehouse size={12} />
                {quickRestockWh.name}
              </span>
              <ArrowRight size={14} className="text-muted" />
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-200">
                <Store size={12} />
                {quickRestockTargetStore.name}
              </span>
            </div>
          ) : null}

          {quickRestockError ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
              {quickRestockError}
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={quickRestockSearch}
                onChange={(e) => setQuickRestockSearch(e.target.value)}
                placeholder="Search in-stock backroom items by name, SKU, or category..."
                className="h-9.5 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
              />
            </div>
            {quickRestockSelectedLines.length > 0 ? (
              <button
                type="button"
                onClick={() => setQuickRestockQtys({})}
                className="text-xs font-semibold text-muted hover:text-ink cursor-pointer"
              >
                Clear selection
              </button>
            ) : null}
          </div>

          <div className="max-h-72 overflow-y-auto rounded-xl border border-line divide-y divide-line">
            {quickRestockLoading ? (
              <div className="p-8 text-center text-xs text-muted">
                <RefreshCw size={16} className="mx-auto animate-spin text-accent" />
                <p className="mt-2">Loading backroom stock...</p>
              </div>
            ) : quickRestockItems.length === 0 ? (
              <div className="p-8 text-center space-y-1.5">
                <Package size={22} className="mx-auto text-muted/60" />
                <p className="text-xs font-semibold text-ink">No available stock in this backroom</p>
                <p className="text-[11px] text-muted">
                  Receive stock into this backroom via Purchase GRN or Opening Stock before restocking the retail shelf.
                </p>
              </div>
            ) : filteredQuickRestockItems.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted">No items match &ldquo;{quickRestockSearch}&rdquo;.</div>
            ) : (
              filteredQuickRestockItems.map((item) => {
                const rawQty = quickRestockQtys[item.id] ?? "";
                const selected = Number(rawQty) > 0;
                return (
                  <div
                    key={item.id}
                    className={`flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition ${
                      selected ? "bg-emerald-50/50 dark:bg-emerald-950/20" : "hover:bg-bg/60"
                    }`}
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={selected}
                        onChange={() => toggleQuickRestockItem(item)}
                        className="size-4 shrink-0 rounded border-line accent-emerald-600"
                      />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-ink">{item.name}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                          <span className="font-mono">{item.sku}</span>
                          {item.category ? <span>· {item.category}</span> : null}
                          <span className="rounded-md border border-line bg-bg px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink">
                            Avail: {item.available}
                            {item.unit ? ` ${item.unit}` : ""}
                          </span>
                        </div>
                      </div>
                    </label>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => stepQuickRestockQty(item, -1)}
                        disabled={!selected}
                        aria-label={`Decrease quantity for ${item.name}`}
                        className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-surface-muted disabled:opacity-40"
                      >
                        <Minus size={12} />
                      </button>
                      <input
                        type="number"
                        min="0"
                        max={item.available}
                        step="any"
                        value={rawQty}
                        placeholder="0"
                        aria-label={`Restock quantity for ${item.name}`}
                        onChange={(e) => updateQuickRestockQty(item, e.target.value)}
                        className="h-7.5 w-20 rounded-lg border border-line bg-surface px-2 text-center font-mono text-xs font-semibold text-ink outline-none focus:border-emerald-600"
                      />
                      <button
                        type="button"
                        onClick={() => stepQuickRestockQty(item, 1)}
                        disabled={Number(rawQty || 0) >= item.available}
                        aria-label={`Increase quantity for ${item.name}`}
                        className="inline-flex size-7.5 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-surface-muted disabled:opacity-40"
                      >
                        <Plus size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => updateQuickRestockQty(item, String(item.available))}
                        className="h-7.5 cursor-pointer rounded-lg border border-line bg-bg px-2 text-[10.5px] font-semibold text-muted hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300"
                      >
                        Max
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-ink">Transfer Note (optional)</label>
            <input
              type="text"
              value={quickRestockNotes}
              onChange={(e) => setQuickRestockNotes(e.target.value)}
              placeholder="e.g. Morning shelf refill, counter restock..."
              className="h-9.5 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>
        </div>
      </Modal>

      {/* Delete Warehouse Confirmation Modal (with blockers & owner-approval support) */}
      {deleteWhTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs"
          onClick={() => setDeleteWhTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[16px] font-bold text-ink">Delete warehouse &ldquo;{deleteWhTarget.name}&rdquo;?</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                  This soft-deletes the warehouse hub while preserving historical stock ledgers. Deletion is blocked if active stock, open transfers, or pending orders still exist. If &ldquo;Require owner approval for deletion&rdquo; is enabled and you are not the owner, a pending approval request will be sent to the owner.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close modal"
                onClick={() => setDeleteWhTarget(null)}
                className="rounded-lg p-1 text-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {deleteWhError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-[12.5px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                <p>{deleteWhError}</p>
                {deleteWhBlockers.length > 0 ? (
                  <ul className="mt-2 list-disc space-y-1 pl-4 text-[12px]">
                    {deleteWhBlockers.map((b, i) => (
                      <li key={i}>{b.message}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2 border-t border-line pt-3.5">
              <button
                type="button"
                onClick={() => setDeleteWhTarget(null)}
                className="h-9.5 cursor-pointer rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingWh}
                onClick={async () => {
                  setDeletingWh(true);
                  setDeleteWhError(null);
                  setDeleteWhBlockers([]);
                  try {
                    await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
                    const res = await fetch(`/api/v1/stores/${deleteWhTarget.id}`, {
                      method: "DELETE",
                      credentials: "include",
                      headers: {
                        Accept: "application/json",
                        "X-XSRF-TOKEN": csrf(),
                      },
                    });
                    const body = await res.json().catch(() => null);
                    if (!res.ok) {
                      setDeleteWhError(body?.error?.message || "Could not delete warehouse.");
                      setDeleteWhBlockers(body?.error?.blockers ?? []);
                      return;
                    }
                    if (body?.data?.pending_approval) {
                      setDeleteWhTarget(null);
                      showToast("Deletion request sent to the store owner for approval. Track in Activity Log.", "ok");
                    } else {
                      setDeleteWhTarget(null);
                      showToast("Warehouse deleted.", "ok");
                      await loadDepartments();
                    }
                  } finally {
                    setDeletingWh(false);
                  }
                }}
                className="inline-flex h-9.5 cursor-pointer items-center gap-1.5 rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                <Trash2 size={13} />
                {deletingWh ? "Processing..." : "Confirm Delete"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
