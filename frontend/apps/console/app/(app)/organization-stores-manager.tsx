"use client";

import { formatInr } from "@selfx/types";
import { notify } from "@selfx/ui";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  Layers,
  LayoutGrid,
  Lock,
  MapPin,
  Package,
  Plus,
  Receipt,
  Save,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  UserCheck,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

type Placement = {
  venue_area: string;
  block: string;
  floor: string;
  unit_number: string;
  sort_order: number;
};

type AreaDef = {
  id: string;
  name: string;
  type: string;
};

type MemberSummary = {
  id: string;
  name: string;
  slug: string;
  public_slug: string;
  status: string;
  membership_status: "active" | "hidden" | "pending";
  listed: boolean;
  owner_name: string;
  owner_email: string;
  placement: Placement;
  placement_label: string;
  is_placed: boolean;
  group_area: string;
  branches_count: number;
  products_count: number;
  orders_count: number;
};

type MembersResponse = {
  organization: {
    id: string;
    name: string;
    slug: string;
    plan_name: string;
    max_outlets: number;
    active_outlets: number;
  };
  is_impersonating: boolean;
  stats: {
    member_stores: number;
    listed: number;
    hidden: number;
    unplaced: number;
  };
  areas: AreaDef[];
  members: MemberSummary[];
};

type MemberDetailResponse = {
  organization: { id: string; name: string; slug: string };
  is_impersonating: boolean;
  areas: AreaDef[];
  member: MemberSummary & {
    branches: {
      id: string;
      name: string;
      code: string;
      city?: string | null;
      address_line?: string | null;
      is_default: boolean;
    }[];
  };
  governance: {
    allow_all_permissions: boolean;
    allowed_permissions: string[];
    locked_category_ids: string[];
    locked_item_ids: string[];
  };
  permission_catalog: {
    group: string;
    items: { key: string; label: string }[];
  }[];
  catalog: {
    categories: { id: string; name: string; code: string }[];
    items: {
      id: string;
      sku: string;
      name: string;
      category_id: string | null;
      selling_price_paise: number;
      mrp_paise: number;
    }[];
  };
};

async function fetchCsrfToken(): Promise<string> {
  try {
    await fetch("/api/v1/auth/staff/me", { credentials: "include" });
  } catch {}
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase() || "ST";
}

function formatPlacementPreview(p: Placement): string {
  const parts: string[] = [];
  const head = p.block.trim() || p.venue_area.trim();
  if (head) parts.push(head);
  const floor = p.floor.trim();
  if (floor) parts.push(/^\d+$/.test(floor) ? `Floor ${floor}` : floor);
  const unit = p.unit_number.trim();
  if (unit) parts.push(unit);
  return parts.join(" · ") || "Not placed yet";
}

