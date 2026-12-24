"use client";

import { Button, PageHeader, StatusBadge, notify } from "@selfx/ui";
import { formatInr } from "@selfx/types";
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShoppingBag,
  Store,
  UserCheck,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const m = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : "";
}

async function apiFetch<T = unknown>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-XSRF-TOKEN": xsrfToken(),
      ...(init?.headers ?? {}),
    },
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error?.message || json?.message || `Request failed (${res.status})`);
  }
  return json as T;
}

type OrgLocation = {
  id: string;
  parent_id: string | null;
  name: string;
  type: string;
  depth: number;
  path_label: string;
};

type MemberPlacement = {
  location_id?: string | null;
  venue_area: string;
  block: string;
  floor: string;
  unit_number: string;
  sort_order: number;
};

type MemberRow = {
  id: string;
  name: string;
  slug: string;
  public_slug: string;
  active_storefront_url?: string;
  store_category?: string;
  status: string;
  membership_status: string;
  listed: boolean;
  owner_name: string;
  owner_email: string;
  placement: MemberPlacement;
  placement_label: string;
  is_placed: boolean;
  group_area: string;
  group_area_type?: string;
  branches_count: number;
  products_count: number;
  orders_count: number;
};

type MembersPayload = {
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
  locations: OrgLocation[];
  members: MemberRow[];
};

type MemberDetailPayload = {
  organization: { id: string; name: string; slug: string };
  is_impersonating: boolean;
  locations: OrgLocation[];
  member: MemberRow & {
    branches: { id: string; name: string; code: string; city?: string; address_line?: string; is_default: boolean }[];
  };
  governance: {
    allow_all_permissions: boolean;
    allowed_permissions: string[];
    locked_category_ids: string[];
    locked_item_ids: string[];
    max_branches: number;
  };
  permission_catalog: { group: string; items: { key: string; label: string }[] }[];
  catalog: {
    categories: { id: string; name: string; code?: string }[];
    items: { id: string; sku: string; name: string; category_id?: string; selling_price_paise: number; mrp_paise: number }[];
  };
};

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || "ST";
}

