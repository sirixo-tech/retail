"use client";

import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Building2,
  Check,
  Clock,
  Compass,
  ExternalLink,
  Info,
  Layers,
  Link2,
  MapPin,
  Minus,
  Package,
  PackageCheck,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Store,
  Trash2,
  Warehouse,
  X,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HeaderKpiChips, Modal, SettingsToggleRow, notify } from "@selfx/ui";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useToast } from "../../../components/pos-toast";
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

function formatLocationSummary(wh: BranchMeta): {
  label: string;
  fullAddress: string;
  hasCoords: boolean;
} {
  const hasCoords =
    typeof wh.lat === "number" &&
    Number.isFinite(wh.lat) &&
    typeof wh.lng === "number" &&
    Number.isFinite(wh.lng);
  const city = wh.city?.trim() || "";
  const pincode = wh.pincode?.trim() || "";
  const address = wh.address_line?.trim() || "";
  const fullAddress = [address, city, pincode].filter(Boolean).join(", ");

  let label = "";
  if (city && pincode) {
    label = `${city} · ${pincode}`;
  } else if (city) {
    label = city;
  } else if (address && pincode) {
    label = `${address} · ${pincode}`;
  } else if (address) {
    label = address;
  } else if (pincode) {
    label = `PIN ${pincode}`;
  } else if (hasCoords) {
    label = "Coordinates pinned";
  } else {
    label = "Address not configured";
  }

  return { label, fullAddress: fullAddress || label, hasCoords };
}

