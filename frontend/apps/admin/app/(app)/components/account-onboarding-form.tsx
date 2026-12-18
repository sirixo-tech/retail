"use client";

import {
  Button,
  ErrorStateBanner,
  FieldError,
  InfoTooltip,
  focusFirstInvalidField,
  mapServerValidationErrors,
  notify,
  useBrandConfig,
  useUnsavedChanges,
  type FieldErrors,
} from "@selfx/ui";
import {
  Building2,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  CreditCard,
  Eye,
  EyeOff,
  Globe,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  ShieldCheck,
  Store,
  Upload,
  User,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { api, extractApiError, warmCsrf } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

type PlanPriceItem = {
  cycle: string;
  amount_paise: number;
  compare_at_paise?: number | null;
  trial_days?: number;
};

type CatalogPlan = {
  id?: string;
  code: string;
  name: string;
  description?: string;
  target_kind?: "single_store" | "organization" | string;
  prices: PlanPriceItem[];
  limits: { key: string; name: string; value: number }[];
  features: { key: string; name: string; enabled: boolean }[];
};

type BillingMode = "organization_pays" | "vendor_pays" | "hybrid";

const BILLING_MODES: {
  id: BillingMode;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    id: "organization_pays",
    label: "Organization pays",
    shortLabel: "Organization pays",
    description: "Parent organization plan covers all linked member stores.",
  },
  {
    id: "vendor_pays",
    label: "Member stores pay",
    shortLabel: "Member stores pay",
    description: "Each linked store subscribes and pays for its own plan.",
  },
  {
    id: "hybrid",
    label: "Hybrid billing",
    shortLabel: "Hybrid billing",
    description: "Shared org plan paired with optional per-store add-on plans.",
  },
];

function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function getPriceForCycle(
  plan: CatalogPlan | undefined,
  cycle: "monthly" | "yearly",
): PlanPriceItem | undefined {
  if (!plan?.prices?.length) return undefined;
  const targets = cycle === "yearly" ? ["annual", "yearly"] : ["monthly"];
  return (
    plan.prices.find((p) => targets.includes(p.cycle)) ??
    plan.prices.find((p) => p.cycle === "monthly") ??
    plan.prices[0]
  );
}

function formatPaiseWhole(amountPaise: number): string {
  const rupees = amountPaise / 100;
  return `₹${rupees.toLocaleString("en-IN", {
    maximumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
  })}`;
}

