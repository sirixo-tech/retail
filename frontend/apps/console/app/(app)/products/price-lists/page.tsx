"use client";

import { formatInr } from "@selfx/types";
import {
  Button,
  Modal,
  PageHeader,
  StatusBadge,
  confirmAction,
  notify,
} from "@selfx/ui";
import {
  ArrowLeft,
  Building2,
  Check,
  Download,
  Edit3,
  FileSpreadsheet,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Search,
  Store,
  Tag,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";

type PriceListChannel = "all" | "pos" | "online" | "wholesale" | "b2b";

type PriceListRow = {
  id: string;
  name: string;
  channel: PriceListChannel | string;
  priority: number;
  is_default: boolean;
  is_active: boolean;
  description?: string | null;
  items_count?: number;
};

type PriceListItemRow = {
  id: string;
  store_item_id: string;
  store_id: string;
  sku: string;
  item_name: string;
  min_qty: number;
  mrp_paise: number;
  selling_price_paise: number;
  starts_at?: string | null;
  ends_at?: string | null;
};

type StoreItemOpt = {
  id: string;
  sku: string;
  name: string;
  selling_price_paise: number | null;
  mrp_paise?: number | null;
};

type CustomerOpt = {
  id: string;
  name: string;
  phone_e164: string;
  email?: string | null;
  gstin?: string | null;
  price_list_id?: string | null;
};

type StoreOpt = {
  id: string;
  name: string;
};

const CHANNEL_OPTIONS: Array<{
  value: PriceListChannel;
  label: string;
  hint: string;
}> = [
  { value: "pos", label: "Retail Counter (POS)", hint: "Counter billing & walk-in retail rates" },
  { value: "online", label: "Online Store", hint: "Web & mobile storefront catalog rates" },
  { value: "wholesale", label: "Wholesale / Bulk", hint: "Case, carton & volume quantity tiers" },
  { value: "b2b", label: "B2B / Custom Rate Card", hint: "Negotiated corporate & distributor rates" },
  { value: "all", label: "All Channels", hint: "Applies across Counter POS & Online Store" },
];

const SAMPLE_RATE_CSV = [
  "sku,min_qty,selling_price_rupees,mrp_rupees",
  "AMUL-MLK-1L,1,72.00,74.00",
  "AMUL-MLK-1L,12,68.50,74.00",
  "TATA-SLT-1KG,25,24.00,28.00",
].join("\n");

function readXsrf(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie
    .split("; ")
    .find((row) => row.startsWith("XSRF-TOKEN="));
  return match ? decodeURIComponent(match.slice("XSRF-TOKEN=".length)) : "";
}

function channelLabel(ch: string): string {
  return CHANNEL_OPTIONS.find((c) => c.value === ch)?.label ?? ch.toUpperCase();
}

export default function PriceListsPage() {
  const [stores, setStores] = useState<StoreOpt[]>([]);
  const [activeStoreId, setActiveStoreId] = useState<string>("");
  const [priceLists, setPriceLists] = useState<PriceListRow[]>([]);
  const [selectedListId, setSelectedListId] = useState<string>("");
  const [loading, setLoading] = useState(true);

  // Right pane tabs
  const [activeTab, setActiveTab] = useState<"items" | "csv" | "customers">("items");

  // Items in selected price list
  const [listItems, setListItems] = useState<PriceListItemRow[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [catalogItems, setCatalogItems] = useState<StoreItemOpt[]>([]);
  const [itemSearch, setItemSearch] = useState("");
  const [draftEdits, setDraftEdits] = useState<
    Record<string, { min_qty: string; selling: string; mrp: string }>
  >({});
  const [savingRowId, setSavingRowId] = useState<string | null>(null);

  // Quick-add SKU tier row
  const [newItemId, setNewItemId] = useState("");
  const [newMinQty, setNewMinQty] = useState("1");
  const [newSellingRs, setNewSellingRs] = useState("");
  const [newMrpRs, setNewMrpRs] = useState("");
  const [addingTier, setAddingTier] = useState(false);

  // CSV upload state
  const [csvText, setCsvText] = useState(SAMPLE_RATE_CSV);
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [csvResult, setCsvResult] = useState<{
    applied: number;
    failed: number;
    errors: Array<{ row?: number; sku?: string; error?: string }>;
  } | null>(null);

  // Customers assignment state
  const [customers, setCustomers] = useState<CustomerOpt[]>([]);
  const [customerSearch, setCustomerSearch] = useState("");
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [assigningCustomerId, setAssigningCustomerId] = useState<string | null>(null);

  // Create / Edit Price List Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingList, setEditingList] = useState<PriceListRow | null>(null);
  const [formName, setFormName] = useState("");
  const [formChannel, setFormChannel] = useState<PriceListChannel>("wholesale");
  const [formPriority, setFormPriority] = useState("10");
  const [formDescription, setFormDescription] = useState("");
  const [formIsDefault, setFormIsDefault] = useState(false);
  const [formIsActive, setFormIsActive] = useState(true);
  const [savingList, setSavingList] = useState(false);

  const selectedList = useMemo(
    () => priceLists.find((p) => p.id === selectedListId) ?? null,
    [priceLists, selectedListId],
  );

  const loadPriceLists = useCallback(async () => {
    const res = await fetch("/api/v1/price-lists", {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { data?: PriceListRow[] };
    const rows = Array.isArray(body.data) ? body.data : [];
    setPriceLists(rows);
    setSelectedListId((prev) =>
      prev && rows.some((r) => r.id === prev) ? prev : rows[0]?.id ?? "",
    );
  }, []);

  const loadStoreCatalog = useCallback(async (storeId: string) => {
    if (!storeId) return;
    const res = await fetch(`/api/v1/stores/${storeId}/items`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { data?: StoreItemOpt[] };
    setCatalogItems(Array.isArray(body.data) ? body.data : []);
  }, []);

  const loadListItems = useCallback(
    async (priceListId: string, storeId: string) => {
      if (!priceListId) {
        setListItems([]);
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
          return;
        }
        const body = (await res.json().catch(() => ({}))) as {
          data?: { items?: PriceListItemRow[] };
        };
        const rows = Array.isArray(body.data?.items) ? body.data.items : [];
        setListItems(rows);
        const initialDrafts: Record<string, { min_qty: string; selling: string; mrp: string }> = {};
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
    },
    [],
  );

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
          fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } }),
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }),
        ]);
        if (meRes.status === 401) {
          window.location.href = "/login";
          return;
        }
        const meJson = (await meRes.json().catch(() => ({}))) as {
          data?: { store_id?: string };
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
        const resolvedStore = meJson.data?.store_id || storeList[0]?.id || "";
        setActiveStoreId(resolvedStore);
        await Promise.all([
          loadPriceLists(),
          resolvedStore ? loadStoreCatalog(resolvedStore) : Promise.resolve(),
          loadCustomers(),
        ]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [loadPriceLists, loadStoreCatalog, loadCustomers]);

  useEffect(() => {
    if (activeStoreId) {
      void loadStoreCatalog(activeStoreId);
    }
  }, [activeStoreId, loadStoreCatalog]);

  useEffect(() => {
    if (selectedListId) {
      void loadListItems(selectedListId, activeStoreId);
      setCsvResult(null);
    }
  }, [selectedListId, activeStoreId, loadListItems]);

  function openCreateModal() {
    setEditingList(null);
    setFormName("");
    setFormChannel("wholesale");
    setFormPriority("10");
    setFormDescription("");
    setFormIsDefault(false);
    setFormIsActive(true);
    setModalOpen(true);
  }

  function openEditModal(pl: PriceListRow) {
    setEditingList(pl);
    setFormName(pl.name);
    setFormChannel(
      (CHANNEL_OPTIONS.some((c) => c.value === pl.channel)
        ? pl.channel
        : "all") as PriceListChannel,
    );
    setFormPriority(String(pl.priority ?? 10));
    setFormDescription(pl.description ?? "");
    setFormIsDefault(Boolean(pl.is_default));
    setFormIsActive(pl.is_active !== false);
    setModalOpen(true);
  }

  async function handleSavePriceList(e: FormEvent) {
    e.preventDefault();
    if (!formName.trim()) {
      notify.error("Enter a price list name.");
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
          priority: Math.max(1, Number(formPriority || 10) || 10),
          description: formDescription.trim() || null,
          is_default: formIsDefault,
          is_active: formIsActive,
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
      await loadPriceLists();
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
      message: "All SKU rates on this price list will be removed and assigned customers will revert to standard pricing.",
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
    await loadPriceLists();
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
          store_id: activeStoreId || undefined,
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
      await Promise.all([loadListItems(selectedListId, activeStoreId), loadPriceLists()]);
    } finally {
      setAddingTier(false);
    }
  }

  async function handleSaveInlineRow(row: PriceListItemRow) {
    const draft = draftEdits[row.id];
    if (!draft || !selectedListId) return;
    const sellNum = Number(draft.selling);
    const mrpNum = Math.max(sellNum, Number(draft.mrp || draft.selling));
    const qtyNum = Math.max(0.001, Number(draft.min_qty || 1));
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
          store_id: activeStoreId || undefined,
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
        notify.error("Could not update SKU rate.");
        return;
      }
      notify(`Updated rate for ${row.sku} (Min Qty ${qtyNum}).`, "ok");
      await loadListItems(selectedListId, activeStoreId);
    } finally {
      setSavingRowId(null);
    }
  }

  async function handleCsvUpload(e: FormEvent) {
    e.preventDefault();
    if (!selectedListId || !csvText.trim()) {
      notify.error("Paste or upload CSV rows first.");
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
          store_id: activeStoreId || undefined,
          csv_text: csvText,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { applied: number; failed: number; errors: Array<{ row?: number; sku?: string; error?: string }> };
        error?: { message?: string };
      };
      if (!res.ok) {
        notify.error(body.error?.message || "CSV upload failed.");
        return;
      }
      const d = body.data ?? { applied: 0, failed: 0, errors: [] };
      setCsvResult(d);
      notify(`Applied ${d.applied} rate row(s)${d.failed ? ` (${d.failed} skipped)` : ""}.`, "ok");
      await Promise.all([loadListItems(selectedListId, activeStoreId), loadPriceLists()]);
    } finally {
      setUploadingCsv(false);
    }
  }

  async function handleCsvFileChange(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    setCsvText(await f.text());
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
    } finally {
      setAssigningCustomerId(null);
    }
  }

  const filteredListItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    if (!q) return listItems;
    return listItems.filter(
      (r) =>
        r.sku.toLowerCase().includes(q) ||
        r.item_name.toLowerCase().includes(q) ||
        String(r.min_qty).includes(q),
    );
  }, [listItems, itemSearch]);

  const filteredCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone_e164 || "").toLowerCase().includes(q) ||
        (c.gstin || "").toLowerCase().includes(q),
    );
  }, [customers, customerSearch]);

  return (
    <div className="space-y-6 pb-10">
      <PageHeader
        title="Price Lists & Bulk Qty Rate Cards"
        description="Configure Retail Counter, Online Store, Wholesale / Bulk quantity tiers, and B2B Customer Rate Cards."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {stores.length > 1 ? (
              <select
                value={activeStoreId}
                onChange={(e) => setActiveStoreId(e.target.value)}
                aria-label="Filter by store"
                className="h-9 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink outline-none focus:border-accent"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : null}
            <Link
              href="/products"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
            >
              <ArrowLeft size={14} />
              Products
            </Link>
            <Button onClick={openCreateModal} size="sm">
              <Plus size={14} />
              New Price List
            </Button>
          </div>
        }
      />

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-line bg-surface py-16 text-sm text-ink-2">
          <Loader2 size={18} className="mr-2 animate-spin text-accent" />
          Loading price lists...
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* LEFT: Price Lists Roster */}
          <section className="space-y-2.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="flex items-center justify-between border-b border-line pb-2.5">
              <h2 className="text-[13.5px] font-semibold text-ink">
                Channel &amp; B2B Rate Cards ({priceLists.length})
              </h2>
              <button
                type="button"
                onClick={() => void loadPriceLists()}
                title="Refresh"
                className="cursor-pointer rounded-lg p-1.5 text-ink-3 hover:bg-bg hover:text-ink"
              >
                <RefreshCw size={13} />
              </button>
            </div>

            {priceLists.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg/60 p-5 text-center text-xs text-ink-2">
                No price lists yet. Create a Wholesale, Online, or B2B rate card to override base MRP/selling prices.
              </div>
            ) : (
              <div className="space-y-2">
                {priceLists.map((pl) => {
                  const active = pl.id === selectedListId;
                  return (
                    <div
                      key={pl.id}
                      onClick={() => setSelectedListId(pl.id)}
                      className={`cursor-pointer rounded-xl border p-3 transition ${
                        active
                          ? "border-accent bg-accent-soft/45 ring-1 ring-accent/25"
                          : "border-line bg-bg/50 hover:border-accent/40 hover:bg-surface"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate text-[13px] font-semibold text-ink">
                              {pl.name}
                            </p>
                            {pl.is_default ? (
                              <span className="rounded-full bg-emerald-100 px-1.5 py-0.5 text-[9.5px] font-bold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                                Default
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-2">
                            <span className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 font-medium">
                              {pl.channel === "b2b" || pl.channel === "wholesale" ? (
                                <Building2 size={10} className="text-accent" />
                              ) : (
                                <Store size={10} className="text-accent" />
                              )}
                              {channelLabel(pl.channel)}
                            </span>
                            <span className="tabular-nums text-ink-3">
                              {pl.items_count ?? 0} SKU tiers
                            </span>
                          </div>
                        </div>

                        <div
                          className="flex shrink-0 items-center gap-1"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => openEditModal(pl)}
                            title="Edit price list"
                            className="cursor-pointer rounded-lg p-1 text-ink-3 hover:bg-surface hover:text-ink"
                          >
                            <Edit3 size={13} />
                          </button>
                          {!pl.is_default ? (
                            <button
                              type="button"
                              onClick={() => void handleDeletePriceList(pl)}
                              title="Delete price list"
                              className="cursor-pointer rounded-lg p-1 text-ink-3 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/50"
                            >
                              <Trash2 size={13} />
                            </button>
                          ) : null}
                        </div>
                      </div>
                      {pl.description ? (
                        <p className="mt-1.5 line-clamp-2 text-[11px] text-ink-3">
                          {pl.description}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* RIGHT: Selected Price List Editor */}
          <section className="min-w-0 space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            {!selectedList ? (
              <div className="py-12 text-center text-sm text-ink-2">
                Select or create a Price List to manage SKU rates, bulk quantity breaks, and B2B customer assignments.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-[16px] font-semibold text-ink">
                        {selectedList.name}
                      </h2>
                      <StatusBadge status={selectedList.is_active ? "active" : "inactive"} />
                      <span className="rounded-full border border-line bg-bg px-2.5 py-0.5 text-[11px] font-medium text-ink-2">
                        {channelLabel(selectedList.channel)} · Priority {selectedList.priority}
                      </span>
                    </div>
                    {selectedList.description ? (
                      <p className="mt-1 text-xs text-ink-2">{selectedList.description}</p>
                    ) : null}
                  </div>

                  {/* Workspace Sub-tabs */}
                  <div className="inline-flex rounded-xl border border-line bg-bg p-1">
                    {(
                      [
                        { id: "items", label: "SKU & Bulk Tiers", Icon: Layers },
                        { id: "csv", label: "CSV Rate Upload", Icon: FileSpreadsheet },
                        { id: "customers", label: "Customer Assignment", Icon: Users },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setActiveTab(id)}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          activeTab === id
                            ? "bg-surface text-ink shadow-2xs"
                            : "text-ink-2 hover:text-ink"
                        }`}
                      >
                        <Icon size={13} />
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* TAB 1: Inline SKU & Bulk Min-Qty Tier Editor */}
                {activeTab === "items" ? (
                  <div className="space-y-4">
                    {/* Add New SKU Rate / Bulk Qty Break */}
                    <form
                      onSubmit={(e) => void handleAddTierRow(e)}
                      className="grid gap-2.5 rounded-xl border border-line bg-bg/50 p-3.5 sm:grid-cols-12"
                    >
                      <div className="sm:col-span-5">
                        <label className="block text-[11px] font-semibold text-ink">
                          Product SKU
                          <select
                            value={newItemId}
                            onChange={(e) => {
                              const id = e.target.value;
                              setNewItemId(id);
                              const found = catalogItems.find((x) => x.id === id);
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
                              }
                            }}
                            className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          >
                            <option value="">Choose item to price...</option>
                            {catalogItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.sku} — {it.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-ink">
                          Min Qty ≥
                          <input
                            type="number"
                            step="any"
                            min="0.001"
                            value={newMinQty}
                            onChange={(e) => setNewMinQty(e.target.value)}
                            className="num mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-ink">
                          Rate (₹)
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={newSellingRs}
                            onChange={(e) => setNewSellingRs(e.target.value)}
                            placeholder="0.00"
                            className="num mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-semibold text-ink">
                          MRP (₹)
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={newMrpRs}
                            onChange={(e) => setNewMrpRs(e.target.value)}
                            placeholder="Optional"
                            className="num mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs font-normal text-ink outline-none focus:border-accent"
                          />
                        </label>
                      </div>

                      <div className="flex items-end sm:col-span-1">
                        <button
                          type="submit"
                          disabled={addingTier}
                          className="inline-flex h-9 w-full cursor-pointer items-center justify-center rounded-lg bg-accent px-2.5 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-60"
                        >
                          {addingTier ? <Loader2 size={14} className="animate-spin" /> : <Plus size={15} />}
                        </button>
                      </div>
                    </form>

                    {/* Search + Table */}
                    <div className="relative max-w-sm">
                      <Search
                        size={14}
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-3"
                      />
                      <input
                        value={itemSearch}
                        onChange={(e) => setItemSearch(e.target.value)}
                        placeholder="Search SKU or product name..."
                        className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                      />
                    </div>

                    {loadingItems ? (
                      <div className="py-10 text-center text-xs text-ink-2">
                        <Loader2 size={16} className="mx-auto mb-2 animate-spin text-accent" />
                        Loading SKU rate tiers...
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                            <tr>
                              <th className="px-3.5 py-2.5">SKU / Product</th>
                              <th className="px-3 py-2.5">Min Qty Tier</th>
                              <th className="px-3 py-2.5">Rate (₹)</th>
                              <th className="px-3 py-2.5">MRP (₹)</th>
                              <th className="px-3 py-2.5 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {filteredListItems.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-4 py-10 text-center text-ink-3">
                                  No custom rates configured on this price list yet. Add a SKU tier above or upload a CSV.
                                </td>
                              </tr>
                            ) : (
                              filteredListItems.map((row) => {
                                const d = draftEdits[row.id] ?? {
                                  min_qty: String(row.min_qty),
                                  selling: (row.selling_price_paise / 100).toFixed(2),
                                  mrp: (row.mrp_paise / 100).toFixed(2),
                                };
                                return (
                                  <tr key={row.id} className="hover:bg-bg/50">
                                    <td className="px-3.5 py-2">
                                      <p className="font-semibold text-ink">{row.item_name}</p>
                                      <p className="font-mono text-[11px] text-ink-3">{row.sku}</p>
                                    </td>
                                    <td className="px-3 py-2">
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
                                        className="num h-8 w-20 rounded-lg border border-line bg-bg px-2 text-xs text-ink focus:border-accent focus:bg-surface focus:outline-none"
                                      />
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
                                        className="num h-8 w-24 rounded-lg border border-line bg-bg px-2 text-xs font-semibold text-ink focus:border-accent focus:bg-surface focus:outline-none"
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
                                    <td className="px-3 py-2 text-right">
                                      <button
                                        type="button"
                                        disabled={savingRowId === row.id}
                                        onClick={() => void handleSaveInlineRow(row)}
                                        className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-accent/30 bg-accent-soft px-2.5 text-[11.5px] font-semibold text-accent hover:bg-accent hover:text-accent-ink disabled:opacity-60"
                                      >
                                        {savingRowId === row.id ? (
                                          <Loader2 size={12} className="animate-spin" />
                                        ) : (
                                          <Save size={12} />
                                        )}
                                        Save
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

                {/* TAB 2: CSV Rate Upload */}
                {activeTab === "csv" ? (
                  <form onSubmit={(e) => void handleCsvUpload(e)} className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-bg/50 p-3.5">
                      <div>
                        <p className="text-xs font-semibold text-ink">
                          Bulk CSV Rate Upload (supports bulk min_qty breaks per SKU)
                        </p>
                        <p className="mt-0.5 text-[11px] text-ink-2">
                          Columns:{" "}
                          <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-accent">
                            sku,min_qty,selling_price_rupees,mrp_rupees
                          </code>
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted">
                          <Upload size={13} />
                          Load .csv File
                          <input
                            type="file"
                            accept=".csv,.txt"
                            onChange={(e) => void handleCsvFileChange(e)}
                            className="sr-only"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            const blob = new Blob([SAMPLE_RATE_CSV], { type: "text/csv" });
                            const url = URL.createObjectURL(blob);
                            const a = document.createElement("a");
                            a.href = url;
                            a.download = "price-list-rates-sample.csv";
                            a.click();
                            URL.revokeObjectURL(url);
                          }}
                          className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
                        >
                          <Download size={13} />
                          Sample CSV
                        </button>
                      </div>
                    </div>

                    <textarea
                      rows={8}
                      value={csvText}
                      onChange={(e) => setCsvText(e.target.value)}
                      className="w-full rounded-xl border border-line bg-bg p-3.5 font-mono text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                    />

                    <div className="flex justify-end">
                      <Button type="submit" disabled={uploadingCsv}>
                        {uploadingCsv ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                        Apply CSV Rates to {selectedList.name}
                      </Button>
                    </div>

                    {csvResult ? (
                      <div className="rounded-xl border border-line bg-bg/60 p-3.5 text-xs space-y-2">
                        <div className="flex flex-wrap gap-2 font-semibold">
                          <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                            Applied: {csvResult.applied}
                          </span>
                          <span className="rounded-full bg-rose-100 px-2.5 py-0.5 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                            Failed: {csvResult.failed}
                          </span>
                        </div>
                        {csvResult.errors.length > 0 ? (
                          <ul className="list-disc space-y-0.5 pl-4 text-rose-600 dark:text-rose-400">
                            {csvResult.errors.slice(0, 15).map((err, i) => (
                              <li key={i}>
                                {err.row ? `Row ${err.row}: ` : ""}
                                {err.sku ? `[${err.sku}] ` : ""}
                                {err.error}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </form>
                ) : null}

                {/* TAB 3: Customer Rate Card Assignment */}
                {activeTab === "customers" ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="relative flex-1 min-w-[220px] max-w-sm">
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
                      <span className="text-xs text-ink-2">
                        Customers assigned here auto-activate{" "}
                        <strong className="text-ink">{selectedList.name}</strong> at Counter POS.
                      </span>
                    </div>

                    {loadingCustomers ? (
                      <div className="py-10 text-center text-xs text-ink-2">
                        <Loader2 size={16} className="mx-auto mb-2 animate-spin text-accent" />
                        Loading customers...
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-line bg-surface-muted/60 text-[10.5px] font-semibold uppercase tracking-wider text-ink-2">
                            <tr>
                              <th className="px-3.5 py-2.5">Customer</th>
                              <th className="px-3 py-2.5">Phone / GSTIN</th>
                              <th className="px-3 py-2.5">Current Rate Card</th>
                              <th className="px-3 py-2.5 text-right">Assignment</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {filteredCustomers.length === 0 ? (
                              <tr>
                                <td colSpan={4} className="px-4 py-8 text-center text-ink-3">
                                  No customers found.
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
                                    <td className="px-3.5 py-2.5 font-semibold text-ink">
                                      {c.name}
                                    </td>
                                    <td className="px-3 py-2.5 text-ink-2">
                                      <span className="font-mono">{c.phone_e164 || "—"}</span>
                                      {c.gstin ? (
                                        <span className="ml-2 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10.5px]">
                                          {c.gstin}
                                        </span>
                                      ) : null}
                                    </td>
                                    <td className="px-3 py-2.5">
                                      {assignedHere ? (
                                        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
                                          <Check size={11} />
                                          {selectedList.name}
                                        </span>
                                      ) : otherList ? (
                                        <span className="text-ink-2">{otherList}</span>
                                      ) : (
                                        <span className="text-ink-3">Standard Pricing</span>
                                      )}
                                    </td>
                                    <td className="px-3 py-2.5 text-right">
                                      <button
                                        type="button"
                                        disabled={assigningCustomerId === c.id}
                                        onClick={() => void handleToggleCustomerAssignment(c)}
                                        className={`inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border px-3 text-[11.5px] font-semibold transition disabled:opacity-60 ${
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

      {/* Create / Edit Price List Modal with Gradient Header */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingList ? `Edit Price List — ${editingList.name}` : "Create Price List"}
        description="Channel & B2B/Bulk Pricing rate card (Counter POS, Online Store, Wholesale, or Custom B2B)."
        icon={<Tag size={18} />}
        tone="brand"
        size="md"
      >
        <form onSubmit={(e) => void handleSavePriceList(e)} className="space-y-4">
          <label className="block text-xs font-semibold text-ink">
            Price List Name <span className="text-rose-500">*</span>
            <input
              required
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder="e.g. Wholesale Carton Rates / Online Store Pricing / Hotel B2B"
              className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent focus:bg-surface"
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">
              Pricing Channel
              <select
                value={formChannel}
                onChange={(e) => setFormChannel(e.target.value as PriceListChannel)}
                className="mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent focus:bg-surface"
              >
                {CHANNEL_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs font-semibold text-ink">
              Priority (lower = higher precedence)
              <input
                type="number"
                min="1"
                max="1000"
                value={formPriority}
                onChange={(e) => setFormPriority(e.target.value)}
                className="num mt-1.5 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-normal text-ink outline-none focus:border-accent focus:bg-surface"
              />
            </label>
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

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink">
              <input
                type="checkbox"
                checked={formIsActive}
                onChange={(e) => setFormIsActive(e.target.checked)}
                className="rounded accent-accent"
              />
              Active
            </label>
            <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-ink">
              <input
                type="checkbox"
                checked={formIsDefault}
                onChange={(e) => setFormIsDefault(e.target.checked)}
                className="rounded accent-accent"
              />
              Set as Default Rate Card
            </label>
          </div>

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingList}>
              {savingList ? <Loader2 size={14} className="animate-spin" /> : null}
              {editingList ? "Save Changes" : "Create Price List"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