function MemberStoresContent() {
  const searchParams = useSearchParams();
  const [data, setData] = useState<MembersPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"all" | "listed" | "hidden" | "unplaced">("all");
  const [impersonatingId, setImpersonatingId] = useState<string | null>(null);

  // Add Store Modal state (Images 3 & 4)
  const [addOpen, setAddOpen] = useState(false);
  const [addSaving, setAddSaving] = useState(false);
  const [formName, setFormName] = useState("");
  const [formCategory, setFormCategory] = useState("");
  const [formOwnerName, setFormOwnerName] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [formPhone, setFormPhone] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formPasswordConfirm, setFormPasswordConfirm] = useState("");
  const [formLocationId, setFormLocationId] = useState("");
  const [formBlock, setFormBlock] = useState("");
  const [formFloor, setFormFloor] = useState("");
  const [formUnit, setFormUnit] = useState("");

  // Manage Member Detail state
  const [managingId, setManagingId] = useState<string | null>(null);
  const [detail, setDetail] = useState<MemberDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailSaving, setDetailSaving] = useState(false);
  const [locksSaving, setLocksSaving] = useState(false);
  const [itemSearch, setItemSearch] = useState("");
  const [manageTab, setManageTab] = useState<"placement" | "governance" | "price_locks">("placement");

  // Editable detail fields
  const [mLocationId, setMLocationId] = useState("");
  const [mCategory, setMCategory] = useState("");
  const [mBlock, setMBlock] = useState("");
  const [mFloor, setMFloor] = useState("");
  const [mUnit, setMUnit] = useState("");
  const [mListed, setMListed] = useState(true);
  const [mMaxBranches, setMMaxBranches] = useState(1);
  const [mAllowAll, setMAllowAll] = useState(true);
  const [mAllowedPerms, setMAllowedPerms] = useState<string[]>([]);
  const [mLockedCats, setMLockedCats] = useState<string[]>([]);
  const [mLockedItems, setMLockedItems] = useState<string[]>([]);

  const loadMembers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: MembersPayload }>("/api/v1/organization/members");
      setData(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load member stores.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (memberId: string) => {
    setManagingId(memberId);
    setDetailLoading(true);
    try {
      const res = await apiFetch<{ data: MemberDetailPayload }>(`/api/v1/organization/members/${memberId}`);
      const d = res.data;
      setDetail(d);
      setMLocationId(d.member.placement.location_id || "");
      setMCategory(d.member.store_category || "");
      setMBlock(d.member.placement.block || "");
      setMFloor(d.member.placement.floor || "");
      setMUnit(d.member.placement.unit_number || "");
      setMListed(Boolean(d.member.listed));
      setMMaxBranches(d.governance.max_branches || 1);
      setMAllowAll(Boolean(d.governance.allow_all_permissions));
      setMAllowedPerms(d.governance.allowed_permissions ?? []);
      setMLockedCats(d.governance.locked_category_ids ?? []);
      setMLockedItems(d.governance.locked_item_ids ?? []);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load store details.");
      setManagingId(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  useEffect(() => {
    const m = searchParams.get("manage");
    if (m && m !== managingId) {
      void loadDetail(m);
    }
  }, [searchParams, managingId, loadDetail]);

  async function handleImpersonate(member: MemberRow) {
    setImpersonatingId(member.id);
    try {
      const res = await apiFetch<{ data: { ticket: string } }>(
        `/api/v1/organization/members/${member.id}/impersonate`,
        { method: "POST" },
      );
      await apiFetch("/api/v1/auth/impersonation/accept", {
        method: "POST",
        body: JSON.stringify({ ticket: res.data.ticket }),
      });
      window.location.href = "/";
    } catch (err) {
      notify.error(err instanceof Error ? err.message : `Unable to open ${member.name} console.`);
    } finally {
      setImpersonatingId(null);
    }
  }

  async function handleCreateMember(e: FormEvent) {
    e.preventDefault();
    if (!formName.trim() || !formOwnerName.trim() || !formEmail.trim()) {
      notify.error("Store name, owner name, and email are required.");
      return;
    }
    if (formPassword.length < 8) {
      notify.error("Password must be at least 8 characters.");
      return;
    }
    if (formPassword !== formPasswordConfirm) {
      notify.error("Passwords do not match.");
      return;
    }
    setAddSaving(true);
    try {
      await apiFetch("/api/v1/organization/members", {
        method: "POST",
        body: JSON.stringify({
          business_name: formName.trim(),
          store_category: formCategory.trim() || null,
          owner_name: formOwnerName.trim(),
          email: formEmail.trim(),
          phone: formPhone.trim() || null,
          password: formPassword,
          location_id: formLocationId || null,
          block: formBlock.trim() || null,
          floor: formFloor.trim() || null,
          unit_number: formUnit.trim() || null,
        }),
      });
      notify.success(`Member store "${formName.trim()}" created successfully.`);
      setAddOpen(false);
      setFormName("");
      setFormCategory("");
      setFormOwnerName("");
      setFormEmail("");
      setFormPhone("");
      setFormPassword("");
      setFormPasswordConfirm("");
      setFormLocationId("");
      setFormBlock("");
      setFormFloor("");
      setFormUnit("");
      await loadMembers();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not create member store.");
    } finally {
      setAddSaving(false);
    }
  }

  async function handleSaveMember() {
    if (!managingId) return;
    setDetailSaving(true);
    try {
      const res = await apiFetch<{ data: MemberDetailPayload }>(`/api/v1/organization/members/${managingId}`, {
        method: "PUT",
        body: JSON.stringify({
          location_id: mLocationId || null,
          store_category: mCategory.trim(),
          block: mBlock.trim(),
          floor: mFloor.trim(),
          unit_number: mUnit.trim(),
          listed: mListed,
          max_branches: mMaxBranches,
          allow_all_permissions: mAllowAll,
          allowed_permissions: mAllowedPerms,
        }),
      });
      setDetail(res.data);
      notify.success("Member store placement & governance updated.");
      await loadMembers();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save store changes.");
    } finally {
      setDetailSaving(false);
    }
  }

  async function handleSavePriceLocks() {
    if (!managingId) return;
    setLocksSaving(true);
    try {
      await apiFetch(`/api/v1/organization/members/${managingId}/price-locks`, {
        method: "PUT",
        body: JSON.stringify({
          locked_category_ids: mLockedCats,
          locked_item_ids: mLockedItems,
        }),
      });
      notify.success("Selling price locks saved.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save price locks.");
    } finally {
      setLocksSaving(false);
    }
  }

  const filteredMembers = useMemo(() => {
    const list = data?.members ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((m) => {
      if (tab === "listed" && !m.listed) return false;
      if (tab === "hidden" && m.listed) return false;
      if (tab === "unplaced" && m.is_placed) return false;
      if (q) {
        const hay = `${m.name} ${m.slug} ${m.owner_name} ${m.owner_email} ${m.placement_label} ${m.group_area} ${m.store_category ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data?.members, search, tab]);

  const groupedByArea = useMemo(() => {
    const map = new Map<string, { area: string; type: string; stores: MemberRow[] }>();
    for (const m of filteredMembers) {
      const key = m.group_area || "Unplaced";
      const existing = map.get(key);
      if (existing) {
        existing.stores.push(m);
      } else {
        map.set(key, { area: key, type: m.group_area_type || (key === "Unplaced" ? "Unplaced" : "Building"), stores: [m] });
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.area === "Unplaced") return 1;
      if (b.area === "Unplaced") return -1;
      return a.area.localeCompare(b.area);
    });
  }, [filteredMembers]);

  // Inline Member Management Screen
  if (managingId) {
    const filteredCatalogItems = (detail?.catalog.items ?? []).filter((it) => {
      const q = itemSearch.trim().toLowerCase();
      if (!q) return true;
      return `${it.name} ${it.sku}`.toLowerCase().includes(q);
    });

    return (
      <div className="space-y-6 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              setManagingId(null);
              setDetail(null);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to member stores
          </button>
          {detail ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleImpersonate(detail.member)}
                disabled={impersonatingId === detail.member.id}
                className="cursor-pointer"
              >
                <UserCheck className="h-3.5 w-3.5" />
                {impersonatingId === detail.member.id ? "Opening..." : "Open store console"}
              </Button>
              <a
                href={`/store/${encodeURIComponent(detail.member.public_slug || detail.member.slug)}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/40"
              >
                <ExternalLink className="h-3.5 w-3.5 text-muted" />
                Open storefront
              </a>
            </div>
          ) : null}
        </div>

        {detailLoading || !detail ? (
          <div className="space-y-4 animate-pulse">
            <div className="h-24 rounded-2xl border border-line bg-surface" />
            <div className="h-72 rounded-2xl border border-line bg-surface" />
          </div>
        ) : (
          <>
            <PageHeader
              icon={<Store className="h-5 w-5" />}
              title={detail.member.name}
              description={`/${detail.member.slug} · Owner: ${detail.member.owner_name} (${detail.member.owner_email})`}
              chips={[
                { label: detail.member.listed ? "Listed in directory" : "Hidden from directory", tone: detail.member.listed ? "success" : "neutral" },
                { label: `${detail.member.branches_count} branch${detail.member.branches_count === 1 ? "" : "es"}` },
                { label: `${detail.member.products_count} products` },
                { label: `${detail.member.orders_count} orders` },
              ]}
            />

            {/* Manage Section Tabs */}
            <div className="inline-flex rounded-xl border border-line bg-surface p-1">
              {[
                { id: "placement", label: "Placement & Visibility", icon: MapPin },
                { id: "governance", label: "Permission Ceiling", icon: Shield },
                { id: "price_locks", label: "Selling Price Locks", icon: Lock },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setManageTab(t.id as typeof manageTab)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                    manageTab === t.id
                      ? "bg-accent text-white shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  <t.icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              ))}
            </div>

            {manageTab === "placement" ? (
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
                <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs lg:col-span-2">
                  <h2 className="text-sm font-semibold text-ink">Directory Placement & Listing</h2>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Location from Hierarchy Tree</label>
                      <select
                        value={mLocationId}
                        onChange={(e) => setMLocationId(e.target.value)}
                        className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                      >
                        <option value="">No tree location — use manual block/floor below</option>
                        {detail.locations.map((loc) => (
                          <option key={loc.id} value={loc.id}>
                            {loc.path_label} ({loc.type})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Block / Wing (optional)</label>
                      <input
                        value={mBlock}
                        onChange={(e) => setMBlock(e.target.value)}
                        placeholder="e.g. Block A"
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Floor (optional)</label>
                      <input
                        value={mFloor}
                        onChange={(e) => setMFloor(e.target.value)}
                        placeholder="e.g. Ground Floor"
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Unit / Shop Number</label>
                      <input
                        value={mUnit}
                        onChange={(e) => setMUnit(e.target.value)}
                        placeholder="e.g. UNIT-A02"
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Store Category</label>
                      <input
                        value={mCategory}
                        onChange={(e) => setMCategory(e.target.value)}
                        placeholder="e.g. Grocery, Electronics, Apparel"
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-semibold text-ink">Max Outlets Allowed (Branch Cap)</label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={mMaxBranches}
                        onChange={(e) => setMMaxBranches(Math.max(1, Number(e.target.value) || 1))}
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                      />
                      <p className="mt-1 text-[11px] text-muted">Defaults to 1 outlet per member store under organization-paid billing.</p>
                    </div>
                    <div className="flex items-center justify-between rounded-xl border border-line bg-bg/60 px-3.5 py-2.5">
                      <div>
                        <p className="text-xs font-semibold text-ink">Listed in Directory</p>
                        <p className="text-[11px] text-muted">Show this store on the public organization storefront</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={mListed}
                        onClick={() => setMListed((v) => !v)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                          mListed ? "bg-accent" : "bg-line"
                        }`}
                      >
                        <span
                          className={`inline-block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow transition-transform ${
                            mListed ? "translate-x-5.5" : "translate-x-0.5"
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                  <div className="flex justify-end pt-2">
                    <Button variant="primary" onClick={() => void handleSaveMember()} disabled={detailSaving} className="cursor-pointer">
                      {detailSaving ? "Saving..." : "Save placement & settings"}
                    </Button>
                  </div>
                </div>

                <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                  <h3 className="text-sm font-semibold text-ink">Active Store Branches ({detail.member.branches.length})</h3>
                  <p className="mt-0.5 text-xs text-muted">Physical outlets configured inside this member store</p>
                  <div className="mt-4 space-y-2.5">
                    {detail.member.branches.map((br) => (
                      <div key={br.id} className="rounded-xl border border-line bg-bg/60 p-3">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-ink">{br.name}</span>
                          {br.is_default ? (
                            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-semibold text-accent">Primary</span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-[11px] text-muted">
                          {br.code} · {br.address_line || br.city || "No address set"}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : null}

            {manageTab === "governance" ? (
              <div className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">Organization Permission Ceiling</h2>
                    <p className="text-xs text-muted">
                      Restrict what actions this member store owner and staff can perform inside their console.
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-line bg-bg px-3 py-2 text-xs font-semibold text-ink">
                    <input
                      type="checkbox"
                      checked={mAllowAll}
                      onChange={(e) => setMAllowAll(e.target.checked)}
                      className="h-4 w-4 cursor-pointer accent-accent"
                    />
                    Allow all standard store permissions
                  </label>
                </div>

                {!mAllowAll ? (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {detail.permission_catalog.map((grp) => (
                      <div key={grp.group} className="rounded-xl border border-line bg-bg/50 p-4">
                        <h3 className="text-xs font-bold uppercase tracking-wide text-muted">{grp.group}</h3>
                        <div className="mt-2.5 space-y-2">
                          {grp.items.map((it) => {
                            const checked = mAllowedPerms.includes(it.key);
                            return (
                              <label key={it.key} className="flex cursor-pointer items-center gap-2 text-xs text-ink">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() =>
                                    setMAllowedPerms((prev) =>
                                      checked ? prev.filter((k) => k !== it.key) : [...prev, it.key],
                                    )
                                  }
                                  className="h-3.5 w-3.5 cursor-pointer accent-accent"
                                />
                                <span>{it.label}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
                    Full store autonomy enabled. Uncheck the toggle above to enforce a strict organization permission ceiling.
                  </p>
                )}

                <div className="flex justify-end pt-2">
                  <Button variant="primary" onClick={() => void handleSaveMember()} disabled={detailSaving} className="cursor-pointer">
                    {detailSaving ? "Saving..." : "Save permission ceiling"}
                  </Button>
                </div>
              </div>
            ) : null}

            {manageTab === "price_locks" ? (
              <div className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">Selling Price Locks</h2>
                    <p className="text-xs text-muted">
                      Prevent this member store from modifying selling prices on locked categories or specific SKUs.
                    </p>
                  </div>
                  <Button variant="primary" onClick={() => void handleSavePriceLocks()} disabled={locksSaving} className="cursor-pointer">
                    <Lock className="h-3.5 w-3.5" />
                    {locksSaving ? "Saving locks..." : "Save price locks"}
                  </Button>
                </div>

                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wide text-muted">
                    Locked Categories ({mLockedCats.length} of {detail.catalog.categories.length})
                  </h3>
                  {detail.catalog.categories.length === 0 ? (
                    <p className="mt-2 text-xs text-muted">This store has no categories configured yet.</p>
                  ) : (
                    <div className="mt-2.5 flex flex-wrap gap-2">
                      {detail.catalog.categories.map((cat) => {
                        const locked = mLockedCats.includes(cat.id);
                        return (
                          <button
                            key={cat.id}
                            type="button"
                            onClick={() =>
                              setMLockedCats((prev) => (locked ? prev.filter((id) => id !== cat.id) : [...prev, cat.id]))
                            }
                            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition ${
                              locked
                                ? "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                                : "border-line bg-bg text-ink hover:border-accent/40"
                            }`}
                          >
                            {locked ? <Lock className="h-3 w-3" /> : null}
                            {cat.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-3 border-t border-line pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-muted">
                      Individual Products ({mLockedItems.length} locked)
                    </h3>
                    <div className="relative w-full sm:w-64">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                      <input
                        value={itemSearch}
                        onChange={(e) => setItemSearch(e.target.value)}
                        placeholder="Search products or SKU..."
                        className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
                      />
                    </div>
                  </div>
                  {filteredCatalogItems.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-muted">
                      No catalog items found for this store yet.
                    </p>
                  ) : (
                    <div className="max-h-96 overflow-x-auto overflow-y-auto rounded-xl border border-line">
                      <table className="w-full min-w-[480px] text-left text-xs">
                        <thead className="sticky top-0 bg-bg text-[11px] uppercase text-muted">
                          <tr>
                            <th className="px-4 py-2.5">Lock</th>
                            <th className="px-4 py-2.5">Product</th>
                            <th className="px-4 py-2.5">SKU</th>
                            <th className="px-4 py-2.5 text-right">Selling Price</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line">
                          {filteredCatalogItems.map((it) => {
                            const locked = mLockedItems.includes(it.id);
                            return (
                              <tr key={it.id} className="hover:bg-bg/50">
                                <td className="px-4 py-2.5">
                                  <input
                                    type="checkbox"
                                    checked={locked}
                                    onChange={() =>
                                      setMLockedItems((prev) =>
                                        locked ? prev.filter((id) => id !== it.id) : [...prev, it.id],
                                      )
                                    }
                                    className="h-4 w-4 cursor-pointer accent-accent"
                                  />
                                </td>
                                <td className="px-4 py-2.5 font-medium text-ink">{it.name}</td>
                                <td className="px-4 py-2.5 font-mono text-muted">{it.sku}</td>
                                <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-ink">
                                  {formatInr(it.selling_price_paise)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    );
  }

  const stats = data?.stats ?? { member_stores: 0, listed: 0, hidden: 0, unplaced: 0 };
  const maxOutlets = data?.organization.max_outlets ?? 0;

  return (
    <div className="space-y-6 pb-12">
      <PageHeader
        icon={<Store className="h-5 w-5" />}
        title="Member stores"
        description="Retail stores operating under this organization."
        chips={[
          { label: `${stats.member_stores} stores` },
          { label: `${stats.listed} listed`, tone: "success" },
          { label: `${stats.hidden} hidden`, tone: "neutral" },
        ]}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => void loadMembers()} disabled={loading} className="cursor-pointer">
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Button variant="primary" onClick={() => setAddOpen(true)} className="cursor-pointer">
              <Plus className="h-4 w-4" />
              Add store
            </Button>
          </div>
        }
      />

      {/* 4-Card Stat Strip (Image 2) */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
            <Store className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Member Stores</p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.member_stores}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
            <Eye className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Listed</p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.listed}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-bg text-muted">
            <EyeOff className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Hidden</p>
            <p className="text-xl font-bold tabular-nums text-ink">{stats.hidden}</p>
          </div>
        </div>
        <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface p-4 shadow-2xs">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400">
            <CreditCard className="h-4.5 w-4.5" />
          </span>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">Plan Capacity</p>
            <p className="text-base font-bold tabular-nums text-ink">
              {maxOutlets > 0 ? `${stats.member_stores} of ${maxOutlets} stores` : `${stats.member_stores} stores`}
            </p>
          </div>
        </div>
      </div>

      {/* Toolbar: Stores by area + Search + Filter Tabs (Image 2) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-5 py-4 shadow-2xs">
        <div>
          <h2 className="text-sm font-semibold text-ink">Stores by area</h2>
          <p className="text-xs text-muted">Each building or complex lists the member stores placed in that area.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-56 sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search store, owner, area..."
              className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
            />
          </div>
          <div className="inline-flex rounded-xl border border-line bg-bg p-0.5">
            {(
              [
                ["all", "All"],
                ["listed", "Listed"],
                ["hidden", "Hidden"],
                ["unplaced", "Unplaced"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  tab === k ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Grouped Area Sections (Image 2) */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 animate-pulse">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-56 rounded-2xl border border-line bg-surface" />
          ))}
        </div>
      ) : groupedByArea.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center">
          <Store className="mx-auto h-8 w-8 text-muted/60" />
          <p className="mt-2 text-sm font-semibold text-ink">No matching member stores</p>
          <p className="mt-1 text-xs text-muted">Try adjusting your search filter or add a new member store.</p>
          <div className="mt-4">
            <Button variant="primary" onClick={() => setAddOpen(true)} className="cursor-pointer">
              <Plus className="h-4 w-4" />
              Add store
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {groupedByArea.map((group) => (
            <section key={group.area} className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="grid size-9 place-items-center rounded-xl border border-line bg-bg text-muted">
                    <Building2 className="h-4 w-4" />
                  </span>
                  <div>
                    <h3 className="text-sm font-bold text-ink">{group.area}</h3>
                    <p className="text-[11.5px] text-muted">{group.type}</p>
                  </div>
                </div>
                <span className="rounded-full border border-line bg-bg px-2.5 py-1 text-[11px] font-semibold text-muted">
                  {group.stores.length} store{group.stores.length === 1 ? "" : "s"}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {group.stores.map((st) => (
                  <div
                    key={st.id}
                    className={`flex flex-col justify-between rounded-2xl border-2 bg-surface p-4 transition hover:shadow-sm ${
                      st.status === "suspended"
                        ? "border-rose-300/80 dark:border-rose-900/70"
                        : st.listed
                          ? "border-emerald-200/90 dark:border-emerald-900/60"
                          : "border-line"
                    }`}
                  >
                    <div>
                      <div className="flex items-start gap-3">
                        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-bg text-xs font-bold text-ink">
                          {initials(st.name)}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="truncate text-sm font-bold text-ink">{st.name}</h4>
                            <StatusBadge status={st.status || "active"} />
                          </div>
                          <p className="mt-0.5 truncate font-mono text-[11px] text-muted">/{st.slug}</p>
                          <p className="mt-1 truncate text-[11.5px] text-muted">
                            {st.owner_name} · {st.owner_email}
                          </p>
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            st.listed
                              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                              : "bg-bg text-muted"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${st.listed ? "bg-emerald-500" : "bg-muted"}`} />
                          {st.listed ? "Listed in directory" : "Hidden"}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-bg px-2.5 py-0.5 text-[11px] font-medium text-muted">
                          <MapPin className="h-3 w-3" />
                          {st.placement_label}
                        </span>
                      </div>

                      {/* 3-Column Metric Band (Image 2) */}
                      <div className="mt-3.5 grid grid-cols-3 divide-x divide-line rounded-xl border border-line bg-bg/60 py-2.5 text-center">
                        <div>
                          <p className="text-sm font-bold tabular-nums text-ink">{st.branches_count}</p>
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-muted">
                            <Store className="h-2.5 w-2.5" />
                            Branches
                          </p>
                        </div>
                        <div>
                          <p className="text-sm font-bold tabular-nums text-ink">{st.products_count}</p>
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-muted">
                            <Package className="h-2.5 w-2.5" />
                            Products
                          </p>
                        </div>
                        <div>
                          <p className="text-sm font-bold tabular-nums text-ink">{st.orders_count.toLocaleString("en-IN")}</p>
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-muted">
                            <ShoppingBag className="h-2.5 w-2.5" />
                            Orders
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Footer Buttons (Image 2) */}
                    <div className="mt-3.5 space-y-2">
                      <button
                        type="button"
                        disabled={impersonatingId === st.id || data?.is_impersonating}
                        onClick={() => void handleImpersonate(st)}
                        className="flex h-9 w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-accent/25 bg-accent-soft/50 text-xs font-semibold text-accent transition hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        {impersonatingId === st.id ? "Opening console..." : "Open store console"}
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        <Button
                          variant="primary"
                          size="sm"
                          onClick={() => void loadDetail(st.id)}
                          className="w-full cursor-pointer justify-center"
                        >
                          Manage
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                        <a
                          href={`/store/${encodeURIComponent(st.public_slug || st.slug)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex h-8.5 w-full cursor-pointer items-center justify-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink transition hover:border-accent/40"
                        >
                          <ExternalLink className="h-3.5 w-3.5 text-muted" />
                          Storefront
                        </a>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Add Member Store Modal (Images 3 & 4) */}
      {addOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-6 py-4">
              <div className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Store className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-base font-bold text-ink">Add member store</h2>
                  <p className="text-xs text-muted">
                    Create a retail store with its own owner login. Set directory placement now or update later.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="grid size-8 cursor-pointer place-items-center rounded-lg text-muted hover:bg-bg hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreateMember(e)} className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              {/* Store Details */}
              <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent">
                    <Store className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <h3 className="text-xs font-bold text-ink">Store details</h3>
                    <p className="text-[11px] text-muted">How this store appears on your organization directory.</p>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Store name *</label>
                  <input
                    required
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    placeholder="e.g. FreshMart Organics"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">
                    Store category <span className="font-normal text-muted">(OPTIONAL)</span>
                  </label>
                  <input
                    value={formCategory}
                    onChange={(e) => setFormCategory(e.target.value)}
                    placeholder="e.g. Grocery, Pharmacy, Electronics, Fashion"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              {/* Owner Login */}
              <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-accent-soft text-accent">
                    <UserCheck className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <h3 className="text-xs font-bold text-ink">Owner login</h3>
                    <p className="text-[11px] text-muted">The person who manages products, inventory, POS, and orders.</p>
                  </div>
                </div>
                <p className="rounded-xl border border-accent/20 bg-accent-soft/40 px-3 py-2 text-[11.5px] text-accent">
                  Each member store receives its own unique login. The owner manages only their store&apos;s catalog, staff, and orders.
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Owner name *</label>
                    <input
                      required
                      value={formOwnerName}
                      onChange={(e) => setFormOwnerName(e.target.value)}
                      placeholder="Full name"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Email *</label>
                    <input
                      required
                      type="email"
                      value={formEmail}
                      onChange={(e) => setFormEmail(e.target.value)}
                      placeholder="owner@store.com"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-ink">Phone (optional)</label>
                    <input
                      value={formPhone}
                      onChange={(e) => setFormPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Password *</label>
                    <input
                      required
                      type="password"
                      minLength={8}
                      value={formPassword}
                      onChange={(e) => setFormPassword(e.target.value)}
                      placeholder="Minimum 8 characters"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Re-enter password *</label>
                    <input
                      required
                      type="password"
                      minLength={8}
                      value={formPasswordConfirm}
                      onChange={(e) => setFormPasswordConfirm(e.target.value)}
                      placeholder="Confirm password"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
              </div>

              {/* Directory Placement (Image 4) */}
              <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
                <div className="flex items-center gap-2.5">
                  <span className="grid size-7 place-items-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950/50 dark:text-emerald-400">
                    <MapPin className="h-3.5 w-3.5" />
                  </span>
                  <div>
                    <h3 className="text-xs font-bold text-ink">
                      Directory placement <span className="font-normal text-muted">(OPTIONAL)</span>
                    </h3>
                    <p className="text-[11px] text-muted">Help shoppers locate this store in your organization directory.</p>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Location / Area</label>
                  <select
                    value={formLocationId}
                    onChange={(e) => setFormLocationId(e.target.value)}
                    className="h-10 w-full cursor-pointer rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                  >
                    <option value="">No location selected — use manual labels below</option>
                    {(data?.locations ?? []).map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.path_label} ({loc.type})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Block</label>
                    <input
                      value={formBlock}
                      onChange={(e) => setFormBlock(e.target.value)}
                      placeholder="e.g. East Wing"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-ink">Floor</label>
                    <input
                      value={formFloor}
                      onChange={(e) => setFormFloor(e.target.value)}
                      placeholder="e.g. Ground Floor"
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-ink">Unit / Shop number</label>
                  <input
                    value={formUnit}
                    onChange={(e) => setFormUnit(e.target.value)}
                    placeholder="e.g. UNIT-G12"
                    className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-accent"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5 border-t border-line pt-4">
                <Button type="button" variant="secondary" onClick={() => setAddOpen(false)} className="cursor-pointer">
                  Cancel
                </Button>
                <Button type="submit" variant="primary" disabled={addSaving} className="cursor-pointer">
                  <Check className="h-4 w-4" />
                  {addSaving ? "Creating store..." : "Create store"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function OrganizationMemberStoresPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-muted">Loading member stores...</div>}>
      <MemberStoresContent />
    </Suspense>
  );
}