export default function WarehousePage() {
  const router = useRouter();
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

  // Unified Warehouse Hubs directory & deletion state
  const [locations, setLocations] = useState<BranchMeta[]>([]);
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
      const [storesRes, profRes] = await Promise.all([
        fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
        fetch("/api/v1/tenant/operating-profile", { credentials: "include", headers: { Accept: "application/json" } }),
      ]);

      let storeList: BranchMeta[] = [];
      if (storesRes.ok) {
        const storesBody = await storesRes.json();
        storeList = (storesBody.data?.stores ?? []) as BranchMeta[];
        setLocations(storeList);
      }
      let configuredWhId = "";
      if (profRes.ok) {
        const profBody = await profRes.json();
        configuredWhId = String(profBody?.data?.default_fulfillment_warehouse_id || "");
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
      const preset = params.get("type") === "in_store_hub" ? "?type=in_store_hub" : "";
      router.replace(`/inventory/warehouses/new${preset}`);
      return;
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
  }, [router]);

  function openWarehouseWorkspace(targetWhId: string, nextTab: "departments" | WarehouseSubTab = "departments") {
    setStoreId(targetWhId);
    setActiveTab(nextTab);
    setHubView("workspace");
    void loadDepartments(targetWhId);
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
              <Link
                href="/inventory/warehouses/new"
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
              >
                <Plus size={15} />
                Create Warehouse
              </Link>
            </div>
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
                <Link
                  href="/inventory/warehouses/new?type=in_store_hub"
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink transition hover:border-line-strong hover:bg-surface-muted"
                >
                  <Store size={14} />
                  Create In-Store Backroom
                </Link>
                <Link
                  href="/inventory/warehouses/new?type=warehouse"
                  className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs transition hover:opacity-95"
                >
                  <Warehouse size={14} />
                  Create Standalone Warehouse
                </Link>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-5 md:grid-cols-2 2xl:grid-cols-3">
              {filteredDirectoryWarehouses.map((wh) => {
                const isInHouse = isInStoreHub(wh);
                const linkedStores = getLinkedStoresList(wh);
                const primaryLinkedStore = linkedStores[0] ?? null;
                const locationMeta = formatLocationSummary(wh);
                const openTime =
                  wh.open_time ||
                  wh.opening_time ||
                  wh.settings?.warehouse?.open_time ||
                  wh.settings?.opening_time ||
                  "07:00";
                const closeTime =
                  wh.close_time ||
                  wh.closing_time ||
                  wh.settings?.warehouse?.close_time ||
                  wh.settings?.closing_time ||
                  "22:00";
                const radiusKm =
                  wh.service_radius_km ??
                  wh.delivery_radius_km ??
                  wh.settings?.warehouse?.delivery_radius_km ??
                  wh.settings?.delivery_radius_km;
                const linkedSummary =
                  linkedStores.length === 1
                    ? `Linked to ${linkedStores[0].name}`
                    : linkedStores.length > 1
                      ? `${linkedStores.length} linked stores`
                      : null;
                const openOrdersCount = wh.open_orders_count ?? 0;

                return (
                  <article
                    key={wh.id}
                    className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-surface shadow-xs transition-all duration-200 hover:-translate-y-0.5 hover:border-accent/40 hover:shadow-md"
                  >
                    <div>
                      {/* Tinted Top Identity Header */}
                      <div
                        className={`flex items-start justify-between gap-3 border-b border-line/70 px-5 py-4 ${
                          isInHouse
                            ? "bg-emerald-50/55 dark:bg-emerald-950/25"
                            : "bg-accent-soft/30 dark:bg-accent-soft/15"
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-3.5">
                          <div
                            className={`flex size-11 shrink-0 items-center justify-center rounded-xl ring-1 ${
                              isInHouse
                                ? "bg-emerald-500/12 text-emerald-700 ring-emerald-500/20 dark:text-emerald-300"
                                : "bg-accent/12 text-accent ring-accent/20"
                            }`}
                          >
                            {isInHouse ? (
                              <Store size={20} strokeWidth={1.85} />
                            ) : (
                              <Warehouse size={20} strokeWidth={1.85} />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <h3
                              className="truncate text-[16px] font-semibold tracking-tight text-ink"
                              title={wh.name}
                            >
                              {wh.name}
                            </h3>
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted min-w-0">
                              {wh.code ? (
                                <span className="shrink-0 rounded-md border border-line/80 bg-surface px-1.5 py-0.5 font-mono text-[10.5px] font-semibold text-ink-2">
                                  {wh.code}
                                </span>
                              ) : null}
                              <span className="truncate font-medium">
                                {isInHouse ? "In-Store Backroom" : "Standalone Warehouse"}
                              </span>
                              {linkedSummary ? (
                                <>
                                  <span className="shrink-0 text-faint">·</span>
                                  <span
                                    className="inline-flex min-w-0 items-center gap-1 truncate text-ink-2"
                                    title={linkedSummary}
                                  >
                                    <Link2 size={12} className="shrink-0 text-muted" />
                                    <span className="truncate">{linkedSummary}</span>
                                  </span>
                                </>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        {wh.accepts_online_orders ? (
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                            <span className="size-2 rounded-full bg-emerald-500 ring-2 ring-emerald-500/25" />
                            Online
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
                            <span className="size-2 rounded-full bg-muted/50 ring-2 ring-muted/15" />
                            Storage
                          </span>
                        )}
                      </div>

                      {/* Balanced 3-Tile KPI Metric Row */}
                      <div className="grid grid-cols-3 gap-2.5 px-5 py-4">
                        <div className="rounded-xl border border-line/70 bg-bg/70 px-3 py-2.5 transition group-hover:border-line">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                            <Layers size={13} className="shrink-0 text-accent" />
                            <span className="truncate">Departments</span>
                          </div>
                          <div className="mt-1.5 text-lg font-bold tabular-nums tracking-tight text-ink">
                            {wh.departments_count ?? 0}
                          </div>
                        </div>
                        <div className="rounded-xl border border-line/70 bg-bg/70 px-3 py-2.5 transition group-hover:border-line">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                            <PackageCheck size={13} className="shrink-0 text-sky-600 dark:text-sky-400" />
                            <span className="truncate">Routed</span>
                          </div>
                          <div className="mt-1.5 text-lg font-bold tabular-nums tracking-tight text-ink">
                            {wh.routed_categories_count ?? 0}
                          </div>
                        </div>
                        <div className="rounded-xl border border-line/70 bg-bg/70 px-3 py-2.5 transition group-hover:border-line">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted">
                            <ShoppingBag
                              size={13}
                              className={`shrink-0 ${
                                openOrdersCount > 0 ? "text-amber-600 dark:text-amber-400" : "text-muted"
                              }`}
                            />
                            <span className="truncate">Open Orders</span>
                          </div>
                          <div className="mt-1.5 text-lg font-bold tabular-nums tracking-tight text-ink">
                            {openOrdersCount}
                          </div>
                        </div>
                      </div>

                      {/* Scannable Location, Hours & Reach Strip */}
                      <div className="space-y-2.5 px-5 pb-4 text-xs">
                        <div className="flex items-center justify-between gap-2.5">
                          <div
                            className="flex min-w-0 items-center gap-2"
                            title={locationMeta.fullAddress}
                          >
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-muted">
                              <MapPin size={13} />
                            </span>
                            <span className="truncate font-medium text-ink-2">{locationMeta.label}</span>
                          </div>
                          {locationMeta.hasCoords ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-200/80 bg-emerald-50/80 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300">
                              <span className="size-1.5 rounded-full bg-emerald-500" />
                              GPS Pinned
                            </span>
                          ) : (
                            <Link
                              href={`/inventory/warehouses/${wh.id}/edit`}
                              title={`Add GPS coordinates for ${wh.name}`}
                              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-amber-200/80 bg-amber-50/80 px-2 py-0.5 text-[10.5px] font-semibold text-amber-700 transition hover:bg-amber-100/80 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300 dark:hover:bg-amber-500/25"
                            >
                              <MapPin size={10.5} />
                              Add GPS
                            </Link>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-muted">
                              <Clock size={13} />
                            </span>
                            <span className="font-medium tabular-nums text-ink-2">
                              {openTime} – {closeTime}
                            </span>
                          </div>
                          {wh.accepts_online_orders && radiusKm ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-accent/20 bg-accent-soft/60 px-2 py-0.5 text-[11px] font-semibold text-accent-strong">
                              <Compass size={11.5} />
                              <span className="tabular-nums">{radiusKm} km radius</span>
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    {/* Confident Elevated Action Footer */}
                    <div className="flex items-center justify-between gap-2.5 border-t border-line/70 bg-bg/45 px-5 py-3.5">
                      <div className="flex min-w-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openWarehouseWorkspace(wh.id, "departments")}
                          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-accent/20 bg-accent-soft/80 px-3.5 text-xs font-semibold text-accent-strong transition hover:border-accent hover:bg-accent hover:text-accent-ink"
                        >
                          <span>Manage Hub</span>
                          <ArrowRight size={13} className="transition-transform group-hover:translate-x-0.5" />
                        </button>
                        {isInHouse && primaryLinkedStore ? (
                          <button
                            type="button"
                            onClick={() => void openQuickRestockModal(wh)}
                            title={`Move items from ${wh.name} to ${primaryLinkedStore.name} shelf in 1 click`}
                            className="inline-flex h-8.5 cursor-pointer items-center gap-1 rounded-xl border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 transition hover:border-emerald-600 hover:bg-emerald-600 hover:text-white dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-300 dark:hover:bg-emerald-600 dark:hover:text-white"
                          >
                            <Zap size={12.5} />
                            <span>Restock</span>
                          </button>
                        ) : null}
                      </div>

                      <div className="inline-flex shrink-0 items-center divide-x divide-line/80 overflow-hidden rounded-xl border border-line bg-surface shadow-2xs">
                        <Link
                          href={`/inventory/warehouses/${wh.id}`}
                          title={`Open ${wh.name} Inventory`}
                          aria-label={`Open ${wh.name} Inventory`}
                          className="inline-flex size-8.5 items-center justify-center text-muted transition hover:bg-accent-soft/60 hover:text-accent"
                        >
                          <Boxes size={14.5} />
                        </Link>
                        <Link
                          href={`/inventory/warehouses/${wh.id}/edit`}
                          title={`Edit ${wh.name}`}
                          aria-label={`Edit ${wh.name}`}
                          className="inline-flex size-8.5 items-center justify-center text-muted transition hover:bg-surface-muted hover:text-ink"
                        >
                          <Pencil size={14} />
                        </Link>
                        <button
                          type="button"
                          title={`Delete ${wh.name}`}
                          aria-label={`Delete ${wh.name}`}
                          onClick={() => {
                            setDeleteWhError(null);
                            setDeleteWhBlockers([]);
                            setDeleteWhTarget(wh);
                          }}
                          className="inline-flex size-8.5 cursor-pointer items-center justify-center text-muted transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50 dark:hover:text-rose-400"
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
            {storeId ? (
              <Link
                href={`/inventory/warehouses/${storeId}/edit`}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink transition hover:border-line-strong hover:bg-surface-muted"
              >
                <Pencil size={13.5} />
                Edit Warehouse
              </Link>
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
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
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

                <div className="space-y-2.5">
                  <SettingsToggleRow
                    compact
                    title="Department Active"
                    description="Inactive departments are hidden from routing pickers and skip ticket printing."
                    checked={deptActive}
                    onChange={setDeptActive}
                  />

                  <SettingsToggleRow
                    compact
                    title="Default Fulfillment Department"
                    description="Used automatically when a product or category has no specific department assigned."
                    checked={deptDefault}
                    onChange={setDeptDefault}
                  />

                  <SettingsToggleRow
                    compact
                    title="Route POS Counter Tickets"
                    description="Send fulfillment and packing tickets for POS counter bills to this department."
                    checked={deptAcceptsPos}
                    onChange={setDeptAcceptsPos}
                  />

                  <SettingsToggleRow
                    compact
                    title="Route Online & Kiosk Orders"
                    description="Send fulfillment and packing tickets for Online Store and Kiosk orders to this department."
                    checked={deptAcceptsOnline}
                    onChange={setDeptAcceptsOnline}
                  />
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
                          <button
                            key={cat.id}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() =>
                              setSelectedCategoryIds((prev) =>
                                checked ? prev.filter((id) => id !== cat.id) : [...prev, cat.id],
                              )
                            }
                            className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition ${
                              checked ? "bg-accent-soft/50" : "hover:bg-bg/60"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                aria-hidden="true"
                                className={`flex size-4 shrink-0 items-center justify-center rounded-md border transition ${
                                  checked
                                    ? "border-accent bg-accent text-accent-ink"
                                    : "border-line-strong bg-surface"
                                }`}
                              >
                                {checked ? <Check size={11} strokeWidth={2.5} /> : null}
                              </span>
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
                          </button>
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
                          <button
                            key={prod.id}
                            type="button"
                            role="checkbox"
                            aria-checked={checked}
                            onClick={() =>
                              setSelectedProductIds((prev) =>
                                checked ? prev.filter((id) => id !== prod.id) : [...prev, prod.id],
                              )
                            }
                            className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition ${
                              checked ? "bg-accent-soft/50" : "hover:bg-bg/60"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                aria-hidden="true"
                                className={`flex size-4 shrink-0 items-center justify-center rounded-md border transition ${
                                  checked
                                    ? "border-accent bg-accent text-accent-ink"
                                    : "border-line-strong bg-surface"
                                }`}
                              >
                                {checked ? <Check size={11} strokeWidth={2.5} /> : null}
                              </span>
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
                          </button>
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

      {/* MODAL 4: 1-CLICK QUICK RESTOCK SHELF (BACKROOM → STORE) */}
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
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={selected}
                      onClick={() => toggleQuickRestockItem(item)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex size-4 shrink-0 items-center justify-center rounded-md border transition ${
                          selected
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-line-strong bg-surface"
                        }`}
                      >
                        {selected ? <Check size={11} strokeWidth={2.5} /> : null}
                      </span>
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
                    </button>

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
