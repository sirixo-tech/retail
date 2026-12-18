"use client";

import {
  Button,
  DEFAULT_BRAND_CONFIG,
  HeaderKpiChips,
  StatusBadge,
  notify,
} from "@selfx/ui";
import {
  Activity,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileUp,
  Globe,
  KeyRound,
  Lock,
  Palette,
  RefreshCw,
  Server,
  ShieldCheck,
  Store,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

function SectionCard({
  icon,
  iconClass,
  title,
  description,
  headerRight,
  children,
}: {
  icon?: ReactNode;
  iconClass?: string;
  title?: string;
  description?: string;
  headerRight?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
      {title || description || headerRight ? (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line/70 pb-3.5">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            {icon ? (
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-xl border ${
                  iconClass || "border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
                }`}
              >
                {icon}
              </span>
            ) : null}
            <div className="min-w-0 flex-1">
              {title ? <h2 className="text-[14.5px] font-semibold text-ink">{title}</h2> : null}
              {description ? <p className="mt-0.5 text-[12.5px] text-muted">{description}</p> : null}
            </div>
          </div>
          {headerRight ? <div className="shrink-0">{headerRight}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

type LicensePayload = {
  deployment_mode: string;
  release_channel: string;
  license: {
    valid: boolean;
    status: string;
    reason?: string | null;
    payload?: Record<string, unknown> | null;
    limits?: Record<string, unknown>;
    modules?: string[];
    expires_at?: string | null;
    grace_ends_at?: string | null;
  };
  heartbeat_preview?: Record<string, unknown>;
  brand: Record<string, unknown>;
};

const KNOWN_PLATFORM_MODULES = [
  { key: "pos", label: "POS Billing" },
  { key: "inventory", label: "Inventory & FIFO" },
  { key: "storefront", label: "Online Storefront" },
  { key: "purchases", label: "Procurement & GRN" },
  { key: "custom_domain", label: "Custom Domains" },
  { key: "ai", label: "AI Tools & Vision" },
  { key: "delivery", label: "Driver & Delivery" },
  { key: "hrm", label: "Staff & HRM" },
];

export default function PlatformLicenseAndWhiteLabelPage() {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<LicensePayload | null>(null);
  const [licenseKey, setLicenseKey] = useState("");
  const [savingLicense, setSavingLicense] = useState(false);
  const [showKeyForm, setShowKeyForm] = useState(false);
  const [showRawJson, setShowRawJson] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  // Platform white-label brand form
  const [appName, setAppName] = useState("");
  const [shortName, setShortName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [domain, setDomain] = useState("");
  const [storefrontDomain, setStorefrontDomain] = useState("");
  const [supportEmail, setSupportEmail] = useState("");
  const [supportUrl, setSupportUrl] = useState("");
  const [logoLightUrl, setLogoLightUrl] = useState("");
  const [logoDarkUrl, setLogoDarkUrl] = useState("");
  const [faviconUrl, setFaviconUrl] = useState("");
  const [invoiceFooter, setInvoiceFooter] = useState("");
  const [poweredByVisible, setPoweredByVisible] = useState(true);
  const [savingBrand, setSavingBrand] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: LicensePayload }>("/api/v1/platform/license");
      const d = res.data;
      setData(d);
      const b = d.brand ?? {};
      setAppName(String(b.app_name ?? ""));
      setShortName(String(b.short_name ?? ""));
      setLegalName(String(b.legal_name ?? ""));
      setDomain(String(b.domain ?? ""));
      setStorefrontDomain(String(b.storefront_domain ?? ""));
      setSupportEmail(String(b.support_email ?? ""));
      setSupportUrl(String(b.support_url ?? ""));
      setLogoLightUrl(String(b.logo_light_url ?? ""));
      setLogoDarkUrl(String(b.logo_dark_url ?? ""));
      setFaviconUrl(String(b.favicon_url ?? ""));
      setInvoiceFooter(String(b.invoice_footer ?? ""));
      setPoweredByVisible(b.powered_by_visible !== false);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not load license status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const keyFormatValid = useMemo(() => {
    const trimmed = licenseKey.trim();
    if (!trimmed) return false;
    const parts = trimmed.split(".");
    return parts.length === 2 && parts[0]!.length > 12 && parts[1]!.length > 16;
  }, [licenseKey]);

  async function handleLicenseFile(file: File | null) {
    if (!file) return;
    try {
      const text = (await file.text()).trim();
      setLicenseKey(text);
      notify.info(`Loaded ${file.name}. Click Verify & Install Key to validate signature.`);
    } catch {
      notify.error("Could not read license file.");
    }
  }

  async function saveLicense(e: React.FormEvent) {
    e.preventDefault();
    if (!licenseKey.trim()) {
      notify.error("Paste a signed Ed25519 license key token.");
      return;
    }
    setSavingLicense(true);
    try {
      await api("/api/v1/platform/license", {
        method: "PUT",
        body: JSON.stringify({ license_key: licenseKey.trim() }),
      });
      notify.success("License verified & installed (Ed25519 signature valid).");
      setLicenseKey("");
      setShowKeyForm(false);
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "License verification failed");
    } finally {
      setSavingLicense(false);
    }
  }

  async function saveBrand(e: React.FormEvent) {
    e.preventDefault();
    setSavingBrand(true);
    try {
      await api("/api/v1/platform/brand", {
        method: "PUT",
        body: JSON.stringify({
          app_name: appName.trim() || null,
          short_name: shortName.trim() || null,
          legal_name: legalName.trim() || null,
          domain: domain.trim() || null,
          storefront_domain: storefrontDomain.trim() || null,
          support_email: supportEmail.trim() || null,
          support_url: supportUrl.trim() || null,
          logo_light_url: logoLightUrl.trim() || null,
          logo_dark_url: logoDarkUrl.trim() || null,
          favicon_url: faviconUrl.trim() || null,
          invoice_footer: invoiceFooter.trim() || null,
          powered_by_visible: poweredByVisible,
        }),
      });
      notify.success("Platform white-label branding updated.");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not update branding");
    } finally {
      setSavingBrand(false);
    }
  }

  const isLicensedMode = data?.deployment_mode === "licensed";
  const licenseValid = Boolean(data?.license.valid);
  const licensedModules = data?.license.modules ?? ["*"];
  const hasWildcardModules = licensedModules.includes("*");
  const heartbeat = (data?.heartbeat_preview ?? {}) as Record<string, unknown>;
  const limits = (data?.license.limits ?? {}) as Record<string, unknown>;

  return (
    <div className="min-w-0 max-w-full space-y-6 pb-16">
      <AdminPageHeader
        icon={KeyRound}
        iconClass="bg-accent text-accent-ink"
        title="License & White-Label"
        subtitle="Manage Dedicated Edition Ed25519 cryptographic keys, offline entitlements, and full-instance white-label branding."
        pills={
          data ? (
            <HeaderKpiChips
              chips={[
                {
                  label: "Edition",
                  value: isLicensedMode ? "Licensed" : "Multi-Tenant SaaS",
                  tone: isLicensedMode ? "accent" : "info",
                },
                {
                  label: "Signature",
                  value: licenseValid ? "Verified" : data.license.status,
                  tone: licenseValid ? "ok" : "danger",
                },
                {
                  label: "Channel",
                  value: data.release_channel,
                  tone: "neutral",
                },
              ]}
            />
          ) : undefined
        }
        actions={
          <Button variant="secondary" onClick={() => void load()} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
            Refresh
          </Button>
        }
      />

      {loading ? (
        <SectionCard>
          <div className="flex items-center gap-3 py-10 text-sm text-muted">
            <RefreshCw size={16} className="animate-spin text-accent" />
            Loading license &amp; white-label configuration...
          </div>
        </SectionCard>
      ) : (
        <>
          {/* Top 4-Card Operational Posture Strip (Multi-Color Semantic Hierarchy) */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            <div className="rounded-2xl border border-sky-200/85 bg-sky-50/45 p-4 dark:border-sky-900/60 dark:bg-sky-950/20">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-300">
                  Deployment Edition
                </span>
                <Server size={15} className="text-sky-600 dark:text-sky-400" />
              </div>
              <div className="mt-2 text-[17px] font-semibold text-ink">
                {isLicensedMode ? "Dedicated Licensed" : "Multi-Tenant SaaS"}
              </div>
              <div className="mt-0.5 text-[11.5px] text-muted">
                {isLicensedMode
                  ? "Single-client self-hosted instance"
                  : "Shared cloud hosting multiple stores"}
              </div>
            </div>

            <div
              className={`rounded-2xl border p-4 ${
                licenseValid
                  ? "border-emerald-200/85 bg-emerald-50/45 dark:border-emerald-900/60 dark:bg-emerald-950/20"
                  : "border-rose-200/85 bg-rose-50/50 dark:border-rose-900/60 dark:bg-rose-950/20"
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`text-[11px] font-semibold uppercase tracking-wider ${
                    licenseValid
                      ? "text-emerald-700 dark:text-emerald-300"
                      : "text-rose-700 dark:text-rose-300"
                  }`}
                >
                  Ed25519 Verification
                </span>
                <ShieldCheck
                  size={15}
                  className={licenseValid ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}
                />
              </div>
              <div className="mt-2 flex items-center gap-2">
                <span className="text-[17px] font-semibold capitalize text-ink">
                  {data?.license.status || "active"}
                </span>
                <StatusBadge
                  status={licenseValid ? "active" : "suspended"}
                  label={licenseValid ? "Valid" : "Attention"}
                />
              </div>
              <div className="mt-0.5 text-[11.5px] text-muted">
                Offline sodium Ed25519 signature check
              </div>
            </div>

            <div className="rounded-2xl border border-amber-200/85 bg-amber-50/45 p-4 dark:border-amber-900/60 dark:bg-amber-950/20">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-amber-800 dark:text-amber-300">
                  Validity &amp; Grace
                </span>
                <KeyRound size={15} className="text-amber-600 dark:text-amber-400" />
              </div>
              <div className="mt-2 text-[17px] font-semibold text-ink tabular-nums">
                {data?.license.expires_at
                  ? new Date(data.license.expires_at).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      year: "numeric",
                    })
                  : "Perpetual (SaaS)"}
              </div>
              <div className="mt-0.5 text-[11.5px] text-muted">
                {data?.license.grace_ends_at
                  ? `Grace window ends ${data.license.grace_ends_at}`
                  : "No pending renewal lockout"}
              </div>
            </div>

            <div className="rounded-2xl border border-indigo-200/85 bg-indigo-50/45 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/20">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                  Release Channel
                </span>
                <Activity size={15} className="text-indigo-600 dark:text-indigo-400" />
              </div>
              <div className="mt-2 font-mono text-[17px] font-semibold text-ink">
                {data?.release_channel || "stable"}
              </div>
              <div className="mt-0.5 text-[11.5px] text-muted">
                {hasWildcardModules
                  ? "All platform modules unlocked"
                  : `${licensedModules.length} licensed modules`}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            {/* LEFT COLUMN (7 cols): License Vault + Modules + Dedicated Instance Branding */}
            <div className="min-w-0 space-y-6 xl:col-span-7">
              {/* Card 1: Ed25519 License Key Vault & Modules */}
              <SectionCard
                icon={<KeyRound size={17} />}
                iconClass="border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
                title="Signed Ed25519 License Vault & Entitlements"
                description="Offline cryptographic entitlement controls for Dedicated Edition deployments."
                headerRight={
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowKeyForm((v) => !v)}
                  >
                    <KeyRound size={13} />
                    {showKeyForm ? "Hide Key Installer" : "Install / Rotate Key"}
                  </Button>
                }
              >
                {/* Visual Module Entitlement Matrix */}
                <div>
                  <div className="mb-2.5 flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">Entitled Platform Modules</span>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                      {hasWildcardModules ? "Full Suite (*)" : `${licensedModules.length} Active`}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {KNOWN_PLATFORM_MODULES.map((m) => {
                      const unlocked =
                        hasWildcardModules ||
                        licensedModules.includes(m.key) ||
                        licensedModules.includes(`module.${m.key}`);
                      return (
                        <div
                          key={m.key}
                          className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[11.5px] font-semibold ${
                            unlocked
                              ? "border-emerald-200 bg-emerald-50/55 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/25 dark:text-emerald-200"
                              : "border-line bg-bg/50 text-muted"
                          }`}
                        >
                          {unlocked ? (
                            <CheckCircle2 size={13} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Lock size={12} className="shrink-0 opacity-60" />
                          )}
                          <span className="truncate">{m.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Quota Limits Strip (if any limits present) */}
                {Object.keys(limits).length > 0 ? (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 pt-1">
                    {Object.entries(limits).map(([k, v]) => (
                      <div key={k} className="rounded-xl border border-line bg-bg/60 px-3 py-2">
                        <div className="text-[10.5px] font-medium capitalize text-muted">
                          {k.replace(/_/g, " ")}
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-semibold text-ink tabular-nums">
                          {v === null || v === -1 ? "Unlimited" : String(v)}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : null}

                {/* Collapsible Key Installer */}
                {showKeyForm ? (
                  <form
                    onSubmit={(e) => void saveLicense(e)}
                    className="space-y-3 rounded-2xl border border-sky-200/80 bg-sky-50/35 p-4 dark:border-sky-900/60 dark:bg-sky-950/20"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs font-semibold text-ink">
                          Paste Ed25519 License Token or Upload <code className="font-mono">.lic</code> File
                        </div>
                        <p className="text-[11px] text-muted">
                          Issued via <code className="font-mono">php artisan license:issue</code> — verified locally with zero external network calls.
                        </p>
                      </div>
                      <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[11.5px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted">
                        <FileUp size={13} className="text-sky-600" />
                        Load .lic file
                        <input
                          type="file"
                          accept=".lic,.txt,.key"
                          onChange={(e) => void handleLicenseFile(e.target.files?.[0] ?? null)}
                          className="hidden"
                        />
                      </label>
                    </div>

                    <textarea
                      rows={3}
                      value={licenseKey}
                      onChange={(e) => setLicenseKey(e.target.value)}
                      placeholder="<base64url-payload>.<base64url-ed25519-signature>"
                      className="w-full rounded-xl border border-line bg-surface p-3 font-mono text-[12px] text-ink outline-none focus:border-sky-500"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {licenseKey.trim() ? (
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold ${
                            keyFormatValid
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                          }`}
                        >
                          {keyFormatValid
                            ? "Valid payload.signature token structure"
                            : "Expected <payload>.<signature> format"}
                        </span>
                      ) : (
                        <span className="text-[11px] text-muted">Signature verified before saving</span>
                      )}
                      <Button type="submit" variant="primary" size="sm" disabled={savingLicense || !licenseKey.trim()}>
                        <ShieldCheck size={14} />
                        {savingLicense ? "Verifying signature..." : "Verify & Install Key"}
                      </Button>
                    </div>
                  </form>
                ) : null}
              </SectionCard>

              {/* Card 2: Dedicated Instance White-Label Branding */}
              <SectionCard
                icon={<Palette size={17} />}
                iconClass="border-accent/25 bg-accent-soft text-accent-strong"
                title="Dedicated Instance White-Label Branding"
                description="Controls full-instance identity across Admin, Store Console, Storefront, PWA manifest, and receipts in Dedicated Licensed deployments."
                headerRight={
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${
                      isLicensedMode
                        ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                        : "border-sky-200 bg-sky-50 text-sky-700 dark:border-sky-800 dark:bg-sky-950/50 dark:text-sky-300"
                    }`}
                  >
                    {isLicensedMode ? "Active on Instance" : "Staged for Licensed Mode"}
                  </span>
                }
              >
                <form onSubmit={(e) => void saveBrand(e)} className="space-y-5">
                  {/* Subsection A: Core Identity */}
                  <div className="space-y-3">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      Brand Identity
                    </div>
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Platform App Name</label>
                        <input
                          type="text"
                          value={appName}
                          onChange={(e) => setAppName(e.target.value)}
                          placeholder="Apex Retail Cloud"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Short Name</label>
                        <input
                          type="text"
                          value={shortName}
                          onChange={(e) => setShortName(e.target.value)}
                          placeholder="Apex"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Legal Entity Name</label>
                        <input
                          type="text"
                          value={legalName}
                          onChange={(e) => setLegalName(e.target.value)}
                          placeholder="Apex Retail Pvt Ltd"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Subsection B: Domains & Support */}
                  <div className="space-y-3 border-t border-line/70 pt-4">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      Domains &amp; Support Endpoints
                    </div>
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Primary Console Domain</label>
                        <input
                          type="text"
                          value={domain}
                          onChange={(e) => setDomain(e.target.value)}
                          placeholder="pos.clientbrand.com"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[12.5px] text-ink outline-none focus:border-sky-500 focus:bg-surface"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Storefront Domain</label>
                        <input
                          type="text"
                          value={storefrontDomain}
                          onChange={(e) => setStorefrontDomain(e.target.value)}
                          placeholder="shop.clientbrand.com"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-[12.5px] text-ink outline-none focus:border-sky-500 focus:bg-surface"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Support Email</label>
                        <input
                          type="email"
                          value={supportEmail}
                          onChange={(e) => setSupportEmail(e.target.value)}
                          placeholder="support@clientbrand.com"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-[12px] font-semibold text-ink">Support Portal URL</label>
                        <input
                          type="url"
                          value={supportUrl}
                          onChange={(e) => setSupportUrl(e.target.value)}
                          placeholder="https://help.clientbrand.com"
                          className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Subsection C: Visual Brand Assets with Live Tile Previews */}
                  <div className="space-y-3 border-t border-line/70 pt-4">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-muted">
                      Visual Assets &amp; Live Preview
                    </div>
                    <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                      <div className="space-y-2">
                        <label className="block text-[12px] font-semibold text-ink">Logo (Light Surface)</label>
                        <div className="flex h-12 items-center justify-center rounded-xl border border-line bg-white p-2">
                          {logoLightUrl ? (
                            <img src={logoLightUrl} alt="Light logo" className="max-h-8 max-w-full object-contain" />
                          ) : (
                            <span className="text-[11px] text-slate-400">No light logo</span>
                          )}
                        </div>
                        <input
                          type="text"
                          value={logoLightUrl}
                          onChange={(e) => setLogoLightUrl(e.target.value)}
                          placeholder="https://.../logo-light.png"
                          className="h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="block text-[12px] font-semibold text-ink">Logo (Dark Surface)</label>
                        <div className="flex h-12 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 p-2">
                          {logoDarkUrl ? (
                            <img src={logoDarkUrl} alt="Dark logo" className="max-h-8 max-w-full object-contain" />
                          ) : (
                            <span className="text-[11px] text-slate-400">No dark logo</span>
                          )}
                        </div>
                        <input
                          type="text"
                          value={logoDarkUrl}
                          onChange={(e) => setLogoDarkUrl(e.target.value)}
                          placeholder="https://.../logo-dark.png"
                          className="h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>

                      <div className="space-y-2">
                        <label className="block text-[12px] font-semibold text-ink">Browser Favicon</label>
                        <div className="flex h-12 items-center justify-center rounded-xl border border-line bg-surface-muted p-2">
                          {faviconUrl ? (
                            <img src={faviconUrl} alt="Favicon" className="h-7 w-7 rounded object-contain" />
                          ) : (
                            <span className="text-[11px] text-muted">Default icon</span>
                          )}
                        </div>
                        <input
                          type="text"
                          value={faviconUrl}
                          onChange={(e) => setFaviconUrl(e.target.value)}
                          placeholder="https://.../favicon.png"
                          className="h-9 w-full rounded-xl border border-line bg-bg px-3 text-xs text-ink outline-none focus:border-accent focus:bg-surface"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-[12px] font-semibold text-ink">Default Receipt / Invoice Footer</label>
                      <input
                        type="text"
                        value={invoiceFooter}
                        onChange={(e) => setInvoiceFooter(e.target.value)}
                        placeholder="Thank you for shopping with us."
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                      />
                    </div>
                  </div>

                  {/* Accessible Switch for Powered-by Attribution */}
                  <div
                    className={`flex items-center justify-between gap-4 rounded-xl border px-4 py-3.5 transition ${
                      !poweredByVisible
                        ? "border-emerald-300 bg-emerald-50/55 dark:border-emerald-800/70 dark:bg-emerald-950/25"
                        : "border-line bg-bg/55"
                    }`}
                  >
                    <div>
                      <div className="text-[13px] font-semibold text-ink">
                        Display &ldquo;Powered by {shortName.trim() || DEFAULT_BRAND_CONFIG.short_name}&rdquo; attribution
                      </div>
                      <div className="text-[11.5px] text-muted">
                        Turn off for 100% white-label client deployments across Admin, Console &amp; Storefront.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={poweredByVisible}
                      aria-label="Display platform Powered by attribution"
                      onClick={() => setPoweredByVisible((v) => !v)}
                      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                        poweredByVisible ? "bg-accent" : "bg-emerald-600"
                      }`}
                    >
                      <span
                        className={`inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform ${
                          poweredByVisible ? "translate-x-5.5" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>

                  <div className="flex justify-end border-t border-line/70 pt-3">
                    <Button type="submit" variant="primary" disabled={savingBrand}>
                      <Palette size={14} />
                      {savingBrand ? "Saving Brand..." : "Save Platform Brand"}
                    </Button>
                  </div>
                </form>
              </SectionCard>
            </div>

            {/* RIGHT COLUMN (5 cols): Live Preview + Heartbeat Metrics + Architecture Guide */}
            <div className="min-w-0 space-y-6 xl:col-span-5">
              {/* Live Shell Preview */}
              <SectionCard
                icon={<Globe size={17} />}
                iconClass="border-indigo-200 bg-indigo-50 text-indigo-600 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300"
                title="Live Instance Brand Preview"
                description="Real-time preview of your white-labeled console header and domain."
              >
                <div className="overflow-hidden rounded-2xl border border-line bg-bg shadow-sm">
                  <div className="flex items-center gap-2 border-b border-line bg-surface-muted/80 px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2.5 rounded-full bg-rose-400/80" />
                      <span className="size-2.5 rounded-full bg-amber-400/80" />
                      <span className="size-2.5 rounded-full bg-emerald-400/80" />
                    </div>
                    <div className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px]">
                      <Lock size={11} className="shrink-0 text-emerald-600" />
                      <span className="truncate font-mono text-ink">
                        https://{domain.trim() || DEFAULT_BRAND_CONFIG.domain}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-12 bg-surface">
                    <div className="col-span-4 border-r border-line bg-bg/50 p-3 space-y-2.5">
                      <div className="flex items-center gap-1.5">
                        {logoLightUrl ? (
                          <img src={logoLightUrl} alt="Brand" className="h-5 max-w-[78px] object-contain" />
                        ) : (
                          <span className="truncate text-xs font-bold text-ink">
                            {shortName.trim() || appName.trim() || DEFAULT_BRAND_CONFIG.short_name}
                          </span>
                        )}
                      </div>
                      <div className="space-y-1">
                        <div className="h-5 rounded-lg bg-accent-soft px-2 flex items-center text-[10px] font-semibold text-accent-strong">
                          Dashboard
                        </div>
                        <div className="h-5 rounded-lg px-2 flex items-center text-[10px] text-muted">
                          Stores
                        </div>
                        <div className="h-5 rounded-lg px-2 flex items-center text-[10px] text-muted">
                          Orders
                        </div>
                      </div>
                    </div>
                    <div className="col-span-8 p-3.5 space-y-2.5">
                      <div className="text-xs font-semibold text-ink">
                        {appName.trim() || DEFAULT_BRAND_CONFIG.app_name}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="h-11 rounded-xl border border-line bg-bg/60" />
                        <div className="h-11 rounded-xl border border-line bg-bg/60" />
                      </div>
                      <div className="border-t border-line/70 pt-2 text-[10px] text-muted">
                        © {new Date().getFullYear()} {legalName.trim() || DEFAULT_BRAND_CONFIG.legal_name}
                        {poweredByVisible ? ` · Powered by ${shortName.trim() || DEFAULT_BRAND_CONFIG.short_name}` : ""}
                      </div>
                    </div>
                  </div>
                </div>
              </SectionCard>

              {/* Zero-PII Heartbeat Telemetry (Human-Readable Tiles + Collapsible JSON) */}
              <SectionCard
                icon={<Activity size={17} />}
                iconClass="border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
                title="Zero-PII Heartbeat Telemetry"
                description="Anonymous operational counts reported only when LICENSE_HEARTBEAT_URL is configured (zero customer or revenue PII)."
              >
                <div className="grid grid-cols-2 gap-2.5">
                  {Object.entries(heartbeat)
                    .filter(([, v]) => typeof v !== "object" || v === null)
                    .slice(0, 6)
                    .map(([k, v]) => (
                      <div key={k} className="rounded-xl border border-line bg-bg/60 px-3 py-2.5">
                        <div className="truncate text-[10.5px] font-medium capitalize text-muted">
                          {k.replace(/_/g, " ")}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-xs font-semibold text-ink tabular-nums">
                          {v === null || v === "" ? "—" : String(v)}
                        </div>
                      </div>
                    ))}
                </div>

                <div className="flex items-center justify-between pt-1">
                  <button
                    type="button"
                    onClick={() => setShowRawJson((v) => !v)}
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-sky-700 hover:underline dark:text-sky-300"
                  >
                    <Code2 size={13} />
                    {showRawJson ? "Hide raw JSON payload" : "Inspect raw JSON payload"}
                    {showRawJson ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(JSON.stringify(heartbeat, null, 2));
                      setCopiedJson(true);
                      notify.success("Heartbeat JSON copied.");
                      setTimeout(() => setCopiedJson(false), 1600);
                    }}
                    className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-line bg-bg px-2.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                  >
                    {copiedJson ? <Check size={11} className="text-emerald-600" /> : <Copy size={11} />}
                    Copy JSON
                  </button>
                </div>

                {showRawJson ? (
                  <pre className="max-h-56 overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11px] text-ink">
                    {JSON.stringify(heartbeat, null, 2)}
                  </pre>
                ) : null}
              </SectionCard>

              {/* Deployment Modes Reference */}
              <SectionCard
                icon={<Building2 size={17} />}
                iconClass="border-amber-200 bg-amber-50 text-amber-600 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300"
                title="White-Label Architecture Modes"
              >
                <div className="space-y-3 text-[12px] text-muted">
                  <div className="rounded-xl border border-sky-200/80 bg-sky-50/40 p-3 dark:border-sky-900/60 dark:bg-sky-950/20">
                    <div className="flex items-center gap-2 font-semibold text-ink">
                      <Store size={14} className="text-sky-600 dark:text-sky-400" />
                      Per-Store Custom Domain (SaaS)
                    </div>
                    <p className="mt-1 leading-relaxed">
                      Enable <code className="font-mono text-[11px]">module.custom_domain</code> on a store&rsquo;s plan. The merchant connects their domain under{" "}
                      <strong className="text-ink">Store Console → Settings → Custom Domain &amp; White-Label</strong>.
                    </p>
                  </div>

                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/40 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                    <div className="flex items-center gap-2 font-semibold text-ink">
                      <Server size={14} className="text-emerald-600 dark:text-emerald-400" />
                      Dedicated Single-Client Licensed Edition
                    </div>
                    <p className="mt-1 leading-relaxed">
                      Deploy the same codebase with <code className="font-mono text-[11px]">DEPLOYMENT_MODE=licensed</code> and install a signed Ed25519 key above for full-instance white-labeling.
                    </p>
                  </div>
                </div>
              </SectionCard>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
