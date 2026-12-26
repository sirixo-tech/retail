"use client";

import { formatInr } from "@selfx/types";
import {
  Button,
  DateTimePicker,
  Modal,
  PageHeader,
  confirmAction,
  notify,
} from "@selfx/ui";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Building2,
  Calculator,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Edit3,
  FileSpreadsheet,
  Globe,
  Info,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Store,
  Tag,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { BulkGenerateModal } from "./bulk-generate-modal";
import {
  CHANNEL_OPTIONS,
  PRECEDENCE_DISMISS_KEY,
  PRIORITY_PRESETS,
  QUICK_PRESETS,
  SAMPLE_RATE_CSV,
  computePriceMetrics,
  formatDateTimeShort,
  formatSignedPct,
  getChannelMeta,
  getDisplayTierCount,
  getScheduleBadgeStyle,
  isoToPickerValue,
  pickerValueToIso,
  priorityLabel,
  readXsrf,
  resolveScheduleStatus,
  type BrandOpt,
  type CategoryOpt,
  type CustomerOpt,
  type DraftEditRow,
  type PriceListChannel,
  type PriceListItemRow,
  type PriceListRow,
  type StoreItemOpt,
  type StoreOpt,
} from "./price-lists-types";
import { PriceSimulatorModal } from "./price-simulator-modal";
import { ProductCombobox } from "./product-combobox";

function ChannelIcon({ channel, size = 12 }: { channel: string; size?: number }) {
  switch (channel) {
    case "online":
      return <Globe size={size} />;
    case "pos":
      return <Store size={size} />;
    case "wholesale":
      return <Boxes size={size} />;
    case "b2b":
      return <Building2 size={size} />;
    default:
      return <Layers size={size} />;
  }
}

function isRowDirty(row: PriceListItemRow, draft?: DraftEditRow): boolean {
  if (!draft) return false;
  const origQty = Number(row.min_qty);
  const origSell = row.selling_price_paise;
  const origMrp = row.mrp_paise;

  const dQty = Number(draft.min_qty);
  const dSell = Math.round(Number(draft.selling) * 100);
  const dMrp = Math.round(Number(draft.mrp || draft.selling) * 100);

  if (!Number.isFinite(dQty) || !Number.isFinite(dSell) || !Number.isFinite(dMrp)) {
    return true;
  }
  return (
    Math.abs(dQty - origQty) > 0.0005 ||
    dSell !== origSell ||
    dMrp !== origMrp
  );
}

