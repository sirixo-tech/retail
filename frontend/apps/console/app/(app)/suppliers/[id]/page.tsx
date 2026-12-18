"use client";

import { formatInr } from "@selfx/types";
import { confirmAction, notify } from "@selfx/ui";
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Landmark,
  Mail,
  MapPin,
  Package,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";

type SupplierDetailResponse = {
  supplier: Record<string, any>;
  summary: {
    pos_count: number;
    grns_count: number;
    mapped_products_count: number;
    returns_count: number;
    total_ordered_paise: number;
    good_received_paise: number;
    debit_notes_paise: number;
    paid_paise: number;
    payable_due_paise: number;
    bank_configured: boolean;
  };
  purchase_orders: Array<Record<string, any>>;
  goods_receipts: Array<Record<string, any>>;
  payments: Array<Record<string, any>>;
  debit_notes: Array<Record<string, any>>;
  ledger: Array<Record<string, any>>;
  products: Array<Record<string, any>>;
};

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.split("=")[1] || ""
  );
}

export default function SupplierDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = String(params?.id || "");

  const [data, setData] = useState<SupplierDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"overview" | "products" | "orders" | "payments">("overview");
  const [copiedPortal, setCopiedPortal] = useState(false);

  // Mapped product form (across ALL active stores & warehouses with location selector)
  const [availableLocations, setAvailableLocations] = useState<
    Array<{ id: string; name: string; location_role: "warehouse" | "store" }>
  >([]);
  const [selectedLocFilter, setSelectedLocFilter] = useState<string>("all");
  const [storeItems, setStoreItems] = useState<
    Array<{ id: string; sku: string; name: string; store_id: string; store_name: string; location_role: string }>
  >([]);
  const [loadingStoreItems, setLoadingStoreItems] = useState(false);
  const [mapItemId, setMapItemId] = useState("");
  const [mapSku, setMapSku] = useState("");
  const [mapPriceRupees, setMapPriceRupees] = useState("");
  const [mapLeadDays, setMapLeadDays] = useState("3");
  const [mapMoq, setMapMoq] = useState("1");
  const [mapPreferred, setMapPreferred] = useState(true);
  const [mapBusy, setMapBusy] = useState(false);

  // Real bank payout drawer
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payAmountRupees, setPayAmountRupees] = useState("");
  const [payMode, setPayMode] = useState("neft");
  const [payUtr, setPayUtr] = useState("");
  const [payFrom, setPayFrom] = useState("");
  const [payPoId, setPayPoId] = useState("");
  const [payNotes, setPayNotes] = useState("");
  const [payBusy, setPayBusy] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/v1/suppliers/${id}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) {
        setError(json?.error?.message || "Supplier not found.");
        setLoading(false);
        return;
      }
      setData(json.data);
    } catch {
      setError("Could not load supplier details.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (tab !== "products" || availableLocations.length > 0) return;
    let active = true;
    setLoadingStoreItems(true);
    void (async () => {
      try {
        const [stRes, whRes] = await Promise.all([
          fetch("/api/v1/stores", { credentials: "include", headers: { Accept: "application/json" } }).catch(() => null),
          fetch("/api/v1/warehouses", { credentials: "include", headers: { Accept: "application/json" } }).catch(
            () => null,
          ),
        ]);
        if (!active) return;

        const stJson = stRes?.ok ? await stRes.json().catch(() => null) : null;
        const whJson = whRes?.ok ? await whRes.json().catch(() => null) : null;

        const rawStores = Array.isArray(stJson?.data?.stores)
          ? stJson.data.stores
          : Array.isArray(stJson?.data)
            ? stJson.data
            : [];
        const rawWarehouses = Array.isArray(whJson?.data?.warehouses)
          ? whJson.data.warehouses
          : Array.isArray(whJson?.data)
            ? whJson.data
            : [];

        const locMap = new Map<string, { id: string; name: string; location_role: "warehouse" | "store" }>();
        for (const w of rawWarehouses) {
          if (!w?.id || w.status === "inactive") continue;
          locMap.set(String(w.id), {
            id: String(w.id),
            name: String(w.name || "Warehouse"),
            location_role: "warehouse",
          });
        }
        for (const s of rawStores) {
          if (!s?.id || s.status === "inactive") continue;
          const sid = String(s.id);
          if (!locMap.has(sid)) {
            locMap.set(sid, {
              id: sid,
              name: String(s.name || "Store"),
              location_role:
                s.location_role === "warehouse" || s.location_role === "dark_store" ? "warehouse" : "store",
            });
          }
        }

        const locs = Array.from(locMap.values());
        setAvailableLocations(locs);
        if (!locs.length) return;

        const results = await Promise.all(
          locs.map(async (loc) => {
            try {
              const iRes = await fetch(`/api/v1/stores/${encodeURIComponent(loc.id)}/items?per_page=200`, {
                credentials: "include",
                headers: { Accept: "application/json" },
              });
              if (!iRes.ok) return [];
              const iJson = await iRes.json().catch(() => null);
              const rows = Array.isArray(iJson?.data)
                ? iJson.data
                : Array.isArray(iJson?.data?.items)
                  ? iJson.data.items
                  : [];
              return rows.map((r: any) => ({
                id: String(r.id),
                sku: String(r.sku || ""),
                name: String(r.name_override || r.name || r.sku || "Item"),
                store_id: loc.id,
                store_name: loc.name,
                location_role: loc.location_role,
              }));
            } catch {
              return [];
            }
          }),
        );

        if (!active) return;
        const flattened = results.flat();
        setStoreItems(flattened);
      } finally {
        if (active) setLoadingStoreItems(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tab, availableLocations.length]);

  async function addProductMapping(e: FormEvent) {
    e.preventDefault();
    if (!mapItemId) return;
    setMapBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/suppliers/${id}/products`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          store_item_id: mapItemId,
          supplier_sku: mapSku.trim() || null,
          purchase_price_paise: mapPriceRupees ? Math.round(Number(mapPriceRupees) * 100) : null,
          lead_time_days: mapLeadDays ? Number(mapLeadDays) : null,
          moq: mapMoq ? Number(mapMoq) : null,
          is_preferred: mapPreferred,
        }),
      });
      if (res.ok) {
        setMapItemId("");
        setMapSku("");
        setMapPriceRupees("");
        notify.success("Product mapped to supplier.");
        await load();
      } else {
        const json = await res.json().catch(() => null);
        notify.error(json?.error?.message || "Could not map product to supplier.");
      }
    } finally {
      setMapBusy(false);
    }
  }

  async function removeProductMapping(mappingId: string) {
    await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
    const res = await fetch(`/api/v1/suppliers/${id}/products/${mappingId}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
    });
    if (res.ok) {
      notify.success("Product mapping removed.");
      await load();
    } else {
      notify.error("Could not remove product mapping.");
    }
  }

  async function submitBankPayout(e: FormEvent) {
    e.preventDefault();
    const paise = Math.round(Number(payAmountRupees || "0") * 100);
    if (paise < 1) {
      notify.error("Enter a valid payout amount.");
      return;
    }
    setPayBusy(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const res = await fetch(`/api/v1/suppliers/${id}/payments`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          amount_paise: paise,
          payment_mode: payMode,
          utr_reference: payUtr.trim() || null,
          paid_from_account: payFrom.trim() || null,
          purchase_order_id: payPoId || null,
          notes: payNotes.trim() || null,
        }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || "Could not record payout.");
        setPayBusy(false);
        return;
      }
      setPayoutOpen(false);
      setPayAmountRupees("");
      setPayUtr("");
      setPayNotes("");
      notify.success("Bank payout recorded and allocated to payable ledger.");
      await load();
    } catch {
      notify.error("Network error while recording payout.");
    } finally {
      setPayBusy(false);
    }
  }

  async function deleteSupplier() {
    const confirmed = await confirmAction({
      title: "Archive supplier?",
      message: "Archive this supplier? Historical POs and ledger entries will remain intact.",
      confirmLabel: "Archive",
      tone: "warning",
    });
    if (!confirmed) return;
    await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
    const res = await fetch(`/api/v1/suppliers/${id}`, {
      method: "DELETE",
      credentials: "include",
      headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
    });
    if (res.ok) {
      router.push("/inventory/suppliers");
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl space-y-4 py-6">
        <div className="h-10 w-64 animate-pulse rounded-xl bg-surface-2" />
        <div className="grid gap-4 sm:grid-cols-5">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-surface-2" />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-2xl bg-surface-2" />
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-3xl rounded-2xl border border-rose-200 bg-rose-50 p-6 text-[13.5px] text-rose-700">
        {error || "Supplier not found."}
      </div>
    );
  }

  const { supplier: s, summary, purchase_orders, goods_receipts, payments, debit_notes, ledger, products } = data;
  const portalUrl =
    typeof window !== "undefined" ? `${window.location.origin}/login` : "";

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
        <div className="space-y-1.5">
          <Link href="/inventory/suppliers" className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted hover:text-ink">
            <ArrowLeft className="h-3.5 w-3.5" />
            All Suppliers
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-[22px] font-bold tracking-tight text-ink">{s.name}</h1>
            {s.supplier_code ? (
              <span className="rounded-lg bg-surface-2 px-2 py-0.5 font-mono text-[11.5px] font-semibold text-muted">
                {s.supplier_code}
              </span>
            ) : null}
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-emerald-700">
              {s.status || "active"}
            </span>
            <span className="rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-blue-700">
              {s.supplier_type || "general"}
            </span>
            {summary.bank_configured ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                <ShieldCheck className="h-3.5 w-3.5" /> Bank Verified
              </span>
            ) : (
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700">
                Bank Account Needed
              </span>
            )}
          </div>
          <p className="text-[13px] text-muted">
            {s.legal_name || s.name}
            {s.gstin ? ` · GSTIN ${s.gstin}` : ""}
            {s.city ? ` · ${s.city}${s.state ? `, ${s.state}` : ""}` : ""}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setPayAmountRupees(summary.payable_due_paise > 0 ? String((summary.payable_due_paise / 100).toFixed(2)) : "");
              setPayoutOpen(true);
            }}
            disabled={summary.payable_due_paise <= 0}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 text-[12.5px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 cursor-pointer"
          >
            <Wallet className="h-3.5 w-3.5" />
            Record Bank Payout
          </button>
          <Link
            href={`/suppliers/${id}/edit`}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-[12.5px] font-semibold text-accent-ink hover:opacity-95"
          >
            <Pencil className="h-3.5 w-3.5" />
            Edit
          </Link>
          <button
            type="button"
            onClick={() => void deleteSupplier()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 text-[12.5px] font-semibold text-rose-700 hover:bg-rose-100 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-2xl border border-line bg-surface p-4">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">Total Ordered</div>
          <div className="mt-1.5 font-mono text-[20px] font-bold text-ink">{formatInr(summary.total_ordered_paise)}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{summary.pos_count} Purchase Orders</div>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">GRN Good Stock</div>
          <div className="mt-1.5 font-mono text-[20px] font-bold text-ink">{formatInr(summary.good_received_paise)}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{summary.grns_count} Goods Receipts</div>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">Debit Notes</div>
          <div className="mt-1.5 font-mono text-[20px] font-bold text-amber-700">{formatInr(summary.debit_notes_paise)}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{summary.returns_count} Returns / Claims</div>
        </div>
        <div className="rounded-2xl border border-line bg-surface p-4">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-muted">Bank Paid</div>
          <div className="mt-1.5 font-mono text-[20px] font-bold text-emerald-700">{formatInr(summary.paid_paise)}</div>
          <div className="mt-0.5 text-[11.5px] text-muted">{payments.length} Real Payouts</div>
        </div>
        <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-4">
          <div className="text-[11.5px] font-semibold uppercase tracking-wide text-rose-700">Payable Due</div>
          <div className="mt-1.5 font-mono text-[20px] font-bold text-rose-700">{formatInr(summary.payable_due_paise)}</div>
          <div className="mt-0.5 text-[11.5px] text-rose-600">No credit balance</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-line pb-2">
        {[
          { key: "overview", label: "360° Profile & Bank", icon: Building2 },
          { key: "products", label: `Mapped Products (${products.length})`, icon: Package },
          { key: "orders", label: `POs & GRNs (${purchase_orders.length})`, icon: ShoppingBag },
          { key: "payments", label: `Bank Payouts & Ledger (${payments.length})`, icon: Landmark },
        ].map((t) => {
          const Icon = t.icon;
          const active = tab === t.key;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key as any)}
              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] font-semibold transition cursor-pointer ${
                active ? "bg-accent text-accent-ink" : "text-muted hover:bg-surface-2 hover:text-ink"
              }`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* Overview Tab */}
      {tab === "overview" ? (
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="rounded-2xl border border-line bg-surface p-5 space-y-3">
            <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-ink border-b border-line pb-2">
              <Building2 className="h-4 w-4 text-accent" /> Identity &amp; Statutory KYC
            </h3>
            <dl className="grid grid-cols-2 gap-3 text-[12.5px]">
              <div><dt className="text-muted">Legal Name</dt><dd className="font-semibold text-ink">{s.legal_name || "—"}</dd></div>
              <div><dt className="text-muted">Trade Name</dt><dd className="font-semibold text-ink">{s.trade_name || "—"}</dd></div>
              <div><dt className="text-muted">Category</dt><dd className="font-semibold text-ink">{s.category || "—"}</dd></div>
              <div><dt className="text-muted">Tax Type</dt><dd className="font-semibold uppercase text-ink">{s.tax_registration_type || "—"}</dd></div>
              <div><dt className="text-muted">GSTIN</dt><dd className="font-mono font-semibold text-ink">{s.gstin || "—"}</dd></div>
              <div><dt className="text-muted">PAN</dt><dd className="font-mono font-semibold text-ink">{s.pan || "—"}</dd></div>
              <div><dt className="text-muted">MSME / Udyam</dt><dd className="font-mono font-semibold text-ink">{s.msme_number || "—"}</dd></div>
              <div><dt className="text-muted">FSSAI</dt><dd className="font-mono font-semibold text-ink">{s.fssai_number || "—"}</dd></div>
            </dl>
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-surface p-5 space-y-3">
            <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-ink border-b border-line pb-2">
              <CreditCard className="h-4 w-4 text-emerald-600" /> Bank &amp; Payout Account
            </h3>
            <dl className="grid grid-cols-2 gap-3 text-[12.5px]">
              <div><dt className="text-muted">Account Holder</dt><dd className="font-semibold text-ink">{s.bank_account_holder || "—"}</dd></div>
              <div><dt className="text-muted">Bank Name</dt><dd className="font-semibold text-ink">{s.bank_name || "—"}</dd></div>
              <div><dt className="text-muted">Branch</dt><dd className="font-semibold text-ink">{s.bank_branch || "—"}</dd></div>
              <div><dt className="text-muted">Account Number</dt><dd className="font-mono font-semibold text-ink">{s.bank_account_number || "Not configured"}</dd></div>
              <div><dt className="text-muted">IFSC Code</dt><dd className="font-mono font-semibold text-ink">{s.bank_ifsc || "—"}</dd></div>
              <div><dt className="text-muted">Account Type</dt><dd className="font-semibold uppercase text-ink">{s.bank_account_type || "—"}</dd></div>
              <div><dt className="text-muted">UPI ID</dt><dd className="font-mono font-semibold text-ink">{s.upi_id || "—"}</dd></div>
              <div><dt className="text-muted">SWIFT</dt><dd className="font-mono font-semibold text-ink">{s.swift_code || "—"}</dd></div>
            </dl>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 space-y-3">
            <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-ink border-b border-line pb-2">
              <Phone className="h-4 w-4 text-accent" /> Contacts &amp; Communication
            </h3>
            <dl className="grid grid-cols-2 gap-3 text-[12.5px]">
              <div><dt className="text-muted">Primary Contact</dt><dd className="font-semibold text-ink">{s.contact_name || "—"} {s.contact_designation ? `(${s.contact_designation})` : ""}</dd></div>
              <div><dt className="text-muted">Preferred Channel</dt><dd className="font-semibold uppercase text-ink">{s.preferred_notify_channel || "email"}</dd></div>
              <div><dt className="text-muted">Phone</dt><dd className="font-semibold text-ink">{s.phone || "—"}</dd></div>
              <div><dt className="text-muted">WhatsApp</dt><dd className="font-semibold text-ink">{s.whatsapp_number || "—"}</dd></div>
              <div><dt className="text-muted">Orders Email</dt><dd className="font-semibold text-ink break-all">{s.email || "—"}</dd></div>
              <div><dt className="text-muted">Accounts Email</dt><dd className="font-semibold text-ink break-all">{s.accounts_email || "—"}</dd></div>
            </dl>
          </div>

          <div className="rounded-2xl border border-line bg-surface p-5 space-y-3">
            <h3 className="flex items-center gap-2 text-[14.5px] font-semibold text-ink border-b border-line pb-2">
              <MapPin className="h-4 w-4 text-accent" /> Address &amp; Commercial Terms
            </h3>
            <dl className="grid grid-cols-2 gap-3 text-[12.5px]">
              <div className="col-span-2"><dt className="text-muted">Registered Address</dt><dd className="font-semibold text-ink">{s.address || "—"}</dd></div>
              {s.dispatch_address ? (
                <div className="col-span-2"><dt className="text-muted">Dispatch Address</dt><dd className="font-semibold text-ink">{s.dispatch_address}</dd></div>
              ) : null}
              <div><dt className="text-muted">Payment Terms</dt><dd className="font-semibold text-ink">{s.payment_terms || "—"}</dd></div>
              <div><dt className="text-muted">Lead Time</dt><dd className="font-semibold text-ink">{s.lead_time_days != null ? `${s.lead_time_days} days` : "—"}</dd></div>
              <div><dt className="text-muted">Min Order Value</dt><dd className="font-semibold text-ink">{s.min_order_paise ? formatInr(s.min_order_paise) : "—"}</dd></div>
              <div><dt className="text-muted">MOQ Note</dt><dd className="font-semibold text-ink">{s.moq_note || "—"}</dd></div>
            </dl>
          </div>
        </div>
      ) : null}

      {/* Mapped Products Tab */}
      {tab === "products" ? (
        <div className="space-y-5">
          <form onSubmit={addProductMapping} className="grid gap-3 rounded-2xl border border-line bg-surface p-5 sm:grid-cols-6 items-end">
            {availableLocations.length > 1 ? (
              <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
                Location
                <select
                  value={selectedLocFilter}
                  onChange={(e) => {
                    setSelectedLocFilter(e.target.value);
                    setMapItemId("");
                  }}
                  className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-[12.5px] text-ink outline-none focus:border-accent"
                >
                  <option value="all">All Locations ({storeItems.length} products)</option>
                  {availableLocations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} ({loc.location_role === "warehouse" ? "Warehouse" : "Store"})
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <label
              className={`block text-[12px] font-semibold text-ink ${
                availableLocations.length > 1 ? "sm:col-span-4" : "sm:col-span-2"
              }`}
            >
              Product
              <select
                required
                disabled={loadingStoreItems}
                value={mapItemId}
                onChange={(e) => setMapItemId(e.target.value)}
                className="mt-1 h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-[12.5px] text-ink outline-none focus:border-accent disabled:opacity-60"
              >
                <option value="">
                  {loadingStoreItems ? "Loading products across locations..." : "Select product..."}
                </option>
                {storeItems
                  .filter((it) => selectedLocFilter === "all" || it.store_id === selectedLocFilter)
                  .map((it) => (
                    <option key={it.id} value={it.id}>
                      {it.name} ({it.sku})
                      {selectedLocFilter === "all" && availableLocations.length > 1
                        ? ` — ${it.store_name}`
                        : ""}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
              Supplier SKU
              <input value={mapSku} onChange={(e) => setMapSku(e.target.value)} placeholder="SUP-SKU" className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[12.5px] text-ink outline-none focus:border-accent" />
            </label>
            <label className="block text-[12px] font-semibold text-ink">
              Rate (₹)
              <input type="number" min="0" step="0.01" value={mapPriceRupees} onChange={(e) => setMapPriceRupees(e.target.value)} placeholder="100.00" className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-[12.5px] text-ink outline-none focus:border-accent" />
            </label>
            <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
              MOQ / Lead (d)
              <div className="mt-1 flex gap-1.5">
                <input type="number" min="1" value={mapMoq} onChange={(e) => setMapMoq(e.target.value)} className="h-10 w-1/2 rounded-xl border border-line bg-bg px-2 text-[12.5px] text-ink outline-none focus:border-accent" title="MOQ" />
                <input type="number" min="0" value={mapLeadDays} onChange={(e) => setMapLeadDays(e.target.value)} className="h-10 w-1/2 rounded-xl border border-line bg-bg px-2 text-[12.5px] text-ink outline-none focus:border-accent" title="Lead time days" />
              </div>
            </label>
            <button
              type="submit"
              disabled={mapBusy}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-accent px-4 text-[12.5px] font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
            >
              <Plus className="h-4 w-4" /> Map Product
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line bg-surface-2/60 text-[11.5px] uppercase text-muted">
                <tr>
                  <th className="px-4 py-3">Product</th>
                  <th className="px-4 py-3">Supplier SKU</th>
                  <th className="px-4 py-3 text-right">Purchase Rate</th>
                  <th className="px-4 py-3 text-right">MOQ</th>
                  <th className="px-4 py-3 text-right">Lead Time</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {products.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted">
                      No products mapped yet. Map products this supplier sells for auto-RFQ matching.
                    </td>
                  </tr>
                ) : (
                  products.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 font-semibold text-ink">
                        {p.item_name || p.sku}
                        <span className="ml-2 font-mono text-[11px] text-muted">{p.sku}</span>
                      </td>
                      <td className="px-4 py-3 font-mono text-[12px] text-muted">{p.supplier_sku || "—"}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        {p.purchase_price_paise != null ? formatInr(p.purchase_price_paise) : "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-mono">{p.moq ?? "—"}</td>
                      <td className="px-4 py-3 text-right">{p.lead_time_days != null ? `${p.lead_time_days}d` : "—"}</td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void removeProductMapping(p.id)}
                          className="rounded-lg border border-rose-200 px-2.5 py-1 text-[11.5px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* POs & GRNs Tab */}
      {tab === "orders" ? (
        <div className="space-y-5">
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <div className="border-b border-line px-4 py-3 text-[14px] font-semibold text-ink">Purchase Orders</div>
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line bg-surface-2/60 text-[11.5px] uppercase text-muted">
                <tr>
                  <th className="px-4 py-2.5">PO #</th>
                  <th className="px-4 py-2.5">Delivery Location</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Ordered</th>
                  <th className="px-4 py-2.5 text-right">GRN Good</th>
                  <th className="px-4 py-2.5 text-right">Paid</th>
                  <th className="px-4 py-2.5 text-right">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {purchase_orders.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-6 text-center text-muted">No purchase orders yet.</td></tr>
                ) : (
                  purchase_orders.map((po) => (
                    <tr key={po.id}>
                      <td className="px-4 py-3 font-mono font-semibold text-ink">{po.number}</td>
                      <td className="px-4 py-3 text-muted">{po.store_name || "—"}</td>
                      <td className="px-4 py-3"><span className="rounded-full bg-surface-2 px-2 py-0.5 text-[11px] font-semibold uppercase">{po.status}</span></td>
                      <td className="px-4 py-3 text-right font-mono">{formatInr(po.total_paise || 0)}</td>
                      <td className="px-4 py-3 text-right font-mono">{formatInr(po.good_received_paise || 0)}</td>
                      <td className="px-4 py-3 text-right font-mono text-emerald-700">{formatInr(po.paid_paise || 0)}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-rose-700">{formatInr(po.due_paise || 0)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <div className="border-b border-line px-4 py-3 text-[14px] font-semibold text-ink">Goods Receipt Notes (GRN)</div>
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line bg-surface-2/60 text-[11.5px] uppercase text-muted">
                <tr>
                  <th className="px-4 py-2.5">GRN #</th>
                  <th className="px-4 py-2.5">Location</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Good Value</th>
                  <th className="px-4 py-2.5 text-right">Damaged Value</th>
                  <th className="px-4 py-2.5">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {goods_receipts.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-6 text-center text-muted">No GRNs posted yet.</td></tr>
                ) : (
                  goods_receipts.map((g) => (
                    <tr key={g.id}>
                      <td className="px-4 py-3 font-mono font-semibold text-ink">{g.grn_number || g.id.slice(0, 8)}</td>
                      <td className="px-4 py-3 text-muted">{g.store_name || "—"}</td>
                      <td className="px-4 py-3"><span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold uppercase text-emerald-700">{g.status}</span></td>
                      <td className="px-4 py-3 text-right font-mono text-emerald-700">{formatInr(g.good_total_paise || 0)}</td>
                      <td className="px-4 py-3 text-right font-mono text-rose-700">{formatInr(g.damaged_total_paise || 0)}</td>
                      <td className="px-4 py-3 text-muted">{g.created_at ? new Date(g.created_at).toLocaleDateString() : "—"}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Bank Payouts & Ledger Tab */}
      {tab === "payments" ? (
        <div className="space-y-5">
          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <div className="border-b border-line px-4 py-3 text-[14px] font-semibold text-ink">Real Bank &amp; UPI Payouts</div>
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line bg-surface-2/60 text-[11.5px] uppercase text-muted">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Mode</th>
                  <th className="px-4 py-2.5">UTR / Reference</th>
                  <th className="px-4 py-2.5">Beneficiary Bank Snapshot</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {payments.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">No payouts recorded yet.</td></tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 text-muted">{p.paid_at || p.created_at ? new Date(p.paid_at || p.created_at).toLocaleDateString() : "—"}</td>
                      <td className="px-4 py-3 uppercase font-semibold">{p.payment_mode || "bank_transfer"}</td>
                      <td className="px-4 py-3 font-mono text-[12px]">{p.utr_reference || "—"}</td>
                      <td className="px-4 py-3 text-[12px] text-muted">
                        {p.bank_snapshot?.bank_name
                          ? `${p.bank_snapshot.bank_name} · ${p.bank_snapshot.account_number_masked || ""} (${p.bank_snapshot.ifsc || ""})`
                          : p.note || "—"}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">{formatInr(p.amount_paise || 0)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
            <div className="border-b border-line px-4 py-3 text-[14px] font-semibold text-ink">Debit Notes &amp; Payable Ledger</div>
            <table className="w-full text-left text-[13px]">
              <thead className="border-b border-line bg-surface-2/60 text-[11.5px] uppercase text-muted">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Direction</th>
                  <th className="px-4 py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {ledger.length === 0 ? (
                  <tr><td colSpan={4} className="px-4 py-6 text-center text-muted">No ledger entries yet.</td></tr>
                ) : (
                  ledger.map((l) => (
                    <tr key={l.id}>
                      <td className="px-4 py-2.5 text-muted">{l.created_at ? new Date(l.created_at).toLocaleString() : "—"}</td>
                      <td className="px-4 py-2.5 font-semibold uppercase">{l.reference_type || "entry"}</td>
                      <td className="px-4 py-2.5">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${l.direction === "credit" ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700"}`}>
                          {l.direction === "credit" ? "Payable +" : "Settled / DN -"}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold">{formatInr(l.amount_paise || 0)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Record Bank Payout Modal */}
      {payoutOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <form onSubmit={submitBankPayout} className="w-full max-w-lg space-y-4 rounded-2xl border border-line bg-surface p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div>
                <h2 className="text-[16px] font-bold text-ink">Record Real Bank Payout</h2>
                <p className="text-[12px] text-muted">
                  Payable Due: <strong className="text-rose-700">{formatInr(summary.payable_due_paise)}</strong> · To {s.bank_name || "Supplier Bank"} ({s.bank_ifsc || "No IFSC"})
                </p>
              </div>
              <button type="button" onClick={() => setPayoutOpen(false)} className="cursor-pointer text-muted hover:text-ink">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-[12px] font-semibold text-ink">
                Amount (₹) *
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={payAmountRupees}
                  onChange={(e) => setPayAmountRupees(e.target.value)}
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px]"
                />
              </label>
              <label className="block text-[12px] font-semibold text-ink">
                Payment Mode *
                <select value={payMode} onChange={(e) => setPayMode(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px]">
                  <option value="neft">NEFT</option>
                  <option value="rtgs">RTGS</option>
                  <option value="imps">IMPS</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="upi">UPI</option>
                  <option value="cheque">Cheque</option>
                  <option value="cash">Cash</option>
                </select>
              </label>
              <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
                UTR / Bank Reference Number *
                <input
                  required={["neft", "rtgs", "imps", "bank_transfer", "upi"].includes(payMode)}
                  value={payUtr}
                  onChange={(e) => setPayUtr(e.target.value)}
                  placeholder="HDFCN202612010001"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 font-mono text-[13px]"
                />
              </label>
              <label className="block text-[12px] font-semibold text-ink">
                Paid From Account
                <input value={payFrom} onChange={(e) => setPayFrom(e.target.value)} placeholder="Company Current A/C" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px]" />
              </label>
              <label className="block text-[12px] font-semibold text-ink">
                Allocate To PO (optional)
                <select value={payPoId} onChange={(e) => setPayPoId(e.target.value)} className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px]">
                  <option value="">Auto FIFO oldest due PO</option>
                  {purchase_orders
                    .filter((po) => (po.due_paise || 0) > 0)
                    .map((po) => (
                      <option key={po.id} value={po.id}>
                        {po.number} (Due {formatInr(po.due_paise)})
                      </option>
                    ))}
                </select>
              </label>
              <label className="block text-[12px] font-semibold text-ink sm:col-span-2">
                Notes
                <input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Remittance note" className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px]" />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPayoutOpen(false)} className="h-9 rounded-xl border border-line px-4 text-[12.5px] font-semibold cursor-pointer">
                Cancel
              </button>
              <button
                type="submit"
                disabled={payBusy}
                className="h-9 rounded-xl bg-emerald-600 px-5 text-[12.5px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
              >
                {payBusy ? "Recording..." : "Confirm Bank Payout"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
