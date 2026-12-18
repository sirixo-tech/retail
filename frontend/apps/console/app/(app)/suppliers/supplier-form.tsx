"use client";

import {
  ArrowLeft,
  Building2,
  Check,
  CreditCard,
  ExternalLink,
  FileCheck2,
  KeyRound,
  Mail,
  MapPin,
  Phone,
  RefreshCw,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { notify } from "@selfx/ui";

export type SupplierFormValues = {
  name: string;
  legal_name: string;
  trade_name: string;
  supplier_code: string;
  category: string;
  supplier_type: string;
  onboarding_status: string;
  status: string;
  tax_registration_type: string;
  gstin: string;
  pan: string;
  msme_number: string;
  fssai_number: string;
  website: string;
  kyc_document_ref: string;
  contact_name: string;
  contact_designation: string;
  phone: string;
  alternate_phone: string;
  whatsapp_number: string;
  email: string;
  accounts_email: string;
  preferred_notify_channel: string;
  address_line1: string;
  address_line2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  dispatch_address: string;
  payment_terms: string;
  lead_time_days: string;
  min_order_rupees: string;
  moq_note: string;
  currency: string;
  bank_account_holder: string;
  bank_name: string;
  bank_branch: string;
  bank_account_number: string;
  bank_ifsc: string;
  bank_account_type: string;
  upi_id: string;
  swift_code: string;
  payment_methods: string[];
  login_email: string;
  login_password: string;
};

export const EMPTY_SUPPLIER_FORM: SupplierFormValues = {
  name: "",
  legal_name: "",
  trade_name: "",
  supplier_code: "",
  category: "",
  supplier_type: "distributor",
  onboarding_status: "approved",
  status: "active",
  tax_registration_type: "regular",
  gstin: "",
  pan: "",
  msme_number: "",
  fssai_number: "",
  website: "",
  kyc_document_ref: "",
  contact_name: "",
  contact_designation: "",
  phone: "",
  alternate_phone: "",
  whatsapp_number: "",
  email: "",
  accounts_email: "",
  preferred_notify_channel: "both",
  address_line1: "",
  address_line2: "",
  city: "",
  state: "",
  postal_code: "",
  country: "India",
  dispatch_address: "",
  payment_terms: "Net 15",
  lead_time_days: "3",
  min_order_rupees: "",
  moq_note: "",
  currency: "INR",
  bank_account_holder: "",
  bank_name: "",
  bank_branch: "",
  bank_account_number: "",
  bank_ifsc: "",
  bank_account_type: "current",
  upi_id: "",
  swift_code: "",
  payment_methods: ["bank_transfer"],
  login_email: "",
  login_password: "",
};

type StepId = "identity" | "tax" | "contacts" | "address" | "banking" | "portal";

const STEPS: { id: StepId; label: string; subtitle: string; icon: typeof Building2 }[] = [
  { id: "identity", label: "Company & Identity", subtitle: "Name, type, category & status", icon: Building2 },
  { id: "tax", label: "Tax & KYC", subtitle: "GSTIN, PAN, MSME & FSSAI", icon: FileCheck2 },
  { id: "contacts", label: "Contacts & Alerts", subtitle: "Primary contact, phone & email", icon: Phone },
  { id: "address", label: "Address & Dispatch", subtitle: "Billing & warehouse origin", icon: MapPin },
  { id: "banking", label: "Commercial & Banking", subtitle: "Terms, lead time, bank & UPI", icon: CreditCard },
  { id: "portal", label: "Supplier Portal Access", subtitle: "Login credentials & invite", icon: KeyRound },
];

const PAYMENT_METHOD_OPTIONS = [
  { id: "bank_transfer", label: "NEFT / RTGS / IMPS" },
  { id: "upi", label: "UPI" },
  { id: "cheque", label: "Cheque" },
  { id: "cash", label: "Cash" },
  { id: "credit_line", label: "Credit Line" },
];

function getCsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.split("=")[1] || "",
  );
}

