"use client";

import { HeaderKpiChips, notify } from "@selfx/ui";
import {
  ArrowRight,
  Boxes,
  Building2,
  CheckCircle2,
  Layers,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  Warehouse,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  INDIAN_STATES,
  centralSupplyFetch,
  stateNameForCode,
  type CentralSupplyOverview,
  type OrgWarehouse,
} from "../_central-supply/central-supply-api";

export default function OrganizationWarehousesPage() {
  const [data, setData] = useState<CentralSupplyOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [toggling, setToggling] = useState(false);
  const [filterMode, setFilterMode] = useState<"all" | "online">("all");
  const [search, setSearch] = useState("");

  // Create / Edit Warehouse Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingWh, setEditingWh] = useState<OrgWarehouse | null>(null);
  const [whName, setWhName] = useState("");
  const [whCode, setWhCode] = useState("");
  const [whAddress, setWhAddress] = useState("");
  const [whCity, setWhCity] = useState("");
  const [whState, setWhState] = useState("KA");
  const [whPincode, setWhPincode] = useState("");
  const [whGstin, setWhGstin] = useState("");
  const [whOnline, setWhOnline] = useState(true);
  const [whDeptsText, setWhDeptsText] = useState("Main Dispatch Bay, Bulk Dry Goods, Cold Chain");
  const [savingWh, setSavingWh] = useState(false);

  // Departments Drawer per Warehouse
  const [deptDrawerWhId, setDeptDrawerWhId] = useState<string | null>(null);
  const [newDeptName, setNewDeptName] = useState("");
  const [newDeptZone, setNewDeptZone] = useState("");
  const [savingDept, setSavingDept] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<OrgWarehouse | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>("/api/v1/organization/central-supply/overview");
      setData(ov);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : "Could not load organization warehouses.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const warehouses = useMemo(() => data?.warehouses ?? [], [data]);
  const filteredWarehouses = useMemo(() => {
    const q = search.trim().toLowerCase();
    return warehouses.filter((w) => {
      if (filterMode === "online" && !w.accepts_online_orders) return false;
      if (!q) return true;
      return (
        w.name.toLowerCase().includes(q) ||
        (w.code || "").toLowerCase().includes(q) ||
        (w.city || "").toLowerCase().includes(q) ||
        (w.gstin || "").toLowerCase().includes(q) ||
        (w.state_code || "").toLowerCase().includes(q)
      );
    });
  }, [warehouses, filterMode, search]);

  const activeDrawerWh = useMemo(
    () => warehouses.find((w) => w.id === deptDrawerWhId) ?? null,
    [warehouses, deptDrawerWhId],
  );

  function openCreate() {
    setEditingWh(null);
    setWhName("");
    setWhCode("");
    setWhAddress("");
    setWhCity("");
    setWhState("KA");
    setWhPincode("");
    setWhGstin("");
    setWhOnline(true);
    setWhDeptsText("Main Dispatch Bay, Bulk Dry Goods, Cold Chain");
    setModalOpen(true);
  }

  function openEdit(w: OrgWarehouse) {
    setEditingWh(w);
    setWhName(w.name || "");
    setWhCode(w.code || "");
    setWhAddress(w.address_line || "");
    setWhCity(w.city || "");
    setWhState(w.state_code || "KA");
    setWhPincode(w.pincode || "");
    setWhGstin(w.gstin || "");
    setWhOnline(Boolean(w.accepts_online_orders));
    setModalOpen(true);
  }

  async function handleSaveWarehouse(e: FormEvent) {
    e.preventDefault();
    if (!whName.trim()) {
      notify.error("Warehouse name is required.");
      return;
    }
    setSavingWh(true);
    try {
      const payload = {
        name: whName.trim(),
        code: whCode.trim() || null,
        address_line: whAddress.trim() || null,
        city: whCity.trim() || null,
        state_code: whState || "KA",
        pincode: whPincode.trim() || null,
        gstin: whGstin.trim().toUpperCase() || null,
        accepts_online_orders: whOnline,
        ...(!editingWh
          ? {
              starter_departments: whDeptsText
                .split(",")
                .map((s) => s.trim())
                .filter(Boolean),
            }
          : {}),
      };
      const url = editingWh
        ? `/api/v1/organization/central-supply/warehouses/${editingWh.id}`
        : "/api/v1/organization/central-supply/warehouses";
      const ov = await centralSupplyFetch<CentralSupplyOverview>(url, {
        method: editingWh ? "PUT" : "POST",
        body: JSON.stringify(payload),
      });
      setData(ov);
      setModalOpen(false);
      notify.success(editingWh ? `${whName.trim()} updated.` : `${whName.trim()} created with starter departments.`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not save warehouse.");
    } finally {
      setSavingWh(false);
    }
  }

  async function handleToggleSupply() {
    if (!data) return;
    setToggling(true);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>("/api/v1/organization/central-supply/toggle", {
        method: "PUT",
        body: JSON.stringify({ enabled: !data.central_supply_enabled }),
      });
      setData(ov);
      notify.success(ov.central_supply_enabled ? "Central Supply enabled across opted-in stores." : "Central Supply paused.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not toggle Central Supply.");
    } finally {
      setToggling(false);
    }
  }

  async function handleAddDepartment(e: FormEvent) {
    e.preventDefault();
    if (!activeDrawerWh || !newDeptName.trim()) return;
    setSavingDept(true);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>(
        `/api/v1/organization/central-supply/warehouses/${activeDrawerWh.id}/departments`,
        {
          method: "POST",
          body: JSON.stringify({ name: newDeptName.trim(), zone: newDeptZone.trim() || "General" }),
        },
      );
      setData(ov);
      setNewDeptName("");
      setNewDeptZone("");
      notify.success("Department added.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not add department.");
    } finally {
      setSavingDept(false);
    }
  }

  async function handleDeleteDepartment(whId: string, deptId: string) {
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>(
        `/api/v1/organization/central-supply/warehouses/${whId}/departments/${deptId}`,
        { method: "DELETE" },
      );
      setData(ov);
      notify.success("Department removed.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not remove department.");
    }
  }

  async function handleDeleteWarehouse() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const ov = await centralSupplyFetch<CentralSupplyOverview>(
        `/api/v1/organization/central-supply/warehouses/${deleteTarget.id}`,
        { method: "DELETE" },
      );
      setData(ov);
      setDeleteTarget(null);
      notify.success("Central warehouse deleted.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not delete warehouse.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Unified Page Header matching Tenant /warehouse 1:1 */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Warehouse size={22} strokeWidth={1.9} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
              Central Warehouses
            </h1>
            <p className="mt-0.5 max-w-2xl text-[13.5px] text-muted">
              Manage shared organization distribution hubs, departments, and direct online fulfillment capacity for opted-in member stores.
            </p>
            <HeaderKpiChips
              chips={[
                { label: "warehouses", value: data?.stats.warehouses ?? 0, icon: <Warehouse size={12} />, tone: "neutral" },
                { label: "departments", value: data?.stats.departments ?? 0, icon: <Layers size={12} />, tone: "accent" },
                { label: "central SKUs", value: data?.stats.catalog_skus ?? 0, icon: <Boxes size={12} />, tone: "warn" },
                {
                  label: "opted-in stores",
                  value: `${data?.stats.enrolled_member_stores ?? 0} / ${data?.stats.total_member_stores ?? 0}`,
                  icon: <Store size={12} />,
                  tone: "ok",
                },
              ]}
            />
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2 sm:justify-end">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink transition hover:bg-surface-muted cursor-pointer"
          >
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer"
          >
            <Plus size={15} />
            Create Warehouse
          </button>
        </div>
      </div>

      {/* Compact Central Supply Status Banner (mirrors Tenant Online Routing Banner) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="inline-flex size-6 items-center justify-center rounded-lg bg-accent/10 text-accent">
            <ShieldCheck size={13} />
          </span>
          <span className="font-semibold text-ink">Organization Central Supply:</span>
          <button
            type="button"
            disabled={toggling || !data}
            onClick={() => void handleToggleSupply()}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition cursor-pointer ${
              data?.central_supply_enabled
                ? "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300"
                : "border-line bg-bg text-muted hover:text-ink"
            }`}
          >
            <CheckCircle2 size={12} />
            {data?.central_supply_enabled ? "Active · Click to Pause" : "Paused · Click to Enable"}
          </button>
          <span className="text-[11px] text-muted">
            {data?.stats.enrolled_member_stores ?? 0} store(s) enrolled · {data?.stats.independent_member_stores ?? 0} independent
          </span>
        </div>
        <Link
          href="/organization/enrollments"
          className="inline-flex items-center gap-1 text-xs font-semibold text-accent hover:underline"
        >
          Configure Store Enrollment
          <ArrowRight size={13} />
        </Link>
      </div>

      {/* Search & Filter Bar matching Tenant /warehouse */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface p-3.5 shadow-2xs">
        <div className="inline-flex rounded-xl border border-line bg-bg p-1">
          {(
            [
              ["all", `All Hubs (${warehouses.length})`],
              ["online", `Direct Online (${warehouses.filter((w) => w.accepts_online_orders).length})`],
            ] as const
          ).map(([fk, flabel]) => (
            <button
              key={fk}
              type="button"
              onClick={() => setFilterMode(fk)}
              className={`h-8 rounded-lg px-3 text-xs font-semibold transition cursor-pointer ${
                filterMode === fk ? "bg-surface text-ink shadow-2xs" : "text-muted hover:text-ink"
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
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search warehouse, code, city, state, GSTIN..."
            className="h-9 w-full rounded-xl border border-line bg-bg pl-9 pr-3 text-xs text-ink outline-none focus:border-accent"
          />
        </div>
      </div>

      {/* Warehouse Cards Grid — 1:1 Tenant Warehouse Card Aesthetic! */}
      {loading && warehouses.length === 0 ? (
        <div className="rounded-2xl border border-line bg-surface p-12 text-center text-muted">
          <RefreshCw size={20} className="mx-auto animate-spin text-accent" />
          <p className="mt-2 text-xs font-medium">Loading central warehouse network...</p>
        </div>
      ) : filteredWarehouses.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-12 text-center space-y-4 shadow-2xs">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-accent/10 text-accent">
            <Warehouse size={26} />
          </div>
          <div>
            <h2 className="text-base font-semibold text-ink">
              {warehouses.length === 0 ? "No central warehouses created yet" : "No warehouses match your search"}
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs text-muted">
              Create an Organization Central Warehouse to pool bulk procurement, stock indents, and direct online fulfillment for your chosen subset of member stores.
            </p>
          </div>
          <div>
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex h-9.5 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 cursor-pointer"
            >
              <Building2 size={14} />
              Create First Central Warehouse
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredWarehouses.map((wh) => {
            const enrolledNames = wh.enrolled_store_names ?? [];
            return (
              <article
                key={wh.id}
                className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-surface shadow-xs transition hover:border-accent/45 hover:shadow-md"
              >
                {/* Top Gradient Accent Stripe */}
                <div
                  className={`h-1.5 w-full ${
                    wh.accepts_online_orders
                      ? "bg-gradient-to-r from-indigo-500 to-violet-500"
                      : "bg-gradient-to-r from-amber-500 to-orange-500"
                  }`}
                />

                <div className="p-5 space-y-4">
                  {/* Title Row + Status & Mode Pills */}
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300">
                      <Warehouse size={20} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <h3 className="truncate text-[15px] font-semibold text-ink">{wh.name}</h3>
                        {wh.code && (
                          <span className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted">
                            {wh.code}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/50 dark:text-emerald-300">
                          Central Hub
                        </span>
                        {wh.accepts_online_orders && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[10.5px] font-semibold text-indigo-700 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300">
                            Direct Online Ready
                          </span>
                        )}
                      </div>
                      {enrolledNames.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap items-center gap-1">
                          {enrolledNames.slice(0, 3).map((sname) => (
                            <span
                              key={sname}
                              className="inline-flex items-center gap-1 rounded-md border border-line bg-bg px-1.5 py-0.5 text-[10px] font-medium text-muted"
                            >
                              <Store size={9.5} />
                              {sname}
                            </span>
                          ))}
                          {enrolledNames.length > 3 && (
                            <span className="text-[10px] font-semibold text-muted">
                              +{enrolledNames.length - 3} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* 4 Telemetry Metrics Inside Card */}
                  <div className="grid grid-cols-4 gap-2 rounded-xl border border-line bg-bg/70 p-2.5 text-center">
                    <div>
                      <div className="num text-sm font-bold text-ink">{wh.departments.length}</div>
                      <div className="text-[10px] font-medium text-muted">Depts</div>
                    </div>
                    <div>
                      <div className="num text-sm font-bold text-ink">{wh.sku_count}</div>
                      <div className="text-[10px] font-medium text-muted">SKUs</div>
                    </div>
                    <div>
                      <div className="num text-sm font-bold text-emerald-600 dark:text-emerald-400">
                        {wh.enrolled_stores_count ?? 0}
                      </div>
                      <div className="text-[10px] font-medium text-muted">Stores</div>
                    </div>
                    <div>
                      <div className="num text-sm font-bold text-accent">
                        {(wh.open_indents_count ?? 0) + (wh.direct_orders_count ?? 0)}
                      </div>
                      <div className="text-[10px] font-medium text-muted">Orders</div>
                    </div>
                  </div>

                  {/* Location & GST Meta */}
                  <div className="space-y-1.5 text-[11.5px] text-muted">
                    <div className="flex items-center gap-1.5">
                      <MapPin size={12} className="shrink-0 text-muted" />
                      <span className="truncate">
                        {[wh.address_line, wh.city, stateNameForCode(wh.state_code), wh.pincode]
                          .filter(Boolean)
                          .join(", ") || "Location details not set"}
                      </span>
                    </div>
                    {wh.gstin && (
                      <div className="font-mono text-[11px] text-muted">
                        GSTIN: <strong className="text-ink">{wh.gstin}</strong>
                      </div>
                    )}
                    {wh.departments.length > 0 && (
                      <div className="flex flex-wrap gap-1 pt-0.5">
                        {wh.departments.slice(0, 3).map((d) => (
                          <span
                            key={d.id}
                            className="rounded-md bg-surface-muted px-2 py-0.5 text-[10px] font-medium text-ink"
                          >
                            {d.name}
                          </span>
                        ))}
                        {wh.departments.length > 3 && (
                          <span className="text-[10px] font-semibold text-muted">
                            +{wh.departments.length - 3} depts
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Card Footer — Crisp Icon-Only Buttons with Tooltips (1:1 Tenant Warehouse Style) */}
                <div className="flex items-center justify-between gap-2 border-t border-line bg-surface-muted/40 px-4 py-3">
                  <span className="text-[11px] font-medium text-muted">Quick actions</span>
                  <div className="flex items-center gap-1.5">
                    <Link
                      href={`/organization/inventory?warehouse=${wh.id}`}
                      title={`Open ${wh.name} Central Inventory`}
                      aria-label={`Open ${wh.name} Central Inventory`}
                      className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-accent/30 bg-accent-soft text-accent transition hover:bg-accent hover:text-accent-ink"
                    >
                      <Boxes size={15} />
                    </Link>
                    <button
                      type="button"
                      title={`Manage Departments for ${wh.name}`}
                      aria-label={`Manage Departments for ${wh.name}`}
                      onClick={() => setDeptDrawerWhId(wh.id)}
                      className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 transition hover:bg-sky-100 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-300"
                    >
                      <Layers size={15} />
                    </button>
                    <Link
                      href={`/organization/enrollments?warehouse=${wh.id}`}
                      title={`Manage Enrolled Member Stores for ${wh.name}`}
                      aria-label={`Manage Enrolled Member Stores for ${wh.name}`}
                      className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                    >
                      <Store size={14} />
                    </Link>
                    <button
                      type="button"
                      title={`Edit ${wh.name}`}
                      aria-label={`Edit ${wh.name}`}
                      onClick={() => openEdit(wh)}
                      className="inline-flex size-8.5 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface text-ink transition hover:bg-bg"
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      title={`Delete ${wh.name}`}
                      aria-label={`Delete ${wh.name}`}
                      onClick={() => setDeleteTarget(wh)}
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

      {/* CREATE / EDIT CENTRAL WAREHOUSE MODAL */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-xl rounded-2xl border border-line bg-surface p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="grid size-9 place-items-center rounded-xl bg-accent text-accent-ink">
                  <Warehouse size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-ink">
                    {editingWh ? `Edit ${editingWh.name}` : "Create Organization Central Warehouse"}
                  </h3>
                  <p className="text-xs text-muted">
                    Configure location, GST state jurisdiction, and starter fulfillment departments.
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="cursor-pointer text-muted hover:text-ink">
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSaveWarehouse} className="mt-5 space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="sm:col-span-2 block text-xs font-semibold text-ink">
                  Warehouse Name *
                  <input
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="e.g. Tirupati Central Distribution Hub"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Hub Code
                  <input
                    value={whCode}
                    onChange={(e) => setWhCode(e.target.value.toUpperCase())}
                    placeholder="e.g. TPT-HUB"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <label className="block text-xs font-semibold text-ink">
                Street Address
                <input
                  value={whAddress}
                  onChange={(e) => setWhAddress(e.target.value)}
                  placeholder="Plot / Industrial Park / Road"
                  className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block text-xs font-semibold text-ink">
                  City
                  <input
                    value={whCity}
                    onChange={(e) => setWhCity(e.target.value)}
                    placeholder="Tirupati"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                <label className="block text-xs font-semibold text-ink">
                  State / UT *
                  <select
                    value={whState}
                    onChange={(e) => setWhState(e.target.value)}
                    className="mt-1 h-9.5 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                  >
                    {INDIAN_STATES.map((st) => (
                      <option key={st.code} value={st.code}>
                        {st.name} ({st.code})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-ink">
                  Pincode
                  <input
                    value={whPincode}
                    onChange={(e) => setWhPincode(e.target.value)}
                    placeholder="517501"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-ink">
                  Warehouse GSTIN (Optional)
                  <input
                    value={whGstin}
                    onChange={(e) => setWhGstin(e.target.value.toUpperCase())}
                    placeholder="Defaults to Organization GSTIN"
                    className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm font-normal text-ink outline-none focus:border-accent"
                  />
                </label>
                {!editingWh && (
                  <label className="block text-xs font-semibold text-ink">
                    Starter Departments (comma-separated)
                    <input
                      value={whDeptsText}
                      onChange={(e) => setWhDeptsText(e.target.value)}
                      className="mt-1 h-9.5 w-full rounded-xl border border-line bg-bg px-3 text-sm font-normal text-ink outline-none focus:border-accent"
                    />
                  </label>
                )}
              </div>

              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-bg/60 p-3 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={whOnline}
                  onChange={(e) => setWhOnline(e.target.checked)}
                  className="h-4 w-4 accent-accent cursor-pointer"
                />
                <span>
                  Allow <strong>Direct-to-Customer Online Fulfillment</strong> from this hub for opted-in member stores
                </span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingWh}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-ink shadow-xs hover:opacity-95 disabled:opacity-60 cursor-pointer"
                >
                  {savingWh ? "Saving..." : editingWh ? "Save Changes" : "Create Warehouse"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DEPARTMENTS SLIDE-OVER DRAWER */}
      {activeDrawerWh && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/45">
          <div className="flex h-full w-full max-w-md flex-col border-l border-line bg-surface shadow-2xl">
            <div className="flex items-center justify-between border-b border-line px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-ink">{activeDrawerWh.name} · Departments</h3>
                <p className="text-xs text-muted">
                  Organize fulfillment zones, bays, and picking stations inside this hub.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDeptDrawerWhId(null)}
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <form onSubmit={handleAddDepartment} className="rounded-2xl border border-line bg-bg p-4 space-y-3">
                <p className="text-xs font-semibold text-ink">Add Fulfillment Department</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    required
                    value={newDeptName}
                    onChange={(e) => setNewDeptName(e.target.value)}
                    placeholder="Department name *"
                    className="h-9 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                  <input
                    value={newDeptZone}
                    onChange={(e) => setNewDeptZone(e.target.value)}
                    placeholder="Zone (e.g. Cold / Bay A)"
                    className="h-9 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                </div>
                <button
                  type="submit"
                  disabled={savingDept}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-95 cursor-pointer"
                >
                  <Plus size={14} />
                  {savingDept ? "Adding..." : "Add Department"}
                </button>
              </form>

              <div className="space-y-2.5">
                {activeDrawerWh.departments.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-muted">
                    No departments created in this warehouse yet.
                  </div>
                ) : (
                  activeDrawerWh.departments.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-line bg-bg px-3.5 py-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-ink">{d.name}</span>
                          {d.zone && (
                            <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[10.5px] font-medium text-muted">
                              {d.zone}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-muted">{d.counter_name || "Dispatch Bay"}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleDeleteDepartment(activeDrawerWh.id, d.id)}
                        title="Delete department"
                        className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50/70 text-rose-700 hover:bg-rose-100"
                      >
                        <Trash2 size={13.5} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* DELETE WAREHOUSE CONFIRMATION MODAL */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-ink">Delete {deleteTarget.name}?</h3>
            <p className="text-xs text-muted">
              This removes the central warehouse and unlinks member store enrollments attached to it. Warehouses with open stock indents cannot be deleted until resolved.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="inline-flex h-9 items-center rounded-xl border border-line bg-surface px-4 text-xs font-semibold text-ink hover:bg-surface-muted cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleDeleteWarehouse()}
                className="inline-flex h-9 items-center rounded-xl bg-rose-600 px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60 cursor-pointer"
              >
                {deleting ? "Deleting..." : "Delete Warehouse"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
