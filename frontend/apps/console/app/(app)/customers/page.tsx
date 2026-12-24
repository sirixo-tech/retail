"use client";

import { formatInr } from "@selfx/types";
import { Modal, PaginationBar, StatusBadge, confirmAction, notify as globalNotify } from "@selfx/ui";
import {
  Activity,
  Download,
  Edit2,
  ExternalLink,
  Eye,
  Globe,
  MapPin,
  MessageCircle,
  Plus,
  RefreshCw,
  Search,
  ShoppingBag,
  Star,
  Trash2,
  Upload,
  UserPlus,
  UserX,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, type FormEvent } from "react";

type Customer = {
  id: string;
  name: string;
  phone_e164: string;
  email?: string | null;
  gstin?: string | null;
  loyalty_points?: number;
  orders_count?: number;
  total_spend_paise?: number;
  channels?: string[];
  last_order_at?: string;
  created_at?: string;
};

type CustomerDetail = {
  id: string;
  name: string;
  phone_e164: string;
  email?: string | null;
  gstin?: string | null;
  loyalty_points: number;
  addresses: { id: string; line1: string; city: string | null; pincode: string | null }[];
  loyalty: { id: string; direction: string; points: number; created_at: string }[];
  feedback?: { id: string; rating: number; comment: string | null; created_at: string }[];
};

type SaleRow = {
  id: string;
  number: string;
  total_paise: number;
  status: string;
  created_at?: string;
};

type DrawerTab = "overview" | "sales" | "loyalty" | "addresses";

