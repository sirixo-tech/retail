"use client";

import { parseServerDate, todayDateIST } from "@selfx/types";
import { DatePicker, notify } from "@selfx/ui";
import {
  Check,
  Edit2,
  FileText,
  Package,
  Plus,
  ScanBarcode,
  Search,
  Send,
  Trash2,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import { BarcodeQrScannerModal } from "../../../components/barcode-qr-scanner-modal";

type SupplierOption = {
  id: string;
  name: string;
  supplier_code?: string | null;
  phone?: string | null;
  email?: string | null;
  status?: string | null;
};
type LocationOption = {
  id: string;
  name: string;
  code?: string;
  type?: string;
  location_role?: string;
  linked_stores?: { id: string; name: string; code?: string }[];
};
type ProductHit = {
  id: string;
  name?: string;
  name_override?: string;
  sku?: string;
  barcode?: string;
  on_hand?: number | string;
  stock?: number | string;
  cost_paise?: number;
  gst_bps?: number;
  from_catalog?: boolean;
};

type PurchaseLine = {
  store_item_id: string;
  name: string;
  sku: string;
  net_unit_cost: number; // negotiated unit cost in rupees
  stock: number;
  qty: number;
  discount_type: "fixed" | "percent";
  discount: number; // fixed rupees or percent
  tax_type: "exclusive" | "inclusive";
  tax_percent: number;
  unit: string;
};

const inr = (rupees: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(rupees || 0);

function getCsrf(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((r) => r.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function extractItems(json: any): ProductHit[] {
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json?.data?.items)) return json.data.items;
  if (Array.isArray(json?.data?.data)) return json.data.data;
  return [];
}

function computeLine(l: PurchaseLine): { discountRupees: number; taxRupees: number; subtotal: number } {
  const gross = l.qty * l.net_unit_cost;
  const discountRupees =
    l.discount_type === "percent" ? gross * (Math.min(100, Math.max(0, l.discount)) / 100) : Math.max(0, l.discount);
  const net = Math.max(0, gross - discountRupees);
  const taxRupees = l.tax_type === "exclusive" ? net * (l.tax_percent / 100) : 0;
  return { discountRupees, taxRupees, subtotal: net + taxRupees };
}

export function PurchaseOrderEditor({
  mode,
  purchaseId,
}: {
  mode: "create" | "edit";
  purchaseId?: string;
}) {
  const router = useRouter();
  const [suppliers, setSuppliers] = useState<SupplierOption[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [searchResults, setSearchResults] = useState<ProductHit[]>([]);
  const [searchingProducts, setSearchingProducts] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);

  const [date, setDate] = useState(() => todayDateIST());
  const [createMode, setCreateMode] = useState<"direct_po" | "rfq">("direct_po");
  const [supplierId, setSupplierId] = useState("");
  const [selectedSupplierIds, setSelectedSupplierIds] = useState<string[]>([]);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [rfqTitle, setRfqTitle] = useState("");
  const [rfqRequiredBy, setRfqRequiredBy] = useState("");
  const [rfqDeadline, setRfqDeadline] = useState("");
  const [storeId, setStoreId] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [lines, setLines] = useState<PurchaseLine[]>([]);

  const [orderTaxPercent, setOrderTaxPercent] = useState(0);
  const [orderDiscount, setOrderDiscount] = useState(0);
  const [shipping, setShipping] = useState(0);
  const [status, setStatus] = useState<"quotation_requested" | "pending" | "ordered">("quotation_requested");
  const [orderReference, setOrderReference] = useState("");
  const [note, setNote] = useState("");

  const [scannerOpen, setScannerOpen] = useState(false);
  const [editingLine, setEditingLine] = useState<PurchaseLine | null>(null);
  const [loading, setLoading] = useState(mode === "edit");
  const [saving, setSaving] = useState(false);

  const isRfqMode = mode === "create" && createMode === "rfq";

  // Support /purchases/create?mode=rfq deep link
  useEffect(() => {
    if (mode !== "create" || typeof window === "undefined") return;
    const modeParam = new URLSearchParams(window.location.search).get("mode");
    if (modeParam === "rfq") {
      setCreateMode("rfq");
    }
  }, [mode]);

  useEffect(() => {
    Promise.all([
      fetch("/api/v1/suppliers", { credentials: "include", headers: { Accept: "application/json" } }).then((r) =>
        r.ok ? r.json() : null,
      ),
      fetch("/api/v1/procurement/delivery-locations", {
        credentials: "include",
        headers: { Accept: "application/json" },
      })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
      fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null),
    ])
      .then(([supJson, delivJson, whJson]) => {
        const supList: SupplierOption[] = Array.isArray(supJson?.data)
          ? supJson.data
          : supJson?.data?.suppliers ?? [];
        const whList: LocationOption[] = Array.isArray(whJson?.data?.warehouses)
          ? whJson.data.warehouses
          : Array.isArray(whJson?.data?.stores)
            ? whJson.data.stores
            : Array.isArray(whJson?.data)
              ? whJson.data
              : [];
        const whById = new Map(whList.map((w) => [String(w.id), w]));

        const delivRaw: LocationOption[] = Array.isArray(delivJson?.data?.locations)
          ? delivJson.data.locations
          : Array.isArray(delivJson?.data)
            ? delivJson.data
            : [];

        const locList: LocationOption[] =
          delivRaw.length > 0
            ? delivRaw.map((loc) => {
                const matchedWh = whById.get(String(loc.id));
                return {
                  ...loc,
                  id: String(loc.id),
                  linked_stores: matchedWh?.linked_stores ?? loc.linked_stores ?? [],
                };
              })
            : whList;

        setSuppliers(supList);
        setLocations(locList);
        if (mode === "create" && locList.length > 0) {
          setStoreId((prev) => prev || locList[0].id);
        }
      })
      .catch(() => {});
  }, [mode]);

  // Support duplicating an existing PO via /purchases/create?duplicate=<id>
  useEffect(() => {
    if (mode !== "create" || typeof window === "undefined") return;
    const dupId = new URLSearchParams(window.location.search).get("duplicate");
    if (!dupId) return;
    setLoading(true);
    fetch(`/api/v1/purchases/${encodeURIComponent(dupId)}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        const d = body?.data;
        if (!d) return;
        const po = d.purchase ?? d;
        if (po.supplier_id) setSupplierId(String(po.supplier_id));
        if (po.store_id) setStoreId(String(po.store_id));
        setOrderTaxPercent(Number(po.order_tax_rate ?? 0));
        setOrderDiscount(Number(((po.discount_paise ?? 0) / 100).toFixed(2)));
        setShipping(Number(((po.shipping_paise ?? 0) / 100).toFixed(2)));
        setNote(String(po.notes ?? ""));
        const rawLines = d.lines ?? po.lines ?? [];
        setLines(
          rawLines.map((l: any) => ({
            store_item_id: String(l.store_item_id),
            name: String(l.product_name ?? l.name ?? l.sku ?? "Product"),
            sku: String(l.sku ?? ""),
            net_unit_cost: Number(((l.cost_paise ?? l.unit_cost_paise ?? 0) / 100).toFixed(2)),
            stock: Number(l.stock ?? 0),
            qty: Number(l.qty ?? 1),
            discount_type: "fixed",
            discount: Number(((l.discount_paise ?? 0) / 100).toFixed(2)),
            tax_type: "exclusive",
            tax_percent: Number(((l.tax_bps ?? 0) / 100).toFixed(2)),
            unit: "Piece",
          })),
        );
      })
      .finally(() => setLoading(false));
  }, [mode]);

  useEffect(() => {
    if (mode !== "edit" || !purchaseId) return;
    setLoading(true);
    fetch(`/api/v1/purchases/${purchaseId}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        const d = body?.data;
        if (!d) {
          notify.error("Purchase order could not be loaded.");
          return;
        }
        const po = d.purchase ?? d;
        const createdDt = parseServerDate(po.created_at);
        setDate(createdDt ? todayDateIST(createdDt) : todayDateIST());
        setSupplierId(String(po.supplier_id ?? ""));
        setStoreId(String(po.store_id ?? ""));
        setOrderTaxPercent(Number(po.order_tax_rate ?? 0));
        setOrderDiscount(Number(((po.discount_paise ?? 0) / 100).toFixed(2)));
        setShipping(Number(((po.shipping_paise ?? 0) / 100).toFixed(2)));
        setOrderReference(String(po.order_reference ?? ""));
        setNote(String(po.notes ?? ""));
        const rawStatus = String(po.status ?? "").toLowerCase();
        if (rawStatus === "sent" || rawStatus === "ordered" || rawStatus === "approved") {
          setStatus("ordered");
        } else if (rawStatus === "submitted" || rawStatus === "pending" || rawStatus === "draft") {
          setStatus("pending");
        } else {
          setStatus("quotation_requested");
        }
        const rawLines = d.lines ?? po.lines ?? [];
        setLines(
          rawLines.map((l: any) => ({
            store_item_id: String(l.store_item_id),
            name: String(l.product_name ?? l.name ?? l.sku ?? "Product"),
            sku: String(l.sku ?? ""),
            net_unit_cost: Number(((l.cost_paise ?? l.unit_cost_paise ?? 0) / 100).toFixed(2)),
            stock: Number(l.stock ?? 0),
            qty: Number(l.qty ?? 1),
            discount_type: "fixed",
            discount: Number(((l.discount_paise ?? 0) / 100).toFixed(2)),
            tax_type: "exclusive",
            tax_percent: Number(((l.tax_bps ?? 0) / 100).toFixed(2)),
            unit: "Piece",
          })),
        );
      })
      .finally(() => setLoading(false));
  }, [mode, purchaseId]);

  // Store-scoped debounced server search merged with tenant catalog fallback
  // so items from retail stores not yet assigned to a warehouse can still be ordered cleanly
  useEffect(() => {
    if (!storeId) {
      setSearchResults([]);
      return;
    }
    const ctrl = new AbortController();
    const trimmed = productQuery.trim();
    const delay = trimmed.length > 0 ? 250 : 0;

    const timer = window.setTimeout(() => {
      setSearchingProducts(true);
      const storeParams = new URLSearchParams();
      storeParams.set("per_page", "50");
      if (trimmed) {
        storeParams.set("search", trimmed);
        storeParams.set("q", trimmed);
      }

      const catalogParams = new URLSearchParams();
      catalogParams.set("per_page", "50");
      if (trimmed) {
        catalogParams.set("q", trimmed);
      }

      Promise.all([
        fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/items?${storeParams.toString()}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal: ctrl.signal,
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch(`/api/v1/purchases/catalog?${catalogParams.toString()}`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal: ctrl.signal,
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ])
        .then(([storeJson, catalogJson]) => {
          if (ctrl.signal.aborted) return;
          const storeHits = extractItems(storeJson);
          const catalogHits = extractItems(catalogJson);

          const seenIds = new Set<string>();
          const seenSkus = new Set<string>();
          const merged: ProductHit[] = [];

          for (const item of storeHits) {
            const idKey = String(item.id);
            const skuKey = String(item.sku || "").trim().toLowerCase();
            if (seenIds.has(idKey)) continue;
            seenIds.add(idKey);
            if (skuKey) seenSkus.add(skuKey);
            merged.push({ ...item, from_catalog: false });
          }

          for (const item of catalogHits) {
            const idKey = String(item.id);
            const skuKey = String(item.sku || "").trim().toLowerCase();
            if (seenIds.has(idKey) || (skuKey && seenSkus.has(skuKey))) continue;
            seenIds.add(idKey);
            if (skuKey) seenSkus.add(skuKey);
            merged.push({ ...item, from_catalog: true });
          }

          setSearchResults(merged.slice(0, 60));
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setSearchResults([]);
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearchingProducts(false);
        });
    }, delay);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [storeId, productQuery]);

  function addProduct(p: ProductHit) {
    setLines((prev) => {
      const exists = prev.find((l) => l.store_item_id === p.id);
      if (exists) {
        return prev.map((l) => (l.store_item_id === p.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [
        ...prev,
        {
          store_item_id: p.id,
          name: p.name_override || p.name || p.sku || "Product",
          sku: p.sku || "",
          net_unit_cost: Number(((p.cost_paise ?? 0) / 100).toFixed(2)),
          stock: Number(p.on_hand ?? p.stock ?? 0),
          qty: 1,
          discount_type: "fixed",
          discount: 0,
          tax_type: "exclusive",
          tax_percent: Number(((p.gst_bps ?? 0) / 100).toFixed(2)),
          unit: "Piece",
        },
      ];
    });
    setProductQuery("");
    setSearchFocused(false);
  }

  async function handleBarcodeScanned(code: string) {
    setScannerOpen(false);
    if (!storeId) {
      notify.error("Select a destination warehouse first.");
      return;
    }
    const cleaned = code.trim().toLowerCase();
    const localHit = searchResults.find(
      (p) => (p.barcode || "").toLowerCase() === cleaned || (p.sku || "").toLowerCase() === cleaned,
    );
    if (localHit) {
      addProduct(localHit);
      return;
    }

    const params = new URLSearchParams({
      search: code.trim(),
      q: code.trim(),
      per_page: "50",
    });
    const storeRes = await fetch(`/api/v1/stores/${encodeURIComponent(storeId)}/items?${params.toString()}`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    }).catch(() => null);
    if (storeRes?.ok) {
      const items = extractItems(await storeRes.json().catch(() => null));
      const exact =
        items.find(
          (p) => (p.barcode || "").toLowerCase() === cleaned || (p.sku || "").toLowerCase() === cleaned,
        ) ?? (items.length === 1 ? items[0] : null);
      if (exact) {
        addProduct(exact);
        return;
      }
    }

    const catRes = await fetch(
      `/api/v1/purchases/catalog?barcode=${encodeURIComponent(code.trim())}&store_id=${encodeURIComponent(storeId)}`,
      {
        credentials: "include",
        headers: { Accept: "application/json" },
      },
    ).catch(() => null);
    if (catRes?.ok) {
      const body = await catRes.json().catch(() => null);
      const first = body?.data?.items?.[0];
      if (first) {
        addProduct(first);
        return;
      }
    }
    notify.error(`No product found matching barcode/SKU "${code}" in the selected warehouse.`);
  }

  function updateLine(id: string, patch: Partial<PurchaseLine>) {
    setLines((prev) => prev.map((l) => (l.store_item_id === id ? { ...l, ...patch } : l)));
  }

  function removeLine(id: string) {
    setLines((prev) => prev.filter((l) => l.store_item_id !== id));
  }

  const activeSuppliers = useMemo(
    () => suppliers.filter((s) => (s.status || "active").toLowerCase() !== "inactive"),
    [suppliers],
  );

  const filteredRfqSuppliers = useMemo(() => {
    const q = supplierSearch.trim().toLowerCase();
    if (!q) return activeSuppliers;
    return activeSuppliers.filter((s) =>
      `${s.name} ${s.supplier_code ?? ""} ${s.phone ?? ""} ${s.email ?? ""}`.toLowerCase().includes(q),
    );
  }, [activeSuppliers, supplierSearch]);

  function toggleRfqSupplier(id: string) {
    setSelectedSupplierIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  const totals = useMemo(() => {
    const subtotal = lines.reduce((sum, l) => sum + computeLine(l).subtotal, 0);
    const netOrder = Math.max(0, subtotal - orderDiscount);
    const orderTaxAmount = netOrder * (orderTaxPercent / 100);
    const grandTotal = Math.max(0, netOrder + orderTaxAmount + shipping);
    const rfqEstimatedTotal = lines.reduce((sum, l) => sum + Math.max(0, l.qty * l.net_unit_cost), 0);
    const totalUnits = lines.reduce((sum, l) => sum + l.qty, 0);
    return { subtotal, orderTaxAmount, grandTotal, rfqEstimatedTotal, totalUnits };
  }, [lines, orderTaxPercent, orderDiscount, shipping]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();

    if (isRfqMode) {
      if (selectedSupplierIds.length < 2) {
        notify.error("Select at least 2 suppliers to invite for competitive quotes.");
        return;
      }
      if (!storeId) {
        notify.error("Please select a delivery location.");
        return;
      }
      if (!lines.length) {
        notify.error("Add at least one product to the RFQ.");
        return;
      }

      setSaving(true);
      try {
        await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
        const rfqPayload = {
          store_id: storeId,
          title: rfqTitle.trim() || undefined,
          supplier_ids: selectedSupplierIds,
          expected_delivery_date: rfqRequiredBy || null,
          response_deadline: rfqDeadline || null,
          notes: note.trim() || null,
          send_now: true,
          lines: lines.map((l) => ({
            store_item_id: l.store_item_id,
            item_name: l.name,
            qty: l.qty,
            estimated_unit_cost_paise: Math.max(0, Math.round(l.net_unit_cost * 100)),
          })),
        };

        const res = await fetch("/api/v1/procurement/rfqs", {
          method: "POST",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": getCsrf(),
          },
          body: JSON.stringify(rfqPayload),
        });
        const json = await res.json().catch(() => null);
        if (!res.ok) {
          notify.error(json?.error?.message || json?.message || "Failed to create multi-supplier RFQ.");
          setSaving(false);
          return;
        }

        const created = json?.data;
        if (created?.id && String(created?.status || "").toLowerCase() === "draft") {
          await fetch(`/api/v1/procurement/rfqs/${encodeURIComponent(String(created.id))}/send`, {
            method: "POST",
            credentials: "include",
            headers: {
              Accept: "application/json",
              "Content-Type": "application/json",
              "X-XSRF-TOKEN": getCsrf(),
            },
            body: JSON.stringify({}),
          }).catch(() => null);
        }

        const rfqNum = created?.rfq_number ? ` (${created.rfq_number})` : "";
        notify.success(`RFQ${rfqNum} created and sent to ${selectedSupplierIds.length} suppliers.`);
        router.push("/inventory/purchase-orders?tab=rfqs");
        router.refresh();
      } catch {
        notify.error("Network error while creating multi-supplier RFQ.");
        setSaving(false);
      }
      return;
    }

    if (!supplierId) {
      notify.error("Please select a supplier.");
      return;
    }
    if (!storeId) {
      notify.error("Please select a delivery location.");
      return;
    }
    if (!lines.length) {
      notify.error("Add at least one product to the purchase order.");
      return;
    }

    setSaving(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const payload = {
        date,
        supplier_id: supplierId,
        store_id: storeId,
        status,
        order_reference: orderReference.trim() || null,
        order_tax_rate: orderTaxPercent,
        discount_paise: Math.round(orderDiscount * 100),
        shipping_paise: Math.round(shipping * 100),
        notes: note.trim() || null,
        lines: lines.map((l) => {
          const calc = computeLine(l);
          const unitCostPaise = Math.max(0, Math.round(l.net_unit_cost * 100));
          return {
            store_item_id: l.store_item_id,
            qty: l.qty,
            cost_paise: unitCostPaise,
            unit_cost_paise: unitCostPaise,
            discount_paise: Math.round(calc.discountRupees * 100),
            tax_bps: Math.round(l.tax_percent * 100),
          };
        }),
      };

      const url = mode === "edit" && purchaseId ? `/api/v1/purchases/${purchaseId}` : "/api/v1/purchases";
      const method = mode === "edit" ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrf(),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || `Failed to ${mode} purchase order.`);
        setSaving(false);
        return;
      }
      notify.success(mode === "edit" ? "Purchase order updated." : "Purchase order created.");
      router.push("/inventory/purchase-orders");
      router.refresh();
    } catch {
      notify.error("Network error while saving purchase order.");
      setSaving(false);
    }
  }

  const inputCls =
    "mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent";

  if (loading) {
    return <div className="p-8 text-center text-sm text-ink-2">Loading purchase order...</div>;
  }

  const renderDeliveryLocationField = () => (
    <div className="block text-[12px] font-semibold text-ink">
      <span>
        <span className="text-danger">*</span> Delivery Location
      </span>
      {locations.length === 0 ? (
        <div className="mt-1.5 rounded-xl border border-warn/40 bg-warn-soft p-3 text-xs font-normal text-ink">
          <p className="font-semibold">Warehouse required to order from suppliers</p>
          <p className="mt-0.5 text-ink-2">
            Create a warehouse or enable direct store purchasing in settings before placing a supplier PO.
          </p>
          <Link
            href="/inventory/warehouses?create=1"
            className="mt-2 inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-[11.5px] font-semibold text-accent-ink hover:bg-accent-hover"
          >
            + Create Warehouse
          </Link>
        </div>
      ) : (
        <>
          <select
            required
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
            className={inputCls}
          >
            <option value="">Choose Delivery Location</option>
            {locations.map((loc) => {
              const roleLabel =
                loc.location_role === "warehouse" || loc.location_role === "dark_store"
                  ? "Warehouse"
                  : loc.location_role === "store"
                    ? "Store"
                    : "Warehouse";
              return (
                <option key={loc.id} value={loc.id}>
                  {loc.name} {loc.code ? `(${loc.code} · ${roleLabel})` : `(${roleLabel})`}
                </option>
              );
            })}
          </select>
          {(() => {
            const selectedLoc = locations.find((l) => l.id === storeId);
            if (!selectedLoc) return null;
            if (selectedLoc.location_role === "store") {
              return (
                <div className="mt-1.5 text-[11px] font-normal text-ink-2">
                  Direct store delivery enabled — GRN stock posts directly into this store.
                </div>
              );
            }
            const linked = selectedLoc.linked_stores ?? [];
            return (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] font-normal text-ink-2">
                <span>Linked store(s):</span>
                {linked.length > 0 ? (
                  linked.map((s) => (
                    <span
                      key={s.id}
                      className="rounded-md border border-line bg-bg px-2 py-0.5 font-medium text-ink"
                    >
                      {s.name}
                    </span>
                  ))
                ) : (
                  <span className="italic">Not linked to any store</span>
                )}
              </div>
            );
          })()}
        </>
      )}
    </div>
  );

  return (
    <form onSubmit={onSubmit} className="space-y-5 pb-12" noValidate={isRfqMode}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[12px] font-medium text-ink-2">
            Inventory / Purchase Orders /{" "}
            {mode === "edit" ? "Edit Purchase" : isRfqMode ? "Request Multi-Supplier Quotes (RFQ)" : "Create Purchase"}
          </p>
          <h1 className="text-[22px] font-bold tracking-tight text-ink">
            {mode === "edit"
              ? "Edit Purchase Order"
              : isRfqMode
                ? "Request Multi-Supplier Quotes (RFQ)"
                : "Create Purchase Order"}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {mode === "create" ? (
            <div
              role="tablist"
              aria-label="Procurement creation mode"
              className="inline-flex rounded-2xl border border-line bg-surface p-1 shadow-2xs"
            >
              <button
                type="button"
                role="tab"
                aria-selected={!isRfqMode}
                onClick={() => setCreateMode("direct_po")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-semibold transition ${
                  !isRfqMode
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "text-ink-2 hover:bg-surface-muted hover:text-ink"
                }`}
              >
                <FileText className="h-3.5 w-3.5" />
                Direct Purchase Order (1 Supplier)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={isRfqMode}
                onClick={() => setCreateMode("rfq")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-semibold transition ${
                  isRfqMode
                    ? "bg-accent text-accent-ink shadow-2xs"
                    : "text-ink-2 hover:bg-surface-muted hover:text-ink"
                }`}
              >
                <Users className="h-3.5 w-3.5" />
                Request Multi-Supplier Quotes (RFQ)
              </button>
            </div>
          ) : null}
          <InventoryFeatureGuideButton pageKey="purchase-orders" />
        </div>
      </div>

      {isRfqMode ? (
        <>
          {/* RFQ Metadata Card */}
          <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-[12px] font-semibold text-ink">
              RFQ Title (Optional)
              <input
                value={rfqTitle}
                onChange={(e) => setRfqTitle(e.target.value)}
                placeholder="e.g. Monthly Beverage Restock Quotes"
                className={inputCls}
              />
            </label>

            {renderDeliveryLocationField()}

            <div className="block text-[12px] font-semibold text-ink">
              <span>Required By Date</span>
              <div className="mt-1">
                <DatePicker
                  value={rfqRequiredBy}
                  onChange={(v) => setRfqRequiredBy(v)}
                  placeholder="Select required by date"
                />
              </div>
            </div>

            <div className="block text-[12px] font-semibold text-ink">
              <span>Quote Deadline (Optional)</span>
              <div className="mt-1">
                <DatePicker
                  value={rfqDeadline}
                  onChange={(v) => setRfqDeadline(v)}
                  placeholder="Select response deadline"
                />
              </div>
            </div>
          </div>

          {/* Multi-Select Suppliers Picker */}
          <div className="space-y-3.5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-[14px] font-bold text-ink">
                  <Users className="h-4 w-4 text-accent" />
                  Select 2 or more suppliers to invite for competitive quotes
                </h2>
                <p className="mt-0.5 text-[12px] text-ink-2">
                  Each invited supplier receives the RFQ and submits an independent quote for side-by-side comparison.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11.5px] font-semibold ${
                    selectedSupplierIds.length >= 2
                      ? "bg-ok-soft text-ok"
                      : "bg-warn-soft text-warn"
                  }`}
                >
                  {selectedSupplierIds.length} selected {selectedSupplierIds.length < 2 ? "(min 2)" : ""}
                </span>
                {activeSuppliers.length > 0 ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setSelectedSupplierIds(activeSuppliers.map((s) => s.id))}
                      className="cursor-pointer rounded-lg border border-line bg-bg px-2.5 py-1 text-[11.5px] font-semibold text-ink hover:bg-surface-muted"
                    >
                      Select All
                    </button>
                    {selectedSupplierIds.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => setSelectedSupplierIds([])}
                        className="cursor-pointer rounded-lg border border-line bg-bg px-2.5 py-1 text-[11.5px] font-semibold text-ink-2 hover:bg-surface-muted hover:text-ink"
                      >
                        Clear
                      </button>
                    ) : null}
                  </>
                ) : null}
                <Link
                  href="/suppliers/new"
                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11.5px] font-semibold text-accent hover:border-accent"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New Supplier
                </Link>
              </div>
            </div>

            {activeSuppliers.length > 6 ? (
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-2" />
                <input
                  value={supplierSearch}
                  onChange={(e) => setSupplierSearch(e.target.value)}
                  placeholder="Filter suppliers by name, phone, or email..."
                  className="h-9 w-full rounded-xl border border-line bg-bg pl-8.5 pr-3 text-[12.5px] text-ink outline-none focus:border-accent"
                />
              </div>
            ) : null}

            {filteredRfqSuppliers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-line bg-bg p-6 text-center text-xs text-ink-2">
                No active suppliers found. Add at least two suppliers to run a multi-supplier RFQ.
              </div>
            ) : (
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {filteredRfqSuppliers.map((sup) => {
                  const checked = selectedSupplierIds.includes(sup.id);
                  return (
                    <label
                      key={sup.id}
                      className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                        checked
                          ? "border-accent bg-accent-soft/50 ring-1 ring-accent/30"
                          : "border-line bg-bg hover:border-accent/40 hover:bg-surface-muted/40"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleRfqSupplier(sup.id)}
                        className="sr-only"
                      />
                      <span
                        className={`mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-md border transition ${
                          checked
                            ? "border-accent bg-accent text-accent-ink"
                            : "border-line bg-surface text-transparent"
                        }`}
                      >
                        <Check className="h-3 w-3" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-ink">{sup.name}</p>
                        <p className="truncate text-[11px] text-ink-2">
                          {sup.phone || sup.email || sup.supplier_code || "Registered supplier"}
                        </p>
                      </div>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : (
        /* Top Row Card (Direct Single-Supplier PO) */
        <div className="grid gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs sm:grid-cols-3">
          <div className="block text-[12px] font-semibold text-ink">
            <span>
              <span className="text-danger">*</span> Date
            </span>
            <div className="mt-1">
              <DatePicker value={date} onChange={(v) => setDate(v)} placeholder="Select PO Date" />
            </div>
          </div>

          <div className="block text-[12px] font-semibold text-ink">
            <span>
              <span className="text-danger">*</span> Supplier
            </span>
            <div className="mt-1 flex items-center gap-2">
              <select
                required
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="h-10 flex-1 rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent"
              >
                <option value="">Choose Supplier</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <Link
                href="/suppliers/new"
                title="Onboard New Supplier"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:border-accent hover:text-accent"
              >
                <Plus className="h-4 w-4" />
              </Link>
            </div>
          </div>

          {renderDeliveryLocationField()}
        </div>
      )}

      {/* Product Search + Barcode Scan Button + Line Table */}
      <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-2" />
            <input
              value={productQuery}
              disabled={!storeId}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => window.setTimeout(() => setSearchFocused(false), 180)}
              onChange={(e) => setProductQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && productQuery.trim()) {
                  e.preventDefault();
                  void handleBarcodeScanned(productQuery.trim());
                }
              }}
              placeholder={
                storeId
                  ? "Search location & tenant catalog by SKU or product name..."
                  : "Select a delivery location to search products"
              }
              className="h-10 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent focus:bg-surface disabled:opacity-60"
            />
            {searchFocused && storeId ? (
              <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-line bg-surface shadow-lg">
                {searchingProducts ? (
                  <div className="px-4 py-3 text-[12.5px] text-ink-2">Searching warehouse items...</div>
                ) : searchResults.length === 0 ? (
                  <div className="px-4 py-3 text-[12.5px] text-ink-2">
                    {productQuery.trim()
                      ? `No items matching "${productQuery.trim()}" in this warehouse.`
                      : "No items found in this warehouse."}
                  </div>
                ) : (
                  searchResults.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onMouseDown={() => addProduct(p)}
                      className="flex w-full cursor-pointer items-center justify-between px-4 py-2.5 text-left text-[13px] hover:bg-accent-soft"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <span className="truncate font-semibold text-ink">{p.name_override || p.name}</span>
                        {p.sku ? <span className="text-[11.5px] text-ink-2">{p.sku}</span> : null}
                        {p.from_catalog ? (
                          <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent">
                            Catalog
                          </span>
                        ) : null}
                      </span>
                      <span className="text-[12px] text-ink-2 tabular-nums">
                        Stock: {p.on_hand ?? p.stock ?? 0} · {inr((p.cost_paise ?? 0) / 100)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            title="Scan Product Barcode"
            className="flex h-10 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface text-ink hover:border-accent hover:bg-accent-soft hover:text-accent"
          >
            <ScanBarcode className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted/60 text-[12px] font-semibold text-ink">
                <th className="px-3 py-2.5">Product Name</th>
                <th className="w-40 px-3 py-2.5">
                  {isRfqMode ? "Target Unit Cost (₹, opt.)" : "Unit Cost (₹)"}
                </th>
                <th className="w-20 px-3 py-2.5">Stock</th>
                <th className="w-24 px-3 py-2.5">Quantity</th>
                {!isRfqMode ? (
                  <>
                    <th className="w-28 px-3 py-2.5">Discount</th>
                    <th className="w-24 px-3 py-2.5">Tax %</th>
                  </>
                ) : null}
                <th className="w-32 px-3 py-2.5 text-right">{isRfqMode ? "Est. Value" : "Subtotal"}</th>
                <th className="w-24 px-3 py-2.5 text-center">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {!lines.length ? (
                <tr>
                  <td colSpan={isRfqMode ? 6 : 8} className="py-14 text-center text-ink-2">
                    <Package className="mx-auto mb-2 h-8 w-8 text-ink-3" />
                    {isRfqMode ? "Search and add products to request quotes for" : "No data Available"}
                  </td>
                </tr>
              ) : (
                lines.map((l) => {
                  const calc = computeLine(l);
                  return (
                    <tr key={l.store_item_id}>
                      <td className="px-3 py-2.5 font-medium text-ink">
                        {l.name}
                        {l.sku ? <div className="text-[11px] text-ink-2">{l.sku}</div> : null}
                      </td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          aria-label={
                            isRfqMode ? `Target unit cost for ${l.name}` : `Negotiated unit cost for ${l.name}`
                          }
                          value={l.net_unit_cost}
                          onChange={(e) =>
                            updateLine(l.store_item_id, {
                              net_unit_cost: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                          className="h-9 w-full rounded-lg border border-line bg-bg px-2.5 text-[13px] font-medium tabular-nums text-ink outline-none focus:border-accent"
                        />
                      </td>
                      <td className="px-3 py-2.5 text-ink-2 tabular-nums">{l.stock}</td>
                      <td className="px-3 py-2.5">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          aria-label={`Quantity for ${l.name}`}
                          value={l.qty}
                          onChange={(e) =>
                            updateLine(l.store_item_id, { qty: Math.max(1, Number(e.target.value) || 1) })
                          }
                          className="h-9 w-full rounded-lg border border-line bg-bg px-2 text-[13px] tabular-nums text-ink outline-none focus:border-accent"
                        />
                      </td>
                      {!isRfqMode ? (
                        <>
                          <td className="px-3 py-2.5 text-ink-2 tabular-nums">{inr(calc.discountRupees)}</td>
                          <td className="px-3 py-2.5 text-ink-2 tabular-nums">{l.tax_percent}%</td>
                        </>
                      ) : null}
                      <td className="px-3 py-2.5 text-right font-semibold text-ink tabular-nums">
                        {isRfqMode ? inr(l.qty * l.net_unit_cost) : inr(calc.subtotal)}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <div className="inline-flex items-center gap-1">
                          {!isRfqMode ? (
                            <button
                              type="button"
                              onClick={() => setEditingLine({ ...l })}
                              title="Edit line cost, tax & discount"
                              className="cursor-pointer rounded-lg p-1.5 text-ok hover:bg-ok-soft"
                            >
                              <Edit2 className="h-4 w-4" />
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => removeLine(l.store_item_id)}
                            title="Remove product"
                            className="cursor-pointer rounded-lg p-1.5 text-danger hover:bg-danger-soft"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Split */}
      {isRfqMode ? (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
            <label className="block text-[12px] font-semibold text-ink">
              Notes &amp; Specifications for Suppliers
              <textarea
                rows={4}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Share quality requirements, packaging instructions, delivery window, or payment terms..."
                className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="space-y-3 text-[13px]">
              <div className="flex justify-between">
                <span className="text-ink-2">Invited Suppliers</span>
                <span className="font-semibold text-ink tabular-nums">{selectedSupplierIds.length}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-2">Line Items</span>
                <span className="font-semibold text-ink tabular-nums">
                  {lines.length} ({totals.totalUnits} units)
                </span>
              </div>
              <div className="flex justify-between border-t border-line pt-3 text-[15px] font-bold text-ink">
                <span>Target Estimate</span>
                <span className="tabular-nums">{inr(totals.rfqEstimatedTotal)}</span>
              </div>
            </div>

            <div className="mt-6 space-y-2.5">
              <button
                type="submit"
                disabled={saving || selectedSupplierIds.length < 2 || lines.length === 0}
                className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Send className="h-4 w-4" />
                {saving
                  ? "Sending RFQ..."
                  : `Create & Send RFQ to ${selectedSupplierIds.length} Supplier${selectedSupplierIds.length === 1 ? "" : "s"}`}
              </button>
              <Link
                href="/inventory/purchase-orders"
                className="flex h-10 w-full items-center justify-center rounded-xl border border-line bg-surface text-sm font-semibold text-ink hover:bg-surface-muted"
              >
                Cancel
              </Link>
            </div>
          </div>
        </div>
      ) : (
        <div className="grid gap-5 lg:grid-cols-3">
          <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
            <div className="grid gap-4 sm:grid-cols-3">
              <label className="block text-[12px] font-semibold text-ink">
                Order Tax (%)
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={orderTaxPercent}
                  onChange={(e) => setOrderTaxPercent(Number(e.target.value) || 0)}
                  className={inputCls}
                />
              </label>
              <label className="block text-[12px] font-semibold text-ink">
                Discount (₹)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={orderDiscount}
                  onChange={(e) => setOrderDiscount(Number(e.target.value) || 0)}
                  className={inputCls}
                />
              </label>
              <label className="block text-[12px] font-semibold text-ink">
                Shipping (₹)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={shipping}
                  onChange={(e) => setShipping(Number(e.target.value) || 0)}
                  className={inputCls}
                />
              </label>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block text-[12px] font-semibold text-ink">
                Status
                <select
                  value={status}
                  onChange={(e) => setStatus(e.target.value as "quotation_requested" | "pending" | "ordered")}
                  className={inputCls}
                >
                  <option value="quotation_requested">Request Quotation (Send PO to Supplier)</option>
                  <option value="pending">Pending Supplier Confirmation</option>
                  <option value="ordered">Ordered</option>
                </select>
              </label>

              <label className="block text-[12px] font-semibold text-ink">
                Order reference
                <input
                  value={orderReference}
                  onChange={(e) => setOrderReference(e.target.value)}
                  placeholder="Optional supplier invoice / internal reference"
                  className={inputCls}
                />
                <span className="mt-1 block text-[11px] font-normal text-ink-2">
                  Printed on the PO, searchable in Purchase Orders, and visible to the supplier.
                </span>
              </label>
            </div>

            <label className="block text-[12px] font-semibold text-ink">
              Note
              <textarea
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="A few words ..."
                className="mt-1 w-full rounded-xl border border-line bg-bg px-3 py-2 text-[13px] text-ink placeholder:text-ink-3 outline-none focus:border-accent"
              />
            </label>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="space-y-3 text-[13px]">
              <div className="flex justify-between">
                <span className="text-ink-2">Total</span>
                <span className="font-semibold text-ink tabular-nums">{inr(totals.subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-2">Order Tax</span>
                <span className="font-medium text-ink tabular-nums">
                  {inr(totals.orderTaxAmount)} ({orderTaxPercent}%)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-2">Discount</span>
                <span className="font-medium text-danger tabular-nums">- {inr(orderDiscount)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-ink-2">Shipping</span>
                <span className="font-medium text-ink tabular-nums">{inr(shipping)}</span>
              </div>
              <div className="flex justify-between border-t border-line pt-3 text-[15px] font-bold text-ink">
                <span>Grand Total</span>
                <span className="tabular-nums">{inr(totals.grandTotal)}</span>
              </div>
            </div>

            <div className="mt-6 space-y-2.5">
              <button
                type="submit"
                disabled={saving}
                className="h-11 w-full cursor-pointer rounded-xl bg-accent text-sm font-semibold text-accent-ink hover:bg-accent-hover disabled:opacity-60"
              >
                {saving ? "Saving..." : mode === "edit" ? "Update Purchase Order" : "Submit"}
              </button>
              <Link
                href="/inventory/purchase-orders"
                className="flex h-10 w-full items-center justify-center rounded-xl border border-line bg-surface text-sm font-semibold text-ink hover:bg-surface-muted"
              >
                Cancel
              </Link>
            </div>
          </div>
        </div>
      )}

      {/* Barcode Scanner Modal */}
      <BarcodeQrScannerModal
        open={scannerOpen}
        title="Scan Product Barcode"
        placeholder="Scan barcode or enter SKU & press Enter..."
        onDetected={(code) => void handleBarcodeScanned(code)}
        onClose={() => setScannerOpen(false)}
      />

      {/* Line-Item Edit Modal */}
      {editingLine && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-ink">{editingLine.name}</h3>
              <button
                type="button"
                aria-label="Close line item editor"
                onClick={() => setEditingLine(null)}
                className="rounded-lg p-1 text-ink-2 hover:bg-surface-muted hover:text-ink cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block text-xs font-semibold text-ink">
                Unit Cost (₹)
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editingLine.net_unit_cost}
                  onChange={(e) =>
                    setEditingLine({
                      ...editingLine,
                      net_unit_cost: Math.max(0, Number(e.target.value || 0)),
                    })
                  }
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs font-semibold tabular-nums text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs font-semibold text-ink">
                Tax Type
                <select
                  value={editingLine.tax_type}
                  onChange={(e) =>
                    setEditingLine({ ...editingLine, tax_type: e.target.value as "exclusive" | "inclusive" })
                  }
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="exclusive">Exclusive</option>
                  <option value="inclusive">Inclusive</option>
                </select>
              </label>

              <label className="block text-xs font-semibold text-ink">
                Tax %
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.01"
                  value={editingLine.tax_percent}
                  onChange={(e) =>
                    setEditingLine({ ...editingLine, tax_percent: Number(e.target.value) || 0 })
                  }
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs tabular-nums text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs font-semibold text-ink">
                Discount Type
                <select
                  value={editingLine.discount_type}
                  onChange={(e) =>
                    setEditingLine({ ...editingLine, discount_type: e.target.value as "fixed" | "percent" })
                  }
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="fixed">Fixed (₹)</option>
                  <option value="percent">Percentage (%)</option>
                </select>
              </label>

              <label className="block text-xs font-semibold text-ink">
                Discount
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={editingLine.discount}
                  onChange={(e) =>
                    setEditingLine({ ...editingLine, discount: Number(e.target.value) || 0 })
                  }
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs tabular-nums text-ink outline-none focus:border-accent"
                />
              </label>

              <label className="block text-xs font-semibold text-ink">
                Purchase Unit
                <select
                  value={editingLine.unit}
                  onChange={(e) => setEditingLine({ ...editingLine, unit: e.target.value })}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                >
                  <option value="Piece">Piece</option>
                  <option value="Box">Box</option>
                  <option value="Carton">Carton</option>
                  <option value="Kg">Kg</option>
                  <option value="Litre">Litre</option>
                </select>
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingLine(null)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  updateLine(editingLine.store_item_id, editingLine);
                  setEditingLine(null);
                }}
                className="h-9 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink hover:bg-accent-hover cursor-pointer"
              >
                Apply
              </button>
            </div>
          </div>
        </div>
      )}
    </form>
  );
}