export default function PriceListsPage() {
  const [stores, setStores] = useState<StoreOpt[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>("");
  const [quickAddStoreId, setQuickAddStoreId] = useState<string>("");
  const [priceLists, setPriceLists] = useState<PriceListRow[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // Taxonomy for Bulk Generate
  const [categories, setCategories] = useState<CategoryOpt[]>([]);
  const [brands, setBrands] = useState<BrandOpt[]>([]);

  // Dismissible precedence strip
  const [precedenceDismissed, setPrecedenceDismissed] = useState<boolean>(true);

  // Right pane tabs
  const [activeTab, setActiveTab] = useState<"items" | "csv" | "customers">("items");

  // Items in selected price list
  const [listItems, setListItems] = useState<PriceListItemRow[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [catalogItems, setCatalogItems] = useState<StoreItemOpt[]>([]);
  const [itemSearch, setItemSearch] = useState("");
  const [itemFilter, setItemFilter] = useState<"all" | "multi_qty" | "below_cost">("all");
  const [draftEdits, setDraftEdits] = useState<Record<string, DraftEditRow>>({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);
  const [deletingRowId, setDeletingRowId] = useState<string | null>(null);
  const [batchSaving, setBatchSaving] = useState(false);

  // Quick-add SKU tier row
  const [newItemId, setNewItemId] = useState("");
  const [newMinQty, setNewMinQty] = useState("1");
  const [newSellingRs, setNewSellingRs] = useState("");
  const [newMrpRs, setNewMrpRs] = useState("");
  const [addingTier, setAddingTier] = useState(false);

  // CSV upload / export state
  const [csvText, setCsvText] = useState(SAMPLE_RATE_CSV);
  const [csvFileName, setCsvFileName] = useState<string | null>(null);
  const [isDraggingCsv, setIsDraggingCsv] = useState(false);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [exportingCsvMode, setExportingCsvMode] = useState<"current" | "template" | null>(null);
  const [csvResult, setCsvResult] = useState<{
    applied: number;
    failed: number;
    errors: Array<{ row?: number; sku?: string; error?: string }>;
  } | null>(null);

  // Customers assignment state
  const [customers, setCustomers] = useState<CustomerOpt[]>([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [customerFilter, setCustomerFilter] = useState<"all" | "assigned">("all");
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [assigningCustomerId, setAssigningCustomerId] = useState<string | null>(null);

  // Create / Edit Price List Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingList, setEditingList] = useState<PriceListRow | null>(null);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [formName, setFormName] = useState("");
  const [formChannel, setFormChannel] = useState<PriceListChannel>("wholesale");
  const [formPriority, setFormPriority] = useState<number>(10);
  const [formDescription, setFormDescription] = useState("");
  const [formIsDefault, setFormIsDefault] = useState(false);
  const [formIsActive, setFormIsActive] = useState(true);
  const [showScheduleFields, setShowScheduleFields] = useState(false);
  const [formStartsAt, setFormStartsAt] = useState("");
  const [formEndsAt, setFormEndsAt] = useState("");
  const [savingList, setSavingList] = useState(false);

  // Studio Modals
  const [bulkGenerateOpen, setBulkGenerateOpen] = useState(false);
  const [simulatorOpen, setSimulatorOpen] = useState(false);

  useEffect(() => {
    try {
      const dismissed = window.localStorage.getItem(PRECEDENCE_DISMISS_KEY) === "1";
      setPrecedenceDismissed(dismissed);
    } catch {
      setPrecedenceDismissed(false);
    }
  }, []);

  function dismissPrecedenceStrip() {
    setPrecedenceDismissed(true);
    try {
      window.localStorage.setItem(PRECEDENCE_DISMISS_KEY, "1");
    } catch {
      // ignore storage quota errors
    }
  }

  const effectiveCatalogStoreId = useMemo(() => {
    if (activeStoreId && activeStoreId !== "all") return activeStoreId;
    return quickAddStoreId || stores[0]?.id || "";
  }, [activeStoreId, quickAddStoreId, stores]);

  const catalogById = useMemo(() => {
    const map = new Map<string, StoreItemOpt>();
    for (const it of catalogItems) {
      map.set(it.id, it);
    }
    return map;
  }, [catalogItems]);

  const selectedList = useMemo(
    () => priceLists.find((p) => p.id === selectedListId) ?? null,
    [priceLists, selectedListId],
  );

  const defaultList = useMemo(
    () => priceLists.find((p) => p.is_default) ?? null,
    [priceLists],
  );

  const customLists = useMemo(
    () => priceLists.filter((p) => !p.is_default),
    [priceLists],
  );

  const customerCountByList = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of customers) {
      if (c.price_list_id) {
        map.set(c.price_list_id, (map.get(c.price_list_id) ?? 0) + 1);
      }
    }
    return map;
  }, [customers]);

  const loadPriceLists = useCallback(async (storeId?: string) => {
    const qs =
      storeId && storeId !== "all" ? `?store_id=${encodeURIComponent(storeId)}` : "";
    const res = await fetch(`/api/v1/price-lists${qs}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { data?: PriceListRow[] };
    const rows = Array.isArray(body.data) ? body.data : [];
    setPriceLists(rows);
    setSelectedListId((prev) => {
      if (prev && rows.some((r) => r.id === prev)) return prev;
      const firstCustom = rows.find((r) => !r.is_default);
      return firstCustom?.id ?? rows[0]?.id ?? "";
    });
  }, []);

  const loadStoreCatalog = useCallback(async (storeId: string) => {
    if (!storeId || storeId === "all") return;
    const res = await fetch(`/api/v1/stores/${storeId}/items`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { data?: StoreItemOpt[] };
    setCatalogItems(Array.isArray(body.data) ? body.data : []);
  }, []);

  const loadTaxonomy = useCallback(async () => {
    const [catRes, brandRes] = await Promise.all([
      fetch("/api/v1/catalog/own/categories", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }).catch(() => null),
      fetch("/api/v1/catalog/own/brands", {
        credentials: "include",
        headers: { Accept: "application/json" },
      }).catch(() => null),
    ]);
    if (catRes?.ok) {
      const catJson = (await catRes.json().catch(() => ({}))) as { data?: CategoryOpt[] };
      setCategories(Array.isArray(catJson.data) ? catJson.data : []);
    }
    if (brandRes?.ok) {
      const brandJson = (await brandRes.json().catch(() => ({}))) as { data?: BrandOpt[] };
      setBrands(Array.isArray(brandJson.data) ? brandJson.data : []);
    }
  }, []);

  const loadListItems = useCallback(async (priceListId: string, storeId: string) => {
    if (!priceListId) {
      setListItems([]);
      setDraftEdits({});
      return;
    }
    setLoadingItems(true);
    try {
      const qs = storeId ? `?store_id=${encodeURIComponent(storeId)}` : "";
      const res = await fetch(`/api/v1/price-lists/${priceListId}/items${qs}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        setListItems([]);
        setDraftEdits({});
        return;
      }
      const body = (await res.json().catch(() => ({}))) as {
        data?: { items?: PriceListItemRow[] };
      };
      const rows = Array.isArray(body.data?.items) ? body.data.items : [];
      setListItems(rows);
      const initialDrafts: Record<string, DraftEditRow> = {};
      for (const r of rows) {
        initialDrafts[r.id] = {
          min_qty: String(r.min_qty),
          selling: (r.selling_price_paise / 100).toFixed(2),
          mrp: (r.mrp_paise / 100).toFixed(2),
        };
      }
      setDraftEdits(initialDrafts);
    } finally {
      setLoadingItems(false);
    }
  }, []);

  const loadCustomers = useCallback(async (q = "") => {
    setLoadingCustomers(true);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}&limit=100` : "?limit=100";
      const res = await fetch(`/api/v1/customers${qs}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return;
      const body = (await res.json().catch(() => ({}))) as {
        data?: CustomerOpt[] | { data?: CustomerOpt[] };
      };
      const rows = Array.isArray(body.data)
        ? body.data
        : Array.isArray(body.data?.data)
          ? body.data.data
          : [];
      setCustomers(rows);
    } finally {
      setLoadingCustomers(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function bootstrap() {
      setLoading(true);
      try {
        const [meRes, storesRes] = await Promise.all([
          fetch("/api/v1/auth/staff/me", {
            credentials: "include",
            headers: { Accept: "application/json" },
          }),
          fetch("/api/v1/stores", {
            credentials: "include",
            headers: { Accept: "application/json" },
          }),
        ]);
        if (meRes.status === 401) {
          window.location.href = "/login";
          return;
        }
        const meJson = (await meRes.json().catch(() => ({}))) as {
          data?: { store_id?: string | null; active_store_id?: string | null };
        };
        const storesJson = (await storesRes.json().catch(() => ({}))) as {
          data?: StoreOpt[] | { stores?: StoreOpt[] };
        };
        const storeList: StoreOpt[] = Array.isArray(storesJson.data)
          ? storesJson.data
          : Array.isArray(storesJson.data?.stores)
            ? storesJson.data.stores
            : [];
        if (cancelled) return;
        setStores(storeList);
        const preferredStoreId =
          meJson.data?.active_store_id || meJson.data?.store_id || "";
        const resolvedStore = storeList.some((s) => s.id === preferredStoreId)
          ? preferredStoreId
          : storeList[0]?.id || "";
        setActiveStoreId(resolvedStore);
        setQuickAddStoreId(resolvedStore);
        await Promise.all([
          loadPriceLists(resolvedStore),
          resolvedStore ? loadStoreCatalog(resolvedStore) : Promise.resolve(),
          loadCustomers(),
          loadTaxonomy(),
        ]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [loadPriceLists, loadStoreCatalog, loadCustomers, loadTaxonomy]);

  useEffect(() => {
    if (!loading && activeStoreId) {
      void loadPriceLists(activeStoreId);
    }
  }, [activeStoreId, loading, loadPriceLists]);

  useEffect(() => {
    if (effectiveCatalogStoreId) {
      void loadStoreCatalog(effectiveCatalogStoreId);
    }
  }, [effectiveCatalogStoreId, loadStoreCatalog]);

  useEffect(() => {
    if (selectedListId) {
      void loadListItems(selectedListId, activeStoreId);
      setCsvResult(null);
      setItemFilter("all");
      setItemSearch("");
    }
  }, [selectedListId, activeStoreId, loadListItems]);

  function openCreateModal() {
    setEditingList(null);
    setSelectedPresetId(null);
    setFormName("");
    setFormChannel("wholesale");
    setFormPriority(10);
    setFormDescription("");
    setFormIsDefault(false);
    setFormIsActive(true);
    setShowScheduleFields(false);
    setFormStartsAt("");
    setFormEndsAt("");
    setModalOpen(true);
  }

  function openEditModal(pl: PriceListRow) {
    setEditingList(pl);
    setSelectedPresetId(null);
    setFormName(pl.name);
    setFormChannel(
      (CHANNEL_OPTIONS.some((c) => c.value === pl.channel)
        ? pl.channel
        : "all") as PriceListChannel,
    );
    setFormPriority(Number(pl.priority ?? 10) || 10);
    setFormDescription(pl.description ?? "");
    setFormIsDefault(Boolean(pl.is_default));
    setFormIsActive(pl.is_active !== false);
    const startVal = isoToPickerValue(pl.starts_at);
    const endVal = isoToPickerValue(pl.ends_at);
    setFormStartsAt(startVal);
    setFormEndsAt(endVal);
    setShowScheduleFields(Boolean(startVal || endVal));
    setModalOpen(true);
  }

  function applyQuickPreset(presetId: string) {
    const preset = QUICK_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setFormName(preset.name);
    setFormChannel(preset.channel);
    setFormPriority(preset.priority);
    setFormDescription(preset.description);
  }

  async function handleSavePriceList(e: FormEvent) {
    e.preventDefault();
    if (!formName.trim()) {
      notify.error("Enter a price list name.");
      return;
    }
    if (formStartsAt && formEndsAt && new Date(formEndsAt) <= new Date(formStartsAt)) {
      notify.error("End date & time must be after start date & time.");
      return;
    }
    setSavingList(true);
    try {
      const url = editingList
        ? `/api/v1/price-lists/${editingList.id}`
        : "/api/v1/price-lists";
      const method = editingList ? "PUT" : "POST";
      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          name: formName.trim(),
          channel: formChannel,
          priority: Math.max(1, formPriority || 10),
          description: formDescription.trim() || null,
          is_default: formIsDefault,
          is_active: formIsActive,
          starts_at: pickerValueToIso(formStartsAt),
          ends_at: pickerValueToIso(formEndsAt),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { id?: string };
        error?: { message?: string };
      };
      if (!res.ok) {
        notify.error(body.error?.message || "Could not save price list.");
        return;
      }
      notify(editingList ? "Price list updated." : "Price list created.", "ok");
      setModalOpen(false);
      await loadPriceLists(activeStoreId);
      if (!editingList && body.data?.id) {
        setSelectedListId(String(body.data.id));
      }
    } finally {
      setSavingList(false);
    }
  }

  async function handleDeletePriceList(pl: PriceListRow) {
    if (pl.is_default) {
      notify.error("The default price list cannot be deleted.");
      return;
    }
    const ok = await confirmAction({
      title: `Delete "${pl.name}"?`,
      message:
        "All SKU rates on this price list will be removed and assigned customers will revert to standard pricing.",
      confirmLabel: "Delete Price List",
      tone: "danger",
    });
    if (!ok) return;
    const res = await fetch(`/api/v1/price-lists/${pl.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": readXsrf() },
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      notify.error(body.error?.message || "Failed to delete price list.");
      return;
    }
    notify("Price list deleted.", "ok");
    await Promise.all([loadPriceLists(activeStoreId), loadCustomers()]);
  }

  async function handleAddTierRow(e: FormEvent) {
    e.preventDefault();
    if (!selectedListId || !newItemId) {
      notify.error("Select a product SKU first.");
      return;
    }
    const sellNum = Number(newSellingRs);
    const qtyNum = Number(newMinQty || 1);
    if (!Number.isFinite(sellNum) || sellNum < 0) {
      notify.error("Enter a valid selling price (₹).");
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      notify.error("Min Qty must be greater than 0.");
      return;
    }
    const mrpNum = newMrpRs.trim() ? Math.max(sellNum, Number(newMrpRs)) : sellNum;
    setAddingTier(true);
    try {
      const res = await fetch(`/api/v1/price-lists/${selectedListId}/items`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          store_id: effectiveCatalogStoreId || undefined,
          items: [
            {
              store_item_id: newItemId,
              min_qty: qtyNum,
              selling_price_paise: Math.round(sellNum * 100),
              mrp_paise: Math.round(mrpNum * 100),
            },
          ],
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        notify.error(body.error?.message || "Failed to add SKU rate.");
        return;
      }
      notify("SKU rate tier saved.", "ok");
      setNewItemId("");
      setNewMinQty("1");
      setNewSellingRs("");
      setNewMrpRs("");
      await Promise.all([
        loadListItems(selectedListId, activeStoreId),
        loadPriceLists(activeStoreId),
      ]);
    } finally {
      setAddingTier(false);
    }
  }

  async function handleSaveInlineRow(row: PriceListItemRow) {
    const draft = draftEdits[row.id];
    if (!draft || !selectedListId) return;
    const sellNum = Number(draft.selling);
    const qtyNum = Number(draft.min_qty || 1);
    if (!Number.isFinite(sellNum) || sellNum < 0) {
      notify.error("Enter a valid selling price (₹).");
      return;
    }
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      notify.error("Min Qty must be greater than 0.");
      return;
    }
    const mrpNum = Math.max(sellNum, Number(draft.mrp || draft.selling));
    setSavingRowId(row.id);
    try {
      const res = await fetch(`/api/v1/price-lists/${selectedListId}/items`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          store_id: row.store_id || (activeStoreId !== "all" ? activeStoreId : undefined),
          items: [
            {
              store_item_id: row.store_item_id,
              min_qty: qtyNum,
              selling_price_paise: Math.round(sellNum * 100),
              mrp_paise: Math.round(mrpNum * 100),
            },
          ],
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        notify.error(body.error?.message || "Could not update SKU rate.");
        return;
      }
      if (Math.abs(qtyNum - Number(row.min_qty)) > 0.0005) {
        await fetch(`/api/v1/price-lists/${selectedListId}/items/${row.id}`, {
          method: "DELETE",
          credentials: "include",
          headers: { Accept: "application/json", "X-XSRF-TOKEN": readXsrf() },
        }).catch(() => null);
      }
      notify(`Updated rate for ${row.sku} (Min Qty ≥ ${qtyNum}).`, "ok");
      await Promise.all([
        loadListItems(selectedListId, activeStoreId),
        loadPriceLists(activeStoreId),
      ]);
    } finally {
      setSavingRowId(null);
    }
  }

  async function handleDeleteTierRow(row: PriceListItemRow) {
    if (!selectedListId) return;
    const ok = await confirmAction({
      title: `Remove rate for ${row.item_name}?`,
      message: `Removes the Min Qty ≥ ${row.min_qty} rate (${formatInr(row.selling_price_paise)}) from "${selectedList?.name}". This SKU will fall back to standard pricing for this tier.`,
      confirmLabel: "Remove Rate",
      tone: "danger",
    });
    if (!ok) return;
    setDeletingRowId(row.id);
    try {
      const res = await fetch(`/api/v1/price-lists/${selectedListId}/items/${row.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": readXsrf() },
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        notify.error(body.error?.message || "Could not remove SKU rate.");
        return;
      }
      notify(`Removed ${row.sku} (Min Qty ≥ ${row.min_qty}).`, "ok");
      await Promise.all([
        loadListItems(selectedListId, activeStoreId),
        loadPriceLists(activeStoreId),
      ]);
    } finally {
      setDeletingRowId(null);
    }
  }

  const dirtyRows = useMemo(
    () => listItems.filter((row) => isRowDirty(row, draftEdits[row.id])),
    [listItems, draftEdits],
  );

  function handleDiscardAllDrafts() {
    const reset: Record<string, DraftEditRow> = {};
    for (const r of listItems) {
      reset[r.id] = {
        min_qty: String(r.min_qty),
        selling: (r.selling_price_paise / 100).toFixed(2),
        mrp: (r.mrp_paise / 100).toFixed(2),
      };
    }
    setDraftEdits(reset);
  }

  async function handleBatchSaveDirtyRows() {
    if (!selectedListId || dirtyRows.length === 0) return;
    const payloadItems: Array<{
      store_item_id: string;
      min_qty: number;
      selling_price_paise: number;
      mrp_paise: number;
    }> = [];
    const replacedRowIds: string[] = [];

    for (const row of dirtyRows) {
      const d = draftEdits[row.id];
      if (!d) continue;
      const sellNum = Number(d.selling);
      const qtyNum = Number(d.min_qty);
      if (!Number.isFinite(sellNum) || sellNum < 0) {
        notify.error(`Invalid selling price on ${row.sku}.`);
        return;
      }
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        notify.error(`Invalid Min Qty on ${row.sku}.`);
        return;
      }
      const mrpNum = Math.max(sellNum, Number(d.mrp || d.selling));
      payloadItems.push({
        store_item_id: row.store_item_id,
        min_qty: qtyNum,
        selling_price_paise: Math.round(sellNum * 100),
        mrp_paise: Math.round(mrpNum * 100),
      });
      if (Math.abs(qtyNum - Number(row.min_qty)) > 0.0005) {
        replacedRowIds.push(row.id);
      }
    }

    setBatchSaving(true);
    try {
      const res = await fetch(`/api/v1/price-lists/${selectedListId}/items`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          store_id: activeStoreId && activeStoreId !== "all" ? activeStoreId : undefined,
          items: payloadItems,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        notify.error(body.error?.message || "Could not save price changes.");
        return;
      }
      if (replacedRowIds.length > 0) {
        await Promise.all(
          replacedRowIds.map((oldId) =>
            fetch(`/api/v1/price-lists/${selectedListId}/items/${oldId}`, {
              method: "DELETE",
              credentials: "include",
              headers: { Accept: "application/json", "X-XSRF-TOKEN": readXsrf() },
            }).catch(() => null),
          ),
        );
      }
      notify(`Saved ${payloadItems.length} price update(s).`, "ok");
      await Promise.all([
        loadListItems(selectedListId, activeStoreId),
        loadPriceLists(activeStoreId),
      ]);
    } finally {
      setBatchSaving(false);
    }
  }

  async function handleExportCsv(includeAllStoreSkus: boolean) {
    if (!selectedList) return;
    const mode = includeAllStoreSkus ? "template" : "current";
    const exportStore =
      activeStoreId && activeStoreId !== "all" ? activeStoreId : effectiveCatalogStoreId;
    const params = new URLSearchParams();
    if (exportStore) params.set("store_id", exportStore);
    params.set("include_all_store_skus", includeAllStoreSkus ? "1" : "0");

    setExportingCsvMode(mode);
    try {
      const res = await fetch(
        `/api/v1/price-lists/${selectedList.id}/export?${params.toString()}`,
        {
          credentials: "include",
          headers: { Accept: "text/csv, application/json" },
        },
      );
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        notify.error(errBody.error?.message || "Could not export CSV.");
        return;
      }
      const csvBlob = await res.blob();
      const url = URL.createObjectURL(csvBlob);
      const a = document.createElement("a");
      const slug = selectedList.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "");
      a.href = url;
      a.download = includeAllStoreSkus
        ? `${slug || "price-list"}-all-skus-template.csv`
        : `${slug || "price-list"}-rates.csv`;
      a.click();
      URL.revokeObjectURL(url);
      notify(
        includeAllStoreSkus
          ? "Downloaded all store SKUs CSV template."
          : `Exported "${selectedList.name}" CSV.`,
        "ok",
      );
    } finally {
      setExportingCsvMode(null);
    }
  }

  async function handleCsvUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedListId || !csvText.trim()) {
      notify.error("Paste or load a CSV file first.");
      return;
    }
    setUploadingCsv(true);
    setCsvResult(null);
    try {
      const res = await fetch(`/api/v1/price-lists/${selectedListId}/items`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          store_id: effectiveCatalogStoreId || undefined,
          csv_text: csvText,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: {
          applied: number;
          failed: number;
          errors: Array<{ row?: number; sku?: string; error?: string }>;
        };
        error?: {
          message?: string;
          details?: {
            applied?: number;
            failed?: number;
            errors?: Array<{ row?: number; sku?: string; error?: string }>;
          };
        };
      };
      if (!res.ok) {
        const errDetails = body.error?.details;
        if (errDetails && Array.isArray(errDetails.errors)) {
          setCsvResult({
            applied: errDetails.applied ?? 0,
            failed: errDetails.failed ?? errDetails.errors.length,
            errors: errDetails.errors,
          });
        }
        notify.error(body.error?.message || "CSV upload failed.");
        return;
      }
      const d = body.data ?? { applied: 0, failed: 0, errors: [] };
      setCsvResult(d);
      notify(
        `Applied ${d.applied} rate row(s)${d.failed ? ` (${d.failed} skipped)` : ""}.`,
        d.failed ? "warn" : "ok",
      );
      await Promise.all([
        loadListItems(selectedListId, activeStoreId),
        loadPriceLists(activeStoreId),
      ]);
    } finally {
      setUploadingCsv(false);
    }
  }

  async function loadCsvFile(file: File) {
    setCsvFileName(file.name);
    setCsvText(await file.text());
    setCsvResult(null);
  }

  async function handleCsvFileChange(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    await loadCsvFile(f);
  }

  async function handleCsvDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDraggingCsv(false);
    const f = e.dataTransfer.files?.[0];
    if (!f) return;
    await loadCsvFile(f);
  }

  async function handleToggleCustomerAssignment(c: CustomerOpt) {
    if (!selectedListId) return;
    const isAssigned = c.price_list_id === selectedListId;
    setAssigningCustomerId(c.id);
    try {
      const res = await fetch(`/api/v1/customers/${c.id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": readXsrf(),
        },
        body: JSON.stringify({
          name: c.name,
          phone: c.phone_e164 || "0000000000",
          email: c.email ?? null,
          gstin: c.gstin ?? null,
          price_list_id: isAssigned ? null : selectedListId,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
        notify.error(body.error?.message || "Could not update customer rate card.");
        return;
      }
      setCustomers((prev) =>
        prev.map((row) =>
          row.id === c.id
            ? { ...row, price_list_id: isAssigned ? null : selectedListId }
            : row,
        ),
      );
      notify(
        isAssigned
          ? `Removed ${c.name} from "${selectedList?.name}".`
          : `Assigned ${c.name} to "${selectedList?.name}".`,
        "ok",
      );
      void loadPriceLists(activeStoreId);
    } finally {
      setAssigningCustomerId(null);
    }
  }

  // Enrich rows with live draft metrics & catalog fallbacks
  const enrichedListItems = useMemo(() => {
    return listItems.map((row) => {
      const cat = catalogById.get(row.store_item_id);
      const baseSellingPaise =
        row.base_selling_price_paise ?? cat?.selling_price_paise ?? null;
      const baseMrpPaise = row.base_mrp_paise ?? cat?.mrp_paise ?? null;
      const costPaise = row.cost_paise ?? cat?.cost_paise ?? null;
      const d = draftEdits[row.id];
      const draftSellingPaise = d
        ? Math.round((Number(d.selling) || 0) * 100)
        : row.selling_price_paise;
      const dirty = isRowDirty(row, d);
      const liveMetrics = dirty
        ? computePriceMetrics(draftSellingPaise, baseSellingPaise, costPaise)
        : {
            deltaPct:
              row.delta_pct ??
              computePriceMetrics(row.selling_price_paise, baseSellingPaise, costPaise).deltaPct,
            marginPct:
              row.margin_pct ??
              computePriceMetrics(row.selling_price_paise, baseSellingPaise, costPaise).marginPct,
            belowCost:
              row.below_cost ??
              computePriceMetrics(row.selling_price_paise, baseSellingPaise, costPaise).belowCost,
          };
      return {
        row,
        baseSellingPaise,
        baseMrpPaise,
        costPaise,
        categoryName: row.category_name ?? cat?.category ?? null,
        unitShort: row.unit_short ?? cat?.unit_short ?? null,
        dirty,
        ...liveMetrics,
      };
    });
  }, [listItems, catalogById, draftEdits]);

  const multiQtyCount = useMemo(
    () => enrichedListItems.filter((x) => Number(x.row.min_qty) > 1).length,
    [enrichedListItems],
  );

  const belowCostCount = useMemo(
    () => enrichedListItems.filter((x) => x.belowCost).length,
    [enrichedListItems],
  );

  const filteredEnrichedItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return enrichedListItems.filter((item) => {
      if (itemFilter === "multi_qty" && Number(item.row.min_qty) <= 1) return false;
      if (itemFilter === "below_cost" && !item.belowCost) return false;
      if (!q) return true;
      return (
        item.row.sku.toLowerCase().includes(q) ||
        item.row.item_name.toLowerCase().includes(q) ||
        (item.categoryName || "").toLowerCase().includes(q) ||
        (item.row.store_name || "").toLowerCase().includes(q) ||
        String(item.row.min_qty).includes(q)
      );
    });
  }, [enrichedListItems, itemSearch, itemFilter]);

  const selectedQuickAddProduct = useMemo(
    () => catalogItems.find((x) => x.id === newItemId) ?? null,
    [catalogItems, newItemId],
  );

  const quickAddPreviewMetrics = useMemo(() => {
    if (!selectedQuickAddProduct) return null;
    const sellNum = Number(newSellingRs);
    if (!Number.isFinite(sellNum) || sellNum <= 0) return null;
    return computePriceMetrics(
      Math.round(sellNum * 100),
      selectedQuickAddProduct.selling_price_paise,
      selectedQuickAddProduct.cost_paise,
    );
  }, [selectedQuickAddProduct, newSellingRs]);

  const assignedCustomersCount = useMemo(() => {
    if (!selectedList) return 0;
    return selectedList.customers_count ?? customerCountByList.get(selectedList.id) ?? 0;
  }, [selectedList, customerCountByList]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customers.filter((c) => {
      if (customerFilter === "assigned" && c.price_list_id !== selectedListId) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.phone_e164 || "").toLowerCase().includes(q) ||
        (c.gstin || "").toLowerCase().includes(q)
      );
    });
  }, [customers, customerSearch, customerFilter, selectedListId]);

  const csvDataRowCount = useMemo(() => {
    const lines = csvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) return 0;
    const first = lines[0].split(",")[0]?.trim().toLowerCase();
    return first === "sku" || first === "item_sku" || first === "code"
      ? Math.max(0, lines.length - 1)
      : lines.length;
  }, [csvText]);

  const selectedScheduleStatus = selectedList ? resolveScheduleStatus(selectedList) : "active";
  const selectedScheduleBadge = getScheduleBadgeStyle(selectedScheduleStatus);

  const isCustomPriority = !PRIORITY_PRESETS.some((p) => p.value === formPriority);

  return (
    <div className="space-y-5 pb-12">
      <PageHeader
        title="Price Lists & Rate Cards"
        description="Configure channel prices, bulk quantity breaks, and B2B contract rate cards across your stores."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {stores.length >= 1 ? (
              <div className="relative inline-flex items-center">
                <Store
                  size={13}
                  className="pointer-events-none absolute left-2.5 text-ink-3"
                />
                <select
                  value={activeStoreId}
                  onChange={(e) => setActiveStoreId(e.target.value)}
                  aria-label="Filter by store"
                  className="h-9 rounded-xl border border-line bg-surface pl-8 pr-3 text-xs font-semibold text-ink outline-none transition hover:border-accent/50 focus:border-accent"
                >
                  {stores.length > 1 ? <option value="all">All Stores ({stores.length})</option> : null}
                  {stores.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <Button
              variant="secondary"
              size="sm"
              className="h-9"
              onClick={() => setSimulatorOpen(true)}
            >
              <Calculator size={14} />
              Price Simulator
            </Button>

            <Link
              href="/products"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:bg-surface-muted"
            >
              <ArrowLeft size={14} />
              Products
            </Link>

            <Button onClick={openCreateModal} size="sm" className="h-9">
              <Plus size={14} />
              New Price List
            </Button>
          </div>
        }
      />

      {/* Dismissible 3-Step Pricing Precedence Strip */}
      {!precedenceDismissed ? (
        <div className="relative rounded-2xl border border-accent/20 bg-accent-soft/30 px-4 py-3">
          <div className="flex flex-col gap-2 pr-7 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-accent">
                How Pricing Precedence Works
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-surface px-2.5 py-0.5 text-[11.5px] font-semibold text-ink dark:border-emerald-800/70">
                <span className="grid size-4 place-items-center rounded-full bg-emerald-600 text-[10px] font-semibold text-white">
                  1
                </span>
                B2B Customer Rate Card
              </span>
              <ChevronRight size={13} className="text-ink-3" />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-200 bg-surface px-2.5 py-0.5 text-[11.5px] font-semibold text-ink dark:border-sky-800/70">
                <span className="grid size-4 place-items-center rounded-full bg-sky-600 text-[10px] font-semibold text-white">
                  2
                </span>
                Channel Rate Card (Online / POS)
              </span>
              <ChevronRight size={13} className="text-ink-3" />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11.5px] font-semibold text-ink-2">
                <span className="grid size-4 place-items-center rounded-full bg-surface-muted text-[10px] font-semibold text-ink">
                  3
                </span>
                Base Product Price
              </span>
            </div>
            <p className="text-[11.5px] text-ink-2">
              Only add products whose price differs from Base Price — all other products stay at
              their regular price.
            </p>
          </div>
          <button
            type="button"
            onClick={dismissPrecedenceStrip}
            aria-label="Dismiss pricing precedence guide"
            className="absolute right-2.5 top-2.5 rounded-lg p-1 text-ink-3 transition hover:bg-surface hover:text-ink"
          >
            <X size={14} />
          </button>
        </div>
      ) : null}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-line bg-surface py-16 text-sm text-ink-2">
          <Loader2 size={18} className="mr-2 animate-spin text-accent" />
          Loading price lists...
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[330px_minmax(0,1fr)]">
          {/* LEFT RAIL: Master Roster */}
          <aside className="space-y-4">
            {/* Section 1: BASE CATALOG */}
            {defaultList ? (
              <section className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
                <div className="mb-2 flex items-center justify-between px-0.5">
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">
                    Base Catalog
                  </span>
                  <span className="rounded-full border border-line bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-ink-2">
                    System Base
                  </span>
                </div>

                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setSelectedListId(defaultList.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setSelectedListId(defaultList.id);
                    }
                  }}
                  className={`rounded-xl border p-3 transition ${
                    selectedListId === defaultList.id
                      ? "border-accent bg-accent-soft/35 ring-1 ring-accent/25"
                      : "border-line bg-bg/60 hover:border-accent/40 hover:bg-bg"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-semibold text-ink">
                        {defaultList.name}
                      </p>
                      <p className="mt-0.5 text-[11px] text-ink-3 tabular-nums">
                        {getDisplayTierCount(defaultList, activeStoreId)}{" "}
                        {activeStoreId === "all" ? "store SKU rows" : "SKUs in store"}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openEditModal(defaultList);
                      }}
                      title="Edit base catalog settings"
                      className="rounded-lg p-1 text-ink-3 hover:bg-surface hover:text-ink"
                    >
                      <Edit3 size={12} />
                    </button>
                  </div>

                  <div className="mt-2.5 flex items-center justify-between border-t border-line/70 pt-2">
                    <span className="text-[10.5px] text-ink-3">Managed in catalog</span>
                    <Link
                      href="/products"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent hover:underline"
                    >
                      Edit Base Prices
                      <ArrowRight size={11} />
                    </Link>
                  </div>
                </div>
              </section>
            ) : null}

            {/* Section 2: CUSTOM RATE CARDS */}
            <section className="rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
              <div className="mb-2.5 flex items-center justify-between border-b border-line pb-2.5">
                <div className="flex items-center gap-2">
                  <h2 className="text-[11px] font-semibold uppercase tracking-wider text-ink-2">
                    Custom Rate Cards
                  </h2>
                  <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-ink">
                    {customLists.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void loadPriceLists(activeStoreId)}
                  title="Refresh rate cards"
                  className="rounded-lg p-1.5 text-ink-3 transition hover:bg-bg hover:text-ink"
                >
                  <RefreshCw size={13} />
                </button>
              </div>

              {customLists.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-6 text-center">
                  <Tag size={20} className="mx-auto mb-2 text-accent/70" />
                  <p className="text-xs font-semibold text-ink">No custom rate cards yet</p>
                  <p className="mt-1 text-[11px] text-ink-3">
                    Create Online Store, Wholesale bulk tiers, or dedicated B2B customer pricing.
                  </p>
                  <Button onClick={openCreateModal} size="sm" className="mt-3">
                    <Plus size={13} />
                    Create First Rate Card
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  {customLists.map((pl) => {
                    const active = pl.id === selectedListId;
                    const chMeta = getChannelMeta(pl.channel);
                    const schedStatus = resolveScheduleStatus(pl);
                    const schedBadge = getScheduleBadgeStyle(schedStatus);
                    const tierCount = getDisplayTierCount(pl, activeStoreId);
                    const custCount = pl.customers_count ?? customerCountByList.get(pl.id) ?? 0;

                    return (
                      <div
                        key={pl.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedListId(pl.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            setSelectedListId(pl.id);
                          }
                        }}
                        className={`rounded-xl border p-3 transition ${
                          active
                            ? "border-accent bg-accent-soft/45 ring-1 ring-accent/25"
                            : "border-line bg-bg/45 hover:border-accent/40 hover:bg-surface"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[13px] font-semibold text-ink">
                              {pl.name}
                            </p>

                            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10.5px] font-semibold ${chMeta.badgeClass}`}
                              >
                                <ChannelIcon channel={pl.channel} size={10} />
                                {chMeta.shortLabel}
                              </span>

                              <span
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${schedBadge.pillClass}`}
                              >
                                <span
                                  className={`size-1.5 rounded-full ${schedBadge.dotClass}`}
                                />
                                {schedBadge.label}
                              </span>
                            </div>
                          </div>

                          <div
                            className="flex shrink-0 items-center gap-0.5"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              onClick={() => openEditModal(pl)}
                              title="Edit rate card"
                              className="rounded-lg p-1 text-ink-3 transition hover:bg-surface hover:text-ink"
                            >
                              <Edit3 size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeletePriceList(pl)}
                              title="Delete rate card"
                              className="rounded-lg p-1 text-ink-3 transition hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </div>

                        <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
                          <span className="tabular-nums font-medium text-ink-2">
                            {tierCount} {tierCount === 1 ? "SKU tier" : "SKU tiers"}
                          </span>
                          <span className="text-line">·</span>
                          <span className="inline-flex items-center gap-1 tabular-nums text-ink-2">
                            <Users size={10} className="text-ink-3" />
                            {custCount} B2B
                          </span>
                        </div>

                        {pl.description ? (
                          <p className="mt-1.5 line-clamp-1 text-[11px] text-ink-3">
                            {pl.description}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </aside>

          {/* RIGHT PANEL: Selected Rate Card Workspace */}
          <section className="min-w-0 space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            {!selectedList ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <Layers size={26} className="mb-2 text-accent/60" />
                <p className="text-sm font-semibold text-ink">Select or create a Rate Card</p>
                <p className="mt-1 max-w-md text-xs text-ink-3">
                  Manage per-SKU rates, bulk quantity breaks, CSV imports, and B2B customer
                  assignments from one unified workspace.
                </p>
              </div>
            ) : (
              <>
                {/* Workspace Header */}
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16px] font-semibold text-ink">{selectedList.name}</h2>

                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${selectedScheduleBadge.pillClass}`}
                      >
                        <span
                          className={`size-1.5 rounded-full ${selectedScheduleBadge.dotClass}`}
                        />
                        {selectedScheduleBadge.label}
                      </span>

                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                          getChannelMeta(selectedList.channel).badgeClass
                        }`}
                      >
                        <ChannelIcon channel={selectedList.channel} size={11} />
                        {getChannelMeta(selectedList.channel).label}
                      </span>

                      <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                        {priorityLabel(selectedList.priority)}
                      </span>
                    </div>

                    {selectedList.description ? (
                      <p className="text-xs text-ink-2">{selectedList.description}</p>
                    ) : null}

                    {selectedList.starts_at || selectedList.ends_at ? (
                      <div className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-bg/70 px-2.5 py-1 text-[11px] text-ink-2">
                        <CalendarClock size={12} className="text-accent" />
                        <span>
                          {selectedList.starts_at
                            ? `Starts ${formatDateTimeShort(selectedList.starts_at)}`
                            : "Active immediately"}
                        </span>
                        <span className="text-ink-3">→</span>
                        <span>
                          {selectedList.ends_at
                            ? `Ends ${formatDateTimeShort(selectedList.ends_at)}`
                            : "No expiry"}
                        </span>
                      </div>
                    ) : null}
                  </div>

                  {/* 3 Crisp Segmented Tabs */}
                  <div className="inline-flex rounded-xl border border-line bg-bg p-1">
                    {(
                      [
                        {
                          id: "items",
                          label: "SKU Rates & Bulk Tiers",
                          count: listItems.length,
                          Icon: Layers,
                        },
                        {
                          id: "csv",
                          label: "CSV Import & Export",
                          count: null,
                          Icon: FileSpreadsheet,
                        },
                        {
                          id: "customers",
                          label: `B2B Customers (${assignedCustomersCount})`,
                          count: null,
                          Icon: Users,
                        },
                      ] as const
                    ).map(({ id, label, count, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveTab(id)}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          activeTab === id
                            ? "bg-surface text-ink shadow-2xs"
                            : "text-ink-2 hover:text-ink"
                        }`}
                      >
                        <Icon size={13} className={activeTab === id ? "text-accent" : ""} />
                        <span>{label}</span>
                        {count !== null ? (
                          <span className="rounded-full bg-surface-muted px-1.5 py-0.2 text-[10px] font-semibold tabular-nums text-ink-2">
                            {count}
                          </span>
                        ) : null}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Default System Base Callout */}
                {selectedList.is_default ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/70 px-4 py-3 text-xs">
                    <div className="flex items-start gap-2.5">
                      <Info size={15} className="mt-0.5 shrink-0 text-accent" />
                      <div>
                        <p className="font-semibold text-ink">
                          Viewing System Base Catalog
                        </p>
                        <p className="mt-0.5 text-ink-2">
                          Everyday single-unit base prices are managed in{" "}
                          <strong className="text-ink">All Products</strong>. You can still inspect
                          store rates here or add bulk quantity breaks (e.g. Min Qty ≥ 6) that apply
                          automatically.
                        </p>
                      </div>
                    </div>
                    <Link
                      href="/products"
                      className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-3 text-[11.5px] font-semibold text-accent transition hover:border-accent/40 hover:bg-accent-soft/40"
                    >
                      Open All Products
                      <ArrowRight size={12} />
                    </Link>
                  </div>
                ) : null}

                {/* TAB 1: SKU Rates & Bulk Tiers */}
                {activeTab === "items" ? (
                  <div className="space-y-4">
                    {/* Quick-Add SKU Tier Card */}
                    <form
                      onSubmit={(e) => void handleAddTierRow(e)}
                      className="space-y-3 rounded-xl border border-line bg-bg/50 p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11.5px] font-semibold text-ink">
                          Add SKU Rate or Bulk Quantity Break
                        </span>
                        {activeStoreId === "all" && stores.length > 1 ? (
                          <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-2">
                            Store:
                            <select
                              value={effectiveCatalogStoreId}
                              onChange={(e) => {
                                setQuickAddStoreId(e.target.value);
                                setNewItemId("");
                              }}
                              className="h-7 rounded-lg border border-line bg-surface px-2 text-[11px] font-semibold text-ink outline-none focus:border-accent"
                            >
                              {stores.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : null}
                      </div>

                      <div className="grid gap-2.5 sm:grid-cols-12">
                        <div className="sm:col-span-5">
                          <span className="mb-1 block text-[11px] font-semibold text-ink-2">
                            Product SKU
                          </span>
                          <ProductCombobox
                            id="quick-add-sku"
                            items={catalogItems}
                            value={newItemId}
                            onChange={(found) => {
                              setNewItemId(found?.id ?? "");
                              if (found) {
                                setNewSellingRs(
                                  found.selling_price_paise != null
                                    ? (found.selling_price_paise / 100).toFixed(2)
                                    : "",
                                );
                                setNewMrpRs(
                                  found.mrp_paise != null
                                    ? (found.mrp_paise / 100).toFixed(2)
                                    : found.selling_price_paise != null
                                      ? (found.selling_price_paise / 100).toFixed(2)
                                      : "",
                                );
                              } else {
                                setNewSellingRs("");
                                setNewMrpRs("");
                              }
                            }}
                          />
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-ink-2">
                            Min Qty ≥
                            <input
                              type="number"
                              step="any"
                              min="0.001"
                              value={newMinQty}
                              onChange={(e) => setNewMinQty(e.target.value)}
                              className="num mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-accent"
                            />
                          </label>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-ink-2">
                            Rate (₹)
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={newSellingRs}
                              onChange={(e) => setNewSellingRs(e.target.value)}
                              placeholder="0.00"
                              className="num mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-accent"
                            />
                          </label>
                        </div>

                        <div className="sm:col-span-2">
                          <label className="block text-[11px] font-semibold text-ink-2">
                            MRP (₹)
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={newMrpRs}
                              onChange={(e) => setNewMrpRs(e.target.value)}
                              placeholder="Auto"
                              className="num mt-1 h-9 w-full rounded-xl border border-line bg-surface px-2.5 text-xs text-ink outline-none focus:border-accent"
                            />
                          </label>
                        </div>

                        <div className="flex items-end sm:col-span-1">
                          <Button
                            type="submit"
                            size="sm"
                            disabled={addingTier || !newItemId}
                            className="h-9 w-full px-2"
                            title="Add SKU rate tier"
                          >
                            {addingTier ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Plus size={15} />
                            )}
                          </Button>
                        </div>
                      </div>

                      {/* Live Price Delta & Margin Preview */}
                      {selectedQuickAddProduct ? (
                        <div className="flex flex-wrap items-center gap-2 border-t border-line/70 pt-2.5 text-[11px]">
                          <span className="text-ink-3 tabular-nums">
                            Base:{" "}
                            <strong className="text-ink">
                              {selectedQuickAddProduct.selling_price_paise != null
                                ? formatInr(selectedQuickAddProduct.selling_price_paise)
                                : "—"}
                            </strong>
                          </span>
                          {Number(selectedQuickAddProduct.cost_paise ?? 0) > 0 ? (
                            <>
                              <span className="text-line">·</span>
                              <span className="text-ink-3 tabular-nums">
                                Cost:{" "}
                                <strong className="text-ink-2">
                                  {formatInr(Number(selectedQuickAddProduct.cost_paise))}
                                </strong>
                              </span>
                            </>
                          ) : null}

                          {quickAddPreviewMetrics ? (
                            <>
                              <span className="text-line">·</span>
                              {quickAddPreviewMetrics.deltaPct != null ? (
                                <span
                                  className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                                    quickAddPreviewMetrics.deltaPct < 0
                                      ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                      : quickAddPreviewMetrics.deltaPct > 0
                                        ? "bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300"
                                        : "bg-surface-muted text-ink-2"
                                  }`}
                                >
                                  {formatSignedPct(quickAddPreviewMetrics.deltaPct)} vs base
                                </span>
                              ) : null}

                              {quickAddPreviewMetrics.belowCost ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                                  <AlertTriangle size={11} />
                                  Below Cost!
                                </span>
                              ) : quickAddPreviewMetrics.marginPct != null ? (
                                <span className="rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-emerald-700 ring-1 ring-line dark:text-emerald-300">
                                  Margin {quickAddPreviewMetrics.marginPct.toFixed(1)}%
                                </span>
                              ) : null}
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </form>

                    {/* Toolbar Row */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="relative min-w-[210px] sm:w-64">
                          <Search
                            size={14}
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3"
                          />
                          <input
                            value={itemSearch}
                            onChange={(e) => setItemSearch(e.target.value)}
                            placeholder="Search SKU, product, category..."
                            className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                          />
                        </div>

                        <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
                          <button
                            type="button"
                            onClick={() => setItemFilter("all")}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                              itemFilter === "all"
                                ? "bg-surface text-ink shadow-2xs"
                                : "text-ink-2 hover:text-ink"
                            }`}
                          >
                            All ({listItems.length})
                          </button>
                          <button
                            type="button"
                            onClick={() => setItemFilter("multi_qty")}
                            className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                              itemFilter === "multi_qty"
                                ? "bg-surface text-ink shadow-2xs"
                                : "text-ink-2 hover:text-ink"
                            }`}
                          >
                            Multi-Qty Tiers ({multiQtyCount})
                          </button>
                          {belowCostCount > 0 || itemFilter === "below_cost" ? (
                            <button
                              type="button"
                              onClick={() => setItemFilter("below_cost")}
                              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                                itemFilter === "below_cost"
                                  ? "bg-rose-600 text-white shadow-2xs"
                                  : "text-rose-600 hover:bg-rose-50 dark:text-rose-300 dark:hover:bg-rose-950/50"
                              }`}
                            >
                              <AlertTriangle size={11} />
                              Below Cost ({belowCostCount})
                            </button>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => setBulkGenerateOpen(true)}
                        >
                          <Wand2 size={13} className="text-accent" />
                          Bulk Generate (% Rule)
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={exportingCsvMode !== null}
                          onClick={() => void handleExportCsv(false)}
                        >
                          {exportingCsvMode === "current" ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Download size={13} />
                          )}
                          Export CSV
                        </Button>
                      </div>
                    </div>

                    {/* Spreadsheet-Grade Pricing Grid */}
                    {loadingItems ? (
                      <div className="py-12 text-center text-xs text-ink-2">
                        <Loader2 size={16} className="mx-auto mb-2 animate-spin text-accent" />
                        Loading SKU rate tiers...
                      </div>
                    ) : (
                      <div className="overflow-hidden rounded-xl border border-line">
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="border-b border-line bg-surface-muted/70 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                              <tr>
                                <th className="px-3.5 py-2.5">Product / SKU</th>
                                <th className="px-3 py-2.5 text-right">Base Price</th>
                                <th className="px-3 py-2.5">Min Qty ≥</th>
                                <th className="px-3 py-2.5">Rate (₹)</th>
                                <th className="px-3 py-2.5">MRP (₹)</th>
                                <th className="px-3 py-2.5">Impact &amp; Margin</th>
                                <th className="px-3.5 py-2.5 text-right">Actions</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                              {filteredEnrichedItems.length === 0 ? (
                                <tr>
                                  <td colSpan={7} className="px-4 py-12 text-center">
                                    <p className="text-xs font-semibold text-ink">
                                      {listItems.length === 0
                                        ? "No custom rates on this rate card yet"
                                        : "No matching SKU tiers"}
                                    </p>
                                    <p className="mt-1 text-[11.5px] text-ink-3">
                                      {listItems.length === 0
                                        ? "Add a SKU above, use Bulk Generate (% Rule), or import a CSV."
                                        : "Try clearing your search or filter selection."}
                                    </p>
                                  </td>
                                </tr>
                              ) : (
                                filteredEnrichedItems.map(
                                  ({
                                    row,
                                    baseSellingPaise,
                                    categoryName,
                                    unitShort,
                                    dirty,
                                    deltaPct,
                                    marginPct,
                                    belowCost,
                                  }) => {
                                    const d = draftEdits[row.id] ?? {
                                      min_qty: String(row.min_qty),
                                      selling: (row.selling_price_paise / 100).toFixed(2),
                                      mrp: (row.mrp_paise / 100).toFixed(2),
                                    };
                                    return (
                                      <tr
                                        key={row.id}
                                        className={`transition ${
                                          dirty
                                            ? "bg-accent-soft/20"
                                            : belowCost
                                              ? "bg-rose-50/40 dark:bg-rose-950/15"
                                              : "hover:bg-bg/50"
                                        }`}
                                      >
                                        <td className="px-3.5 py-2.5">
                                          <p className="font-semibold text-ink">{row.item_name}</p>
                                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                                            <span className="font-mono text-[10.5px] text-ink-3">
                                              {row.sku}
                                            </span>
                                            {categoryName ? (
                                              <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-2">
                                                {categoryName}
                                              </span>
                                            ) : null}
                                            {activeStoreId === "all" && row.store_name ? (
                                              <span className="inline-flex items-center gap-0.5 rounded bg-accent-soft/60 px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                                                <Store size={9} />
                                                {row.store_name}
                                              </span>
                                            ) : null}
                                          </div>
                                        </td>

                                        <td className="px-3 py-2.5 text-right tabular-nums text-ink-3">
                                          {baseSellingPaise != null && baseSellingPaise > 0
                                            ? formatInr(baseSellingPaise)
                                            : "—"}
                                        </td>

                                        <td className="px-3 py-2">
                                          <div className="inline-flex items-center gap-1">
                                            <input
                                              type="number"
                                              step="any"
                                              min="0.001"
                                              value={d.min_qty}
                                              onChange={(e) =>
                                                setDraftEdits((prev) => ({
                                                  ...prev,
                                                  [row.id]: { ...d, min_qty: e.target.value },
                                                }))
                                              }
                                              className="num h-8 w-18 rounded-lg border border-line bg-bg px-2 text-xs font-medium text-ink focus:border-accent focus:bg-surface focus:outline-none"
                                            />
                                            {unitShort ? (
                                              <span className="text-[10.5px] text-ink-3">
                                                {unitShort}
                                              </span>
                                            ) : null}
                                          </div>
                                        </td>

                                        <td className="px-3 py-2">
                                          <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            value={d.selling}
                                            onChange={(e) =>
                                              setDraftEdits((prev) => ({
                                                ...prev,
                                                [row.id]: { ...d, selling: e.target.value },
                                              }))
                                            }
                                            className={`num h-8 w-24 rounded-lg border px-2 text-xs font-semibold text-ink focus:bg-surface focus:outline-none ${
                                              belowCost
                                                ? "border-rose-400 bg-rose-50/70 focus:border-rose-500 dark:border-rose-700 dark:bg-rose-950/40"
                                                : dirty
                                                  ? "border-accent bg-surface ring-1 ring-accent/20"
                                                  : "border-line bg-bg focus:border-accent"
                                            }`}
                                          />
                                        </td>

                                        <td className="px-3 py-2">
                                          <input
                                            type="number"
                                            step="0.01"
                                            min="0"
                                            value={d.mrp}
                                            onChange={(e) =>
                                              setDraftEdits((prev) => ({
                                                ...prev,
                                                [row.id]: { ...d, mrp: e.target.value },
                                              }))
                                            }
                                            className="num h-8 w-24 rounded-lg border border-line bg-bg px-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                                          />
                                        </td>

                                        <td className="px-3 py-2.5">
                                          <div className="flex flex-wrap items-center gap-1">
                                            {deltaPct != null ? (
                                              <span
                                                className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                                                  deltaPct < 0
                                                    ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                                                    : deltaPct > 0
                                                      ? "bg-violet-50 text-violet-700 dark:bg-violet-950/60 dark:text-violet-300"
                                                      : "bg-surface-muted text-ink-3"
                                                }`}
                                              >
                                                {formatSignedPct(deltaPct)}
                                              </span>
                                            ) : null}

                                            {belowCost ? (
                                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10.5px] font-semibold text-rose-700 dark:bg-rose-950/70 dark:text-rose-300">
                                                <AlertTriangle size={10} />
                                                Below Cost!
                                              </span>
                                            ) : marginPct != null ? (
                                              <span
                                                className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium tabular-nums ${
                                                  marginPct < 10
                                                    ? "bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                                                    : "bg-surface-muted text-ink-2"
                                                }`}
                                              >
                                                Margin {marginPct.toFixed(1)}%
                                              </span>
                                            ) : null}
                                          </div>
                                        </td>

                                        <td className="px-3.5 py-2 text-right">
                                          <div className="inline-flex items-center gap-1.5">
                                            <button
                                              type="button"
                                              disabled={savingRowId === row.id || batchSaving}
                                              onClick={() => void handleSaveInlineRow(row)}
                                              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold transition disabled:opacity-60 ${
                                                dirty
                                                  ? "border-transparent bg-accent text-accent-ink shadow-2xs hover:bg-accent-hover"
                                                  : "border-line bg-surface text-ink-2 hover:border-accent/40 hover:text-ink"
                                              }`}
                                            >
                                              {savingRowId === row.id ? (
                                                <Loader2 size={12} className="animate-spin" />
                                              ) : (
                                                <Save size={12} />
                                              )}
                                              Save
                                            </button>

                                            <button
                                              type="button"
                                              disabled={deletingRowId === row.id || batchSaving}
                                              onClick={() => void handleDeleteTierRow(row)}
                                              title="Remove SKU rate tier"
                                              aria-label={`Remove ${row.sku}`}
                                              className="inline-flex size-8 items-center justify-center rounded-lg border border-line bg-surface text-ink-3 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:hover:border-rose-800/70 dark:hover:bg-rose-950/50 dark:hover:text-rose-300"
                                            >
                                              {deletingRowId === row.id ? (
                                                <Loader2 size={12} className="animate-spin" />
                                              ) : (
                                                <Trash2 size={13} />
                                              )}
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  },
                                )
                              )}
                            </tbody>
                          </table>
                        </div>

                        {/* Sticky Batch Save Bar */}
                        {dirtyRows.length > 0 ? (
                          <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-accent/25 bg-accent-soft/85 px-4 py-3 backdrop-blur-sm dark:bg-surface-muted/95">
                            <div className="flex items-center gap-2 text-xs">
                              <span className="size-2 rounded-full bg-accent" />
                              <span className="font-semibold text-ink tabular-nums">
                                {dirtyRows.length} unsaved price{" "}
                                {dirtyRows.length === 1 ? "edit" : "edits"}
                              </span>
                              <span className="hidden text-ink-2 sm:inline">
                                — save all at once in a single batch
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <Button
                                variant="secondary"
                                size="sm"
                                disabled={batchSaving}
                                onClick={handleDiscardAllDrafts}
                              >
                                <RotateCcw size={12} />
                                Discard
                              </Button>
                              <Button
                                size="sm"
                                disabled={batchSaving}
                                onClick={() => void handleBatchSaveDirtyRows()}
                              >
                                {batchSaving ? (
                                  <Loader2 size={13} className="animate-spin" />
                                ) : (
                                  <Save size={13} />
                                )}
                                Save All Changes
                              </Button>
                            </div>
                          </div>
                        ) : null}
                      </div>
                    )}
                  </div>
                ) : null}

                {/* TAB 2: CSV Import & Export */}
                {activeTab === "csv" ? (
                  <div className="space-y-4">
                    {/* Export Card */}
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/50 p-4">
                      <div>
                        <p className="text-xs font-semibold text-ink">
                          Export Rates or Download Pre-Filled Store SKU Template
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-ink-2">
                          Edit rates in Excel or Google Sheets using columns{" "}
                          <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-[11px] text-accent">
                            sku,min_qty,selling_price_rupees,mrp_rupees
                          </code>
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={exportingCsvMode !== null}
                          onClick={() => void handleExportCsv(false)}
                        >
                          {exportingCsvMode === "current" ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Download size={13} />
                          )}
                          Export Current Rate Card (.csv)
                        </Button>
                        <Button
                          variant="secondary"
                          size="sm"
                          disabled={exportingCsvMode !== null}
                          onClick={() => void handleExportCsv(true)}
                        >
                          {exportingCsvMode === "template" ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <FileSpreadsheet size={13} className="text-accent" />
                          )}
                          Download All Store SKUs Template (.csv)
                        </Button>
                      </div>
                    </div>

                    {/* Dropzone + Editable CSV Form */}
                    <form onSubmit={(e) => void handleCsvUpload(e)} className="space-y-4">
                      <div
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingCsv(true);
                        }}
                        onDragLeave={() => setIsDraggingCsv(false)}
                        onDrop={(e) => void handleCsvDrop(e)}
                        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border-2 border-dashed px-4 py-5 transition ${
                          isDraggingCsv
                            ? "border-accent bg-accent-soft/40"
                            : "border-line bg-bg/35 hover:border-accent/40"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                            <Upload size={17} />
                          </span>
                          <div>
                            <p className="text-xs font-semibold text-ink">
                              {csvFileName
                                ? `Loaded: ${csvFileName}`
                                : "Drop a .csv file here or browse from your computer"}
                            </p>
                            <p className="mt-0.5 text-[11px] text-ink-3">
                              Supports multiple min_qty rows per SKU (up to 2,000 rows per upload).
                            </p>
                          </div>
                        </div>

                        <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink transition hover:bg-surface-muted">
                          <Upload size={13} />
                          Choose .csv File
                          <input
                            type="file"
                            accept=".csv,.txt"
                            onChange={(e) => void handleCsvFileChange(e)}
                            className="sr-only"
                          />
                        </label>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-ink-2">Editable CSV Preview</span>
                          <span className="tabular-nums text-ink-3">
                            {csvDataRowCount} data {csvDataRowCount === 1 ? "row" : "rows"} ready
                          </span>
                        </div>
                        <textarea
                          rows={8}
                          value={csvText}
                          onChange={(e) => setCsvText(e.target.value)}
                          className="w-full rounded-xl border border-line bg-bg p-3.5 font-mono text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] text-ink-3">
                          Matching SKUs for the selected store will be upserted atomically.
                        </span>
                        <Button type="submit" disabled={uploadingCsv || csvDataRowCount === 0}>
                          {uploadingCsv ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : (
                            <Upload size={14} />
                          )}
                          Apply {csvDataRowCount} Row{csvDataRowCount === 1 ? "" : "s"} to{" "}
                          {selectedList.name}
                        </Button>
                      </div>

                      {csvResult ? (
                        <div className="space-y-2.5 rounded-xl border border-line bg-bg/60 p-4 text-xs">
                          <div className="flex flex-wrap items-center gap-2 font-semibold">
                            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                              Applied: {csvResult.applied}
                            </span>
                            <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                              Failed: {csvResult.failed}
                            </span>
                          </div>
                          {csvResult.errors.length > 0 ? (
                            <div className="max-h-48 overflow-y-auto rounded-lg border border-rose-200 bg-rose-50/60 p-3 dark:border-rose-800/70 dark:bg-rose-950/35">
                              <ul className="list-disc space-y-1 pl-4 text-rose-700 dark:text-rose-300">
                                {csvResult.errors.slice(0, 25).map((err, i) => (
                                  <li key={i}>
                                    {err.row ? <strong>Row {err.row}: </strong> : null}
                                    {err.sku ? (
                                      <code className="mr-1 rounded bg-surface px-1 py-0.2 font-mono text-[10.5px]">
                                        {err.sku}
                                      </code>
                                    ) : null}
                                    {err.error}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </form>
                  </div>
                ) : null}

                {/* TAB 3: B2B Customer Assignment */}
                {activeTab === "customers" ? (
                  <div className="space-y-3.5">
                    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-3.5 py-2.5 text-xs text-ink dark:border-emerald-800/60 dark:bg-emerald-950/30">
                      <Building2 size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                      <span>
                        Assigned B2B customers receive{" "}
                        <strong className="font-semibold text-ink">{selectedList.name}</strong>{" "}
                        rates automatically on{" "}
                        <strong className="font-semibold text-ink">
                          both Counter POS and Online Store
                        </strong>
                        .
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="relative min-w-[230px] flex-1 max-w-sm">
                        <Search
                          size={14}
                          className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3"
                        />
                        <input
                          value={customerSearch}
                          onChange={(e) => setCustomerSearch(e.target.value)}
                          placeholder="Search B2B customer name, phone, or GSTIN..."
                          className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>

                      <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-bg p-1">
                        <button
                          type="button"
                          onClick={() => setCustomerFilter("all")}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                            customerFilter === "all"
                              ? "bg-surface text-ink shadow-2xs"
                              : "text-ink-2 hover:text-ink"
                          }`}
                        >
                          All ({customers.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomerFilter("assigned")}
                          className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                            customerFilter === "assigned"
                              ? "bg-surface text-ink shadow-2xs"
                              : "text-ink-2 hover:text-ink"
                          }`}
                        >
                          Assigned Here ({assignedCustomersCount})
                        </button>
                      </div>
                    </div>

                    {loadingCustomers ? (
                      <div className="py-10 text-center text-xs text-ink-2">
                        <Loader2 size={16} className="mx-auto mb-2 animate-spin text-accent" />
                        Loading customers...
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-line bg-surface-muted/70 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                            <tr>
                              <th className="px-3.5 py-2.5">Customer</th>
                              <th className="px-3.5 py-2.5">Phone / GSTIN</th>
                              <th className="px-3.5 py-2.5">Current Rate Card</th>
                              <th className="px-3.5 py-2.5 text-right">Assignment</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {filteredCustomers.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-4 py-10 text-center text-ink-3">
                                  {customerFilter === "assigned"
                                    ? `No customers assigned to "${selectedList.name}" yet.`
                                    : "No matching customers found."}
                                </td>
                              </tr>
                            ) : (
                              filteredCustomers.map((c) => {
                                const assignedHere = c.price_list_id === selectedListId;
                                const otherList =
                                  c.price_list_id && !assignedHere
                                    ? priceLists.find((p) => p.id === c.price_list_id)?.name
                                    : null;
                                return (
                                  <tr key={c.id} className="hover:bg-bg/50">
                                    <td className="px-3.5 py-2.5">
                                      <div className="flex items-center gap-2">
                                        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent">
                                          {(c.name || "?").slice(0, 1).toUpperCase()}
                                        </span>
                                        <span className="font-semibold text-ink">{c.name}</span>
                                      </div>
                                    </td>
                                    <td className="px-3.5 py-2.5 text-ink-2">
                                      <span className="font-mono">{c.phone_e164 || "—"}</span>
                                      {c.gstin ? (
                                        <span className="ml-2 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px] text-ink-2">
                                          {c.gstin}
                                        </span>
                                      ) : null}
                                    </td>
                                    <td className="px-3.5 py-2.5">
                                      {assignedHere ? (
                                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/60 dark:text-emerald-300">
                                          <Check size={11} />
                                          {selectedList.name}
                                        </span>
                                      ) : otherList ? (
                                        <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[10.5px] font-medium text-ink-2">
                                          {otherList}
                                        </span>
                                      ) : (
                                        <span className="text-ink-3">Standard Pricing</span>
                                      )}
                                    </td>
                                    <td className="px-3.5 py-2.5 text-right">
                                      <button
                                        type="button"
                                        disabled={assigningCustomerId === c.id}
                                        onClick={() => void handleToggleCustomerAssignment(c)}
                                        className={`inline-flex h-8 items-center gap-1 rounded-lg border px-3 text-[11.5px] font-semibold transition disabled:opacity-60 ${
                                          assignedHere
                                            ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300"
                                            : "border-accent/30 bg-accent-soft text-accent hover:bg-accent hover:text-accent-ink"
                                        }`}
                                      >
                                        {assigningCustomerId === c.id ? (
                                          <Loader2 size={12} className="animate-spin" />
                                        ) : null}
                                        {assignedHere ? "Unassign" : "Assign Rate Card"}
                                      </button>
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ) : null}
              </>
            )}
          </section>
        </div>
      )}

      {/* Guided Create / Edit Price List Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingList ? `Edit Rate Card — ${editingList.name}` : "Create Price List"}
        description="Set up channel pricing, bulk quantity tiers, or a dedicated B2B customer rate card."
        icon={<Tag size={18} />}
        tone="brand"
        size="md"
        footer={
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" form="price-list-modal-form" disabled={savingList}>
              {savingList ? <Loader2 size={14} className="animate-spin" /> : null}
              {editingList ? "Save Changes" : "Create Price List"}
            </Button>
          </div>
        }
      >
        <form id="price-list-modal-form" onSubmit={(e) => void handleSavePriceList(e)} className="space-y-4">
          {/* 4 One-Click Quick Presets when creating */}
          {!editingList ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-ink-3">
                  Quick Presets (1-Click Setup)
                </span>
                <span className="text-[11px] text-ink-3">Auto-fills fields below</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {QUICK_PRESETS.map((preset) => {
                  const active = selectedPresetId === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyQuickPreset(preset.id)}
                      className={`flex items-start gap-2.5 rounded-xl border p-2.5 text-left transition ${
                        active
                          ? "border-accent bg-accent-soft/50 ring-1 ring-accent/25"
                          : "border-line bg-bg/50 hover:border-accent/40 hover:bg-surface"
                      }`}
                    >
                      <span
                        className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg border ${
                          getChannelMeta(preset.channel).badgeClass
                        }`}
                      >
                        <ChannelIcon channel={preset.channel} size={13} />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">{preset.title}</p>
                        <p className="truncate text-[10.5px] text-ink-3">{preset.subtitle}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          <label className="block text-xs font-semibold text-ink">
            Price List Name <span className="text-rose-500">*</span>
            <input
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Online Store Pricing / Wholesale Carton Rates / Hotel B2B"
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent focus:bg-surface"
            />
          </label>

          <label className="block text-xs font-semibold text-ink">
            Pricing Channel
            <select
              value={formChannel}
              onChange={(e) => setFormChannel(e.target.value as PriceListChannel)}
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-medium text-ink outline-none focus:border-accent focus:bg-surface"
            >
              {CHANNEL_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} — {opt.hint}
                </option>
              ))}
            </select>
          </label>

          {/* Plain-English Rule Priority Selector */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-ink">Rule Priority</span>
              <span className="text-[11px] text-ink-3">
                Used when multiple rate cards match the same channel
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {PRIORITY_PRESETS.map((p) => {
                const active = formPriority === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setFormPriority(p.value)}
                    className={`rounded-xl border px-2.5 py-2 text-left transition ${
                      active
                        ? "border-accent bg-accent-soft text-accent ring-1 ring-accent/25"
                        : "border-line bg-bg/60 text-ink-2 hover:border-accent/40 hover:text-ink"
                    }`}
                  >
                    <div className="text-xs font-semibold">{p.label}</div>
                    <div className="text-[10.5px] opacity-80">{p.hint}</div>
                  </button>
                );
              })}
            </div>
            {isCustomPriority ? (
              <p className="text-[11px] text-ink-3">
                Currently using custom priority <strong>{formPriority}</strong> — pick a preset above
                to change it.
              </p>
            ) : null}
          </div>

          <label className="block text-xs font-semibold text-ink">
            Description / Notes
            <textarea
              rows={2}
              value={formDescription}
              onChange={(e) => setFormDescription(e.target.value)}
              placeholder="e.g. Bulk carton rates for Kirana & HoReCa buyers"
              className="mt-1.5 w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs font-normal text-ink outline-none focus:border-accent focus:bg-surface"
            />
          </label>

          {/* Collapsible Schedule Window */}
          <div className="rounded-xl border border-line bg-bg/45">
            <button
              type="button"
              onClick={() => setShowScheduleFields((v) => !v)}
              className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-semibold text-ink"
            >
              <span className="inline-flex items-center gap-2">
                <CalendarClock size={14} className="text-accent" />
                Schedule Window (Optional)
                {formStartsAt || formEndsAt ? (
                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">
                    Configured
                  </span>
                ) : null}
              </span>
              <ChevronDown
                size={14}
                className={`text-ink-3 transition-transform ${showScheduleFields ? "rotate-180" : ""}`}
              />
            </button>

            {showScheduleFields ? (
              <div className="space-y-3 border-t border-line px-3.5 py-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <span className="mb-1 block text-[11px] font-semibold text-ink-2">
                      Starts At
                    </span>
                    <DateTimePicker
                      value={formStartsAt}
                      onChange={setFormStartsAt}
                      placeholder="Active immediately"
                    />
                  </div>
                  <div>
                    <span className="mb-1 block text-[11px] font-semibold text-ink-2">
                      Ends At
                    </span>
                    <DateTimePicker
                      value={formEndsAt}
                      onChange={setFormEndsAt}
                      placeholder="No expiry"
                    />
                  </div>
                </div>
                <p className="text-[11px] text-ink-3">
                  Ideal for weekend specials or festive seasonal rate cards. Leave blank to stay
                  active indefinitely.
                </p>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-5 pt-1 text-xs">
            <label className="inline-flex items-center gap-2 font-medium text-ink">
              <input
                type="checkbox"
                checked={formIsActive}
                onChange={(e) => setFormIsActive(e.target.checked)}
                className="rounded accent-accent"
              />
              Active
            </label>
            {!editingList?.is_default ? (
              <label className="inline-flex items-center gap-2 font-medium text-ink">
                <input
                  type="checkbox"
                  checked={formIsDefault}
                  onChange={(e) => setFormIsDefault(e.target.checked)}
                  className="rounded accent-accent"
                />
                Set as Default Rate Card
              </label>
            ) : null}
          </div>

        </form>
      </Modal>

      {/* Bulk Generate (% Rule) Studio Modal */}
      <BulkGenerateModal
        open={bulkGenerateOpen}
        onClose={() => setBulkGenerateOpen(false)}
        priceList={selectedList}
        stores={stores}
        activeStoreId={activeStoreId}
        categories={categories}
        brands={brands}
        onApplied={async () => {
          if (selectedListId) {
            await Promise.all([
              loadListItems(selectedListId, activeStoreId),
              loadPriceLists(activeStoreId),
            ]);
          }
        }}
      />

      {/* Interactive Live Price Simulator Modal */}
      <PriceSimulatorModal
        open={simulatorOpen}
        onClose={() => setSimulatorOpen(false)}
        stores={stores}
        activeStoreId={activeStoreId}
        catalogItems={catalogItems}
        customers={customers}
        priceLists={priceLists}
      />
    </div>
  );
}