export function AccountOnboardingForm({ mode }: { mode: "store" | "organization" }) {
  const isOrg = mode === "organization";
  const router = useRouter();
  const brand = useBrandConfig();
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const listHref = isOrg ? "/organizations" : "/tenants";
  const listLabel = isOrg ? "Organizations" : "Stores";
  const pageTitle = isOrg ? "Onboard an organization" : "Onboard a store";
  const pageSubtitle = isOrg
    ? "Create the corporate workspace, choose billing coverage and plan, and provision the owner account."
    : "Create the store workspace, assign a plan, and provision the owner — they can sign in immediately.";
  const entityNoun = isOrg ? "Organization" : "Store";
  const urlPathPrefix = isOrg ? "org" : "store";

  // Plans catalog
  const [plans, setPlans] = useState<CatalogPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<{
    message: string;
    code?: string;
    requestId?: string;
  } | null>(null);

  // Form fields (100% mapped to POST /api/v1/platform/tenants & /logo)
  const [businessName, setBusinessName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [legalTouched, setLegalTouched] = useState(false);
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [phone, setPhone] = useState("");
  const [gstin, setGstin] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);

  const [cycle, setCycle] = useState<"monthly" | "yearly">(isOrg ? "yearly" : "monthly");
  const [planCode, setPlanCode] = useState("");
  const [billingMode, setBillingMode] = useState<BillingMode>("organization_pays");

  const [ownerName, setOwnerName] = useState("");
  const [ownerEmail, setOwnerEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);

  const isDirty = Boolean(
    businessName.trim() ||
      legalName.trim() ||
      slug.trim() ||
      phone.trim() ||
      gstin.trim() ||
      ownerName.trim() ||
      ownerEmail.trim() ||
      password ||
      confirmPassword ||
      logoFile,
  );
  const { markClean } = useUnsavedChanges(isDirty && !submitting, pageTitle);

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError(null);
    try {
      const targetKind = isOrg ? "organization" : "single_store";
      const res = await api<{ data?: CatalogPlan[] }>(
        `/api/v1/platform/plans?target_kind=${targetKind}`,
      );
      const raw = res.data ?? [];
      const filtered = raw.filter((plan) =>
        isOrg
          ? plan.target_kind === "organization" ||
            plan.features.some((f) => f.key === "module.multi_store" && f.enabled)
          : plan.target_kind !== "organization",
      );
      setPlans(filtered);
      setPlanCode((current) => {
        if (current && filtered.some((p) => p.code === current)) return current;
        return filtered[0]?.code ?? "";
      });
    } catch (err) {
      setPlansError(extractApiError(err, "Could not load subscription plans."));
    } finally {
      setPlansLoading(false);
    }
  }, [isOrg]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  useEffect(() => {
    if (!logoFile) {
      setLogoPreview(null);
      return;
    }
    const url = URL.createObjectURL(logoFile);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logoFile]);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.code === planCode) ?? plans[0],
    [plans, planCode],
  );
  const selectedPrice = useMemo(
    () => getPriceForCycle(selectedPlan, cycle),
    [selectedPlan, cycle],
  );

  // Max yearly savings % across visible plans for the SAVE pill
  const maxYearlySavingsPct = useMemo(() => {
    let best = 0;
    for (const plan of plans) {
      const monthly = plan.prices.find((p) => p.cycle === "monthly");
      const annual = plan.prices.find((p) => p.cycle === "annual" || p.cycle === "yearly");
      if (monthly && annual && monthly.amount_paise > 0 && annual.amount_paise > 0) {
        const baseline = monthly.amount_paise * 12;
        if (baseline > annual.amount_paise) {
          const pct = Math.round(((baseline - annual.amount_paise) / baseline) * 100);
          if (pct > best) best = pct;
        }
      }
    }
    return best;
  }, [plans]);

  function clearError(key: string) {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleBusinessNameChange(val: string) {
    setBusinessName(val);
    clearError("business_name");
    if (!legalTouched) {
      setLegalName(val);
    }
    if (!slugTouched) {
      setSlug(slugify(val));
      clearError("slug");
    }
  }

  function handleSlugChange(val: string) {
    setSlugTouched(true);
    setSlug(val.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 40));
    clearError("slug");
  }

  function handleLogoSelect(file: File | null) {
    if (!file) {
      setLogoFile(null);
      return;
    }
    const allowed = ["image/png", "image/jpeg", "image/webp"];
    if (!allowed.includes(file.type)) {
      notify.error("Please select a PNG, JPG, or WEBP image for the logo.");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      notify.error("Logo must be 2 MB or smaller.");
      return;
    }
    setLogoFile(file);
  }

  function generateSecurePassword() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%";
    let generated = "";
    for (let i = 0; i < 12; i++) {
      generated += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    setPassword(generated);
    setConfirmPassword(generated);
    setShowPassword(true);
    clearError("password");
    clearError("confirm_password");
  }

  // Live readiness checks for summary rail
  const readinessItems = useMemo(() => {
    const trimmedSlug = slug.trim();
    const slugValid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedSlug);
    const emailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail.trim());
    return [
      { key: "business_name", label: `${entityNoun} name`, done: businessName.trim().length > 0 },
      { key: "slug", label: "Valid URL slug", done: slugValid },
      { key: "plan_code", label: "Subscription plan", done: Boolean(planCode) },
      { key: "owner_name", label: "Owner full name", done: ownerName.trim().length > 0 },
      { key: "email", label: "Valid owner email", done: emailValid },
      { key: "password", label: "Password (8+ chars)", done: password.length >= 8 },
      {
        key: "confirm_password",
        label: "Passwords match",
        done: password.length >= 8 && password === confirmPassword,
      },
    ];
  }, [businessName, slug, planCode, ownerName, ownerEmail, password, confirmPassword, entityNoun]);

  const missingItems = useMemo(
    () => readinessItems.filter((item) => !item.done),
    [readinessItems],
  );
  const isReady = missingItems.length === 0;

  function validateForm(): FieldErrors {
    const errors: FieldErrors = {};
    const trimmedName = businessName.trim();
    const trimmedSlug = slug.trim().toLowerCase();
    const trimmedEmail = ownerEmail.trim();
    const trimmedGstin = gstin.trim().toUpperCase();

    if (!trimmedName) {
      errors.business_name = `Enter the ${entityNoun.toLowerCase()} name.`;
    }
    if (!trimmedSlug) {
      errors.slug = "Enter a URL slug.";
    } else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(trimmedSlug)) {
      errors.slug = "Use lowercase letters, numbers, and single hyphens only (no leading or trailing hyphen).";
    }
    if (trimmedGstin && trimmedGstin.length !== 15) {
      errors.gstin = "GSTIN must be 15 characters (or leave blank).";
    }
    if (!planCode) {
      errors.plan_code = "Select a subscription plan.";
    }
    if (!ownerName.trim()) {
      errors.owner_name = "Enter the owner's full name.";
    }
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = "Enter a valid owner email address.";
    }
    if (password.length < 8) {
      errors.password = "Password must be at least 8 characters.";
    }
    if (confirmPassword !== password) {
      errors.confirm_password = "Passwords do not match.";
    }
    return errors;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstInvalidField(errors, "Please complete all required onboarding fields.");
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      await warmCsrf();
      const payload: Record<string, unknown> = {
        business_name: businessName.trim(),
        legal_name: legalName.trim() || businessName.trim(),
        slug: slug.trim().toLowerCase(),
        owner_name: ownerName.trim(),
        email: ownerEmail.trim().toLowerCase(),
        password,
        phone: phone.trim() || null,
        gstin: gstin.trim() ? gstin.trim().toUpperCase() : null,
        kind: isOrg ? "organization" : "single_store",
        plan_code: planCode,
        cycle,
      };
      if (isOrg) {
        payload.billing_mode = billingMode;
      }

      const created = await api<{ data?: { id?: string } }>("/api/v1/platform/tenants", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify(payload),
      });

      const createdId = created.data?.id;
      if (logoFile && createdId) {
        try {
          const formData = new FormData();
          formData.append("logo", logoFile);
          await api(`/api/v1/platform/tenants/${createdId}/logo`, {
            method: "POST",
            body: formData,
          });
        } catch {
          notify.warning(
            `${entityNoun} created, but logo upload failed. You can upload it from the ${entityNoun.toLowerCase()} profile.`,
          );
        }
      }

      markClean();
      notify.success(
        `${entityNoun} "${businessName.trim()}" provisioned and ready for sign-in.`,
      );
      router.push(createdId ? `${listHref}/${createdId}` : listHref);
    } catch (err) {
      const mapped = mapServerValidationErrors(
        err,
        `Could not create the ${entityNoun.toLowerCase()}. Please review the highlighted fields.`,
      );
      setFieldErrors(mapped);
    } finally {
      setSubmitting(false);
    }
  }

  const trialDays = selectedPrice?.trial_days ?? 0;
  const planSummaryPrice = !selectedPrice
    ? "No price"
    : selectedPrice.amount_paise === 0
      ? `Free / ${cycle === "yearly" ? "year" : "month"}`
      : `${formatPaiseWhole(selectedPrice.amount_paise)} / ${cycle === "yearly" ? "year" : "month"}`;
  const activeBillingModeObj = BILLING_MODES.find((b) => b.id === billingMode) ?? BILLING_MODES[0];

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6 pb-12">
      {/* Breadcrumb bar matching reference layout */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-muted"
      >
        <Link href={listHref} className="transition hover:text-ink">
          {listLabel}
        </Link>
        <ChevronRight size={13} className="text-faint" />
        <span className="font-semibold text-ink">{pageTitle}</span>
      </nav>

      {/* Executive Page Header */}
      <AdminPageHeader
        icon={isOrg ? Building2 : Store}
        iconClass={isOrg ? "bg-sky-600 text-white" : "bg-accent text-accent-ink"}
        title={pageTitle}
        subtitle={pageSubtitle}
      />

      {/* Two-Column Executive Layout (Form Left + Sticky Summary Right) */}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_328px] lg:items-start">
        {/* LEFT COLUMN — Structured Section Cards */}
        <div className="space-y-5 min-w-0">
          {/* CARD 1: Store / Organization Details */}
          <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                {isOrg ? <Building2 size={16} /> : <Store size={16} />}
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">{entityNoun}</h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  {isOrg
                    ? "Corporate trade name, legal entity identity, and public directory URL."
                    : "Public retail name, legal identity, and customer online storefront URL."}
                </p>
              </div>
            </div>

            <div className="space-y-4">
              {/* Name */}
              <div>
                <label
                  htmlFor="business_name"
                  className="block text-[12.5px] font-semibold text-ink"
                >
                  {entityNoun} name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="business_name"
                  name="business_name"
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => handleBusinessNameChange(e.target.value)}
                  placeholder={isOrg ? "e.g. Spencer's Retail Network" : "e.g. Urban Basket Mart"}
                  className={`mt-1.5 h-10 w-full rounded-xl border bg-surface px-3.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:ring-2 ${
                    fieldErrors.business_name
                      ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/15"
                      : "border-line focus:border-accent focus:ring-accent/15"
                  }`}
                />
                <FieldError message={fieldErrors.business_name} />
              </div>

              {/* URL Slug with live storefront domain preview */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="slug"
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink"
                  >
                    <span>URL slug</span>
                    <span className="text-rose-500">*</span>
                    <InfoTooltip
                      content={
                        isOrg
                          ? "Unique web address slug used for the organization's public store directory and links."
                          : "Unique web address slug used for this store's online storefront and customer ordering links."
                      }
                    />
                  </label>
                  {slugTouched && businessName.trim() ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSlugTouched(false);
                        setSlug(slugify(businessName));
                        clearError("slug");
                      }}
                      className="cursor-pointer text-[11.5px] font-medium text-accent hover:underline"
                    >
                      Auto-fill from name
                    </button>
                  ) : null}
                </div>
                <div
                  className={`mt-1.5 flex h-10 items-center overflow-hidden rounded-xl border bg-surface transition focus-within:ring-2 ${
                    fieldErrors.slug
                      ? "border-rose-400 focus-within:border-rose-500 focus-within:ring-rose-500/15"
                      : "border-line focus-within:border-accent focus-within:ring-accent/15"
                  }`}
                >
                  <span className="flex h-full shrink-0 items-center gap-1.5 border-r border-line bg-surface-muted/70 px-3 font-mono text-[12px] text-muted">
                    <Globe size={13} className="text-faint" />
                    <span>
                      {brand.storefront_domain}/{urlPathPrefix}/
                    </span>
                  </span>
                  <input
                    id="slug"
                    name="slug"
                    type="text"
                    required
                    value={slug}
                    onChange={(e) => handleSlugChange(e.target.value)}
                    placeholder={isOrg ? "spencers-retail" : "urban-basket"}
                    className="h-full min-w-0 flex-1 bg-transparent px-3 font-mono text-[13px] text-ink placeholder:text-faint outline-none"
                  />
                </div>
                <FieldError message={fieldErrors.slug} />
              </div>

              {/* Legal Name + Contact Phone */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="legal_name"
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink"
                  >
                    <span>Legal entity name</span>
                    <span className="text-[11px] font-normal text-faint">(optional)</span>
                    <InfoTooltip content="Registered business name printed on tax invoices and GST receipts. Defaults to the trade name if left unchanged." />
                  </label>
                  <input
                    id="legal_name"
                    name="legal_name"
                    type="text"
                    value={legalName}
                    onChange={(e) => {
                      setLegalTouched(true);
                      setLegalName(e.target.value);
                      clearError("legal_name");
                    }}
                    placeholder={
                      isOrg ? "e.g. Spencer's Retail Pvt Ltd" : "e.g. Urban Basket Retail Pvt Ltd"
                    }
                    className="mt-1.5 h-10 w-full rounded-xl border border-line bg-surface px-3.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                  />
                  <FieldError message={fieldErrors.legal_name} />
                </div>

                <div>
                  <label
                    htmlFor="phone"
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink"
                  >
                    <span>Contact phone</span>
                    <span className="text-[11px] font-normal text-faint">(optional)</span>
                  </label>
                  <div className="relative mt-1.5">
                    <Phone
                      size={14}
                      className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-faint"
                    />
                    <input
                      id="phone"
                      name="phone"
                      type="tel"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value);
                        clearError("phone");
                      }}
                      placeholder="+91 98765 43210"
                      className="h-10 w-full rounded-xl border border-line bg-surface pr-3.5 pl-9.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:border-accent focus:ring-2 focus:ring-accent/15"
                    />
                  </div>
                  <FieldError message={fieldErrors.phone} />
                </div>
              </div>

              {/* GSTIN + Optional Logo */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="gstin"
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink"
                  >
                    <span>GSTIN / Tax ID</span>
                    <span className="text-[11px] font-normal text-faint">(optional)</span>
                  </label>
                  <input
                    id="gstin"
                    name="gstin"
                    type="text"
                    maxLength={15}
                    value={gstin}
                    onChange={(e) => {
                      setGstin(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""));
                      clearError("gstin");
                    }}
                    placeholder="29AAAAA0000A1Z5"
                    className={`mt-1.5 h-10 w-full rounded-xl border bg-surface px-3.5 font-mono text-[13px] uppercase text-ink placeholder:text-faint outline-none transition focus:ring-2 ${
                      fieldErrors.gstin
                        ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/15"
                        : "border-line focus:border-accent focus:ring-accent/15"
                    }`}
                  />
                  <FieldError message={fieldErrors.gstin} />
                </div>

                <div>
                  <label className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                    <span>{entityNoun} logo</span>
                    <span className="text-[11px] font-normal text-faint">(optional)</span>
                  </label>
                  <div className="mt-1.5 flex h-10 items-center gap-2.5 rounded-xl border border-line bg-surface px-2.5">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => handleLogoSelect(e.target.files?.[0] ?? null)}
                    />
                    {logoPreview ? (
                      <>
                        <img
                          src={logoPreview}
                          alt="Selected logo preview"
                          className="size-6.5 shrink-0 rounded-lg border border-line object-cover"
                        />
                        <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium text-ink">
                          {logoFile?.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setLogoFile(null);
                            if (logoInputRef.current) logoInputRef.current.value = "";
                          }}
                          title="Remove logo"
                          aria-label="Remove logo"
                          className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted transition hover:bg-surface-muted hover:text-ink"
                        >
                          <X size={13} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => logoInputRef.current?.click()}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 text-[12.5px] text-muted transition hover:text-ink"
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <ImageIcon size={14} className="shrink-0 text-faint" />
                          <span>PNG, JPG, or WEBP (max 2 MB)</span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-ink">
                          <Upload size={11} />
                          Browse
                        </span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </section>

          {/* CARD 2: Plan & Billing (plus Billing Mode for Organizations) */}
          <section
            data-field="plan_code"
            className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5"
          >
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                {isOrg ? <CreditCard size={16} /> : <Layers size={16} />}
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">
                  {isOrg ? "Billing mode & plan" : "Plan & trial"}
                </h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  {isOrg
                    ? "Choose how member stores are billed and assign an organization subscription tier."
                    : "Choose the subscription tier and billing cycle. Plan trial periods apply automatically."}
                </p>
              </div>
            </div>

            {/* Organization Billing Mode Selector */}
            {isOrg ? (
              <div className="space-y-2.5">
                <label className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-ink">
                  <span>Organization billing mode</span>
                  <InfoTooltip content="Controls whether linked stores share the organization's master subscription or pay independently." />
                </label>
                <div className="grid gap-3 sm:grid-cols-3">
                  {BILLING_MODES.map((opt) => {
                    const active = billingMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setBillingMode(opt.id)}
                        className={`relative flex cursor-pointer flex-col rounded-xl border p-3.5 text-left transition ${
                          active
                            ? "border-accent bg-accent-soft/45 ring-1 ring-accent"
                            : "border-line bg-surface hover:border-accent/40"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-semibold text-ink">{opt.label}</span>
                          <span
                            className={`grid size-4.5 shrink-0 place-items-center rounded-full border transition ${
                              active
                                ? "border-accent bg-accent text-accent-ink"
                                : "border-line bg-surface"
                            }`}
                          >
                            {active ? <Check size={11} strokeWidth={2.8} /> : null}
                          </span>
                        </div>
                        <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Monthly / Yearly Toggle Pill matching Reference Image */}
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex items-center rounded-xl border border-line bg-surface-muted/80 p-1">
                <button
                  type="button"
                  onClick={() => setCycle("monthly")}
                  className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                    cycle === "monthly"
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  Monthly
                </button>
                <button
                  type="button"
                  onClick={() => setCycle("yearly")}
                  className={`cursor-pointer rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold transition ${
                    cycle === "yearly"
                      ? "bg-surface text-ink shadow-2xs"
                      : "text-muted hover:text-ink"
                  }`}
                >
                  Yearly
                </button>
              </div>
              {maxYearlySavingsPct > 0 ? (
                <span className="inline-flex items-center rounded-full bg-accent-soft px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-accent-strong">
                  Save up to {maxYearlySavingsPct}%
                </span>
              ) : null}
            </div>

            {/* Plans Loading / Error / Grid */}
            {plansError ? (
              <ErrorStateBanner
                title="Could not load subscription plans"
                message={plansError.message}
                code={plansError.code}
                requestId={plansError.requestId}
                onRetry={() => void loadPlans()}
                retrying={plansLoading}
              />
            ) : plansLoading ? (
              <div
                className={`grid gap-3.5 ${isOrg ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}
              >
                {(isOrg ? [1, 2] : [1, 2, 3]).map((i) => (
                  <div
                    key={i}
                    className="h-44 animate-pulse rounded-2xl border border-line bg-surface-muted/50 p-4"
                  />
                ))}
              </div>
            ) : plans.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-[13px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                {isOrg
                  ? "No active organization plans are configured yet. Create or activate an organization plan under Billing › Plans first."
                  : "No active store plans are configured yet. Create or activate a store plan under Billing › Plans first."}
              </div>
            ) : (
              <div
                className={`grid gap-3.5 pt-1 ${
                  plans.length === 2 ? "sm:grid-cols-2" : "sm:grid-cols-3"
                }`}
              >
                {plans.map((plan) => {
                  const selected = plan.code === planCode;
                  const price = getPriceForCycle(plan, cycle);
                  const isFree = price ? price.amount_paise === 0 : false;
                  const planTrialDays = price?.trial_days ?? 0;
                  const isPopular =
                    (!isOrg && plan.code === "professional") ||
                    (isOrg && plans.length > 1 && plan.code === "enterprise");

                  const highlights = [
                    ...plan.limits
                      .filter((l) =>
                        ["limit.stores", "limit.staff", "limit.products"].includes(l.key),
                      )
                      .map(
                        (l) =>
                          `${l.name}: ${l.value < 0 ? "Unlimited" : l.value.toLocaleString("en-IN")}`,
                      ),
                    ...plan.features
                      .filter((f) => f.enabled)
                      .slice(0, 2)
                      .map((f) => f.name),
                  ].slice(0, 4);

                  return (
                    <button
                      key={plan.code}
                      type="button"
                      onClick={() => {
                        setPlanCode(plan.code);
                        clearError("plan_code");
                      }}
                      className={`relative flex cursor-pointer flex-col justify-between rounded-2xl border p-4 text-left transition ${
                        selected
                          ? "border-accent bg-accent-soft/30 ring-1 ring-accent shadow-xs"
                          : "border-line bg-surface hover:border-accent/45"
                      }`}
                    >
                      {isPopular ? (
                        <span className="absolute -top-2.5 left-4 rounded-full border border-accent/25 bg-accent-soft px-2.5 py-0.5 text-[10.5px] font-semibold text-accent-strong">
                          Popular
                        </span>
                      ) : null}

                      <div>
                        {/* Title + Trial badge + Radio circle */}
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="text-[14px] font-semibold text-ink">
                              {plan.name}
                            </span>
                            {planTrialDays > 0 ? (
                              <span className="inline-flex items-center rounded-md bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-accent-strong">
                                {planTrialDays} days free
                              </span>
                            ) : null}
                          </div>

                          <span
                            className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border transition ${
                              selected
                                ? "border-accent bg-accent text-accent-ink"
                                : "border-line bg-surface"
                            }`}
                          >
                            {selected ? <Check size={12} strokeWidth={2.8} /> : null}
                          </span>
                        </div>

                        {/* Price display */}
                        <div className="mt-3 flex flex-wrap items-baseline gap-1.5">
                          <span className="num text-[22px] font-bold tracking-tight text-ink">
                            {price
                              ? isFree
                                ? "Free"
                                : formatPaiseWhole(price.amount_paise)
                              : "—"}
                          </span>
                          {price && !isFree ? (
                            <span className="text-[12px] font-medium text-muted">
                              /{cycle === "yearly" ? "year" : "month"}
                            </span>
                          ) : null}
                          {price?.compare_at_paise &&
                          price.compare_at_paise > price.amount_paise ? (
                            <span className="num ml-1 text-[11.5px] text-faint line-through">
                              {formatPaiseWhole(price.compare_at_paise)}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Included limits & features */}
                      {highlights.length > 0 ? (
                        <ul className="mt-4 space-y-1.5 border-t border-line/70 pt-3 text-[11.5px] text-muted">
                          {highlights.map((line) => (
                            <li key={line} className="flex items-start gap-1.5">
                              <Check
                                size={12}
                                className="mt-0.5 shrink-0 text-accent"
                                strokeWidth={2.4}
                              />
                              <span className="leading-snug">{line}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
            <FieldError message={fieldErrors.plan_code} />

            {/* Real trial policy caption derived from selected plan */}
            {selectedPlan ? (
              <div className="flex items-center gap-2 rounded-xl border border-line/80 bg-bg/70 px-3.5 py-2.5 text-[12px] text-muted">
                <Clock size={14} className="shrink-0 text-accent" />
                <span>
                  {trialDays > 0 ? (
                    <>
                      <strong className="font-semibold text-ink">{selectedPlan.name}</strong>{" "}
                      automatically starts with a{" "}
                      <strong className="font-semibold text-ink">
                        {trialDays}-day free trial
                      </strong>
                      . Paid billing begins after the trial concludes.
                    </>
                  ) : (
                    <>
                      <strong className="font-semibold text-ink">{selectedPlan.name}</strong>{" "}
                      activates immediately on the{" "}
                      <strong className="font-semibold text-ink">
                        {cycle === "yearly" ? "annual" : "monthly"}
                      </strong>{" "}
                      cycle (platform default trial rules apply if configured in General Settings).
                    </>
                  )}
                </span>
              </div>
            ) : null}
          </section>

          {/* CARD 3: Owner Account */}
          <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
            <div className="flex items-start gap-3">
              <div className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-bg text-muted">
                <User size={16} />
              </div>
              <div>
                <h2 className="text-[15px] font-semibold text-ink">Owner account</h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Primary administrator login for the{" "}
                  {isOrg ? "organization console" : "store console"}.
                </p>
              </div>
            </div>

            <div className="space-y-4">
              {/* Owner Full Name */}
              <div>
                <label
                  htmlFor="owner_name"
                  className="block text-[12.5px] font-semibold text-ink"
                >
                  Owner full name <span className="text-rose-500">*</span>
                </label>
                <input
                  id="owner_name"
                  name="owner_name"
                  type="text"
                  required
                  value={ownerName}
                  onChange={(e) => {
                    setOwnerName(e.target.value);
                    clearError("owner_name");
                  }}
                  placeholder={isOrg ? "e.g. Ananya Shah" : "e.g. Ramesh Kumar"}
                  className={`mt-1.5 h-10 w-full rounded-xl border bg-surface px-3.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:ring-2 ${
                    fieldErrors.owner_name
                      ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/15"
                      : "border-line focus:border-accent focus:ring-accent/15"
                  }`}
                />
                <FieldError message={fieldErrors.owner_name} />
              </div>

              {/* Owner Email + Password */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="email"
                    className="block text-[12.5px] font-semibold text-ink"
                  >
                    Owner email <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative mt-1.5">
                    <Mail
                      size={14}
                      className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-faint"
                    />
                    <input
                      id="email"
                      name="email"
                      type="email"
                      required
                      value={ownerEmail}
                      onChange={(e) => {
                        setOwnerEmail(e.target.value);
                        clearError("email");
                      }}
                      placeholder={isOrg ? "admin@yourorg.com" : "owner@yourstore.com"}
                      className={`h-10 w-full rounded-xl border bg-surface pr-3.5 pl-9.5 text-[13.5px] text-ink placeholder:text-faint outline-none transition focus:ring-2 ${
                        fieldErrors.email
                          ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/15"
                          : "border-line focus:border-accent focus:ring-accent/15"
                      }`}
                    />
                  </div>
                  <FieldError message={fieldErrors.email} />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="password"
                      className="text-[12.5px] font-semibold text-ink"
                    >
                      Password <span className="text-rose-500">*</span>
                    </label>
                    <button
                      type="button"
                      onClick={generateSecurePassword}
                      className="inline-flex cursor-pointer items-center gap-1 text-[11.5px] font-semibold text-accent hover:underline"
                    >
                      <KeyRound size={11} />
                      Generate
                    </button>
                  </div>
                  <div className="relative mt-1.5">
                    <Lock
                      size={14}
                      className="pointer-events-none absolute top-1/2 left-3.5 -translate-y-1/2 text-faint"
                    />
                    <input
                      id="password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        clearError("password");
                      }}
                      placeholder="Min. 8 characters"
                      className={`h-10 w-full rounded-xl border bg-surface pr-10 pl-9.5 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none transition focus:ring-2 ${
                        fieldErrors.password
                          ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/15"
                          : "border-line focus:border-accent focus:ring-accent/15"
                      }`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      title={showPassword ? "Hide password" : "Show password"}
                      aria-label={showPassword ? "Hide password" : "Show password"}
                      className="absolute top-1/2 right-3 -translate-y-1/2 cursor-pointer text-muted transition hover:text-ink"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  <FieldError message={fieldErrors.password} />
                </div>
              </div>

              {/* Confirm Password */}
              <div>
                <label
                  htmlFor="confirm_password"
                  className="block text-[12.5px] font-semibold text-ink"
                >
                  Confirm password <span className="text-rose-500">*</span>
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="confirm_password"
                    name="confirm_password"
                    type={showPassword ? "text" : "password"}
                    required
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      clearError("confirm_password");
                    }}
                    placeholder="Re-enter password"
                    className={`h-10 w-full rounded-xl border bg-surface px-3.5 pr-10 font-mono text-[13px] text-ink placeholder:font-sans placeholder:text-faint outline-none transition focus:ring-2 ${
                      fieldErrors.confirm_password ||
                      (confirmPassword.length > 0 && confirmPassword !== password)
                        ? "border-rose-400 focus:border-rose-500 focus:ring-rose-500/15"
                        : "border-line focus:border-accent focus:ring-accent/15"
                    }`}
                  />
                  {confirmPassword.length >= 8 && confirmPassword === password ? (
                    <CheckCircle2
                      size={16}
                      className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-ok"
                    />
                  ) : null}
                </div>
                <FieldError
                  message={
                    fieldErrors.confirm_password ??
                    (confirmPassword.length > 0 && confirmPassword !== password
                      ? "Passwords do not match."
                      : undefined)
                  }
                />
                <p className="mt-1.5 text-[11.5px] text-muted">
                  The owner can sign in immediately and will be prompted to set a personal
                  password on their first login.
                </p>
              </div>
            </div>
          </section>

          {/* Bottom Provisioning Info Strip (Matches Reference Image Bottom Callout) */}
          <div className="flex items-start gap-2.5 rounded-2xl border border-sky-200/80 bg-sky-50/70 px-4 py-3 text-[12.5px] text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-200">
            <ShieldCheck
              size={16}
              className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400"
            />
            <span>
              {isOrg
                ? "A default headquarters branch, owner role, centralized permissions, and organization directory are created automatically."
                : "A default branch, Counter 1, Main Warehouse, invoice numbering series, owner role, and storefront are created automatically."}
            </span>
          </div>

          {/* Primary Action Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <Link
              href={listHref}
              className="inline-flex h-10 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              Cancel
            </Link>

            <Button
              type="submit"
              disabled={submitting || plans.length === 0}
              className="h-10 gap-2 px-5"
            >
              {submitting ? (
                <>
                  <RefreshCw size={14} className="animate-spin" />
                  <span>Provisioning {entityNoun.toLowerCase()}...</span>
                </>
              ) : (
                <>
                  <Check size={15} />
                  <span>Create {entityNoun}</span>
                </>
              )}
            </Button>
          </div>
        </div>

        {/* RIGHT COLUMN — Sticky Onboarding Summary Card */}
        <aside className="lg:sticky lg:top-20">
          <div className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-5">
            <div>
              <h2 className="text-[15px] font-semibold text-ink">Onboarding summary</h2>
              <p className="mt-0.5 text-[12.5px] text-muted">Review before creating</p>
            </div>

            <dl className="space-y-4 text-[13px]">
              {/* Entity */}
              <div>
                <dt className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                  {entityNoun}
                </dt>
                <dd className="mt-1 flex items-center gap-2 font-semibold text-ink">
                  {logoPreview ? (
                    <img
                      src={logoPreview}
                      alt=""
                      className="size-5 shrink-0 rounded-md border border-line object-cover"
                    />
                  ) : null}
                  <span className="truncate">{businessName.trim() || "—"}</span>
                </dd>
              </div>

              {/* URL Slug */}
              <div>
                <dt className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                  URL slug
                </dt>
                <dd className="mt-1 font-mono text-[12.5px] font-medium text-ink break-all">
                  {slug.trim() || (isOrg ? "organization" : "store")}
                </dd>
                <p className="mt-0.5 truncate font-mono text-[11px] text-faint">
                  /{urlPathPrefix}/{slug.trim() || "your-slug"}
                </p>
              </div>

              {/* Billing Mode (Org only) */}
              {isOrg ? (
                <div>
                  <dt className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                    Billing mode
                  </dt>
                  <dd className="mt-1 font-semibold text-ink">
                    {activeBillingModeObj.shortLabel}
                  </dd>
                </div>
              ) : null}

              {/* Plan */}
              <div>
                <dt className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                  Plan
                </dt>
                <dd className="mt-1 font-semibold text-ink">
                  {selectedPlan ? `${selectedPlan.name} · ${planSummaryPrice}` : "—"}
                </dd>
              </div>

              {/* Trial */}
              <div>
                <dt className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                  Trial
                </dt>
                <dd className="mt-1 font-medium text-ink">
                  {trialDays > 0 ? `${trialDays} days free` : "No trial"}
                </dd>
              </div>

              {/* Owner */}
              <div>
                <dt className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                  Owner
                </dt>
                <dd className="mt-1 font-medium text-ink truncate">
                  {ownerName.trim() || "—"}
                </dd>
              </div>

              {/* Login Email */}
              <div>
                <dt className="text-[10.5px] font-bold uppercase tracking-wider text-faint">
                  Login email
                </dt>
                <dd className="mt-1 font-medium text-ink break-all">
                  {ownerEmail.trim() || "—"}
                </dd>
              </div>
            </dl>

            {/* Readiness Indicator + Quick Submit */}
            <div className="border-t border-line pt-4 space-y-3">
              {isReady ? (
                <div className="flex items-center gap-2 text-[12.5px] font-semibold text-ok">
                  <CheckCircle2 size={15} className="shrink-0" />
                  <span>Ready to create {entityNoun.toLowerCase()}</span>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2 text-[12.5px] font-medium text-muted">
                    <Clock size={14} className="shrink-0 text-faint" />
                    <span>Complete required fields</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {missingItems.map((item) => (
                      <span
                        key={item.key}
                        className="inline-flex items-center rounded-md border border-line bg-bg px-2 py-0.5 text-[11px] font-medium text-muted"
                      >
                        {item.label}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <Button
                type="submit"
                disabled={submitting || !isReady || plans.length === 0}
                className="h-9.5 w-full justify-center gap-1.5"
              >
                {submitting ? (
                  <>
                    <RefreshCw size={13} className="animate-spin" />
                    <span>Creating...</span>
                  </>
                ) : (
                  <>
                    <Check size={14} />
                    <span>Create {entityNoun}</span>
                  </>
                )}
              </Button>
            </div>
          </div>
        </aside>
      </div>
    </form>
  );
}
