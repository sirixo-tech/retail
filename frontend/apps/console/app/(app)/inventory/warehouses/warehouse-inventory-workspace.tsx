"use client";

import { formatInr } from "@selfx/types";
import { Button, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  Archive,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Boxes,
  Clock,
  ExternalLink,
  History,
  Monitor,
  MoreHorizontal,
  Package,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Store,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { IconActionButton } from "@/components/procurement/icon-action-button";
import {
  InventoryFeatureGuideButton,
  type InventoryGuidePageKey,
} from "@/components/inventory-feature-guide";

const PAGE_SIZE = 50;

interface ServerInventorySummary {
  total_skus?: number;
  total_units?: number;
  in_stock?: number;
  low_stock?: number;
  out_of_stock?: number;
  negative_count?: number;
  total_value_paise?: number;
}

interface LocationOption {
  id: string;
  name: string;
  code?: string;
  location_role?: string;
  warehouse_type?: "warehouse" | "dark_store" | "in_store_hub" | string | null;
  linked_stores?: Array<{ id: string; name: string; code?: string }>;
}

interface UnitOption {
  id: string;
  name: string;
  short_name?: string;
}

interface SupplierOption {
  id: string;
  name: string;
  status?: string;
}

interface WarehouseItemRow {
  id: string;
  sku: string;
  name: string;
  category?: string | null;
  unit_id?: string | null;
  unit?: string | null;
  unit_short?: string | null;
  cost_paise?: number | null;
  stock_value_paise?: number;
  preferred_supplier_id?: string | null;
  preferred_supplier_name?: string | null;
  notes?: string;
  on_hand: string;
  reorder_point: string;
  status?: string;
}

interface TenantCatalogProduct {
  id: string;
  sku: string;
  name: string;
  cost_paise?: number | null;
  unit_id?: string | null;
  unit_short?: string | null;
}

interface ActivityPayload {
  item: {
    id: string;
    name: string;
    sku: string;
    unit?: string | null;
    unit_short: string;
    cost_paise: number;
    reorder_point: number;
    status: string;
    notes: string;
  };
  location: {
    id: string;
    name: string;
    code: string;
    location_role: string;
  };
  on_hand: number;
  cost_value_paise: number;
  last_received_at: string | null;
  total_movements: number;
  recent_movements: Array<{
    id: string;
    kind: string;
    type_key: string;
    qty_delta: number;
    unit_short: string;
    source_label: string;
    source_href?: string | null;
    note: string;
    actor_name: string;
    occurred_at: string;
  }>;
  stock_across_locations: Array<{
    store_id: string;
    store_name: string;
    store_code: string;
    location_role: string;
    store_item_id: string;
    on_hand: number;
    reorder_point: number;
    status: string;
  }>;
}

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "Never";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

export function WarehouseInventoryWorkspace({
  fixedWarehouseId,
  guidePageKey = "items",
}: {
  fixedWarehouseId?: string;
  guidePageKey?: InventoryGuidePageKey;
}) {
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [selectedLocId, setSelectedLocId] = useState<string>(fixedWarehouseId || "");
  const [items, setItems] = useState<WarehouseItemRow[]>([]);
  const [catalogProducts, setCatalogProducts] = useState<TenantCatalogProduct[]>([]);
  const [units, setUnits] = useState<UnitOption[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [loading, setLoading] = useState(true);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");
  const [page, setPage] = useState(1);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [serverPaginated, setServerPaginated] = useState(false);
  const [serverTotal, setServerTotal] = useState(0);
  const [serverLastPage, setServerLastPage] = useState(1);
  const [serverSummary, setServerSummary] = useState<ServerInventorySummary | null>(null);

  // Add / Edit Item modal state (Image 5)
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<WarehouseItemRow | null>(null);
  const [addMode, setAddMode] = useState<"existing" | "new">("existing");
  const [sourceProductId, setSourceProductId] = useState("");
  const [formName, setFormName] = useState("");
  const [formSku, setFormSku] = useState("");
  const [formUnitId, setFormUnitId] = useState("");
  const [formActive, setFormActive] = useState(true);
  const [formCostRupees, setFormCostRupees] = useState("0");
  const [formSupplierId, setFormSupplierId] = useState("");
  const [formOpeningStock, setFormOpeningStock] = useState("0");
  const [formReorderLevel, setFormReorderLevel] = useState("0");
  const [formNotes, setFormNotes] = useState("");
  const [savingItem, setSavingItem] = useState(false);

  // Real-Time Activity modal state (Image 6)
  const [activityItem, setActivityItem] = useState<WarehouseItemRow | null>(null);
  const [activityData, setActivityData] = useState<ActivityPayload | null>(null);
  const [activityLoading, setActivityLoading] = useState(false);

  // Header "More" dropdown state (Image 9)
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!moreMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMoreMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [moreMenuOpen]);

  // Debounce server search input and reset to page 1
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const loadLocationItems = useCallback(
    async (
      locId: string,
      targetPage: number,
      searchTerm: string,
      signal?: AbortSignal,
    ): Promise<WarehouseItemRow[]> => {
      if (!locId) return [];
      setLoading(true);
      try {
        const params = new URLSearchParams();
        params.set("page", String(targetPage));
        params.set("per_page", String(PAGE_SIZE));
        const trimmed = searchTerm.trim();
        if (trimmed) {
          params.set("search", trimmed);
          params.set("q", trimmed);
        }
        const res = await fetch(`/api/v1/stores/${encodeURIComponent(locId)}/items?${params.toString()}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal,
        });
        if (signal?.aborted) return [];
        if (!res.ok) {
          setItems([]);
          setServerPaginated(false);
          setServerTotal(0);
          setServerLastPage(1);
          setServerSummary(null);
          notify.error("Failed to load inventory items for this location.");
          return [];
        }
        const json = (await res.json()) as {
          data?: WarehouseItemRow[] | { items?: WarehouseItemRow[]; data?: WarehouseItemRow[] };
          meta?: {
            total?: number;
            last_page?: number;
            pagination?: { total?: number; last_page?: number };
            summary?: ServerInventorySummary;
          };
        };
        if (signal?.aborted) return [];

        const rows: WarehouseItemRow[] = Array.isArray(json?.data)
          ? json.data
          : Array.isArray(json?.data?.items)
            ? json.data.items
            : Array.isArray(json?.data?.data)
              ? json.data.data
              : [];
        setItems(rows);

        const pMeta = json?.meta?.pagination ?? json?.meta ?? null;
        if (typeof pMeta?.total === "number") {
          const total = pMeta.total;
          const lastPage =
            typeof pMeta.last_page === "number"
              ? Math.max(1, pMeta.last_page)
              : Math.max(1, Math.ceil(total / PAGE_SIZE));
          setServerPaginated(true);
          setServerTotal(total);
          setServerLastPage(lastPage);
        } else {
          setServerPaginated(false);
          setServerTotal(rows.length);
          setServerLastPage(Math.max(1, Math.ceil(rows.length / PAGE_SIZE)));
        }

        setServerSummary(json?.meta?.summary ?? null);
        return rows;
      } catch (err) {
        if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return [];
        notify.error("Network error while loading warehouse inventory.");
        setItems([]);
        setServerSummary(null);
        return [];
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [],
  );

  // Trigger server-paginated reload when location, page, search, or reloadNonce changes
  useEffect(() => {
    if (!selectedLocId) return;
    const ctrl = new AbortController();
    void loadLocationItems(selectedLocId, page, debouncedSearch, ctrl.signal);
    return () => ctrl.abort();
  }, [selectedLocId, page, debouncedSearch, reloadNonce, loadLocationItems]);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [meRes, storesRes, whRes, unitsRes, supRes] = await Promise.all([
          fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/catalog/own/units", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/suppliers", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);

        if (!active) return;

        const meJson = meRes.ok ? await meRes.json() : null;
        const defaultStoreId: string = meJson?.data?.store?.id || "";

        const storesJson = storesRes.ok ? await storesRes.json() : null;
        const storesRaw: LocationOption[] = Array.isArray(storesJson?.data?.stores)
          ? storesJson.data.stores
          : Array.isArray(storesJson?.data)
            ? storesJson.data
            : [];
        const whJson = whRes.ok ? await whRes.json() : null;
        const whRaw: LocationOption[] = Array.isArray(whJson?.data?.warehouses)
          ? whJson.data.warehouses
          : Array.isArray(whJson?.data)
            ? whJson.data
            : [];

        const map = new Map<string, LocationOption>();
        for (const s of storesRaw) {
          const rawRole = String(s.location_role || "store");
          const normRole = rawRole === "dark_store" || rawRole === "in_store_hub" ? "warehouse" : rawRole;
          const inferredType =
            s.warehouse_type ||
            (rawRole === "in_store_hub" ? "in_store_hub" : rawRole === "dark_store" ? "dark_store" : null);
          map.set(s.id, {
            ...s,
            location_role: normRole,
            warehouse_type: normRole === "warehouse" ? inferredType || "warehouse" : null,
            linked_stores: Array.isArray(s.linked_stores) ? s.linked_stores : [],
          });
        }
        for (const w of whRaw) {
          const existing = map.get(w.id);
          const linked =
            Array.isArray(w.linked_stores) && w.linked_stores.length > 0
              ? w.linked_stores
              : (existing?.linked_stores ?? []);
          const whType =
            w.warehouse_type ||
            existing?.warehouse_type ||
            (linked.length > 0 ? "in_store_hub" : "warehouse");
          map.set(w.id, {
            ...existing,
            ...w,
            location_role: "warehouse",
            warehouse_type: whType,
            linked_stores: linked,
          });
        }
        const merged = Array.from(map.values());
        setLocations(merged);

        if (unitsRes.ok) {
          const uj = await unitsRes.json();
          setUnits(Array.isArray(uj?.data) ? uj.data : []);
        }
        if (supRes.ok) {
          const sj = await supRes.json();
          setSuppliers(Array.isArray(sj?.data) ? sj.data : []);
        }

        const initial =
          fixedWarehouseId ||
          merged.find((l) => l.location_role === "warehouse")?.id ||
          defaultStoreId ||
          merged[0]?.id ||
          "";

        setSelectedLocId(initial);
        if (!initial) {
          setLoading(false);
        }

        // Load tenant base catalog products for quick "Assign existing product"
        // Use an accessible retail store when available, otherwise use the selected warehouse
        // so warehouse-pinned managers never trigger a 403 on an unassigned default retail store.
        const accessibleIds = new Set(merged.map((l) => l.id));
        const isLocationScoped = Boolean(meJson?.data?.is_location_scoped);
        const accessibleRetailStoreId =
          merged.find((l) => l.location_role !== "warehouse")?.id || "";
        const preferredCatalogStoreId =
          !isLocationScoped && defaultStoreId && accessibleIds.has(defaultStoreId)
            ? defaultStoreId
            : accessibleRetailStoreId || initial;

        if (preferredCatalogStoreId) {
          void fetch(`/api/v1/stores/${encodeURIComponent(preferredCatalogStoreId)}/items?per_page=200`, {
            credentials: "include",
            headers: { Accept: "application/json" },
          })
            .then((r) => (r.ok ? r.json() : null))
            .then((j) => {
              if (!active) return;
              const rows = Array.isArray(j?.data) ? j.data : Array.isArray(j?.data?.items) ? j.data.items : [];
              setCatalogProducts(rows);
            })
            .catch(() => {});
        }
      } catch {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [fixedWarehouseId]);

  const activeLocation = useMemo(
    () => locations.find((l) => l.id === selectedLocId) ?? null,
    [locations, selectedLocId],
  );

  const groupedLocations = useMemo(() => {
    const retailStores: LocationOption[] = [];
    const warehouses: LocationOption[] = [];
    const backrooms: LocationOption[] = [];
    for (const loc of locations) {
      if (loc.warehouse_type === "in_store_hub") {
        backrooms.push(loc);
      } else if (loc.location_role === "warehouse") {
        warehouses.push(loc);
      } else {
        retailStores.push(loc);
      }
    }
    return [
      {
        key: "stores" as const,
        label: "Retail Stores (POS)",
        items: retailStores,
      },
      {
        key: "warehouses" as const,
        label: "Dark Stores & Warehouses",
        items: warehouses,
      },
      {
        key: "backrooms" as const,
        label: "In-Store Backrooms",
        items: backrooms,
      },
    ].filter((g) => g.items.length > 0);
  }, [locations]);

  const counts = useMemo(() => {
    let activeCount = 0;
    let inactiveCount = 0;
    let lowCount = 0;
    let negativeCount = 0;
    let totalValuePaise = 0;
    for (const it of items) {
      if ((it.status || "active") === "inactive") inactiveCount++;
      else activeCount++;
      const qty = Number(it.on_hand || 0);
      const reorder = Number(it.reorder_point || 0);
      if (qty < 0) negativeCount++;
      if (qty <= 0 || (reorder > 0 && qty <= reorder)) lowCount++;
      totalValuePaise += Math.round(qty * Number(it.cost_paise || 0));
    }
    return {
      total: serverPaginated ? serverTotal : items.length,
      pageTotal: items.length,
      activeCount,
      inactiveCount,
      lowCount:
        serverSummary && (serverSummary.low_stock != null || serverSummary.out_of_stock != null)
          ? Number(serverSummary.low_stock ?? 0) + Number(serverSummary.out_of_stock ?? 0)
          : lowCount,
      negativeCount:
        serverSummary?.negative_count != null ? Number(serverSummary.negative_count) : negativeCount,
      totalValuePaise:
        serverSummary?.total_value_paise != null ? Number(serverSummary.total_value_paise) : totalValuePaise,
    };
  }, [items, serverPaginated, serverTotal, serverSummary]);

  const filtered = useMemo(() => {
    const term = serverPaginated ? "" : search.trim().toLowerCase();
    return items.filter((it) => {
      const st = (it.status || "active").toLowerCase();
      if (statusFilter === "active" && st !== "active") return false;
      if (statusFilter === "inactive" && st !== "inactive") return false;
      if (term) {
        const hay = `${it.name} ${it.sku} ${it.preferred_supplier_name ?? ""}`.toLowerCase();
        if (!hay.includes(term)) return false;
      }
      return true;
    });
  }, [items, search, serverPaginated, statusFilter]);

  const assignableProducts = useMemo(() => {
    const existingSkus = new Set(items.map((i) => i.sku.toLowerCase()));
    return catalogProducts.filter((p) => !existingSkus.has(p.sku.toLowerCase()));
  }, [catalogProducts, items]);

  function openAddModal() {
    setEditingItem(null);
    setAddMode(assignableProducts.length > 0 ? "existing" : "new");
    setSourceProductId(assignableProducts[0]?.id || "");
    const firstProd = assignableProducts[0];
    setFormName("");
    setFormSku("");
    setFormUnitId(units[0]?.id || "");
    setFormActive(true);
    setFormCostRupees(firstProd?.cost_paise ? (firstProd.cost_paise / 100).toFixed(2) : "0");
    setFormSupplierId("");
    setFormOpeningStock("0");
    setFormReorderLevel("0");
    setFormNotes("");
    setItemModalOpen(true);
  }

  function openEditModal(it: WarehouseItemRow) {
    setEditingItem(it);
    setFormName(it.name);
    setFormSku(it.sku);
    setFormUnitId(it.unit_id || "");
    setFormActive((it.status || "active") !== "inactive");
    setFormCostRupees(it.cost_paise ? (it.cost_paise / 100).toFixed(2) : "0");
    setFormSupplierId(it.preferred_supplier_id || "");
    setFormOpeningStock("0");
    setFormReorderLevel(String(Number(it.reorder_point || 0)));
    setFormNotes(it.notes || "");
    setItemModalOpen(true);
  }

  async function openActivityModal(it: WarehouseItemRow) {
    setActivityItem(it);
    setActivityData(null);
    setActivityLoading(true);
    try {
      const res = await fetch(`/api/v1/stores/${selectedLocId}/items/${it.id}/activity`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        notify.error("Could not load item activity.");
        return;
      }
      const json = (await res.json()) as { data?: ActivityPayload };
      setActivityData(json.data ?? null);
    } catch {
      notify.error("Network error while loading item activity.");
    } finally {
      setActivityLoading(false);
    }
  }

  async function handleSaveItem(e: FormEvent) {
    e.preventDefault();
    if (!selectedLocId) return;
    setSavingItem(true);
    try {
      const costPaise = Math.max(0, Math.round(Number(formCostRupees || 0) * 100));
      const reorderPoint = Math.max(0, Number(formReorderLevel || 0));

      if (editingItem) {
        const res = await fetch(`/api/v1/stores/${selectedLocId}/items/${editingItem.id}/inventory-meta`, {
          method: "PATCH",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-XSRF-TOKEN": getCsrfToken(),
          },
          body: JSON.stringify({
            name: formName.trim(),
            sku: formSku.trim(),
            unit_id: formUnitId || null,
            cost_paise: costPaise,
            reorder_point: reorderPoint,
            status: formActive ? "active" : "inactive",
            preferred_supplier_id: formSupplierId || null,
            notes: formNotes.trim(),
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          notify.error(body?.error?.message || "Could not update item.");
          return;
        }
        notify.ok(`Updated ${formName.trim() || editingItem.name}.`);
      } else {
        if (addMode === "existing" && !sourceProductId) {
          notify.error("Select a product to assign to this warehouse.");
          return;
        }
        if (addMode === "new" && !formName.trim()) {
          notify.error("Enter a product name.");
          return;
        }
        const openingStock = Math.max(0, Number(formOpeningStock || 0));
        const res = await fetch(`/api/v1/stores/${selectedLocId}/items/warehouse-assign`, {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
            "X-XSRF-TOKEN": getCsrfToken(),
          },
          body: JSON.stringify({
            source_store_item_id: addMode === "existing" ? sourceProductId : undefined,
            name: addMode === "new" ? formName.trim() : undefined,
            sku: addMode === "new" ? formSku.trim() || undefined : undefined,
            unit_id: formUnitId || undefined,
            status: formActive ? "active" : "inactive",
            cost_paise: costPaise,
            preferred_supplier_id: formSupplierId || null,
            opening_stock: openingStock,
            reorder_point: reorderPoint,
            notes: formNotes.trim(),
          }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          notify.error(body?.error?.message || "Could not add item to warehouse inventory.");
          return;
        }
        notify.ok(
          openingStock > 0
            ? `Item added with opening stock of ${openingStock} to ${activeLocation?.name || "warehouse"}.`
            : `Item added to ${activeLocation?.name || "warehouse"} inventory.`,
        );
      }

      setItemModalOpen(false);
      setReloadNonce((n) => n + 1);
    } catch {
      notify.error("Network error while saving item.");
    } finally {
      setSavingItem(false);
    }
  }

  async function handleToggleActive(it: WarehouseItemRow) {
    const nextStatus = (it.status || "active") === "inactive" ? "active" : "inactive";
    try {
      const res = await fetch(`/api/v1/stores/${selectedLocId}/items/${it.id}/inventory-meta`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        notify.error("Could not update item status.");
        return;
      }
      notify.ok(nextStatus === "active" ? `Activated ${it.name}.` : `Deactivated ${it.name}.`);
      setReloadNonce((n) => n + 1);
    } catch {
      notify.error("Network error while updating item status.");
    }
  }

  const selectedUnitShort =
    units.find((u) => u.id === formUnitId)?.short_name ||
    editingItem?.unit_short ||
    catalogProducts.find((p) => p.id === sourceProductId)?.unit_short ||
    "pcs";

  return (
    <div className="space-y-5">
      {fixedWarehouseId ? (
        <div className="flex items-center gap-2 text-xs text-muted">
          <Link
            href="/inventory/warehouses"
            className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-muted transition hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All Warehouses
          </Link>
          <span>/</span>
          <span className="font-semibold text-ink">{activeLocation?.name || "Warehouse"}</span>
          <span>/</span>
          <span>Inventory Items</span>
        </div>
      ) : null}

      <PageHeader
        icon={<Boxes className="h-5 w-5" />}
        title={fixedWarehouseId ? `${activeLocation?.name || "Warehouse"} — Inventory Items` : "Inventory Items"}
        description="Stock levels, unit cost, and reorder thresholds for this location."
        chips={[
          { label: `${counts.total} items`, tone: "neutral" },
          { label: `${counts.activeCount} active`, tone: "ok" },
          ...(counts.lowCount > 0 ? [{ label: `${counts.lowCount} low/out`, tone: "warn" as const }] : []),
          ...(counts.negativeCount > 0 ? [{ label: `${counts.negativeCount} negative`, tone: "bad" as const }] : []),
          { label: `Value ${formatInr(counts.totalValuePaise)}`, tone: "accent" },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <InventoryFeatureGuideButton pageKey={guidePageKey} />
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
                title="More warehouse actions"
              >
                <MoreHorizontal className="h-4 w-4 text-muted" />
                <span>More</span>
              </button>
              {moreMenuOpen ? (
                <div
                  role="menu"
                  className="absolute right-0 z-30 mt-2 w-56 rounded-2xl border border-line bg-surface p-1.5 shadow-xl"
                >
                  {selectedLocId || fixedWarehouseId ? (
                    <>
                      <Link
                        role="menuitem"
                        href={`/store-display?store_id=${selectedLocId || fixedWarehouseId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => setMoreMenuOpen(false)}
                        className="flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-[13px] font-medium text-ink transition hover:bg-surface-muted"
                      >
                        <span className="inline-flex items-center gap-2.5">
                          <Monitor className="h-4 w-4 text-accent" />
                          <span>Store Display</span>
                        </span>
                        <ExternalLink className="h-3.5 w-3.5 text-muted" />
                      </Link>
                      <Link
                        role="menuitem"
                        href={`/printers?store_id=${selectedLocId || fixedWarehouseId}`}
                        onClick={() => setMoreMenuOpen(false)}
                        className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-ink transition hover:bg-surface-muted"
                      >
                        <Printer className="h-4 w-4 text-muted" />
                        <span>Warehouse Printers</span>
                      </Link>
                    </>
                  ) : null}
                  <Link
                    role="menuitem"
                    href={`/stock?location_id=${selectedLocId}`}
                    onClick={() => setMoreMenuOpen(false)}
                    className="flex items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium text-ink transition hover:bg-surface-muted"
                  >
                    <Store className="h-4 w-4 text-muted" />
                    <span>Open Stock</span>
                  </Link>
                </div>
              ) : null}
            </div>
            <Link
              href="/inventory/transfers"
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <ArrowLeftRight className="h-4 w-4 text-muted" />
              Transfer to Store
            </Link>
            <Button onClick={openAddModal}>
              <Plus className="h-4 w-4" />
              Add item
            </Button>
          </div>
        }
      />

      {/* Grouped Location Switcher (Retail Stores / Dark Stores & Warehouses / In-Store Backrooms) */}
      {locations.length > 1 ? (
        <div className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Active Location
              </span>
              {activeLocation ? (
                <span
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                    activeLocation.warehouse_type === "in_store_hub"
                      ? "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                      : activeLocation.location_role === "warehouse"
                        ? "border-purple-200 bg-purple-50 text-purple-800 dark:border-purple-800/60 dark:bg-purple-950/40 dark:text-purple-300"
                        : "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                  }`}
                >
                  {activeLocation.warehouse_type === "in_store_hub" ? (
                    <Archive className="h-3.5 w-3.5" />
                  ) : activeLocation.location_role === "warehouse" ? (
                    <Warehouse className="h-3.5 w-3.5" />
                  ) : (
                    <Store className="h-3.5 w-3.5" />
                  )}
                  <span className="truncate">{activeLocation.name}</span>
                  {activeLocation.warehouse_type === "in_store_hub" &&
                  activeLocation.linked_stores?.[0]?.name ? (
                    <span className="text-[10.5px] font-medium opacity-80">
                      · {activeLocation.linked_stores[0].name}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => selectedLocId && setReloadNonce((n) => n + 1)}
              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-bg text-muted hover:text-ink"
              title="Refresh inventory items"
              aria-label="Refresh inventory items"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:flex xl:flex-wrap xl:items-start xl:gap-5">
            {groupedLocations.map((group) => {
              const isStores = group.key === "stores";
              const isWarehouses = group.key === "warehouses";
              return (
                <div key={group.key} className="min-w-0 space-y-1.5">
                  <div className="flex items-center gap-1.5">
                    {isStores ? (
                      <Store className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : isWarehouses ? (
                      <Warehouse className="h-3.5 w-3.5 text-purple-600 dark:text-purple-400" />
                    ) : (
                      <Archive className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
                    )}
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                      {group.label}
                    </span>
                    <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-muted">
                      {group.items.length}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {group.items.map((loc) => {
                      const active = loc.id === selectedLocId;
                      const linkedName = loc.linked_stores?.[0]?.name;
                      const activeClass = isStores
                        ? "border-emerald-500/60 bg-emerald-50 text-emerald-900 ring-1 ring-emerald-500/20 dark:border-emerald-500/50 dark:bg-emerald-950/50 dark:text-emerald-200"
                        : isWarehouses
                          ? "border-purple-500/60 bg-purple-50 text-purple-900 ring-1 ring-purple-500/20 dark:border-purple-500/50 dark:bg-purple-950/50 dark:text-purple-200"
                          : "border-amber-500/60 bg-amber-50 text-amber-900 ring-1 ring-amber-500/20 dark:border-amber-500/50 dark:bg-amber-950/50 dark:text-amber-200";
                      return (
                        <button
                          key={loc.id}
                          type="button"
                          onClick={() => {
                            setSelectedLocId(loc.id);
                            setPage(1);
                          }}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                            active
                              ? `${activeClass} shadow-2xs`
                              : "border-line bg-bg text-muted hover:border-accent/40 hover:text-ink"
                          }`}
                        >
                          {isStores ? (
                            <Store className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          ) : isWarehouses ? (
                            <Warehouse className="h-3.5 w-3.5 shrink-0 text-purple-600 dark:text-purple-400" />
                          ) : (
                            <Archive className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                          )}
                          <span className="truncate max-w-[180px]">{loc.name}</span>
                          {group.key === "backrooms" && linkedName ? (
                            <span className="rounded-md bg-surface/80 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                              ↳ {linkedName}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {/* Main Table Card (Image 4 layout in Console Purple) */}
      <div className="rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <div className="relative min-w-[240px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, SKU, or supplier..."
              className="h-9.5 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>

          <div className="inline-flex rounded-xl border border-line bg-bg p-1">
            {(
              [
                { id: "all", label: "All", count: counts.total },
                { id: "active", label: "Active", count: counts.activeCount },
                { id: "inactive", label: "Inactive", count: counts.inactiveCount },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-semibold transition ${
                  statusFilter === tab.id ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                }`}
              >
                <span>{tab.label}</span>
                <span className="rounded-md bg-surface-muted px-1.5 py-0.5 text-[10.5px] tabular-nums text-muted">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3">Item</th>
                <th className="px-4 py-3">Unit</th>
                <th className="px-4 py-3 text-right">Cost / Unit</th>
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3 text-right">On Hand</th>
                <th className="px-4 py-3 text-right">Reorder At</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-muted">
                    Loading warehouse inventory items...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-14 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <Package className="h-8 w-8 text-muted/60" />
                      <p className="text-sm font-semibold text-ink">No items in this warehouse yet</p>
                      <p className="text-xs text-muted">
                        Click <strong className="text-ink">+ Add item</strong> to assign an existing product or create a new SKU with opening stock.
                      </p>
                      <Button className="mt-2" onClick={openAddModal}>
                        <Plus className="h-4 w-4" />
                        Add first item
                      </Button>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((it) => {
                  const qty = Number(it.on_hand || 0);
                  const reorder = Number(it.reorder_point || 0);
                  const isActive = (it.status || "active") !== "inactive";
                  const isNegative = qty < 0;
                  const isLow = !isNegative && (qty <= 0 || (reorder > 0 && qty <= reorder));

                  return (
                    <tr key={it.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-4 py-3">
                        <p className="text-[13px] font-semibold text-ink">{it.name}</p>
                        <p className="font-mono text-[11px] text-muted">{it.sku}</p>
                      </td>
                      <td className="px-4 py-3 text-muted">{it.unit_short || it.unit || "pcs"}</td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink">
                        {formatInr(Number(it.cost_paise || 0))}
                      </td>
                      <td className="px-4 py-3 text-muted">
                        {it.preferred_supplier_name ? (
                          <span className="font-medium text-ink">{it.preferred_supplier_name}</span>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span
                          className={`tabular-nums ${
                            isNegative
                              ? "font-semibold text-danger"
                              : qty <= 0
                                ? "font-bold text-rose-600 dark:text-rose-400"
                                : isLow
                                  ? "font-bold text-amber-600 dark:text-amber-400"
                                  : "font-bold text-ink"
                          }`}
                        >
                          {qty} {it.unit_short || "pcs"}
                        </span>
                        {isNegative ? (
                          <div className="mt-0.5 text-[10.5px] font-semibold text-danger">
                            Negative — reconcile
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-muted">
                        {reorder} {it.unit_short || "pcs"}
                      </td>
                      <td className="px-4 py-3">
                        {isActive ? (
                          <StatusBadge status="active">Active</StatusBadge>
                        ) : (
                          <StatusBadge status="inactive">Inactive</StatusBadge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <IconActionButton
                            label="Item activity"
                            tone="sky"
                            icon={<History className="h-3.5 w-3.5" />}
                            onClick={() => void openActivityModal(it)}
                          />
                          <IconActionButton
                            label="Edit costing & details"
                            tone="indigo"
                            icon={<Pencil className="h-3.5 w-3.5" />}
                            onClick={() => openEditModal(it)}
                          />
                          <IconActionButton
                            label={isActive ? "Deactivate item" : "Reactivate item"}
                            tone={isActive ? "rose" : "emerald"}
                            icon={isActive ? <Trash2 className="h-3.5 w-3.5" /> : <RotateCcw className="h-3.5 w-3.5" />}
                            onClick={() => void handleToggleActive(it)}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Server-Side Pagination Footer */}
        {serverPaginated && (serverLastPage > 1 || serverTotal > PAGE_SIZE) ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-xs text-muted">
            <span>
              Showing {(page - 1) * PAGE_SIZE + (items.length > 0 ? 1 : 0)}–
              {Math.min((page - 1) * PAGE_SIZE + items.length, serverTotal)} of{" "}
              <strong className="text-ink">{serverTotal}</strong> SKUs (Page {page} of {serverLastPage})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-8 cursor-pointer rounded-lg border border-line bg-bg px-3 font-medium text-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                Previous
              </button>
              <span className="grid h-8 min-w-8 place-items-center rounded-lg bg-accent px-2.5 font-semibold text-accent-ink tabular-nums">
                {page} / {serverLastPage}
              </span>
              <button
                type="button"
                disabled={page >= serverLastPage || loading}
                onClick={() => setPage((p) => Math.min(serverLastPage, p + 1))}
                className="h-8 cursor-pointer rounded-lg border border-line bg-bg px-3 font-medium text-ink disabled:cursor-not-allowed disabled:opacity-45"
              >
                Next
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* ADD / EDIT WAREHOUSE ITEM MODAL (Image 5 layout) */}
      {itemModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setItemModalOpen(false)}
        >
          <form
            onSubmit={(e) => void handleSaveItem(e)}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Boxes className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[15.5px] font-semibold text-ink">
                    {editingItem ? `Edit item: ${editingItem.name}` : "Add inventory item"}
                  </h2>
                  <p className="text-xs text-muted">
                    {editingItem
                      ? `Update unit cost, supplier, and reorder level in ${activeLocation?.name || "this warehouse"}.`
                      : `Assign a product into ${activeLocation?.name || "this warehouse"} with optional opening stock.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!editingItem ? (
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-bg p-1">
                <button
                  type="button"
                  onClick={() => setAddMode("existing")}
                  className={`h-8.5 cursor-pointer rounded-lg text-xs font-semibold transition ${
                    addMode === "existing" ? "bg-accent text-accent-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  Assign Existing Product
                </button>
                <button
                  type="button"
                  onClick={() => setAddMode("new")}
                  className={`h-8.5 cursor-pointer rounded-lg text-xs font-semibold transition ${
                    addMode === "new" ? "bg-accent text-accent-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  Quick-Create Product
                </button>
              </div>
            ) : null}

            {/* BASICS */}
            <div className="space-y-3">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Basics</p>
              {!editingItem && addMode === "existing" ? (
                <div>
                  <label className="block text-xs font-semibold text-ink">Select product from catalog *</label>
                  <select
                    required
                    value={sourceProductId}
                    onChange={(e) => {
                      setSourceProductId(e.target.value);
                      const found = assignableProducts.find((p) => p.id === e.target.value);
                      if (found) {
                        if (found.cost_paise) setFormCostRupees((found.cost_paise / 100).toFixed(2));
                        if (found.unit_id) setFormUnitId(found.unit_id);
                      }
                    }}
                    className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent"
                  >
                    <option value="">Choose a product...</option>
                    {assignableProducts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                  {assignableProducts.length === 0 ? (
                    <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                      All existing store products are already assigned here. Switch to &ldquo;Quick-Create Product&rdquo; to add a new SKU.
                    </p>
                  ) : null}
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-ink">Name *</label>
                    <input
                      type="text"
                      required
                      value={formName}
                      onChange={(e) => setFormName(e.target.value)}
                      placeholder="e.g. Organic Basmati Rice 5kg"
                      className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-ink">SKU</label>
                      <input
                        type="text"
                        value={formSku}
                        onChange={(e) => setFormSku(e.target.value)}
                        placeholder="Auto-generated if blank"
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-ink">Unit</label>
                      <select
                        value={formUnitId}
                        onChange={(e) => setFormUnitId(e.target.value)}
                        className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                      >
                        <option value="">Piece (pcs)</option>
                        {units.map((u) => (
                          <option key={u.id} value={u.id}>
                            {u.name} {u.short_name ? `(${u.short_name})` : ""}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="flex items-center justify-between rounded-xl border border-line bg-bg px-3.5 py-2.5">
                <span className="text-xs font-semibold text-ink">Active</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={formActive}
                  onClick={() => setFormActive((v) => !v)}
                  className={`relative inline-flex h-6 w-11 cursor-pointer items-center rounded-full transition ${
                    formActive ? "bg-emerald-500" : "bg-surface-muted border border-line"
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                      formActive ? "translate-x-5.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* COSTING & SOURCING */}
            <div className="space-y-3">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Costing &amp; Sourcing</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink">Cost per unit (₹)</label>
                  <div className="relative mt-1">
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={formCostRupees}
                      onChange={(e) => setFormCostRupees(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg pl-3 pr-14 text-xs font-medium tabular-nums text-ink outline-none focus:border-accent"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">
                      /{selectedUnitShort}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-muted">Used for warehouse stock valuation &amp; COGS.</p>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">Preferred supplier</label>
                  <select
                    value={formSupplierId}
                    onChange={(e) => setFormSupplierId(e.target.value)}
                    className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                  >
                    <option value="">None</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* STARTING STOCK & REORDER */}
            <div className="space-y-3">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">
                {editingItem ? "Reorder Threshold" : "Starting Stock (Optional)"}
              </p>
              <div className="grid grid-cols-2 gap-3">
                {!editingItem ? (
                  <div>
                    <label className="block text-xs font-semibold text-ink">Opening stock</label>
                    <div className="relative mt-1">
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={formOpeningStock}
                        onChange={(e) => setFormOpeningStock(e.target.value)}
                        className="h-10 w-full rounded-xl border border-line bg-bg pl-3 pr-12 text-xs font-medium tabular-nums text-ink outline-none focus:border-accent"
                      />
                      <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">
                        {selectedUnitShort}
                      </span>
                    </div>
                  </div>
                ) : null}
                <div className={editingItem ? "col-span-2" : ""}>
                  <label className="block text-xs font-semibold text-ink">Reorder level</label>
                  <div className="relative mt-1">
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={formReorderLevel}
                      onChange={(e) => setFormReorderLevel(e.target.value)}
                      className="h-10 w-full rounded-xl border border-line bg-bg pl-3 pr-12 text-xs font-medium tabular-nums text-ink outline-none focus:border-accent"
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] text-muted">
                      {selectedUnitShort}
                    </span>
                  </div>
                </div>
              </div>
              {!editingItem ? (
                <p className="text-[11px] text-muted">
                  Sets the starting quantity for <strong className="text-ink">{activeLocation?.name || "this warehouse"}</strong>. Adjust anytime on the Stock page or transfer to stores.
                </p>
              ) : null}
            </div>

            {/* NOTES */}
            <div className="space-y-1.5">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Notes</p>
              <textarea
                rows={3}
                maxLength={1000}
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="Storage conditions, pack size, carton count, or warehouse notes..."
                className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs text-ink outline-none focus:border-accent"
              />
              <p className="text-right text-[10.5px] text-muted">{formNotes.length}/1000</p>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={() => setItemModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingItem}>
                {savingItem ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* REAL-TIME ACTIVITY MODAL (Image 6 layout, Retail Stock Across Locations) */}
      {activityItem ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setActivityItem(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Clock className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">Activity: {activityItem.name}</h2>
                  <p className="text-xs text-muted">
                    Real-time stock ledger movements and multi-location balances for <span className="font-mono">{activityItem.sku}</span>.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActivityItem(null)}
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {activityLoading || !activityData ? (
              <div className="py-12 text-center text-xs text-muted">Loading real-time item activity...</div>
            ) : (
              <>
                {/* 3-Column KPI Strip (Image 6) */}
                <div className="grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-bg py-3.5">
                  <div className="px-4">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">On Hand</p>
                    <p
                      className={`mt-1 text-base font-bold tabular-nums ${
                        activityData.on_hand < 0 ? "text-danger" : "text-ink"
                      }`}
                    >
                      {activityData.on_hand} {activityData.item.unit_short}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-muted">
                      {activityData.on_hand < 0 ? "Negative — reconcile" : `In ${activityData.location.name}`}
                    </p>
                  </div>
                  <div className="px-4">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Cost Value</p>
                    <p className="mt-1 text-base font-bold tabular-nums text-ink">
                      {formatInr(activityData.cost_value_paise)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      @ {formatInr(activityData.item.cost_paise)}/{activityData.item.unit_short}
                    </p>
                  </div>
                  <div className="px-4">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-muted">Last Received</p>
                    <p className="mt-1 text-sm font-bold text-ink">
                      {formatDateTime(activityData.last_received_at)}
                    </p>
                    <p className="mt-0.5 text-[11px] text-muted">
                      {activityData.total_movements} ledger {activityData.total_movements === 1 ? "entry" : "entries"}
                    </p>
                  </div>
                </div>

                {/* 2-Column Body: Recent Activity + Stock Across Locations */}
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="space-y-2.5">
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Recent Activity</p>
                    {activityData.recent_movements.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-line bg-bg p-5 text-center text-xs text-muted">
                        No stock movements recorded yet.
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {activityData.recent_movements.slice(0, 6).map((m) => (
                          <div
                            key={m.id}
                            className="flex items-start justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2.5"
                          >
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-ink">
                                {m.kind}
                                {m.note ? <span className="font-normal text-muted"> · {m.note}</span> : null}
                              </p>
                              <p className="mt-0.5 text-[11px] text-muted">
                                {formatDateTime(m.occurred_at)} · {m.source_label}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 text-xs font-bold tabular-nums ${
                                m.qty_delta >= 0
                                  ? "text-emerald-600 dark:text-emerald-400"
                                  : "text-rose-600 dark:text-rose-400"
                              }`}
                            >
                              {m.qty_delta >= 0 ? `+${m.qty_delta}` : m.qty_delta} {m.unit_short}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    <Link
                      href={`/inventory/movements?item_id=${activityData.item.id}&store_id=${activityData.location.id}`}
                      className="inline-flex cursor-pointer items-center gap-1 text-xs font-semibold text-accent hover:underline"
                    >
                      All stock movements
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  </div>

                  <div className="space-y-2.5">
                    <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Stock Across Locations</p>
                    <div className="space-y-2">
                      {activityData.stock_across_locations.map((loc) => (
                        <div
                          key={loc.store_item_id}
                          className="flex items-center justify-between gap-2 rounded-xl border border-line bg-bg px-3 py-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-ink">{loc.store_name}</p>
                            <p className="text-[11px] text-muted">
                              {loc.location_role === "warehouse" ? "Warehouse" : "Retail Store"}
                              {loc.store_code ? ` · ${loc.store_code}` : ""}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 text-xs font-bold tabular-nums ${
                              loc.on_hand < 0 ? "text-danger" : "text-ink"
                            }`}
                          >
                            {loc.on_hand} {activityData.item.unit_short}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-3 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={() => setActivityItem(null)}>
                Close
              </Button>
              <Button
                type="button"
                onClick={() => {
                  const target = activityItem;
                  setActivityItem(null);
                  if (target) openEditModal(target);
                }}
              >
                <Pencil className="h-4 w-4" />
                Edit item
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
