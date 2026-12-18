"use client";

import { formatInr } from "@selfx/types";
import { Button, PageHeader, StatusBadge, notify } from "@selfx/ui";
import {
  Building2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  LayoutDashboard,
  Mail,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Shield,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { SupplierPermissionsModal } from "../../suppliers/supplier-permissions-modal";

interface SupplierRow {
  id: string;
  name: string;
  supplier_code?: string | null;
  contact_name?: string | null;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  pan?: string | null;
  payment_terms?: string | null;
  lead_time_days?: number | null;
  moq_note?: string | null;
  bank_account_number?: string | null;
  bank_ifsc?: string | null;
  upi_id?: string | null;
  bank_configured?: boolean;
  has_login?: boolean;
  status?: string | null;
  onboarding_status?: string | null;
  purchases_count?: number;
  total_amount_paise?: number;
  due_paise?: number;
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

export default function InventorySuppliersPage() {
  const [suppliers, setSuppliers] = useState<SupplierRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive">("all");

  // Add / Edit Supplier modal (Image 10 + Q1 Default-ON Mandatory Portal Login)
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<SupplierRow | null>(null);
  const [name, setName] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [createLogin, setCreateLogin] = useState(true);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [notes, setNotes] = useState("");

  // Optional collapsible Advanced Tax / KYC / Bank section
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [gstin, setGstin] = useState("");
  const [pan, setPan] = useState("");
  const [paymentTerms, setPaymentTerms] = useState("Net 15");
  const [leadTimeDays, setLeadTimeDays] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [bankIfsc, setBankIfsc] = useState("");
  const [upiId, setUpiId] = useState("");

  const [saving, setSaving] = useState(false);
  const [contactError, setContactError] = useState<string | null>(null);

  const [permTarget, setPermTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SupplierRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadSuppliers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/v1/suppliers", {
        credentials: "include",
        headers: { Accept: "application/json" },
      });
      if (!res.ok) {
        notify.error("Could not load suppliers.");
        return;
      }
      const json = (await res.json()) as { data?: SupplierRow[] };
      setSuppliers(Array.isArray(json.data) ? json.data : []);
    } catch {
      notify.error("Network error while loading suppliers.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSuppliers();
  }, [loadSuppliers]);

  const counts = useMemo(() => {
    let activeCount = 0;
    let inactiveCount = 0;
    let portalCount = 0;
    let totalDuePaise = 0;
    for (const s of suppliers) {
      if ((s.status || "active") === "inactive") inactiveCount++;
      else activeCount++;
      if (s.has_login) portalCount++;
      totalDuePaise += Number(s.due_paise || 0);
    }
    return { total: suppliers.length, activeCount, inactiveCount, portalCount, totalDuePaise };
  }, [suppliers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      const st = (s.status || "active").toLowerCase();
      if (statusFilter === "active" && st !== "active") return false;
      if (statusFilter === "inactive" && st !== "inactive") return false;
      if (q) {
        const hay = `${s.name} ${s.supplier_code ?? ""} ${s.contact_name ?? ""} ${s.phone ?? ""} ${s.email ?? ""} ${s.gstin ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [suppliers, search, statusFilter]);

  function openAddModal() {
    setEditing(null);
    setName("");
    setIsActive(true);
    setContactName("");
    setPhone("");
    setEmail("");
    setCreateLogin(true);
    setPassword("");
    setConfirmPassword("");
    setShowPass(false);
    setNotes("");
    setShowAdvanced(false);
    setGstin("");
    setPan("");
    setPaymentTerms("Net 15");
    setLeadTimeDays("");
    setBankAccount("");
    setBankIfsc("");
    setUpiId("");
    setContactError(null);
    setModalOpen(true);
  }

  function openEditModal(s: SupplierRow) {
    setEditing(s);
    setName(s.name || "");
    setIsActive((s.status || "active") !== "inactive");
    setContactName(s.contact_name || "");
    setPhone(s.phone || "");
    setEmail(s.email || "");
    setCreateLogin(false);
    setPassword("");
    setConfirmPassword("");
    setShowPass(false);
    setNotes(s.moq_note || "");
    setShowAdvanced(false);
    setGstin(s.gstin || "");
    setPan(s.pan || "");
    setPaymentTerms(s.payment_terms || "Net 15");
    setLeadTimeDays(s.lead_time_days !== null && s.lead_time_days !== undefined ? String(s.lead_time_days) : "");
    setBankAccount(s.bank_account_number || "");
    setBankIfsc(s.bank_ifsc || "");
    setUpiId(s.upi_id || "");
    setContactError(null);
    setModalOpen(true);
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setContactError(null);

    if (!name.trim()) {
      notify.error("Supplier name is required.");
      return;
    }

    const wantsPassword = (!editing && createLogin) || (editing && password.trim().length > 0);
    if (wantsPassword) {
      if (!phone.trim() && !email.trim()) {
        const msg = "Enter a phone number or email address (at least one) for Supplier Portal login.";
        setContactError(msg);
        notify.error(msg);
        return;
      }
      if (password.length < 6) {
        notify.error("Portal password must be at least 6 characters.");
        return;
      }
      if (password !== confirmPassword) {
        notify.error("Confirm password does not match.");
        return;
      }
    }

    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: name.trim(),
        status: isActive ? "active" : "inactive",
        contact_name: contactName.trim() || null,
        phone: phone.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,
        moq_note: notes.trim() || null,
      };

      if (showAdvanced || editing) {
        if (gstin.trim() || editing) payload.gstin = gstin.trim().toUpperCase() || null;
        if (pan.trim() || editing) payload.pan = pan.trim().toUpperCase() || null;
        if (paymentTerms.trim()) payload.payment_terms = paymentTerms.trim();
        if (leadTimeDays.trim() !== "") payload.lead_time_days = Math.max(0, Number(leadTimeDays));
        if (bankAccount.trim() || editing) payload.bank_account_number = bankAccount.trim() || null;
        if (bankIfsc.trim() || editing) payload.bank_ifsc = bankIfsc.trim().toUpperCase() || null;
        if (upiId.trim() || editing) payload.upi_id = upiId.trim() || null;
      }

      if (!editing) {
        payload.create_portal_login = createLogin;
        if (createLogin) {
          payload.login_email = email.trim() || undefined;
          payload.login_password = password;
          payload.login_password_confirmation = confirmPassword;
        }
      } else if (password.trim()) {
        payload.login_email = email.trim() || undefined;
        payload.login_password = password;
        payload.login_password_confirmation = confirmPassword;
      }

      const url = editing ? `/api/v1/suppliers/${editing.id}` : "/api/v1/suppliers";
      const method = editing ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify.error(body?.error?.message || body?.message || "Could not save supplier.");
        return;
      }

      notify.ok(
        editing
          ? `Updated supplier ${name.trim()}.`
          : createLogin
            ? `Supplier ${name.trim()} created with active Supplier Portal login.`
            : `Supplier ${name.trim()} added.`,
      );
      setModalOpen(false);
      await loadSuppliers();
    } catch {
      notify.error("Network error while saving supplier.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/v1/suppliers/${deleteTarget.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": getCsrfToken() },
      });
      if (!res.ok) {
        notify.error("Could not delete supplier.");
        return;
      }
      notify.ok(`Removed supplier ${deleteTarget.name}.`);
      setDeleteTarget(null);
      await loadSuppliers();
    } catch {
      notify.error("Network error while deleting supplier.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        icon={<Building2 className="h-5 w-5" />}
        title="Suppliers"
        description="Onboard vendors with instant Supplier Portal logins, manage KYC & bank details, and review supplier orders and quotations."
        chips={[
          { label: `${counts.total} suppliers`, tone: "neutral" },
          { label: `${counts.activeCount} active`, tone: "ok" },
          { label: `${counts.portalCount} portal logins`, tone: "info" },
          ...(counts.totalDuePaise > 0 ? [{ label: `Due ${formatInr(counts.totalDuePaise)}`, tone: "warn" as const }] : []),
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" onClick={() => void loadSuppliers()}>
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button onClick={openAddModal}>
              <Plus className="h-4 w-4" />
              Add Supplier
            </Button>
          </div>
        }
      />

      {/* Retailer Supplier Workspace Tabs (Q5: Directory | Supplier Dashboard | Supplier Orders | Quotations) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface p-2 shadow-2xs">
        <div className="flex flex-wrap items-center gap-1">
          <span className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-accent-ink shadow-2xs">
            <Building2 className="h-3.5 w-3.5" />
            Directory
          </span>
          <Link
            href="/suppliers/dashboard"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <LayoutDashboard className="h-3.5 w-3.5" />
            Supplier Dashboard
          </Link>
          <Link
            href="/suppliers/orders"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <ShoppingBag className="h-3.5 w-3.5" />
            Supplier Orders
          </Link>
          <Link
            href="/suppliers/quotations"
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold text-muted transition hover:bg-surface-muted hover:text-ink"
          >
            <FileText className="h-3.5 w-3.5" />
            Quotations
          </Link>
        </div>
        <span className="px-2 text-[11px] text-muted">
          Suppliers sign in at <strong className="font-mono text-ink">/login</strong> with Phone or Email + Password.
        </span>
      </div>

      {/* Suppliers Table Card */}
      <div className="rounded-2xl border border-line bg-surface shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4">
          <div className="relative min-w-[240px] flex-1 max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search supplier name, phone, email, GSTIN..."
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
          <table className="w-full min-w-[840px] text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-surface-muted/50 text-[11px] font-semibold uppercase tracking-wider text-muted">
                <th className="px-4 py-3">Supplier</th>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">Portal Access</th>
                <th className="px-4 py-3">KYC / Bank</th>
                <th className="px-4 py-3 text-right">POs / Payable</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-muted">
                    Loading suppliers...
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-14 text-center">
                    <div className="mx-auto flex max-w-sm flex-col items-center gap-2">
                      <Building2 className="h-8 w-8 text-muted/60" />
                      <p className="text-sm font-semibold text-ink">No suppliers yet</p>
                      <p className="text-xs text-muted">
                        Add your first supplier with their phone, email, and portal password so they can quote and deliver purchase orders.
                      </p>
                      <Button className="mt-2" onClick={openAddModal}>
                        <Plus className="h-4 w-4" />
                        Add first supplier
                      </Button>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((s) => {
                  const isAct = (s.status || "active") !== "inactive";
                  const kycReady = Boolean(s.gstin) && Boolean(s.bank_configured || s.upi_id);
                  return (
                    <tr key={s.id} className="transition hover:bg-surface-muted/35">
                      <td className="px-4 py-3">
                        <Link
                          href={`/suppliers/${s.id}`}
                          className="cursor-pointer text-[13px] font-semibold text-ink hover:text-accent"
                        >
                          {s.name}
                        </Link>
                        <p className="font-mono text-[11px] text-muted">
                          {s.supplier_code || "SUP"}
                          {s.contact_name ? ` · ${s.contact_name}` : ""}
                        </p>
                      </td>
                      <td className="px-4 py-3 text-muted">
                        <div className="space-y-0.5">
                          {s.phone ? <p className="font-medium text-ink">{s.phone}</p> : null}
                          {s.email ? <p className="truncate text-[11px]">{s.email}</p> : null}
                          {!s.phone && !s.email ? <span>—</span> : null}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        {s.has_login ? (
                          <StatusBadge status="active">Portal Active</StatusBadge>
                        ) : (
                          <StatusBadge status="inactive">No Login</StatusBadge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {kycReady ? (
                          <StatusBadge status="verified">Verified</StatusBadge>
                        ) : (
                          <StatusBadge status="pending">Incomplete</StatusBadge>
                        )}
                        {s.gstin ? <p className="mt-0.5 font-mono text-[10.5px] text-muted">{s.gstin}</p> : null}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <p className="font-semibold tabular-nums text-ink">{s.purchases_count ?? 0} POs</p>
                        <p
                          className={`text-[11px] font-semibold tabular-nums ${
                            (s.due_paise || 0) > 0 ? "text-rose-600 dark:text-rose-400" : "text-muted"
                          }`}
                        >
                          Due {formatInr(Number(s.due_paise || 0))}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        {isAct ? <StatusBadge status="active">Active</StatusBadge> : <StatusBadge status="inactive">Inactive</StatusBadge>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/suppliers/${s.id}`}
                            title="View supplier ledger, POs & KYC"
                            aria-label={`View ${s.name}`}
                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-sky-200 bg-sky-50 text-sky-700 transition hover:bg-sky-100 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-300"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </Link>
                          <button
                            type="button"
                            onClick={() => openEditModal(s)}
                            title="Edit supplier & portal credentials"
                            aria-label={`Edit ${s.name}`}
                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-800/60 dark:bg-indigo-950/40 dark:text-indigo-300"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setPermTarget({ id: s.id, name: s.name })}
                            title="Manage supplier portal permissions"
                            aria-label={`Permissions for ${s.name}`}
                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-amber-200 bg-amber-50 text-amber-800 transition hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                          >
                            <Shield className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(s)}
                            title="Delete supplier"
                            aria-label={`Delete ${s.name}`}
                            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 transition hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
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

      {/* SIMPLE ADD / EDIT SUPPLIER MODAL (Image 10 layout + Mandatory Portal Login) */}
      {modalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setModalOpen(false)}
        >
          <form
            onSubmit={(e) => void handleSave(e)}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
                  <Building2 className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[15.5px] font-semibold text-ink">
                    {editing ? `Edit supplier: ${editing.name}` : "Add supplier"}
                  </h2>
                  <p className="text-xs text-muted">
                    Add a retail vendor and provision their Supplier Portal login in one step.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="cursor-pointer rounded-lg p-1 text-muted hover:bg-surface-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* SUPPLIER */}
            <div className="space-y-3">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Supplier</p>
              <div>
                <label className="block text-xs font-semibold text-ink">Supplier name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Metro Wholesale Distributors"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>

              <div className="flex items-center justify-between rounded-xl border border-line bg-bg px-3.5 py-2.5">
                <div>
                  <p className="text-xs font-semibold text-ink">Active</p>
                  <p className="text-[11px] text-muted">Inactive suppliers are hidden when creating purchase orders.</p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isActive}
                  onClick={() => setIsActive((v) => !v)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                    isActive ? "bg-emerald-500" : "border border-line bg-surface-muted"
                  }`}
                >
                  <span
                    className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                      isActive ? "translate-x-5.5" : "translate-x-1"
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* CONTACT */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Contact</p>
                {!editing && createLogin ? (
                  <span className="text-[11px] font-medium text-muted">
                    Phone or Email required (at least one)
                  </span>
                ) : null}
              </div>
              <div>
                <label className="block text-xs font-semibold text-ink">Contact person</label>
                <input
                  type="text"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  placeholder="Account manager or sales contact"
                  className="mt-1 h-10 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    Phone {!editing && createLogin && !email.trim() ? <span className="text-muted font-normal">(or Email)</span> : ""}
                  </label>
                  <div className="relative mt-1">
                    <Phone className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                    <input
                      type="tel"
                      aria-invalid={Boolean(contactError)}
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        if (contactError) setContactError(null);
                      }}
                      placeholder="9876543210"
                      className={`h-10 w-full rounded-xl border bg-bg pl-8.5 pr-3 text-xs text-ink outline-none focus:border-accent ${
                        contactError ? "border-danger" : "border-line"
                      }`}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink">
                    Email {!editing && createLogin && !phone.trim() ? <span className="text-muted font-normal">(or Phone)</span> : ""}
                  </label>
                  <div className="relative mt-1">
                    <Mail className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                    <input
                      type="email"
                      aria-invalid={Boolean(contactError)}
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        if (contactError) setContactError(null);
                      }}
                      placeholder="orders@vendor.com"
                      className={`h-10 w-full rounded-xl border bg-bg pl-8.5 pr-3 text-xs text-ink outline-none focus:border-accent ${
                        contactError ? "border-danger" : "border-line"
                      }`}
                    />
                  </div>
                </div>
              </div>
              {contactError ? (
                <p className="text-[11.5px] font-medium text-danger">{contactError}</p>
              ) : null}
            </div>

            {/* SUPPLIER PORTAL LOGIN (Q1: Default ON for new suppliers) */}
            <div className="space-y-3 rounded-xl border border-accent/25 bg-accent-soft/35 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="h-4 w-4 text-accent" />
                  <div>
                    <p className="text-xs font-semibold text-ink">
                      {editing ? "Reset Supplier Portal Password" : "Create Supplier Portal Login"}
                    </p>
                    <p className="text-[11px] text-muted">
                      Supplier signs in at <span className="font-mono">/login</span> using Phone + Password or Email + Password.
                    </p>
                  </div>
                </div>
                {!editing ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={createLogin}
                    onClick={() => {
                      setCreateLogin((v) => !v);
                      setContactError(null);
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition ${
                      createLogin ? "bg-accent" : "border border-line bg-surface-muted"
                    }`}
                  >
                    <span
                      className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow transition ${
                        createLogin ? "translate-x-5.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                ) : null}
              </div>

              {createLogin || editing ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-ink">
                      {editing ? "New password (optional)" : "Password *"}
                    </label>
                    <div className="relative mt-1">
                      <input
                        type={showPass ? "text" : "password"}
                        required={!editing && createLogin}
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={editing ? "Leave blank to keep current" : "Min 6 characters"}
                        className="h-10 w-full rounded-xl border border-line bg-surface pl-3 pr-9 text-xs text-ink outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 cursor-pointer text-muted hover:text-ink"
                      >
                        {showPass ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-ink">
                      {editing ? "Confirm new password" : "Confirm password *"}
                    </label>
                    <input
                      type={showPass ? "text" : "password"}
                      required={(!editing && createLogin) || password.length > 0}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter password"
                      className="mt-1 h-10 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                    />
                  </div>
                </div>
              ) : null}
            </div>

            {/* NOTES */}
            <div className="space-y-1">
              <p className="text-[10.5px] font-bold uppercase tracking-wider text-muted">Notes</p>
              <textarea
                rows={2}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Payment terms, delivery days, minimum order..."
                className="w-full rounded-xl border border-line bg-bg px-3 py-2 text-xs text-ink outline-none focus:border-accent"
              />
              <p className="text-right text-[10.5px] text-muted">{notes.length}/2000</p>
            </div>

            {/* COLLAPSIBLE ADVANCED TAX, KYC & BANK */}
            <div className="rounded-xl border border-line bg-bg">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-ink"
              >
                <span>Tax, KYC &amp; Bank Details (Optional)</span>
                {showAdvanced ? <ChevronUp className="h-4 w-4 text-muted" /> : <ChevronDown className="h-4 w-4 text-muted" />}
              </button>
              {showAdvanced ? (
                <div className="grid grid-cols-2 gap-3 border-t border-line p-3.5">
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">GSTIN</label>
                    <input
                      type="text"
                      value={gstin}
                      onChange={(e) => setGstin(e.target.value)}
                      placeholder="29ABCDE1234F1Z5"
                      className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs uppercase text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">PAN</label>
                    <input
                      type="text"
                      value={pan}
                      onChange={(e) => setPan(e.target.value)}
                      placeholder="ABCDE1234F"
                      className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs uppercase text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Payment Terms</label>
                    <input
                      type="text"
                      value={paymentTerms}
                      onChange={(e) => setPaymentTerms(e.target.value)}
                      placeholder="Net 15 / Immediate"
                      className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Lead Time (Days)</label>
                    <input
                      type="number"
                      min="0"
                      value={leadTimeDays}
                      onChange={(e) => setLeadTimeDays(e.target.value)}
                      placeholder="3"
                      className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 text-xs tabular-nums text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">Bank Account #</label>
                    <input
                      type="text"
                      value={bankAccount}
                      onChange={(e) => setBankAccount(e.target.value)}
                      placeholder="Account number"
                      className="mt-1 h-9 w-full rounded-lg border border-line bg-surface px-2.5 font-mono text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label className="block text-[11.5px] font-semibold text-ink">IFSC / UPI ID</label>
                    <div className="mt-1 flex gap-1.5">
                      <input
                        type="text"
                        value={bankIfsc}
                        onChange={(e) => setBankIfsc(e.target.value)}
                        placeholder="IFSC"
                        className="h-9 w-1/2 rounded-lg border border-line bg-surface px-2 font-mono text-xs uppercase text-ink"
                      />
                      <input
                        type="text"
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        placeholder="vendor@upi"
                        className="h-9 w-1/2 rounded-lg border border-line bg-surface px-2 text-xs text-ink"
                      />
                    </div>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-line pt-4">
              <Button type="button" variant="secondary" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save"}
              </Button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Supplier Permissions Modal */}
      <SupplierPermissionsModal
        supplierId={permTarget?.id ?? null}
        supplierName={permTarget?.name ?? ""}
        onClose={() => setPermTarget(null)}
      />

      {/* Delete Confirmation Modal */}
      {deleteTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-xs"
          onClick={() => setDeleteTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-2xl space-y-4"
          >
            <h3 className="text-base font-semibold text-ink">Delete {deleteTarget.name}?</h3>
            <p className="text-xs text-muted">
              This removes the supplier from your active vendor directory. Existing historical purchase orders and ledger entries are preserved.
            </p>
            <div className="flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
                Cancel
              </Button>
              <Button variant="secondary" disabled={deleting} onClick={() => void handleDelete()} className="border-rose-300 bg-rose-600 text-white hover:bg-rose-700">
                {deleting ? "Deleting..." : "Delete"}
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