export function SupplierForm({
  mode,
  supplierId,
  initialValues,
}: {
  mode: "create" | "edit";
  supplierId?: string;
  initialValues?: Partial<SupplierFormValues>;
}) {
  const router = useRouter();
  const [form, setForm] = useState<SupplierFormValues>({
    ...EMPTY_SUPPLIER_FORM,
    ...initialValues,
  });
  const [activeStep, setActiveStep] = useState<StepId>("identity");
  const [saving, setSaving] = useState(false);

  const set = (key: keyof SupplierFormValues, value: string) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const togglePaymentMethod = (method: string) => {
    setForm((prev) => {
      const has = prev.payment_methods.includes(method);
      const next = has
        ? prev.payment_methods.filter((m) => m !== method)
        : [...prev.payment_methods, method];
      return { ...prev, payment_methods: next.length ? next : [method] };
    });
  };

  const stepComplete: Record<StepId, boolean> = {
    identity: Boolean(form.name.trim()),
    tax: Boolean(form.gstin.trim() || form.pan.trim() || form.tax_registration_type === "unregistered"),
    contacts: Boolean(form.phone.trim() || form.email.trim()),
    address: Boolean(form.city.trim() || form.address_line1.trim()),
    banking: Boolean(form.bank_account_number.trim() || form.upi_id.trim() || form.payment_terms.trim()),
    portal: Boolean((form.login_email || form.email).trim()),
  };
  const completedCount = Object.values(stepComplete).filter(Boolean).length;
  const currentStepIdx = STEPS.findIndex((s) => s.id === activeStep);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) {
      setActiveStep("identity");
      notify.error("Supplier display name is required.");
      return;
    }
    setSaving(true);
    try {
      await fetch("/sanctum/csrf-cookie", { credentials: "include" }).catch(() => null);
      const payload = {
        name: form.name.trim(),
        legal_name: form.legal_name.trim() || null,
        trade_name: form.trade_name.trim() || null,
        supplier_code: form.supplier_code.trim() || null,
        category: form.category.trim() || null,
        supplier_type: form.supplier_type || "general",
        onboarding_status: form.onboarding_status || "approved",
        status: form.status || "active",
        tax_registration_type: form.tax_registration_type || null,
        gstin: form.gstin.trim().toUpperCase() || null,
        pan: form.pan.trim().toUpperCase() || null,
        msme_number: form.msme_number.trim() || null,
        fssai_number: form.fssai_number.trim() || null,
        website: form.website.trim() || null,
        kyc_document_ref: form.kyc_document_ref.trim() || null,
        contact_name: form.contact_name.trim() || null,
        contact_designation: form.contact_designation.trim() || null,
        phone: form.phone.trim() || null,
        alternate_phone: form.alternate_phone.trim() || null,
        whatsapp_number: form.whatsapp_number.trim() || null,
        email: form.email.trim() || null,
        accounts_email: form.accounts_email.trim() || null,
        preferred_notify_channel: form.preferred_notify_channel || "email",
        address_line1: form.address_line1.trim() || null,
        address_line2: form.address_line2.trim() || null,
        city: form.city.trim() || null,
        state: form.state.trim() || null,
        postal_code: form.postal_code.trim() || null,
        country: form.country.trim() || "India",
        dispatch_address: form.dispatch_address.trim() || null,
        payment_terms: form.payment_terms.trim() || null,
        lead_time_days: form.lead_time_days ? Number(form.lead_time_days) : null,
        min_order_paise: form.min_order_rupees ? Math.round(Number(form.min_order_rupees) * 100) : null,
        moq_note: form.moq_note.trim() || null,
        currency: form.currency || "INR",
        bank_account_holder: form.bank_account_holder.trim() || null,
        bank_name: form.bank_name.trim() || null,
        bank_branch: form.bank_branch.trim() || null,
        bank_account_number: form.bank_account_number.trim() || null,
        bank_ifsc: form.bank_ifsc.trim().toUpperCase() || null,
        bank_account_type: form.bank_account_type || null,
        upi_id: form.upi_id.trim() || null,
        swift_code: form.swift_code.trim().toUpperCase() || null,
        payment_methods: form.payment_methods,
        login_email: (form.login_email || form.email).trim() || null,
        login_password: form.login_password.trim() || null,
      };

      const url = mode === "edit" && supplierId ? `/api/v1/suppliers/${supplierId}` : "/api/v1/suppliers";
      const res = await fetch(url, {
        method: mode === "edit" ? "PUT" : "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-XSRF-TOKEN": getCsrfToken(),
        },
        body: JSON.stringify(payload),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) {
        notify.error(json?.error?.message || json?.message || "Could not save supplier.");
        setSaving(false);
        return;
      }
      notify.success(mode === "edit" ? "Supplier updated." : "Supplier created.");
      const id = json?.data?.id || supplierId;
      router.push(id ? `/suppliers/${id}` : "/suppliers");
      router.refresh();
    } catch {
      notify.error("Network error while saving supplier.");
      setSaving(false);
    }
  }

  const inputCls =
    "h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] font-normal text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15";
  const labelCls = "mb-1.5 block text-[13px] font-medium text-ink";

  const formattedAddress = [form.address_line1, form.city, form.state, form.postal_code].filter(Boolean).join(", ");

  return (
    <form onSubmit={onSubmit} className="space-y-6 pb-10">
      {/* Top Back Link (matching Add Location / Add Franchise) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/suppliers"
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition hover:text-ink"
        >
          <ArrowLeft size={14} />
          All Suppliers
        </Link>
      </div>

      {/* Top Hero Header (matching Add Location / Add Franchise) */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3.5">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent text-accent-ink shadow-sm">
            <Building2 size={22} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] font-semibold tracking-tight text-ink leading-tight">
                {form.name.trim() || (mode === "edit" ? "Edit supplier" : "New supplier")}
              </h1>
              <span className="inline-flex items-center rounded-md border border-accent/25 bg-accent/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-accent">
                {form.supplier_type.replace(/_/g, " ")}
              </span>
            </div>
            <p className="mt-0.5 text-[13px] text-muted">
              {mode === "edit"
                ? "Update supplier identity, GST/KYC compliance, banking terms, and Supplier Portal credentials."
                : "Onboard a new distributor, brand, or wholesale vendor with GST/KYC records, settlement terms, and Supplier Portal access."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/suppliers/dashboard"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <Building2 size={14} className="text-muted" />
            Supplier Dashboard
          </Link>
        </div>
      </div>

      {/* Two Column Main Body (matching Add Location / Add Franchise) */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_330px] items-start">
        {/* Left Stacked Form Cards */}
        <div className="space-y-5">
          {/* Card 1: Company & Identity */}
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3 pb-1">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                <Building2 size={16} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Company &amp; Business Identity</h2>
                <p className="text-[12.5px] text-muted">
                  Core supplier profile used across Purchase Orders, GRNs, Consignment Settlements, and Reports.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>
                  Supplier Display Name <span className="text-rose-500">*</span>
                </label>
                <input
                  required
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  placeholder="e.g. Bharat Fresh Distributors"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Supplier Code</label>
                <input
                  value={form.supplier_code}
                  onChange={(e) => set("supplier_code", e.target.value)}
                  placeholder="Auto-generated if blank (e.g. SUP-001)"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Registered Legal Name</label>
                <input
                  value={form.legal_name}
                  onChange={(e) => set("legal_name", e.target.value)}
                  placeholder="As per GST certificate"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Trade / Brand Name</label>
                <input
                  value={form.trade_name}
                  onChange={(e) => set("trade_name", e.target.value)}
                  placeholder="Commercial brand name"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Primary Product Category</label>
                <input
                  value={form.category}
                  onChange={(e) => set("category", e.target.value)}
                  placeholder="e.g. Grocery, Beverages, Apparel, Electronics"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Supplier Type</label>
                <select
                  value={form.supplier_type}
                  onChange={(e) => set("supplier_type", e.target.value)}
                  className={inputCls}
                >
                  <option value="distributor">Authorized Distributor</option>
                  <option value="manufacturer">Manufacturer / Brand</option>
                  <option value="wholesaler">Wholesaler</option>
                  <option value="consignment">Consignment / Vendor-Owned Partner</option>
                  <option value="importer">Importer</option>
                  <option value="general">General Supplier</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Onboarding / KYC Status</label>
                <select
                  value={form.onboarding_status}
                  onChange={(e) => set("onboarding_status", e.target.value)}
                  className={inputCls}
                >
                  <option value="approved">Approved &amp; Verified</option>
                  <option value="pending">Pending KYC Review</option>
                  <option value="review">Under Compliance Review</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Account Status</label>
                <select
                  value={form.status}
                  onChange={(e) => set("status", e.target.value)}
                  className={inputCls}
                >
                  <option value="active">Active</option>
                  <option value="inactive">Inactive / Paused</option>
                </select>
              </div>
            </div>
          </div>

          {/* Card 2: Tax Registrations & KYC */}
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3 pb-1">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                <FileCheck2 size={16} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Tax Registrations &amp; KYC Compliance</h2>
                <p className="text-[12.5px] text-muted">
                  Statutory GSTIN, PAN, MSME, and FSSAI details required for ITC reconciliation and audit trails.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Tax Registration Type</label>
                <select
                  value={form.tax_registration_type}
                  onChange={(e) => set("tax_registration_type", e.target.value)}
                  className={inputCls}
                >
                  <option value="regular">GST Regular</option>
                  <option value="composition">GST Composition</option>
                  <option value="unregistered">Unregistered / Small Vendor</option>
                  <option value="overseas">Overseas / Import</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>GSTIN</label>
                <input
                  value={form.gstin}
                  onChange={(e) => set("gstin", e.target.value.toUpperCase())}
                  placeholder="29ABCDE1234F1Z5"
                  maxLength={15}
                  className={`${inputCls} font-mono uppercase`}
                />
              </div>
              <div>
                <label className={labelCls}>PAN Number</label>
                <input
                  value={form.pan}
                  onChange={(e) => set("pan", e.target.value.toUpperCase())}
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  className={`${inputCls} font-mono uppercase`}
                />
              </div>
              <div>
                <label className={labelCls}>MSME / Udyam Number</label>
                <input
                  value={form.msme_number}
                  onChange={(e) => set("msme_number", e.target.value)}
                  placeholder="UDYAM-KA-01-0000000"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>FSSAI License (Food &amp; FMCG)</label>
                <input
                  value={form.fssai_number}
                  onChange={(e) => set("fssai_number", e.target.value)}
                  placeholder="14-digit FSSAI number"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>KYC Document Reference / Link</label>
                <input
                  value={form.kyc_document_ref}
                  onChange={(e) => set("kyc_document_ref", e.target.value)}
                  placeholder="Agreement # or drive URL"
                  className={inputCls}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Company Website</label>
                <input
                  value={form.website}
                  onChange={(e) => set("website", e.target.value)}
                  placeholder="https://supplier-domain.com"
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          {/* Card 3: Contact Person & Dispatch Alerts */}
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3 pb-1">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                <Phone size={16} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Contact Person &amp; Dispatch Notifications</h2>
                <p className="text-[12.5px] text-muted">
                  Used for automated PO dispatches, quotation requests, and Supplier Portal OTP sign-in.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Primary Contact Name</label>
                <input
                  value={form.contact_name}
                  onChange={(e) => set("contact_name", e.target.value)}
                  placeholder="e.g. Rajesh Verma"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Designation / Role</label>
                <input
                  value={form.contact_designation}
                  onChange={(e) => set("contact_designation", e.target.value)}
                  placeholder="e.g. Key Account Manager"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Primary Phone Number</label>
                <input
                  value={form.phone}
                  onChange={(e) => set("phone", e.target.value)}
                  placeholder="+91 98765 43210"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>WhatsApp Number</label>
                <input
                  value={form.whatsapp_number}
                  onChange={(e) => set("whatsapp_number", e.target.value)}
                  placeholder="For instant PO WhatsApp alerts"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Primary Email</label>
                <input
                  type="email"
                  value={form.email}
                  onChange={(e) => set("email", e.target.value)}
                  placeholder="orders@supplier.com"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Accounts / Billing Email</label>
                <input
                  type="email"
                  value={form.accounts_email}
                  onChange={(e) => set("accounts_email", e.target.value)}
                  placeholder="accounts@supplier.com"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Alternate Phone</label>
                <input
                  value={form.alternate_phone}
                  onChange={(e) => set("alternate_phone", e.target.value)}
                  placeholder="Backup dispatch desk number"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Preferred PO Notification Channel</label>
                <select
                  value={form.preferred_notify_channel}
                  onChange={(e) => set("preferred_notify_channel", e.target.value)}
                  className={inputCls}
                >
                  <option value="both">Email + WhatsApp</option>
                  <option value="email">Email Only</option>
                  <option value="whatsapp">WhatsApp Only</option>
                </select>
              </div>
            </div>
          </div>

          {/* Card 4: Registered Address & Dispatch Origin */}
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3 pb-1">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                <MapPin size={16} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Registered Address &amp; Dispatch Origin</h2>
                <p className="text-[12.5px] text-muted">
                  Billing office address and dispatch warehouse location for interstate GST &amp; logistics planning.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className={labelCls}>Address Line 1</label>
                <input
                  value={form.address_line1}
                  onChange={(e) => set("address_line1", e.target.value)}
                  placeholder="Building, street, industrial area"
                  className={inputCls}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Address Line 2</label>
                <input
                  value={form.address_line2}
                  onChange={(e) => set("address_line2", e.target.value)}
                  placeholder="Landmark, locality"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>City</label>
                <input
                  value={form.city}
                  onChange={(e) => set("city", e.target.value)}
                  placeholder="Bengaluru"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>State</label>
                <input
                  value={form.state}
                  onChange={(e) => set("state", e.target.value)}
                  placeholder="Karnataka"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Postal / PIN Code</label>
                <input
                  value={form.postal_code}
                  onChange={(e) => set("postal_code", e.target.value)}
                  placeholder="560001"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Country</label>
                <input
                  value={form.country}
                  onChange={(e) => set("country", e.target.value)}
                  placeholder="India"
                  className={inputCls}
                />
              </div>
              <div className="sm:col-span-2">
                <label className={labelCls}>Dispatch Warehouse Address (If different)</label>
                <textarea
                  rows={2}
                  value={form.dispatch_address}
                  onChange={(e) => set("dispatch_address", e.target.value)}
                  placeholder="Optional dispatch godown / fulfillment hub address"
                  className="w-full rounded-xl border border-line bg-surface p-3 text-[13.5px] font-normal text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                />
              </div>
            </div>
          </div>

          {/* Card 5: Commercial Terms & Settlement Banking */}
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3 pb-1">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                <CreditCard size={16} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Commercial Terms &amp; Settlement Banking</h2>
                <p className="text-[12.5px] text-muted">
                  Payment terms, delivery SLA lead time, minimum order value, and bank/UPI payout details.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className={labelCls}>Payment Terms</label>
                <select
                  value={form.payment_terms}
                  onChange={(e) => set("payment_terms", e.target.value)}
                  className={inputCls}
                >
                  <option value="Immediate">Immediate / On Delivery</option>
                  <option value="Net 7">Net 7 Days</option>
                  <option value="Net 15">Net 15 Days</option>
                  <option value="Net 30">Net 30 Days</option>
                  <option value="Net 45">Net 45 Days</option>
                  <option value="Net 60">Net 60 Days</option>
                </select>
              </div>
              <div>
                <label className={labelCls}>Delivery Lead Time (Days)</label>
                <input
                  type="number"
                  min={0}
                  value={form.lead_time_days}
                  onChange={(e) => set("lead_time_days", e.target.value)}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Minimum Order Value (₹)</label>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={form.min_order_rupees}
                  onChange={(e) => set("min_order_rupees", e.target.value)}
                  placeholder="0.00"
                  className={inputCls}
                />
              </div>
            </div>

            <div>
              <span className={labelCls}>Accepted Settlement Methods</span>
              <div className="mt-1.5 flex flex-wrap gap-2">
                {PAYMENT_METHOD_OPTIONS.map((pm) => {
                  const active = form.payment_methods.includes(pm.id);
                  return (
                    <button
                      key={pm.id}
                      type="button"
                      onClick={() => togglePaymentMethod(pm.id)}
                      className={`rounded-xl border px-3.5 py-2 text-[12px] font-semibold transition cursor-pointer ${
                        active
                          ? "border-accent bg-accent/10 text-accent"
                          : "border-line bg-surface text-muted hover:text-ink"
                      }`}
                    >
                      {pm.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Account Holder Name</label>
                <input
                  value={form.bank_account_holder}
                  onChange={(e) => set("bank_account_holder", e.target.value)}
                  placeholder="Beneficiary name"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Bank Name</label>
                <input
                  value={form.bank_name}
                  onChange={(e) => set("bank_name", e.target.value)}
                  placeholder="e.g. HDFC Bank"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>Account Number</label>
                <input
                  value={form.bank_account_number}
                  onChange={(e) => set("bank_account_number", e.target.value)}
                  placeholder="Account number"
                  className={`${inputCls} font-mono`}
                />
              </div>
              <div>
                <label className={labelCls}>IFSC Code</label>
                <input
                  value={form.bank_ifsc}
                  onChange={(e) => set("bank_ifsc", e.target.value.toUpperCase())}
                  placeholder="HDFC0001234"
                  className={`${inputCls} font-mono uppercase`}
                />
              </div>
              <div>
                <label className={labelCls}>UPI ID (Optional)</label>
                <input
                  value={form.upi_id}
                  onChange={(e) => set("upi_id", e.target.value)}
                  placeholder="supplier@okhdfcbank"
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>MOQ / Commercial Note</label>
                <input
                  value={form.moq_note}
                  onChange={(e) => set("moq_note", e.target.value)}
                  placeholder="e.g. Free delivery above ₹10,000"
                  className={inputCls}
                />
              </div>
            </div>
          </div>

          {/* Card 6: Supplier Portal Access */}
          <div className="rounded-2xl border border-line bg-surface p-5 sm:p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3 pb-1">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-surface-muted text-muted border border-line">
                <KeyRound size={16} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Supplier Portal Access</h2>
                <p className="text-[12.5px] text-muted">
                  Suppliers can sign in at /login using their registered phone number or email address and password.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className={labelCls}>Portal Login Email</label>
                <input
                  type="email"
                  value={form.login_email}
                  onChange={(e) => set("login_email", e.target.value)}
                  placeholder={form.email || "Defaults to primary email"}
                  className={inputCls}
                />
              </div>
              <div>
                <label className={labelCls}>
                  {mode === "edit" ? "Reset Portal Password (Optional)" : "Portal Password (Optional)"}
                </label>
                <input
                  type="password"
                  value={form.login_password}
                  onChange={(e) => set("login_password", e.target.value)}
                  placeholder="Leave blank if using Invite Link / OTP"
                  className={inputCls}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right Sticky Live Preview Column (matching Add Location / Add Franchise) */}
        <div className="space-y-3 lg:sticky lg:top-6">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted">Live Preview</div>

            <div className="flex items-center gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-ink shadow-2xs">
                <Building2 size={18} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[15px] font-semibold text-ink">
                  {form.name.trim() || "Untitled supplier"}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <span className="inline-flex items-center rounded bg-accent/10 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase text-accent border border-accent/20">
                    {form.supplier_type.replace(/_/g, " ")}
                  </span>
                  {form.supplier_code ? (
                    <span className="font-mono text-[11px] text-muted">· {form.supplier_code.toUpperCase()}</span>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="space-y-2.5 border-t border-line pt-3.5 text-[12.5px] text-muted">
              <div className="flex items-start gap-2">
                <MapPin size={14} className="mt-0.5 shrink-0 text-faint" />
                <span>{formattedAddress || "No address yet"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Phone size={14} className="shrink-0 text-faint" />
                <span>{form.phone || "No phone added"}</span>
              </div>
              <div className="flex items-center gap-2">
                <Mail size={14} className="shrink-0 text-faint" />
                <span className="truncate">{form.email || "No email added"}</span>
              </div>

              <div className="rounded-xl border border-line bg-surface-muted/50 p-3 space-y-1 text-[12px]">
                <div className="font-semibold text-ink">
                  Terms: {form.payment_terms || "Net 15"} · Lead {form.lead_time_days || "3"}d
                </div>
                <div className="font-mono text-[11px] text-muted truncate">
                  GSTIN: {form.gstin || "Pending"}
                </div>
                <div className="text-ink">
                  Portal: <span className="font-mono text-[11px]">{form.login_email || form.email || "Invite / OTP"}</span>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 text-[12px]">
                <span className="text-muted">Readiness</span>
                <span className="font-semibold text-ink">
                  {completedCount} of {STEPS.length} sections
                </span>
              </div>
            </div>
          </div>

          <Link
            href="/login"
            target="_blank"
            className="flex items-center justify-between rounded-2xl border border-line bg-surface px-4 py-3 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <span>Supplier Login Page (/login)</span>
            <ExternalLink size={14} className="text-accent" />
          </Link>
        </div>
      </div>

      {/* Sticky Bottom Save Bar (matching Add Location / Add Franchise) */}
      <div className="sticky bottom-4 z-20 flex flex-col gap-3 rounded-2xl border border-line bg-surface/95 px-5 py-3.5 shadow-lg backdrop-blur-md sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
            <Building2 size={16} />
          </div>
          <div>
            <div className="text-[13.5px] font-semibold text-ink">
              {form.name.trim() || (mode === "edit" ? "Update supplier" : "Untitled supplier")}
            </div>
            <div className="text-[12px] text-muted">
              {mode === "edit"
                ? "Update supplier profile, compliance, and portal access"
                : "Creates supplier account, compliance record, and Supplier Portal access"}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5">
          <Link
            href="/suppliers"
            className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink transition hover:bg-surface-muted"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-accent px-5 text-[13px] font-semibold text-accent-ink shadow-xs transition hover:opacity-95 cursor-pointer disabled:opacity-60"
          >
            {saving ? (
              <>
                <RefreshCw size={14} className="animate-spin" />
                Saving...
              </>
            ) : (
              <>
                <Check size={14} />
                {mode === "edit" ? "Save supplier" : "Onboard supplier"}
              </>
            )}
          </button>
        </div>
      </div>
    </form>
  );
}