const PER_PAGE = 50;

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function CustomersHubContent() {
  const searchParams = useSearchParams();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [channelFilter, setChannelFilter] = useState<"all" | "pos" | "online" | "both">("all");
  const [page, setPage] = useState(1);
  const [totalCustomers, setTotalCustomers] = useState(0);
  const [serverPaginated, setServerPaginated] = useState(false);

  // Modals & Drawers
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CustomerDetail | null>(null);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeDrawerTab, setActiveDrawerTab] = useState<DrawerTab>("overview");

  // Edit State
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  // CSV Import State
  const [csvText, setCsvText] = useState("");
  const [loadError, setLoadError] = useState<string | null>(null);

  // Notifications
  function notify(message: string, type: "ok" | "error" = "ok") {
    if (type === "error") globalNotify.error(message);
    else globalNotify.success(message);
  }

  // Load Customers with pagination
  async function loadCustomers(term = query, source = channelFilter, targetPage = page) {
    setLoading(true);
    setLoadError(null);
    try {
      const srcParam = source !== "both" ? source : "all";
      const res = await fetch(
        `/api/v1/customers?q=${encodeURIComponent(term)}&source=${srcParam}&page=${targetPage}&per_page=${PER_PAGE}`,
        {
          credentials: "include",
          headers: { Accept: "application/json" },
        },
      );
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (res.status === 403) {
        const errBody = (await res.json().catch(() => null)) as {
          error?: { message?: string };
          message?: string;
        } | null;
        setLoadError(
          errBody?.error?.message ??
            errBody?.message ??
            "You don't have permission to view customers. Contact your store owner if you need access.",
        );
        return;
      }
      if (res.ok) {
        const body = (await res.json().catch(() => null)) as {
          data?: Customer[] | { customers?: Customer[]; items?: Customer[]; total?: number; meta?: { total?: number; last_page?: number } };
          meta?: { total?: number; current_page?: number; per_page?: number; last_page?: number };
          pagination?: { total?: number; current_page?: number; per_page?: number; last_page?: number };
          total?: number;
        } | null;

        const rawList: Customer[] = Array.isArray(body?.data)
          ? body.data
          : Array.isArray(body?.data?.customers)
            ? body.data.customers
            : Array.isArray(body?.data?.items)
              ? body.data.items
              : [];

        const meta =
          body?.meta ??
          body?.pagination ??
          (!Array.isArray(body?.data) ? body?.data?.meta : undefined) ??
          null;

        const apiTotal =
          typeof meta?.total === "number"
            ? meta.total
            : typeof body?.total === "number"
              ? body.total
              : !Array.isArray(body?.data) && typeof body?.data?.total === "number"
                ? body.data.total
                : null;

        let list = rawList;
        if (source === "both") {
          list = list.filter((c) => (c.channels ?? []).includes("pos") && (c.channels ?? []).includes("online"));
        }

        const isServerPaged = apiTotal !== null && source !== "both";
        setServerPaginated(isServerPaged);
        setCustomers(list);
        setTotalCustomers(isServerPaged ? apiTotal : list.length);
      } else {
        const errBody = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        setLoadError(errBody?.error?.message ?? errBody?.message ?? "Failed to load customers.");
      }
    } catch {
      notify("Failed to load customers.", "error");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    void loadCustomers(query, channelFilter, 1);
  }, [channelFilter]);

  // Check URL action & search query (?q=)
  useEffect(() => {
    const act = searchParams.get("action");
    if (act === "create") setCreateOpen(true);
    if (act === "import") setImportOpen(true);
    const qParam = searchParams.get("q");
    if (qParam && qParam.trim()) {
      setQuery(qParam.trim());
      setPage(1);
      void loadCustomers(qParam.trim(), channelFilter, 1);
    }
  }, [searchParams]);

  // Open Customer Detail (resets tab cleanly whenever switching customers)
  async function openCustomerDetail(
    id: string,
    options?: { tab?: DrawerTab; preserveTab?: boolean },
  ) {
    const isSwitchingCustomer = id !== selectedId;
    setSelectedId(id);

    if (options?.tab) {
      setActiveDrawerTab(options.tab);
    } else if (isSwitchingCustomer || !options?.preserveTab) {
      setActiveDrawerTab("overview");
    }

    if (isSwitchingCustomer) {
      setDetail(null);
      setSales([]);
    }

    setDetailLoading(true);
    try {
      const [detRes, salesRes] = await Promise.all([
        fetch(`/api/v1/customers/${id}`, { credentials: "include", headers: { Accept: "application/json" } }),
        fetch(`/api/v1/customers/${id}/sales`, { credentials: "include", headers: { Accept: "application/json" } }),
      ]);
      if (detRes.ok) {
        const d = (await detRes.json().catch(() => null)) as {
          data?: CustomerDetail;
        } | null;
        if (d?.data) {
          setDetail(d.data);
        }
      }
      if (salesRes.ok) {
        const s = (await salesRes.json().catch(() => null)) as { data?: SaleRow[] } | null;
        setSales(s?.data ?? []);
      }
    } catch {
      notify("Could not load customer profile.", "error");
    } finally {
      setDetailLoading(false);
    }
  }

  // Handle Customer Creation
  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);

    const portalPassword = String(form.get("portal_password") || "").trim();
    if (portalPassword && portalPassword.length < 6) {
      notify("Portal password must be at least 6 characters.", "error");
      return;
    }

    const payload: Record<string, unknown> = {
      name: String(form.get("name") || "").trim(),
      phone: String(form.get("phone") || "").trim(),
      email: String(form.get("email") || "").trim() || null,
      gstin: String(form.get("gstin") || "").trim() || null,
    };
    if (portalPassword) {
      payload.portal_password = portalPassword;
    }

    try {
      const res = await fetch("/api/v1/customers", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(payload),
      });

      const body = (await res.json().catch(() => null)) as {
        data?: { id: string };
        error?: { message: string };
        message?: string;
      } | null;
      if (!res.ok) {
        notify(body?.error?.message ?? body?.message ?? "Error creating customer.", "error");
        return;
      }

      notify("Customer profile created successfully.", "ok");
      setCreateOpen(false);
      await loadCustomers(query, channelFilter, 1);
      if (body?.data?.id) {
        await openCustomerDetail(body.data.id, { tab: "overview" });
      }
    } catch {
      notify("Network error while creating customer.", "error");
    }
  }

  // Handle Customer Edit
  async function handleUpdate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingCustomer) return;
    const form = new FormData(e.currentTarget);

    const portalPassword = String(form.get("portal_password") || "").trim();
    if (portalPassword && portalPassword.length < 6) {
      notify("Portal password must be at least 6 characters.", "error");
      return;
    }

    const payload: Record<string, unknown> = {
      name: String(form.get("name") || "").trim(),
      phone: String(form.get("phone") || "").trim(),
      email: String(form.get("email") || "").trim() || null,
      gstin: String(form.get("gstin") || "").trim() || null,
    };
    if (portalPassword) {
      payload.portal_password = portalPassword;
    }

    try {
      const res = await fetch(`/api/v1/customers/${editingCustomer.id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        notify(data?.error?.message ?? data?.message ?? "Could not update customer details.", "error");
        return;
      }

      notify("Customer updated successfully.", "ok");
      const editedId = editingCustomer.id;
      setEditingCustomer(null);
      await loadCustomers(query, channelFilter, page);
      if (selectedId === editedId) {
        await openCustomerDetail(editedId, { preserveTab: true });
      }
    } catch {
      notify("Network error while updating customer.", "error");
    }
  }

  // Handle Customer Delete
  async function handleDelete(id: string, name: string) {
    const confirmed = await confirmAction({
      title: "Remove customer?",
      message: `Are you sure you want to remove ${name} from your customer database?`,
      confirmLabel: "Remove",
      tone: "danger",
    });
    if (!confirmed) return;

    try {
      const res = await fetch(`/api/v1/customers/${id}`, {
        method: "DELETE",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
      });

      if (res.ok) {
        notify(`Customer ${name} removed.`, "ok");
        if (selectedId === id) setSelectedId(null);
        await loadCustomers(query, channelFilter, page);
      } else {
        const data = (await res.json().catch(() => null)) as { error?: { message?: string }; message?: string } | null;
        notify(data?.error?.message ?? data?.message ?? "Failed to delete customer.", "error");
      }
    } catch {
      notify("Network error deleting customer.", "error");
    }
  }

  // Handle Add Address
  async function handleAddAddress(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!selectedId) return;
    const form = new FormData(e.currentTarget);

    try {
      const res = await fetch(`/api/v1/customers/${selectedId}/addresses`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({
          line1: form.get("line1"),
          city: form.get("city"),
          pincode: form.get("pincode"),
        }),
      });

      if (res.ok) {
        notify("Delivery address added.", "ok");
        e.currentTarget.reset();
        await openCustomerDetail(selectedId, { preserveTab: true });
      } else {
        notify("Failed to save address.", "error");
      }
    } catch {
      notify("Error saving address.", "error");
    }
  }

  // Handle CSV Import
  async function handleImport(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!csvText.trim()) return;

    try {
      const res = await fetch("/api/v1/customers/import", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify({ csv: csvText }),
      });

      const body = (await res.json().catch(() => null)) as {
        data?: { created: number; skipped: number; invalid: number };
        error?: { message: string };
      } | null;

      if (res.ok) {
        notify(
          `Import complete: ${body?.data?.created ?? 0} created, ${body?.data?.skipped ?? 0} already existing, ${body?.data?.invalid ?? 0} invalid.`,
          "ok",
        );
        setCsvText("");
        setImportOpen(false);
        setPage(1);
        await loadCustomers(query, channelFilter, 1);
      } else {
        notify(body?.error?.message ?? "Import failed.", "error");
      }
    } catch {
      notify("Network error during customer import.", "error");
    }
  }

  // Export CSV
  async function handleExport() {
    try {
      const res = await fetch("/api/v1/customers/export", { credentials: "include" });
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `customers-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      notify("Export failed.", "error");
    }
  }

  // Client-side pagination slice fallback if backend returned > PER_PAGE unpaginated
  const displayedCustomers = useMemo(() => {
    if (serverPaginated) return customers;
    const start = (page - 1) * PER_PAGE;
    return customers.slice(start, start + PER_PAGE);
  }, [customers, page, serverPaginated]);

  // Calculated Metrics
  const metrics = useMemo(() => {
    const total = totalCustomers || customers.length;
    const totalLoyalty = customers.reduce((sum, c) => sum + (c.loyalty_points ?? 0), 0);
    const activeRecent = customers.filter((c) => {
      if (!c.last_order_at) return false;
      const diffDays = (Date.now() - new Date(c.last_order_at).getTime()) / (1000 * 3600 * 24);
      return diffDays <= 30;
    }).length;

    return { total, totalLoyalty, activeRecent };
  }, [customers, totalCustomers]);

  const whatsappHref = useMemo(() => {
    if (!detail?.phone_e164) return "";
    const digits = detail.phone_e164.replace(/\D/g, "");
    return `https://wa.me/${digits}`;
  }, [detail]);

  return (
    <div className="space-y-5 pb-16">
      {/* Page Header matching /branches & /staff */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Users size={21} />
          </div>
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight text-ink">Customers</h1>
            <p className="mt-0.5 max-w-2xl text-[13px] text-muted">
              Omnichannel customer profiles connecting in-store POS billing and online storefront shoppers.
            </p>

            {/* Inline Summary Pill Badges */}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[12px] font-medium text-ink shadow-2xs">
                <Users size={12} className="text-muted" />
                {metrics.total} {metrics.total === 1 ? "customer" : "customers"}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[12px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                <Activity size={12} />
                {metrics.activeRecent} active (30d)
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-1 text-[12px] font-medium text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/35 dark:text-purple-300">
                <Star size={12} />
                {metrics.totalLoyalty.toLocaleString()} loyalty pts
              </span>
            </div>
          </div>
        </div>

        {/* Top-Right Action Buttons */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Link
            href="/customers/deletion-requests"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <UserX className="size-3.5 text-muted" />
            Deletion Requests
          </Link>
          <Link
            href="/customer-portal"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-orange-200 bg-orange-50 px-3.5 text-[13px] font-semibold text-orange-700 shadow-2xs transition hover:bg-orange-100 dark:border-orange-900/60 dark:bg-orange-950/30 dark:text-orange-300"
          >
            Customer Portal
            <ExternalLink className="size-3.5" />
          </Link>
          <button
            type="button"
            onClick={handleExport}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
          >
            <Download className="size-3.5 text-muted" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted cursor-pointer"
          >
            <Upload className="size-3.5 text-muted" />
            Import CSV
          </button>
          <button
            type="button"
            onClick={() => setCreateOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
          >
            <Plus className="size-4" />
            Add customer
          </button>
        </div>
      </div>

      {loadError ? (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-[13px] font-medium text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/35 dark:text-rose-200">
          {loadError}
        </div>
      ) : null}

      {/* Unified Customers Card Container */}
      <div className="overflow-hidden rounded-2xl border border-line bg-surface shadow-2xs">
        {/* Search + Segmented Channel Filter Pills */}
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:w-80">
            <Search size={15} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                const next = e.target.value;
                setQuery(next);
                setPage(1);
                void loadCustomers(next, channelFilter, 1);
              }}
              placeholder="Search name, phone, email, or GSTIN..."
              className="h-10 w-full rounded-xl border border-line bg-surface pl-9 pr-3.5 text-[13px] text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-surface-muted/60 p-1">
            {[
              { id: "all" as const, label: "All Customers" },
              { id: "pos" as const, label: "POS Counter" },
              { id: "online" as const, label: "Online Store" },
              { id: "both" as const, label: "Omnichannel" },
            ].map((tab) => {
              const active = channelFilter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setChannelFilter(tab.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition cursor-pointer ${
                    active ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Customers Data Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-muted/40 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-5 py-3">Customer</th>
                <th className="px-4 py-3">Channels</th>
                <th className="px-4 py-3">Orders</th>
                <th className="px-4 py-3">Total Spend</th>
                <th className="px-4 py-3">Loyalty</th>
                <th className="px-5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line text-[13px]">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-5 py-12 text-center text-muted">
                    <RefreshCw className="mx-auto size-5 animate-spin text-muted" />
                    <span className="mt-2 block text-[12.5px]">Loading customer directory...</span>
                  </td>
                </tr>
              ) : displayedCustomers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-14 text-center">
                    <div className="mx-auto flex size-11 items-center justify-center rounded-2xl bg-surface-muted text-muted">
                      <Users className="size-5" />
                    </div>
                    <p className="mt-3 text-[14px] font-semibold text-ink">No customers found</p>
                    <p className="mt-1 text-[12.5px] text-muted">
                      Customers added at the POS register or online checkout appear here.
                    </p>
                    <button
                      type="button"
                      onClick={() => setCreateOpen(true)}
                      className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
                    >
                      <Plus className="size-4" />
                      Add first customer
                    </button>
                  </td>
                </tr>
              ) : (
                displayedCustomers.map((c, idx) => {
                  const hasPos = (c.channels ?? []).includes("pos");
                  const hasOnline = (c.channels ?? []).includes("online");
                  const initials = (c.name || "C").trim().slice(0, 2).toUpperCase();
                  const tooltipPlacement = idx === 0 ? "top-full mt-1.5" : "bottom-full mb-1.5";

                  return (
                    <tr
                      key={c.id}
                      className="transition-colors hover:bg-surface-muted/35"
                    >
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3">
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-[12.5px] font-semibold text-accent-ink shadow-2xs">
                            {initials}
                          </div>
                          <button
                            type="button"
                            onClick={() => void openCustomerDetail(c.id, { tab: "overview" })}
                            className="min-w-0 text-left group cursor-pointer"
                          >
                            <span className="block truncate font-semibold text-[14px] text-ink group-hover:text-accent transition-colors">
                              {c.name}
                            </span>
                            <span className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
                              <span>{c.phone_e164}</span>
                              {c.email ? <span className="truncate">· {c.email}</span> : null}
                            </span>
                          </button>
                        </div>
                      </td>

                      <td className="px-4 py-4">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {hasPos && hasOnline ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-purple-200 bg-purple-50 px-2.5 py-0.5 text-[11.5px] font-medium text-purple-700 dark:border-purple-900/60 dark:bg-purple-950/35 dark:text-purple-300">
                              Omnichannel
                            </span>
                          ) : hasOnline ? (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11.5px] font-medium text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/35 dark:text-emerald-300">
                              <Globe className="size-3" /> Online Store
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-[11.5px] font-medium text-sky-700 dark:border-sky-900/60 dark:bg-sky-950/35 dark:text-sky-300">
                              <ShoppingBag className="size-3" /> POS Counter
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="px-4 py-4 font-semibold text-ink tabular-nums">
                        {c.orders_count ?? 0}
                      </td>

                      <td className="px-4 py-4 font-semibold text-ink tabular-nums">
                        {formatInr(c.total_spend_paise ?? 0)}
                      </td>

                      <td className="px-4 py-4">
                        {(c.loyalty_points ?? 0) > 0 ? (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-line bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-semibold text-accent tabular-nums">
                            <Star className="size-3" />
                            {c.loyalty_points} pts
                          </span>
                        ) : (
                          <span className="text-muted text-[12px] tabular-nums">0 pts</span>
                        )}
                      </td>

                      <td className="px-5 py-4 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          <div className="group relative inline-flex">
                            <button
                              type="button"
                              onClick={() => void openCustomerDetail(c.id, { tab: "overview" })}
                              aria-label={`Inspect ${c.name}`}
                              className="inline-flex size-8 items-center justify-center rounded-lg bg-sky-50 text-sky-600 transition hover:bg-sky-100 hover:text-sky-700 cursor-pointer dark:bg-sky-950/40 dark:text-sky-400 dark:hover:bg-sky-950/70"
                            >
                              <Eye className="size-3.5" />
                            </button>
                            <span
                              role="tooltip"
                              className={`pointer-events-none absolute right-0 ${tooltipPlacement} z-30 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 dark:border dark:border-slate-700 dark:bg-slate-800`}
                            >
                              Inspect Customer
                            </span>
                          </div>

                          <div className="group relative inline-flex">
                            <button
                              type="button"
                              onClick={() => setEditingCustomer(c)}
                              aria-label={`Edit ${c.name}`}
                              className="inline-flex size-8 items-center justify-center rounded-lg bg-accent-soft text-accent transition hover:opacity-85 cursor-pointer"
                            >
                              <Edit2 className="size-3.5" />
                            </button>
                            <span
                              role="tooltip"
                              className={`pointer-events-none absolute right-0 ${tooltipPlacement} z-30 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 dark:border dark:border-slate-700 dark:bg-slate-800`}
                            >
                              Edit Customer
                            </span>
                          </div>

                          <div className="group relative inline-flex">
                            <button
                              type="button"
                              onClick={() => void handleDelete(c.id, c.name)}
                              aria-label={`Delete ${c.name}`}
                              className="inline-flex size-8 items-center justify-center rounded-lg bg-rose-50 text-rose-500 transition hover:bg-rose-100 hover:text-rose-700 cursor-pointer dark:bg-rose-950/40 dark:text-rose-400 dark:hover:bg-rose-950/70"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                            <span
                              role="tooltip"
                              className={`pointer-events-none absolute right-0 ${tooltipPlacement} z-30 whitespace-nowrap rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-md transition-opacity group-hover:opacity-100 dark:border dark:border-slate-700 dark:bg-slate-800`}
                            >
                              Delete Customer
                            </span>
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        {!loading && totalCustomers > 0 ? (
          <div className="px-5 pb-4">
            <PaginationBar
              page={page}
              perPage={PER_PAGE}
              total={totalCustomers}
              onPageChange={(nextPage) => {
                setPage(nextPage);
                if (serverPaginated) {
                  void loadCustomers(query, channelFilter, nextPage);
                }
              }}
            />
          </div>
        ) : null}
      </div>

      {/* Customer Detail Drawer */}
      {selectedId ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-xs">
          <div className="relative flex h-full w-full max-w-xl flex-col border-l border-line bg-surface shadow-2xl overflow-hidden">
            {/* Drawer Top Header */}
            <div className="flex items-center justify-between border-b border-line px-6 py-4">
              <div className="flex items-center gap-3">
                <div className="flex size-10 items-center justify-center rounded-full bg-accent text-[14px] font-semibold text-accent-ink">
                  {detail?.name ? detail.name.charAt(0).toUpperCase() : "C"}
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold text-ink">
                    {detail?.name ?? "Customer Profile"}
                  </h2>
                  <span className="text-[12.5px] text-muted">{detail?.phone_e164}</span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {detail?.phone_e164 ? (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noreferrer"
                    title="Message customer on WhatsApp"
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-[12px] font-medium text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                  >
                    <MessageCircle className="size-3.5" />
                    WhatsApp
                  </a>
                ) : null}
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="inline-flex size-8 items-center justify-center rounded-lg text-muted hover:bg-surface-muted hover:text-ink cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            {/* Drawer Navigation Tabs */}
            <div className="flex items-center gap-1 overflow-x-auto border-b border-line bg-surface-muted/40 px-6 text-[12.5px] font-medium">
              {(
                [
                  ["overview", "Overview"],
                  ["sales", `Invoices (${sales.length})`],
                  ["loyalty", "Loyalty Rewards"],
                  ["addresses", "Addresses"],
                ] as const
              ).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setActiveDrawerTab(tab)}
                  className={`inline-flex shrink-0 items-center gap-1.5 border-b-2 py-3 px-3 transition cursor-pointer ${
                    activeDrawerTab === tab
                      ? "border-accent text-accent font-semibold"
                      : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>

            {/* Drawer Content */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {detailLoading ? (
                <div className="py-20 text-center text-muted">
                  <RefreshCw className="mx-auto size-6 animate-spin" />
                  <span className="mt-2 block text-[12.5px]">Loading customer details...</span>
                </div>
              ) : !detail ? null : (
                <>
                  {/* TAB 1: OVERVIEW */}
                  {activeDrawerTab === "overview" ? (
                    <div className="space-y-5">
                      <div className="grid grid-cols-2 gap-3">
                        <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                          <span className="text-[11.5px] font-medium text-muted">Invoices on File</span>
                          <div className="mt-1 text-[20px] font-semibold text-ink tabular-nums">
                            {sales.length}
                          </div>
                        </div>

                        <div className="rounded-2xl border border-line bg-surface-muted/40 p-4">
                          <span className="text-[11.5px] font-medium text-muted">Available Loyalty Points</span>
                          <div className="mt-1 text-[20px] font-semibold text-accent tabular-nums">
                            {detail.loyalty_points} <span className="text-[12px] font-medium">pts</span>
                          </div>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-line bg-surface p-4 space-y-2.5 text-[13px]">
                        <span className="font-semibold text-muted block uppercase tracking-wider text-[11px]">
                          Identity &amp; Tax Information
                        </span>
                        <div className="flex justify-between border-b border-line py-2">
                          <span className="text-muted">Full Name</span>
                          <span className="font-semibold text-ink">{detail.name}</span>
                        </div>
                        <div className="flex justify-between border-b border-line py-2">
                          <span className="text-muted">Phone Mobile</span>
                          <span className="font-semibold text-ink">{detail.phone_e164}</span>
                        </div>
                        <div className="flex justify-between border-b border-line py-2">
                          <span className="text-muted">Email Address</span>
                          <span className="font-semibold text-ink">{detail.email || "—"}</span>
                        </div>
                        <div className="flex justify-between py-2">
                          <span className="text-muted">GSTIN / Tax ID</span>
                          <span className="font-semibold text-ink">{detail.gstin || "Unregistered Consumer"}</span>
                        </div>
                      </div>
                    </div>
                  ) : null}

                  {/* TAB 2: SALES HISTORY */}
                  {activeDrawerTab === "sales" ? (
                    <div className="space-y-3">
                      <div className="overflow-hidden rounded-2xl border border-line divide-y divide-line text-[13px]">
                        {sales.length === 0 ? (
                          <div className="py-8 text-center text-muted">No invoices on file for this customer.</div>
                        ) : (
                          sales.map((s) => (
                            <div key={s.id} className="p-3.5 flex items-center justify-between gap-3">
                              <div>
                                <span className="font-semibold text-ink block">
                                  {s.number}
                                </span>
                                <span className="text-[11.5px] text-muted">
                                  {s.created_at ? new Date(s.created_at).toLocaleString() : "Counter Sale"}
                                </span>
                              </div>
                              <div className="text-right space-y-1">
                                <span className="font-semibold text-ink block tabular-nums">
                                  {formatInr(s.total_paise)}
                                </span>
                                <StatusBadge status={s.status} />
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  ) : null}

                  {/* TAB 4: LOYALTY POINTS */}
                  {activeDrawerTab === "loyalty" ? (
                    <div className="space-y-4">
                      <div className="rounded-2xl border border-line bg-accent-soft/60 p-4">
                        <span className="text-[12px] font-medium text-accent block">
                          Active Rewards Balance
                        </span>
                        <span className="text-[22px] font-semibold text-ink tabular-nums">
                          {detail.loyalty_points} points
                        </span>
                      </div>

                      <div className="overflow-hidden rounded-2xl border border-line divide-y divide-line text-[13px]">
                        {detail.loyalty.length === 0 ? (
                          <div className="py-8 text-center text-muted">No loyalty point history recorded.</div>
                        ) : (
                          detail.loyalty.map((l) => {
                            const isCredit =
                              l.direction === "earn" ||
                              l.direction === "bonus" ||
                              l.direction === "refund" ||
                              (l.direction === "adjust" && l.points > 0);
                            const label =
                              l.direction === "earn"
                                ? "Order points earned"
                                : l.direction === "bonus"
                                  ? "Bonus points credited"
                                  : l.direction === "redeem"
                                    ? "Redeemed on order"
                                    : l.direction === "refund"
                                      ? "Refunded on cancelled order"
                                      : l.direction === "void"
                                        ? "Reversed on voided sale"
                                        : l.direction === "expire"
                                          ? "Points expired"
                                          : "Manual loyalty adjustment";
                            return (
                              <div key={l.id} className="p-3.5 flex items-center justify-between">
                                <span className="text-muted">{label}</span>
                                <span
                                  className={`font-semibold tabular-nums ${
                                    isCredit ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                                  }`}
                                >
                                  {isCredit ? "+" : "-"}
                                  {Math.abs(l.points)} pts
                                </span>
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : null}

                  {/* TAB 5: ADDRESSES */}
                  {activeDrawerTab === "addresses" ? (
                    <div className="space-y-4">
                      <div className="overflow-hidden rounded-2xl border border-line divide-y divide-line text-[13px]">
                        {detail.addresses.length === 0 ? (
                          <div className="py-8 text-center text-muted">No saved delivery addresses.</div>
                        ) : (
                          detail.addresses.map((a) => (
                            <div key={a.id} className="p-3.5 flex items-start gap-2.5">
                              <MapPin className="size-4 text-muted shrink-0 mt-0.5" />
                              <div>
                                <span className="font-semibold text-ink block">{a.line1}</span>
                                <span className="text-muted text-[12px]">
                                  {[a.city, a.pincode].filter(Boolean).join(" - ")}
                                </span>
                              </div>
                            </div>
                          ))
                        )}
                      </div>

                      {/* Add Address Form */}
                      <form onSubmit={handleAddAddress} className="rounded-2xl border border-line bg-surface-muted/40 p-4 space-y-3">
                        <h4 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                          Add New Delivery Address
                        </h4>
                        <div>
                          <input
                            type="text"
                            name="line1"
                            required
                            placeholder="Street Address / House No."
                            className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            name="city"
                            placeholder="City"
                            className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                          />
                          <input
                            type="text"
                            name="pincode"
                            placeholder="PIN Code"
                            className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                          />
                        </div>
                        <button
                          type="submit"
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[12.5px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
                        >
                          <Plus className="size-3.5" />
                          Save Address
                        </button>
                      </form>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {/* CREATE CUSTOMER MODAL */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Add Customer"
        eyebrow="CUSTOMER DIRECTORY"
        description="Create an omnichannel profile for POS counter billing and online ordering."
        icon={<UserPlus className="size-4" />}
        tone="brand"
        size="md"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label className="block text-[12.5px] font-semibold text-ink mb-1">
              Customer Name *
            </label>
            <input
              type="text"
              name="name"
              required
              placeholder="e.g. Ramesh Kumar"
              className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div>
            <label className="block text-[12.5px] font-semibold text-ink mb-1">
              Mobile Number (10 digits) *
            </label>
            <input
              type="tel"
              name="phone"
              required
              placeholder="e.g. 9876543210"
              className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[12.5px] font-semibold text-ink mb-1">
                Email Address
              </label>
              <input
                type="email"
                name="email"
                placeholder="name@example.com"
                className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>
            <div>
              <label className="block text-[12.5px] font-semibold text-ink mb-1">
                GSTIN (Optional)
              </label>
              <input
                type="text"
                name="gstin"
                placeholder="29ABCDE1234F1Z5"
                className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>
          </div>

          <div>
            <label className="block text-[12.5px] font-semibold text-ink mb-1">
              Portal Password (for Customer Portal Email Login)
            </label>
            <input
              type="password"
              name="portal_password"
              minLength={6}
              autoComplete="new-password"
              placeholder="Optional · min 6 characters"
              className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
            <span className="text-[11.5px] text-muted mt-1 block">
              Allows this customer to sign in at /customer-portal with Email &amp; Password (requires Email above).
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-9 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
            >
              Create Customer
            </button>
          </div>
        </form>
      </Modal>

      {/* EDIT CUSTOMER MODAL */}
      <Modal
        open={Boolean(editingCustomer)}
        onClose={() => setEditingCustomer(null)}
        title="Edit Customer Profile"
        eyebrow="CUSTOMER PROFILE"
        description={editingCustomer ? `Updating contact & portal details for ${editingCustomer.name}.` : undefined}
        icon={<Edit2 className="size-4" />}
        tone="info"
        size="md"
      >
        {editingCustomer ? (
          <form key={editingCustomer.id} onSubmit={handleUpdate} className="space-y-4">
            <div>
              <label className="block text-[12.5px] font-semibold text-ink mb-1">
                Customer Name *
              </label>
              <input
                type="text"
                name="name"
                required
                defaultValue={editingCustomer.name}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>

            <div>
              <label className="block text-[12.5px] font-semibold text-ink mb-1">
                Mobile Number *
              </label>
              <input
                type="tel"
                name="phone"
                required
                defaultValue={editingCustomer.phone_e164}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[12.5px] font-semibold text-ink mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  name="email"
                  defaultValue={editingCustomer.email || ""}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>
              <div>
                <label className="block text-[12.5px] font-semibold text-ink mb-1">
                  GSTIN
                </label>
                <input
                  type="text"
                  name="gstin"
                  defaultValue={editingCustomer.gstin || ""}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>
            </div>

            <div>
              <label className="block text-[12.5px] font-semibold text-ink mb-1">
                Portal Password (for Customer Portal Email Login)
              </label>
              <input
                type="password"
                name="portal_password"
                minLength={6}
                autoComplete="new-password"
                placeholder="Leave blank to keep existing password (min 6 chars)"
                className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
              />
              <span className="text-[11.5px] text-muted mt-1 block">
                Set or reset this customer&apos;s Email &amp; Password login for /customer-portal.
              </span>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-line">
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="h-9 rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        ) : null}
      </Modal>

      {/* IMPORT CUSTOMERS MODAL */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Customers (CSV)"
        eyebrow="BULK IMPORT"
        description="Paste up to 200 customer name and phone pairs to add them in one batch."
        icon={<Upload className="size-4" />}
        tone="brand"
        size="md"
      >
        <form onSubmit={handleImport} className="space-y-4">
          <div className="rounded-xl border border-line bg-surface-muted/40 p-3.5 text-[12.5px] text-muted">
            <span className="font-semibold text-ink block mb-1">Expected CSV columns:</span>
            <code className="text-accent font-mono text-[12px]">name, phone</code>
            <span className="text-muted block mt-1">Example: Ramesh Kumar, 9876543210</span>
          </div>

          <div>
            <label className="block text-[12.5px] font-semibold text-ink mb-1">
              Paste CSV lines (up to 200 customers)
            </label>
            <textarea
              rows={6}
              required
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Ramesh Kumar, 9876543210&#10;Anita Sharma, 9123456780"
              className="w-full rounded-xl border border-line bg-surface p-3.5 font-mono text-[12.5px] text-ink outline-none focus:border-accent focus:ring-2 focus:ring-accent/15"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-line">
            <button
              type="button"
              onClick={() => setImportOpen(false)}
              className="h-9 rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink hover:bg-surface-muted cursor-pointer"
            >
              Close
            </button>
            <button
              type="submit"
              className="h-9 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
            >
              Upload &amp; Import
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function CustomersPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-muted">Loading customers hub...</div>}>
      <CustomersHubContent />
    </Suspense>
  );
}