export function OrganizationStoresManager({
  initialView = "branches",
}: {
  initialView?: "branches" | "locations";
}) {
  const [listData, setListData] = useState<MembersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "listed" | "hidden" | "unplaced">("all");
  const [showAreasPanel, setShowAreasPanel] = useState(initialView === "locations");
  const [newAreaName, setNewAreaName] = useState("");
  const [newAreaType, setNewAreaType] = useState("Block");
  const [savingAreas, setSavingAreas] = useState(false);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MemberDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // Manage draft states
  const [draftPlacement, setDraftPlacement] = useState<Placement>({
    venue_area: "",
    block: "",
    floor: "",
    unit_number: "",
    sort_order: 0,
  });
  const [draftStatus, setDraftStatus] = useState<"active" | "hidden" | "pending">("active");
  const [draftListed, setDraftListed] = useState(true);
  const [draftAllowAll, setDraftAllowAll] = useState(true);
  const [draftPerms, setDraftPerms] = useState<string[]>([]);
  const [draftLockedCats, setDraftLockedCats] = useState<string[]>([]);
  const [draftLockedItems, setDraftLockedItems] = useState<string[]>([]);
  const [expandedCatIds, setExpandedCatIds] = useState<Record<string, boolean>>({});
  const [savingManage, setSavingManage] = useState(false);
  const [savingLocks, setSavingLocks] = useState(false);

  // Add Member Store Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [addingStore, setAddingStore] = useState(false);
  const [addForm, setAddForm] = useState({
    business_name: "",
    owner_name: "",
    email: "",
    password: "",
    slug: "",
    venue_area: "",
    block: "",
    floor: "",
    unit_number: "",
  });

  useEffect(() => {
    setShowAreasPanel(initialView === "locations");
  }, [initialView]);

  const showBannerMsg = useCallback((kind: "ok" | "err", text: string) => {
    if (kind === "err") notify.error(text);
    else notify.success(text);
  }, []);

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/organization/members", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: MembersResponse };
        if (body.data) {
          setListData(body.data);
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (memberId: string) => {
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/v1/organization/members/${encodeURIComponent(memberId)}`, {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const body = (await res.json()) as { data?: MemberDetailResponse };
        if (body.data) {
          const d = body.data;
          setDetail(d);
          setDraftPlacement(d.member.placement);
          setDraftStatus(d.member.membership_status);
          setDraftListed(d.member.listed);
          setDraftAllowAll(d.governance.allow_all_permissions);
          setDraftPerms(d.governance.allowed_permissions ?? []);
          setDraftLockedCats(d.governance.locked_category_ids ?? []);
          setDraftLockedItems(d.governance.locked_item_ids ?? []);
        }
      }
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const manage = params.get("manage");
      if (manage) {
        setSelectedId(manage);
        void loadDetail(manage);
      }
    }
  }, [loadList, loadDetail]);

  function openManage(memberId: string) {
    setSelectedId(memberId);
    void loadDetail(memberId);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("manage", memberId);
      window.history.replaceState({}, "", url.toString());
    }
  }

  function closeManage() {
    setSelectedId(null);
    setDetail(null);
    void loadList();
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("manage");
      window.history.replaceState({}, "", url.toString());
    }
  }

  async function handleImpersonateMember(memberId: string) {
    try {
      const token = await fetchCsrfToken();
      const res = await fetch(`/api/v1/organization/members/${encodeURIComponent(memberId)}/impersonate`, {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
      });
      const body = (await res.json().catch(() => ({}))) as {
        data?: { ticket?: string };
        error?: { message?: string };
      };
      if (!res.ok || !body.data?.ticket) {
        showBannerMsg(
          "err",
          body.error?.message || "Leave the current impersonation session before opening another store.",
        );
        return;
      }
      window.location.href = `/impersonate?ticket=${encodeURIComponent(body.data.ticket)}`;
    } catch {
      showBannerMsg("err", "Unable to open store admin right now.");
    }
  }

  async function handleSaveAreas(nextAreas: AreaDef[]) {
    setSavingAreas(true);
    try {
      const token = await fetchCsrfToken();
      const res = await fetch("/api/v1/organization/areas", {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({ areas: nextAreas }),
      });
      if (res.ok) {
        showBannerMsg("ok", "Organization directory areas saved.");
        await loadList();
      } else {
        showBannerMsg("err", "Could not save organization areas.");
      }
    } finally {
      setSavingAreas(false);
    }
  }

  async function handleCreateMember(e: FormEvent) {
    e.preventDefault();
    setAddingStore(true);
    try {
      const token = await fetchCsrfToken();
      const res = await fetch("/api/v1/organization/members", {
        method: "POST",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify(addForm),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      if (!res.ok) {
        showBannerMsg("err", body.error?.message || "Could not create member store.");
        return;
      }
      setAddModalOpen(false);
      setAddForm({
        business_name: "",
        owner_name: "",
        email: "",
        password: "",
        slug: "",
        venue_area: "",
        block: "",
        floor: "",
        unit_number: "",
      });
      showBannerMsg("ok", "Member store created and linked to organization.");
      await loadList();
    } finally {
      setAddingStore(false);
    }
  }

  async function handleSaveManage(overrideListed?: boolean) {
    if (!selectedId) return;
    setSavingManage(true);
    try {
      const token = await fetchCsrfToken();
      const nextListed = overrideListed ?? draftListed;
      const res = await fetch(`/api/v1/organization/members/${encodeURIComponent(selectedId)}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": token,
        },
        body: JSON.stringify({
          venue_area: draftPlacement.venue_area || null,
          block: draftPlacement.block || null,
          floor: draftPlacement.floor || null,
          unit_number: draftPlacement.unit_number || null,
          sort_order: Number(draftPlacement.sort_order) || 0,
          listed: nextListed,
          membership_status: draftStatus,
          allow_all_permissions: draftAllowAll,
          allowed_permissions: draftPerms,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { data?: MemberDetailResponse };
      if (res.ok && body.data) {
        setDetail(body.data);
        setDraftListed(body.data.member.listed);
        showBannerMsg("ok", "Store governance and directory placement saved.");
      } else {
        showBannerMsg("err", "Failed to save store changes.");
      }
    } finally {
      setSavingManage(false);
    }
  }

  async function handleSavePriceLocks() {
    if (!selectedId) return;
    setSavingLocks(true);
    try {
      const token = await fetchCsrfToken();
      const res = await fetch(
        `/api/v1/organization/members/${encodeURIComponent(selectedId)}/price-locks`,
        {
          method: "PUT",
          credentials: "include",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            "X-XSRF-TOKEN": token,
          },
          body: JSON.stringify({
            locked_category_ids: draftLockedCats,
            locked_item_ids: draftLockedItems,
          }),
        },
      );
      if (res.ok) {
        showBannerMsg("ok", "Selling price locks updated for this store.");
      } else {
        showBannerMsg("err", "Could not update price locks.");
      }
    } finally {
      setSavingLocks(false);
    }
  }

  const filteredMembers = useMemo(() => {
    const members = listData?.members ?? [];
    const q = search.trim().toLowerCase();
    return members.filter((m) => {
      if (statusFilter === "listed" && !m.listed) return false;
      if (statusFilter === "hidden" && m.listed) return false;
      if (statusFilter === "unplaced" && m.is_placed) return false;
      if (!q) return true;
      return (
        m.name.toLowerCase().includes(q) ||
        m.owner_name.toLowerCase().includes(q) ||
        m.owner_email.toLowerCase().includes(q) ||
        m.slug.toLowerCase().includes(q) ||
        m.placement_label.toLowerCase().includes(q)
      );
    });
  }, [listData, search, statusFilter]);

  const groupedMembers = useMemo(() => {
    const map = new Map<string, MemberSummary[]>();
    for (const m of filteredMembers) {
      const key = m.group_area || "Unplaced";
      const arr = map.get(key) ?? [];
      arr.push(m);
      map.set(key, arr);
    }
    return Array.from(map.entries());
  }, [filteredMembers]);

  // =========================================================================
  // MANAGE STORE DETAIL VIEW (Image 3)
  // =========================================================================
  if (selectedId) {
    if (detailLoading || !detail) {
      return (
        <div className="space-y-5 pb-10 animate-pulse">
          <div className="h-8 w-40 rounded-xl bg-surface border border-line" />
          <div className="h-32 rounded-2xl bg-surface border border-line" />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8 h-80 rounded-2xl bg-surface border border-line" />
            <div className="lg:col-span-4 h-80 rounded-2xl bg-surface border border-line" />
          </div>
        </div>
      );
    }

    const m = detail.member;
    const storefrontHref = `/store/${encodeURIComponent(m.public_slug || m.slug)}`;
    const directoryHref = `/org/${encodeURIComponent(detail.organization.slug)}`;

    return (
      <div className="space-y-5 pb-12">
        {/* Back breadcrumb */}
        <button
          type="button"
          onClick={closeManage}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-ink cursor-pointer"
        >
          <ArrowLeft size={14} />
          <span>Back to all stores</span>
        </button>

        {/* Top Hero Store Card */}
        <section className="rounded-2xl border border-line bg-gradient-to-r from-surface via-surface to-sky-50/60 p-5 sm:p-6 shadow-2xs dark:to-sky-950/20">
          <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-lg font-semibold text-white shadow-xs">
                {getInitials(m.name)}
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl font-semibold tracking-tight text-ink">{m.name}</h1>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 capitalize dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                    {draftStatus}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold border ${
                      draftListed
                        ? "border-emerald-200 bg-emerald-50/70 text-emerald-700 dark:border-emerald-800/50 dark:bg-emerald-950/30 dark:text-emerald-300"
                        : "border-line bg-bg text-muted"
                    }`}
                  >
                    {draftListed ? "Listed in directory" : "Hidden from directory"}
                  </span>
                </div>
                <p className="text-[13px] text-muted">
                  Manage this store&apos;s placement, directory listing, permissions, and price locks.
                </p>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-muted">
                  <span className="inline-flex items-center gap-1">
                    <MapPin size={12} />
                    {formatPlacementPreview(draftPlacement)}
                  </span>
                  <span>
                    {m.owner_name} · {m.owner_email}
                  </span>
                  <span className="font-mono">/store/{m.public_slug}</span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <a
                href={storefrontHref}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-bg shadow-2xs"
              >
                <ExternalLink size={14} className="text-muted" />
                <span>Open storefront</span>
              </a>
              <button
                type="button"
                onClick={() => void handleImpersonateMember(m.id)}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-amber-300/90 bg-amber-50/70 px-3.5 text-[13px] font-semibold text-amber-900 hover:bg-amber-100/80 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                <UserCheck size={14} />
                <span>Open store admin</span>
              </button>
            </div>
          </div>
        </section>

        {/* Quick Pills & Notice */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 font-medium text-ink">
            <MapPin size={12} className="text-muted" />
            {m.branches_count} locations
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-3 py-1 font-medium text-violet-700 dark:border-violet-800 dark:bg-violet-950/40 dark:text-violet-300">
            <Package size={12} />
            {m.products_count} products
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-3 py-1 font-medium text-amber-800 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            <Receipt size={12} />
            {m.orders_count} orders
          </span>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-2.5 text-xs text-sky-900 dark:border-sky-800/50 dark:bg-sky-950/30 dark:text-sky-200">
          <Info size={14} className="shrink-0 text-sky-600 dark:text-sky-400" />
          <span>Sign in as the store owner with full access to products, orders, and settings.</span>
        </div>

        {/* 3 KPI Tiles */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="grid size-10 place-items-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/40 dark:text-violet-300">
              <Store size={18} />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Locations</p>
              <p className="num text-xl font-semibold text-ink">{m.branches_count}</p>
            </div>
          </div>
          <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="grid size-10 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Package size={18} />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Products</p>
              <p className="num text-xl font-semibold text-ink">{m.products_count}</p>
            </div>
          </div>
          <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
            <div className="grid size-10 place-items-center rounded-xl bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-300">
              <Receipt size={18} />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Orders</p>
              <p className="num text-xl font-semibold text-ink">{m.orders_count}</p>
            </div>
          </div>
        </div>

        {/* Main 2-Column Content */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 items-start">
          {/* Left Column (8 cols) */}
          <div className="space-y-5 lg:col-span-8">
            {/* 1. Directory Placement Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
              <div className="flex items-start gap-3 border-b border-line pb-4">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink">
                  <MapPin size={16} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-ink">Directory placement</h2>
                  <p className="text-xs text-muted mt-0.5">
                    Choose an area from your locations list, add a unit/stall label, and set sort order for your directory.
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-muted mb-1.5">
                  Organization area
                </label>
                <select
                  value={draftPlacement.venue_area}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDraftPlacement((p) => ({
                      ...p,
                      venue_area: val,
                      block: val || p.block,
                    }));
                  }}
                  className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                >
                  <option value="">No saved area — use manual labels below</option>
                  {(detail.areas ?? []).map((a) => (
                    <option key={a.id} value={a.name}>
                      {a.name} ({a.type})
                    </option>
                  ))}
                </select>
              </div>

              <div className="rounded-xl border border-line bg-bg/70 px-4 py-3">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">
                  <MapPin size={11} />
                  Customers will see
                </span>
                <p className="mt-1 text-sm font-semibold text-ink">
                  {formatPlacementPreview(draftPlacement)}
                </p>
              </div>

              <div className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-ink mb-1.5">Block / Area</label>
                    <input
                      type="text"
                      value={draftPlacement.block}
                      onChange={(e) => setDraftPlacement((p) => ({ ...p, block: e.target.value }))}
                      placeholder="e.g. Block A"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink mb-1.5">Floor</label>
                    <input
                      type="text"
                      value={draftPlacement.floor}
                      onChange={(e) => setDraftPlacement((p) => ({ ...p, floor: e.target.value }))}
                      placeholder="e.g. 1"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-semibold text-ink mb-1.5">Unit / Stall number</label>
                    <input
                      type="text"
                      value={draftPlacement.unit_number}
                      onChange={(e) => setDraftPlacement((p) => ({ ...p, unit_number: e.target.value }))}
                      placeholder="e.g. FC-01"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink mb-1.5">Sort order</label>
                    <input
                      type="number"
                      min={0}
                      value={draftPlacement.sort_order}
                      onChange={(e) =>
                        setDraftPlacement((p) => ({ ...p, sort_order: Number(e.target.value) || 0 }))
                      }
                      className="num h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Directory Visibility Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink">
                  <ShieldCheck size={16} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-ink">Directory visibility</h2>
                  <p className="text-xs text-muted mt-0.5">
                    Set membership status of this store within your organization.
                  </p>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                {[
                  {
                    id: "active" as const,
                    label: "Active",
                    desc: "Store can operate under this organization.",
                  },
                  {
                    id: "hidden" as const,
                    label: "Hidden",
                    desc: "Kept on the roster but treated as inactive or paused.",
                  },
                  {
                    id: "pending" as const,
                    label: "Pending",
                    desc: "Waiting for setup or approval before going live.",
                  },
                ].map((opt) => {
                  const selected = draftStatus === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setDraftStatus(opt.id);
                        if (opt.id === "hidden" || opt.id === "pending") setDraftListed(false);
                        if (opt.id === "active") setDraftListed(true);
                      }}
                      className={`rounded-2xl border p-4 text-left transition cursor-pointer ${
                        selected
                          ? "border-accent bg-accent-soft/40 ring-1 ring-accent/30"
                          : "border-line bg-surface hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                        <span
                          className={`size-2 rounded-full ${
                            selected ? "bg-accent" : "bg-slate-300"
                          }`}
                        />
                        <span>{opt.label}</span>
                      </div>
                      <p className="mt-1.5 text-xs text-muted leading-relaxed">{opt.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 3. Allowed Permissions Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink">
                  <ShieldCheck size={16} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-ink">Allowed permissions</h2>
                  <p className="text-xs text-muted mt-0.5">
                    Set a hard ceiling for this store. Even the store owner cannot access, view, or grant any permission omitted here.
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-4 rounded-2xl border border-line bg-bg/60 p-4">
                <div>
                  <p className="text-[13.5px] font-semibold text-ink">Allow all permissions</p>
                  <p className="text-xs text-muted mt-0.5">
                    When on, the store can use the full catalog and assign anything to its owner. Turn off to restrict.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={draftAllowAll}
                  onClick={() => {
                    const next = !draftAllowAll;
                    setDraftAllowAll(next);
                    if (!next && draftPerms.length === 0) {
                      setDraftPerms(
                        detail.permission_catalog.flatMap((g) => g.items.map((it) => it.key)),
                      );
                    }
                  }}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                    draftAllowAll ? "bg-emerald-500" : "bg-slate-300 dark:bg-slate-700"
                  }`}
                >
                  <span
                    className={`inline-block size-4 transform rounded-full bg-white shadow-xs transition ${
                      draftAllowAll ? "translate-x-6" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>

              {draftAllowAll ? (
                <div className="flex items-center gap-2 rounded-xl border border-sky-200/80 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-900 dark:border-sky-800/50 dark:bg-sky-950/30 dark:text-sky-200">
                  <Info size={14} className="shrink-0 text-sky-600" />
                  <span>This store can use the full permission catalog. Turn off &ldquo;Allow all&rdquo; to set a hard ceiling.</span>
                </div>
              ) : (
                <div className="space-y-4 pt-1">
                  {detail.permission_catalog.map((group) => (
                    <div key={group.group} className="rounded-xl border border-line p-4 space-y-2.5">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                        {group.group}
                      </p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        {group.items.map((perm) => {
                          const checked = draftPerms.includes(perm.key);
                          return (
                            <label
                              key={perm.key}
                              className="flex items-center gap-2.5 rounded-lg border border-line/80 bg-surface px-3 py-2 text-xs font-medium text-ink cursor-pointer hover:bg-bg"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) => {
                                  if (e.target.checked) {
                                    setDraftPerms((p) => Array.from(new Set([...p, perm.key])));
                                  } else {
                                    setDraftPerms((p) => p.filter((k) => k !== perm.key));
                                  }
                                }}
                                className="h-4 w-4 rounded accent-[var(--accent)]"
                              />
                              <span>{perm.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Inline Save Changes Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-3.5 shadow-2xs">
              <div className="flex items-center gap-3">
                <div className="grid size-9 place-items-center rounded-xl bg-indigo-600 text-xs font-semibold text-white">
                  {getInitials(m.name)}
                </div>
                <div>
                  <p className="text-[13px] font-semibold text-ink">{m.name}</p>
                  <p className="text-xs text-emerald-600 font-medium">
                    Placement, visibility &amp; permission ceiling
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={savingManage}
                onClick={() => void handleSaveManage()}
                className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-60"
              >
                <Save size={14} />
                <span>{savingManage ? "Saving..." : "Save changes"}</span>
              </button>
            </div>

            {/* 4. Lock Selling Prices Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-4">
              <div className="flex items-start gap-3">
                <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink">
                  <Lock size={16} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-ink">Lock selling prices</h2>
                  <p className="text-xs text-muted mt-0.5">
                    Prevent store staff from changing the selling price of approved categories or items. Availability, names, and photos can still be edited.
                  </p>
                </div>
              </div>

              {detail.catalog.categories.length === 0 && detail.catalog.items.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line bg-bg/50 px-4 py-6 text-center text-xs text-muted">
                  This store has no catalog items yet.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {detail.catalog.categories.map((cat) => {
                    const catItems = detail.catalog.items.filter((i) => i.category_id === cat.id);
                    const catLocked = draftLockedCats.includes(cat.id);
                    const expanded = Boolean(expandedCatIds[cat.id]);
                    return (
                      <div key={cat.id} className="rounded-xl border border-line bg-surface overflow-hidden">
                        <div className="flex items-center justify-between px-4 py-3">
                          <label className="flex items-center gap-3 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={catLocked}
                              onChange={(e) => {
                                if (e.target.checked) {
                                  setDraftLockedCats((p) => Array.from(new Set([...p, cat.id])));
                                } else {
                                  setDraftLockedCats((p) => p.filter((c) => c !== cat.id));
                                }
                              }}
                              className="h-4 w-4 rounded accent-[var(--accent)]"
                            />
                            <div>
                              <p className="text-[13px] font-semibold text-ink">{cat.name}</p>
                              <p className="text-xs text-muted">
                                Lock all items in this category ({catItems.length})
                              </p>
                            </div>
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCatIds((p) => ({ ...p, [cat.id]: !p[cat.id] }))
                            }
                            className="rounded-lg p-1 text-muted hover:bg-bg cursor-pointer"
                          >
                            <ChevronDown
                              size={16}
                              className={`transition-transform ${expanded ? "rotate-180" : ""}`}
                            />
                          </button>
                        </div>

                        {expanded && catItems.length > 0 ? (
                          <div className="border-t border-line bg-bg/40 divide-y divide-line">
                            {catItems.map((it) => {
                              const itemLocked = catLocked || draftLockedItems.includes(it.id);
                              return (
                                <label
                                  key={it.id}
                                  className="flex items-center justify-between px-5 py-2.5 text-xs cursor-pointer hover:bg-bg/70"
                                >
                                  <div className="flex items-center gap-2.5">
                                    <input
                                      type="checkbox"
                                      disabled={catLocked}
                                      checked={itemLocked}
                                      onChange={(e) => {
                                        if (e.target.checked) {
                                          setDraftLockedItems((p) =>
                                            Array.from(new Set([...p, it.id])),
                                          );
                                        } else {
                                          setDraftLockedItems((p) =>
                                            p.filter((id) => id !== it.id),
                                          );
                                        }
                                      }}
                                      className="h-4 w-4 rounded accent-[var(--accent)]"
                                    />
                                    <span className="font-medium text-ink">{it.name}</span>
                                    <span className="font-mono text-[11px] text-muted">{it.sku}</span>
                                  </div>
                                  <span className="num font-semibold text-ink">
                                    {formatInr(it.selling_price_paise)}
                                  </span>
                                </label>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}

                  {/* Uncategorized items */}
                  {(() => {
                    const uncatItems = detail.catalog.items.filter(
                      (i) =>
                        !i.category_id ||
                        !detail.catalog.categories.some((c) => c.id === i.category_id),
                    );
                    if (uncatItems.length === 0) return null;
                    return (
                      <div className="rounded-xl border border-line bg-surface overflow-hidden">
                        <div className="px-4 py-2.5 border-b border-line bg-bg/50 text-xs font-semibold text-muted">
                          Other catalog items ({uncatItems.length})
                        </div>
                        <div className="divide-y divide-line max-h-60 overflow-y-auto">
                          {uncatItems.map((it) => {
                            const locked = draftLockedItems.includes(it.id);
                            return (
                              <label
                                key={it.id}
                                className="flex items-center justify-between px-4 py-2.5 text-xs cursor-pointer hover:bg-bg/50"
                              >
                                <div className="flex items-center gap-2.5">
                                  <input
                                    type="checkbox"
                                    checked={locked}
                                    onChange={(e) => {
                                      if (e.target.checked) {
                                        setDraftLockedItems((p) => Array.from(new Set([...p, it.id])));
                                      } else {
                                        setDraftLockedItems((p) => p.filter((id) => id !== it.id));
                                      }
                                    }}
                                    className="h-4 w-4 rounded accent-[var(--accent)]"
                                  />
                                  <span className="font-medium text-ink">{it.name}</span>
                                </div>
                                <span className="num font-semibold text-ink">
                                  {formatInr(it.selling_price_paise)}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <span className="text-xs text-muted">
                  Locks match what store staff see right now. ({draftLockedCats.length} categories, {draftLockedItems.length} individual items)
                </span>
                <button
                  type="button"
                  disabled={savingLocks}
                  onClick={() => void handleSavePriceLocks()}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-60"
                >
                  <Lock size={13} />
                  <span>{savingLocks ? "Saving..." : "Save price locks"}</span>
                </button>
              </div>
            </div>
          </div>

          {/* Right Sidebar (4 cols) */}
          <div className="space-y-5 lg:col-span-4">
            {/* Directory Listing Quick Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-start gap-2.5">
                <div className="grid size-8 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink">
                  <Eye size={15} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-ink">Directory listing</h2>
                  <p className="text-xs text-muted mt-0.5">
                    Control whether customers can find this store on your public directory.
                  </p>
                </div>
              </div>

              <div
                className={`rounded-xl border p-3.5 text-xs ${
                  draftListed
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/50 dark:bg-emerald-950/30 dark:text-emerald-200"
                    : "border-line bg-bg text-ink"
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  <span
                    className={`size-2 rounded-full ${
                      draftListed ? "bg-emerald-500" : "bg-slate-400"
                    }`}
                  />
                  <span>{draftListed ? "Listed in directory" : "Hidden from directory"}</span>
                </div>
                <p className="mt-1 text-muted">
                  {draftListed
                    ? "Customers can discover this store on your organization directory."
                    : "This store is excluded from public organization directory listings."}
                </p>
              </div>

              <button
                type="button"
                disabled={savingManage}
                onClick={() => {
                  const nextListed = !draftListed;
                  setDraftListed(nextListed);
                  void handleSaveManage(nextListed);
                }}
                className="inline-flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-amber-300/90 bg-amber-50/70 px-3 text-xs font-semibold text-amber-900 hover:bg-amber-100/80 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
              >
                {draftListed ? <EyeOff size={14} /> : <Eye size={14} />}
                <span>{draftListed ? "Hide from directory" : "List in directory"}</span>
              </button>
            </div>

            {/* Guest & Admin Links Card */}
            <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3">
              <div className="flex items-start gap-2.5">
                <div className="grid size-8 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink">
                  <ExternalLink size={15} />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-ink">Storefront &amp; quick links</h2>
                  <p className="text-xs text-muted mt-0.5">
                    Preview customer pages or jump into administrative tools.
                  </p>
                </div>
              </div>

              <div className="space-y-2 pt-1">
                <a
                  href={storefrontHref}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-xl border border-line bg-bg/50 px-3.5 py-2.5 text-xs hover:bg-bg transition"
                >
                  <div>
                    <p className="font-semibold text-ink">Open order page</p>
                    <p className="text-[11px] text-muted">Customer ordering storefront</p>
                  </div>
                  <ChevronRight size={14} className="text-muted" />
                </a>

                <a
                  href={directoryHref}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center justify-between rounded-xl border border-line bg-bg/50 px-3.5 py-2.5 text-xs hover:bg-bg transition"
                >
                  <div>
                    <p className="font-semibold text-ink">Open directory</p>
                    <p className="text-[11px] text-muted">Your public organization directory</p>
                  </div>
                  <ChevronRight size={14} className="text-muted" />
                </a>

                <button
                  type="button"
                  onClick={() => void handleImpersonateMember(m.id)}
                  className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-line bg-bg/50 px-3.5 py-2.5 text-left text-xs hover:bg-bg transition"
                >
                  <div>
                    <p className="font-semibold text-ink">Open store admin</p>
                    <p className="text-[11px] text-muted">Manage products, staff, roles &amp; POS</p>
                  </div>
                  <ChevronRight size={14} className="text-muted" />
                </button>

                <Link
                  href="/settings"
                  className="flex items-center justify-between rounded-xl border border-line bg-bg/50 px-3.5 py-2.5 text-xs hover:bg-bg transition"
                >
                  <div>
                    <p className="font-semibold text-ink">Organization settings</p>
                    <p className="text-[11px] text-muted">Branding &amp; billing inheritance rules</p>
                  </div>
                  <ChevronRight size={14} className="text-muted" />
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // MEMBER STORES LIST VIEW (Image 2)
  // =========================================================================
  const org = listData?.organization;
  const stats = listData?.stats ?? { member_stores: 0, listed: 0, hidden: 0, unplaced: 0 };
  const areas = listData?.areas ?? [];

  return (
    <div className="space-y-5 pb-12">
      {/* Page Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-indigo-600 text-white shadow-xs">
            <Store size={20} />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-ink">
              {showAreasPanel ? "Locations & Member stores" : "Member stores"}
            </h1>
            <p className="mt-0.5 text-[13px] text-muted">
              Stores operating under this organization.
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 font-medium text-ink">
                <Store size={11} className="text-muted" />
                {stats.member_stores} stores
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300">
                <Eye size={11} />
                {stats.listed} listed
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 font-medium text-muted">
                <EyeOff size={11} />
                {stats.hidden} hidden
              </span>
              {stats.unplaced > 0 ? (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300">
                  <MapPin size={11} />
                  {stats.unplaced} unplaced
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowAreasPanel((v) => !v)}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-semibold text-ink hover:bg-bg shadow-2xs"
          >
            <Layers size={14} className="text-muted" />
            <span>{showAreasPanel ? "Hide areas" : "Manage areas"}</span>
          </button>
          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95"
          >
            <Plus size={15} />
            <span>Add store</span>
          </button>
        </div>
      </div>

      {/* Impersonation safeguard banner */}
      {listData?.is_impersonating ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-rose-200 bg-rose-50/80 px-4 py-3 text-[13px] text-rose-800 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-200">
          <AlertCircle size={15} className="shrink-0 text-rose-600" />
          <span>Leave the current impersonation session before opening another store.</span>
        </div>
      ) : null}

      {/* Unplaced warning banner */}
      {stats.unplaced > 0 ? (
        <div className="flex items-center gap-2.5 rounded-2xl border border-amber-200/90 bg-amber-50/80 px-4 py-3 text-[13px] text-amber-900 dark:border-amber-800/50 dark:bg-amber-950/30 dark:text-amber-200">
          <MapPin size={15} className="shrink-0 text-amber-600" />
          <span>{stats.unplaced} store(s) still need a directory location. Open Manage to place them.</span>
        </div>
      ) : null}

      {/* Areas & Buildings Manager (shown when Locations nav clicked or toggled) */}
      {showAreasPanel ? (
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
            <div>
              <h2 className="text-sm font-semibold text-ink">Directory areas &amp; buildings</h2>
              <p className="text-xs text-muted">
                Define blocks, wings, or buildings so member stores can be grouped in your directory.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={newAreaName}
              onChange={(e) => setNewAreaName(e.target.value)}
              placeholder="e.g. Block A, North Wing"
              className="h-10 min-w-[200px] flex-1 rounded-xl border border-line bg-surface px-3.5 text-[13px] text-ink outline-none focus:border-accent"
            />
            <select
              value={newAreaType}
              onChange={(e) => setNewAreaType(e.target.value)}
              className="h-10 rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
            >
              <option value="Block">Block</option>
              <option value="Building">Building</option>
              <option value="Floor">Floor</option>
              <option value="Zone">Zone</option>
            </select>
            <button
              type="button"
              disabled={savingAreas || !newAreaName.trim()}
              onClick={() => {
                const next = [
                  ...areas,
                  {
                    id: `area-${Date.now()}`,
                    name: newAreaName.trim(),
                    type: newAreaType,
                  },
                ];
                setNewAreaName("");
                void handleSaveAreas(next);
              }}
              className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink hover:opacity-95 disabled:opacity-50"
            >
              <Plus size={14} />
              <span>Add area</span>
            </button>
          </div>

          {areas.length === 0 ? (
            <p className="text-xs text-muted">No saved areas yet. Add one above to reuse across stores.</p>
          ) : (
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {areas.map((a) => (
                <div
                  key={a.id}
                  className="flex items-center justify-between rounded-xl border border-line bg-bg/50 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <p className="font-semibold text-ink">{a.name}</p>
                    <p className="text-[11px] text-muted">{a.type}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleSaveAreas(areas.filter((x) => x.id !== a.id))}
                    className="rounded-lg p-1.5 text-muted hover:bg-rose-50 hover:text-rose-600 cursor-pointer"
                    title="Remove area"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      ) : null}

      {/* 4 Horizontal KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-600 dark:bg-violet-950/40 dark:text-violet-300">
            <Store size={18} />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Member stores
            </p>
            <p className="num text-xl font-semibold text-ink">{stats.member_stores}</p>
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Eye size={18} />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Listed</p>
            <p className="num text-xl font-semibold text-ink">{stats.listed}</p>
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            <EyeOff size={18} />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">Hidden</p>
            <p className="num text-xl font-semibold text-ink">{stats.hidden}</p>
          </div>
        </div>

        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-300">
            <CreditCard size={18} />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
              Plan capacity
            </p>
            <p className="num text-xl font-semibold text-ink">
              {org ? `${org.active_outlets} of ${org.max_outlets < 0 ? "∞" : org.max_outlets} stores` : "—"}
            </p>
          </div>
        </div>
      </div>

      {/* Stores by Area Filter Bar */}
      <div className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-2xs md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-sm font-semibold text-ink">Stores by area</h2>
          <p className="text-xs text-muted">Each section lists the member stores placed in that area.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search size={14} className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, owner, email..."
              className="h-9.5 w-full rounded-xl border border-line bg-bg/60 pr-3 pl-9 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
            />
          </div>

          <div className="inline-flex rounded-xl border border-line bg-bg p-1">
            {[
              { id: "all" as const, label: "All" },
              { id: "listed" as const, label: "Listed" },
              { id: "hidden" as const, label: "Hidden" },
              { id: "unplaced" as const, label: "Unplaced" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold transition cursor-pointer ${
                  statusFilter === tab.id
                    ? "bg-surface text-ink shadow-2xs"
                    : "text-muted hover:text-ink"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Grouped Area Containers with 2-Column Member Store Cards */}
      {loading ? (
        <div className="h-64 rounded-2xl border border-line bg-surface animate-pulse" />
      ) : groupedMembers.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-10 text-center text-sm text-muted">
          No member stores match your filter.
        </div>
      ) : (
        <div className="space-y-5">
          {groupedMembers.map(([areaName, members]) => (
            <section key={areaName} className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="grid size-8 place-items-center rounded-xl border border-line bg-bg text-ink">
                    <LayoutGrid size={15} />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-ink">{areaName}</h3>
                    <p className="text-xs text-muted">
                      {areaName === "Unplaced" ? "Not assigned to an area" : "Directory area"}
                    </p>
                  </div>
                </div>
                <span className="num rounded-full border border-line bg-bg px-2.5 py-0.5 text-xs font-medium text-ink">
                  {members.length} {members.length === 1 ? "store" : "stores"}
                </span>
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                {members.map((m) => {
                  const storefrontHref = `/store/${encodeURIComponent(m.public_slug || m.slug)}`;
                  return (
                    <div
                      key={m.id}
                      className={`rounded-2xl border p-4 sm:p-5 space-y-4 transition ${
                        m.listed
                          ? "border-emerald-200/80 bg-surface dark:border-emerald-800/50"
                          : "border-line bg-surface"
                      }`}
                    >
                      <div className="flex items-start gap-3">
                        <div className="grid size-11 shrink-0 place-items-center rounded-xl border border-line bg-bg text-xs font-semibold text-ink">
                          {getInitials(m.name)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-sm font-semibold text-ink truncate">{m.name}</h4>
                            <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold uppercase text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                              {m.membership_status}
                            </span>
                          </div>
                          <p className="text-xs font-mono text-muted truncate">/{m.public_slug}</p>
                          <p className="mt-0.5 text-xs text-muted truncate">
                            {m.owner_name} · {m.owner_email}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium ${
                            m.listed
                              ? "border border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                              : "border border-line bg-bg text-muted"
                          }`}
                        >
                          <span
                            className={`size-1.5 rounded-full ${
                              m.listed ? "bg-emerald-500" : "bg-slate-400"
                            }`}
                          />
                          {m.listed ? "Listed in directory" : "Hidden"}
                        </span>
                        <span className="inline-flex items-center gap-1 text-muted">
                          <MapPin size={12} />
                          {m.placement_label}
                        </span>
                      </div>

                      {/* 3-Column Metrics */}
                      <div className="grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-bg/50 py-2.5 text-center">
                        <div>
                          <p className="num text-base font-semibold text-ink">{m.branches_count}</p>
                          <p className="text-[11px] text-muted">Branches</p>
                        </div>
                        <div>
                          <p className="num text-base font-semibold text-ink">{m.products_count}</p>
                          <p className="text-[11px] text-muted">Products</p>
                        </div>
                        <div>
                          <p className="num text-base font-semibold text-ink">{m.orders_count}</p>
                          <p className="text-[11px] text-muted">Orders</p>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <button
                          type="button"
                          onClick={() => void handleImpersonateMember(m.id)}
                          className="flex h-10 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-amber-300/90 bg-amber-50/60 px-3 text-[13px] font-semibold text-amber-900 hover:bg-amber-100/70 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 transition"
                        >
                          <UserCheck size={14} />
                          <span>Open store admin</span>
                        </button>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => openManage(m.id)}
                            className="inline-flex h-10 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95 transition"
                          >
                            <span>Manage</span>
                            <ArrowRight size={14} />
                          </button>
                          <a
                            href={storefrontHref}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-semibold text-ink hover:bg-bg transition"
                          >
                            <ExternalLink size={13} className="text-muted" />
                            <span>Open storefront</span>
                          </a>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Add Store Modal */}
      {addModalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-line bg-surface p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-line pb-3">
              <div className="flex items-center gap-2.5">
                <div className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Store size={18} />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-ink">Add member store</h3>
                  <p className="text-xs text-muted">
                    Provision a new retail store workspace under {org?.name}.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="rounded-lg p-1 text-muted hover:bg-bg cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            <form onSubmit={handleCreateMember} className="mt-4 space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-ink">
                  Store name *
                  <input
                    required
                    value={addForm.business_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, business_name: e.target.value }))}
                    placeholder="e.g. Fresh Express"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Store URL slug
                  <input
                    value={addForm.slug}
                    onChange={(e) => setAddForm((f) => ({ ...f, slug: e.target.value }))}
                    placeholder="auto-generated if blank"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-mono text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-ink">
                  Owner name *
                  <input
                    required
                    value={addForm.owner_name}
                    onChange={(e) => setAddForm((f) => ({ ...f, owner_name: e.target.value }))}
                    placeholder="e.g. Priya Sharma"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Owner email *
                  <input
                    required
                    type="email"
                    value={addForm.email}
                    onChange={(e) => setAddForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="owner@store.com"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <label className="block text-xs font-semibold text-ink">
                Initial password (min 8 chars) *
                <input
                  required
                  type="password"
                  minLength={8}
                  value={addForm.password}
                  onChange={(e) => setAddForm((f) => ({ ...f, password: e.target.value }))}
                  placeholder="••••••••"
                  className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                />
              </label>

              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block text-xs font-semibold text-ink">
                  Area / Block
                  <input
                    value={addForm.block}
                    onChange={(e) => setAddForm((f) => ({ ...f, block: e.target.value, venue_area: e.target.value }))}
                    placeholder="e.g. Block A"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Floor
                  <input
                    value={addForm.floor}
                    onChange={(e) => setAddForm((f) => ({ ...f, floor: e.target.value }))}
                    placeholder="e.g. 1"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Unit / Stall
                  <input
                    value={addForm.unit_number}
                    onChange={(e) => setAddForm((f) => ({ ...f, unit_number: e.target.value }))}
                    placeholder="e.g. FC-03"
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="flex justify-end gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="h-10 rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-bg cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingStore}
                  className="inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-5 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-60"
                >
                  <Plus size={14} />
                  <span>{addingStore ? "Creating..." : "Create store"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
