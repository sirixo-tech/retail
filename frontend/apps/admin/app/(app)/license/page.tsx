"use client";

import { Button, DEFAULT_BRAND_CONFIG, notify } from "@selfx/ui";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileUp,
  Info,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "../../lib/api";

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

const INPUT_CLASS =
  "h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink placeholder:text-faint outline-none transition focus:border-accent";

const COMPACT_INPUT_CLASS =
  "h-9 w-full rounded-xl border border-line bg-surface px-3 text-[12px] text-ink placeholder:text-faint outline-none transition focus:border-accent";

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
  const telemetryEntries = Object.entries(heartbeat)
    .filter(([, v]) => typeof v !== "object" || v === null)
    .slice(0, 6);

  return (
    <div className="min-w-0 max-w-full space-y-6 pb-16">
      {/* Clean Breadcrumb & Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <nav aria-label="Breadcrumb" className="text-[12.5px] text-muted">
            <span>Settings</span>
            <span className="mx-1.5 text-faint">/</span>
            <span className="font-medium text-ink">License &amp; White-Label</span>
          </nav>
          <h1 className="mt-1 text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
            License &amp; White-Label
          </h1>
        </div>
        <Button variant="secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          Refresh
        </Button>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-line bg-surface p-6 shadow-2xs">
          <div className="flex items-center gap-3 py-10 text-[13.5px] text-muted">
            <RefreshCw size={15} className="animate-spin text-muted" />
            Loading license &amp; white-label configuration...
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-12">
          {/* LEFT COLUMN (8 cols): License & Entitlements + Dedicated Instance Branding */}
          <div className="min-w-0 space-y-6 xl:col-span-8">
            {/* Card 1: License & entitlements */}
            <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[15.5px] font-semibold text-ink">License &amp; entitlements</h2>
                <span className="text-[12.5px] text-muted">
                  {hasWildcardModules ? "All modules" : `${licensedModules.length} modules`}
                </span>
              </div>

              {/* Calm Info Callout */}
              <div className="flex items-start gap-3 rounded-xl border border-sky-200/80 bg-sky-50/70 px-4 py-3 text-[12.5px] leading-relaxed text-ink dark:border-sky-900/60 dark:bg-sky-950/30">
                <Info size={16} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <p>
                  Offline Ed25519 cryptographic verification controls feature entitlements locally with zero external
                  network calls. Install a signed key below to activate Dedicated Licensed Edition mode and full
                  white-label branding.
                </p>
              </div>

              {/* Horizontal Current Deployment Strip */}
              <div className="grid grid-cols-1 divide-y divide-line overflow-hidden rounded-xl border border-line bg-bg/40 sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x">
                <div className="px-4 py-3 sm:border-b sm:border-r sm:border-line lg:border-b-0 lg:border-r-0">
                  <div className="text-[11.5px] font-medium text-muted">Edition</div>
                  <div className="mt-1 text-[13.5px] font-semibold text-ink">
                    {isLicensedMode ? "Dedicated Licensed" : "Multi-Tenant SaaS"}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-muted">
                    {isLicensedMode ? "Single-client instance" : "Shared multi-store cloud"}
                  </div>
                </div>

                <div className="px-4 py-3 sm:border-b sm:border-line lg:border-b-0">
                  <div className="text-[11.5px] font-medium text-muted">Verification</div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <span className="text-[13.5px] font-semibold capitalize text-ink">
                      {data?.license.status || "active"}
                    </span>
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 text-[11px] font-medium ${
                        licenseValid
                          ? "border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                          : "border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                      }`}
                    >
                      {licenseValid ? "Valid" : "Attention"}
                    </span>
                  </div>
                  <div
                    className="mt-0.5 truncate text-[11.5px] text-muted"
                    title={data?.license.reason || "Offline Ed25519 signature check"}
                  >
                    {!licenseValid && data?.license.reason ? data.license.reason : "Offline Ed25519 check"}
                  </div>
                </div>

                <div className="px-4 py-3 sm:border-r sm:border-line lg:border-r-0">
                  <div className="text-[11.5px] font-medium text-muted">Validity</div>
                  <div className="mt-1 text-[13.5px] font-semibold tabular-nums text-ink">
                    {data?.license.expires_at
                      ? new Date(data.license.expires_at).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })
                      : "Perpetual (SaaS)"}
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-muted">
                    {data?.license.grace_ends_at
                      ? `Grace ends ${data.license.grace_ends_at}`
                      : "No renewal lockout"}
                  </div>
                </div>

                <div className="px-4 py-3">
                  <div className="text-[11.5px] font-medium text-muted">Channel</div>
                  <div className="mt-1 font-mono text-[13.5px] font-semibold text-ink">
                    {data?.release_channel || "stable"}
                  </div>
                  <div className="mt-0.5 text-[11.5px] text-muted">
                    {hasWildcardModules ? "Full suite unlocked" : `${licensedModules.length} licensed modules`}
                  </div>
                </div>
              </div>

              {/* License Key Installer Block */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-ink">Ed25519 license key</div>
                    <p className="mt-0.5 text-[12px] text-muted">
                      Issued via{" "}
                      <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px] text-ink">
                        php artisan license:issue
                      </code>{" "}
                      and verified locally before saving.
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setShowKeyForm((v) => !v)}
                  >
                    <KeyRound size={13} />
                    {showKeyForm ? "Hide Key Installer" : "Install / Rotate Key"}
                  </Button>
                </div>

                {showKeyForm ? (
                  <form
                    onSubmit={(e) => void saveLicense(e)}
                    className="space-y-3 rounded-xl border border-line bg-bg/50 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[12px] text-muted">
                        Paste a signed token or upload a{" "}
                        <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px] text-ink">
                          .lic
                        </code>{" "}
                        file.
                      </span>
                      <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted">
                        <FileUp size={13} className="text-muted" />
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
                      className="w-full rounded-xl border border-line bg-surface p-3 font-mono text-[12px] text-ink placeholder:text-faint outline-none transition focus:border-accent"
                    />

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {licenseKey.trim() ? (
                        <span
                          className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                            keyFormatValid
                              ? "border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                              : "border-amber-200/80 bg-amber-50 text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-300"
                          }`}
                        >
                          {keyFormatValid
                            ? "Valid payload.signature token structure"
                            : "Expected <payload>.<signature> format"}
                        </span>
                      ) : (
                        <span className="text-[11.5px] text-muted">Signature verified before saving</span>
                      )}
                      <Button
                        type="submit"
                        variant="primary"
                        size="sm"
                        disabled={savingLicense || !licenseKey.trim()}
                      >
                        <ShieldCheck size={14} />
                        {savingLicense ? "Verifying signature..." : "Verify & Install Key"}
                      </Button>
                    </div>
                  </form>
                ) : null}
              </div>

              {/* Entitled Platform Modules & Quota Limits */}
              <div className="space-y-3.5 border-t border-line/70 pt-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-ink">Entitled platform modules</span>
                  <span className="text-[12px] text-muted">
                    {hasWildcardModules ? "Full Suite (*)" : `${licensedModules.length} Active`}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {KNOWN_PLATFORM_MODULES.map((m) => {
                    const unlocked =
                      hasWildcardModules ||
                      licensedModules.includes(m.key) ||
                      licensedModules.includes(`module.${m.key}`);
                    return (
                      <div
                        key={m.key}
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[12px] font-medium ${
                          unlocked
                            ? "border-line bg-surface text-ink"
                            : "border-line/70 bg-bg/50 text-muted"
                        }`}
                      >
                        {unlocked ? (
                          <CheckCircle2
                            size={14}
                            className="shrink-0 text-emerald-600 dark:text-emerald-400"
                          />
                        ) : (
                          <Lock size={13} className="shrink-0 text-faint" />
                        )}
                        <span className="truncate">{m.label}</span>
                      </div>
                    );
                  })}
                </div>

                {Object.keys(limits).length > 0 ? (
                  <div className="space-y-2 pt-1">
                    <div className="text-[12px] font-medium text-muted">Quota limits</div>
                    <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                      {Object.entries(limits).map(([k, v]) => (
                        <div key={k} className="rounded-xl border border-line bg-bg/40 px-3.5 py-2.5">
                          <div className="text-[11px] font-medium capitalize text-muted">
                            {k.replace(/_/g, " ")}
                          </div>
                          <div className="mt-0.5 font-mono text-[13.5px] font-semibold tabular-nums text-ink">
                            {v === null || v === -1 ? "Unlimited" : String(v)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </section>

            {/* Card 2: Dedicated instance branding */}
            <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-[15.5px] font-semibold text-ink">Dedicated instance branding</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted">
                    Controls full-instance identity across Admin, Store Console, Storefront, PWA manifest, and receipts.
                  </p>
                </div>
                <span
                  className={`inline-flex shrink-0 items-center rounded-md border px-2.5 py-1 text-[11.5px] font-medium ${
                    isLicensedMode
                      ? "border-emerald-200/80 bg-emerald-50 text-emerald-700 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : "border-line bg-bg text-muted"
                  }`}
                >
                  {isLicensedMode ? "Active on Instance" : "Staged for Licensed Mode"}
                </span>
              </div>

              <form onSubmit={(e) => void saveBrand(e)} className="space-y-5">
                {/* Subsection 1: Brand Identity */}
                <div className="space-y-3.5 border-t border-line/70 pt-5">
                  <div className="text-[12.5px] font-semibold text-ink">Brand identity</div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Platform App Name
                      </label>
                      <input
                        type="text"
                        value={appName}
                        onChange={(e) => setAppName(e.target.value)}
                        placeholder="Apex Retail Cloud"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Short Name
                      </label>
                      <input
                        type="text"
                        value={shortName}
                        onChange={(e) => setShortName(e.target.value)}
                        placeholder="Apex"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Legal Entity Name
                      </label>
                      <input
                        type="text"
                        value={legalName}
                        onChange={(e) => setLegalName(e.target.value)}
                        placeholder="Apex Retail Pvt Ltd"
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>
                </div>

                {/* Subsection 2: Domains & Support */}
                <div className="space-y-3.5 border-t border-line/70 pt-5">
                  <div className="text-[12.5px] font-semibold text-ink">Domains &amp; support</div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Primary Console Domain
                      </label>
                      <input
                        type="text"
                        value={domain}
                        onChange={(e) => setDomain(e.target.value)}
                        placeholder="pos.clientbrand.com"
                        className={`${INPUT_CLASS} font-mono text-[12.5px]`}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Storefront Domain
                      </label>
                      <input
                        type="text"
                        value={storefrontDomain}
                        onChange={(e) => setStorefrontDomain(e.target.value)}
                        placeholder="shop.clientbrand.com"
                        className={`${INPUT_CLASS} font-mono text-[12.5px]`}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Support Email
                      </label>
                      <input
                        type="email"
                        value={supportEmail}
                        onChange={(e) => setSupportEmail(e.target.value)}
                        placeholder="support@clientbrand.com"
                        className={INPUT_CLASS}
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-[12px] font-medium text-muted">
                        Support Portal URL
                      </label>
                      <input
                        type="url"
                        value={supportUrl}
                        onChange={(e) => setSupportUrl(e.target.value)}
                        placeholder="https://help.clientbrand.com"
                        className={INPUT_CLASS}
                      />
                    </div>
                  </div>
                </div>

                {/* Subsection 3: Visual Assets & Receipt Footer */}
                <div className="space-y-4 border-t border-line/70 pt-5">
                  <div className="text-[12.5px] font-semibold text-ink">
                    Visual assets &amp; receipt footer
                  </div>
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                    <div className="space-y-2">
                      <label className="block text-[12px] font-medium text-muted">
                        Logo (Light Surface)
                      </label>
                      <div className="flex h-12 items-center justify-center rounded-xl border border-line bg-white p-2">
                        {logoLightUrl ? (
                          <img
                            src={logoLightUrl}
                            alt="Light logo"
                            className="max-h-8 max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-slate-400">No light logo</span>
                        )}
                      </div>
                      <input
                        type="text"
                        value={logoLightUrl}
                        onChange={(e) => setLogoLightUrl(e.target.value)}
                        placeholder="https://.../logo-light.png"
                        className={COMPACT_INPUT_CLASS}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-[12px] font-medium text-muted">
                        Logo (Dark Surface)
                      </label>
                      <div className="flex h-12 items-center justify-center rounded-xl border border-slate-800 bg-slate-900 p-2">
                        {logoDarkUrl ? (
                          <img
                            src={logoDarkUrl}
                            alt="Dark logo"
                            className="max-h-8 max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-slate-400">No dark logo</span>
                        )}
                      </div>
                      <input
                        type="text"
                        value={logoDarkUrl}
                        onChange={(e) => setLogoDarkUrl(e.target.value)}
                        placeholder="https://.../logo-dark.png"
                        className={COMPACT_INPUT_CLASS}
                      />
                    </div>

                    <div className="space-y-2">
                      <label className="block text-[12px] font-medium text-muted">
                        Browser Favicon
                      </label>
                      <div className="flex h-12 items-center justify-center rounded-xl border border-line bg-surface-muted p-2">
                        {faviconUrl ? (
                          <img
                            src={faviconUrl}
                            alt="Favicon"
                            className="h-7 w-7 rounded object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-muted">Default icon</span>
                        )}
                      </div>
                      <input
                        type="text"
                        value={faviconUrl}
                        onChange={(e) => setFaviconUrl(e.target.value)}
                        placeholder="https://.../favicon.png"
                        className={COMPACT_INPUT_CLASS}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-[12px] font-medium text-muted">
                      Default Receipt / Invoice Footer
                    </label>
                    <input
                      type="text"
                      value={invoiceFooter}
                      onChange={(e) => setInvoiceFooter(e.target.value)}
                      placeholder="Thank you for shopping with us."
                      className={INPUT_CLASS}
                    />
                  </div>
                </div>

                {/* Subsection 4: Attribution Switch */}
                <div className="border-t border-line/70 pt-5">
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-bg/50 px-4 py-3.5">
                    <div className="min-w-0">
                      <div className="text-[13px] font-semibold text-ink">
                        Display &ldquo;Powered by {shortName.trim() || DEFAULT_BRAND_CONFIG.short_name}&rdquo;
                        attribution
                      </div>
                      <div className="mt-0.5 text-[12px] text-muted">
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
                        poweredByVisible ? "bg-accent" : "bg-slate-300 dark:bg-slate-700"
                      }`}
                    >
                      <span
                        className={`inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform ${
                          poweredByVisible ? "translate-x-5.5" : "translate-x-1"
                        }`}
                      />
                    </button>
                  </div>
                </div>

                <div className="flex justify-end border-t border-line/70 pt-4">
                  <Button type="submit" variant="primary" disabled={savingBrand}>
                    {savingBrand ? "Saving Brand..." : "Save Platform Brand"}
                  </Button>
                </div>
              </form>
            </section>
          </div>

          {/* RIGHT STICKY COLUMN (4 cols): How it works + Live brand preview + Heartbeat telemetry */}
          <aside className="min-w-0 space-y-5 xl:sticky xl:top-6 xl:col-span-4">
            {/* Card A: How it works */}
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs">
              <h2 className="text-[14.5px] font-semibold text-ink">How it works</h2>
              <ol className="relative mt-4 space-y-3.5 before:absolute before:bottom-3 before:left-3 before:top-3 before:w-px before:bg-line/80">
                <li className="relative flex items-start gap-3">
                  <span className="relative z-10 grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-[11.5px] font-semibold text-muted">
                    1
                  </span>
                  <p className="pt-0.5 text-[12.5px] leading-relaxed text-muted">
                    Generate or issue a signed Ed25519 key via{" "}
                    <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px] text-ink">
                      php artisan license:issue
                    </code>{" "}
                    bound to your instance domain.
                  </p>
                </li>
                <li className="relative flex items-start gap-3">
                  <span className="relative z-10 grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-[11.5px] font-semibold text-muted">
                    2
                  </span>
                  <p className="pt-0.5 text-[12.5px] leading-relaxed text-muted">
                    Paste the token or load the{" "}
                    <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px] text-ink">
                      .lic
                    </code>{" "}
                    file under <strong className="font-medium text-ink">License &amp; entitlements</strong> —
                    signature verifies 100% offline.
                  </p>
                </li>
                <li className="relative flex items-start gap-3">
                  <span className="relative z-10 grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-[11.5px] font-semibold text-muted">
                    3
                  </span>
                  <p className="pt-0.5 text-[12.5px] leading-relaxed text-muted">
                    Customize brand name, domains, logos, and footer; switch{" "}
                    <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px] text-ink">
                      DEPLOYMENT_MODE=licensed
                    </code>{" "}
                    for dedicated white-label deployments.
                  </p>
                </li>
                <li className="relative flex items-start gap-3">
                  <span className="relative z-10 grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-[11.5px] font-semibold text-muted">
                    4
                  </span>
                  <p className="pt-0.5 text-[12.5px] leading-relaxed text-muted">
                    In Multi-Tenant SaaS mode, per-store custom domains remain managed under{" "}
                    <strong className="font-medium text-ink">
                      Store Console → Settings → Custom Domain
                    </strong>{" "}
                    when{" "}
                    <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px] text-ink">
                      module.custom_domain
                    </code>{" "}
                    is enabled on the plan.
                  </p>
                </li>
              </ol>
            </section>

            {/* Card B: Live brand preview */}
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5">
              <div>
                <h2 className="text-[14.5px] font-semibold text-ink">Live brand preview</h2>
                <p className="mt-0.5 text-[12px] text-muted">
                  Real-time preview of your console domain, header, and footer.
                </p>
              </div>

              <div className="overflow-hidden rounded-xl border border-line bg-bg">
                <div className="flex items-center gap-2 border-b border-line bg-surface-muted/70 px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <span className="size-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                    <span className="size-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                    <span className="size-2 rounded-full bg-slate-300 dark:bg-slate-600" />
                  </div>
                  <div className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px]">
                    <Lock size={11} className="shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate font-mono text-ink">
                      https://{domain.trim() || DEFAULT_BRAND_CONFIG.domain}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-12 bg-surface">
                  <div className="col-span-4 space-y-2.5 border-r border-line bg-bg/50 p-3">
                    <div className="flex items-center gap-1.5">
                      {logoLightUrl ? (
                        <img
                          src={logoLightUrl}
                          alt="Brand"
                          className="h-5 max-w-[78px] object-contain"
                        />
                      ) : (
                        <span className="truncate text-[12px] font-semibold text-ink">
                          {shortName.trim() || appName.trim() || DEFAULT_BRAND_CONFIG.short_name}
                        </span>
                      )}
                    </div>
                    <div className="space-y-1">
                      <div className="flex h-5 items-center rounded-md bg-accent-soft px-2 text-[10px] font-semibold text-accent-strong">
                        Dashboard
                      </div>
                      <div className="flex h-5 items-center rounded-md px-2 text-[10px] text-muted">
                        Stores
                      </div>
                      <div className="flex h-5 items-center rounded-md px-2 text-[10px] text-muted">
                        Orders
                      </div>
                    </div>
                  </div>
                  <div className="col-span-8 space-y-2.5 p-3.5">
                    <div className="truncate text-[12px] font-semibold text-ink">
                      {appName.trim() || DEFAULT_BRAND_CONFIG.app_name}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="h-10 rounded-lg border border-line bg-bg/60" />
                      <div className="h-10 rounded-lg border border-line bg-bg/60" />
                    </div>
                    <div className="border-t border-line/70 pt-2 text-[10px] text-muted">
                      © {new Date().getFullYear()} {legalName.trim() || DEFAULT_BRAND_CONFIG.legal_name}
                      {poweredByVisible
                        ? ` · Powered by ${shortName.trim() || DEFAULT_BRAND_CONFIG.short_name}`
                        : ""}
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Card C: Zero-PII heartbeat telemetry */}
            <section className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5">
              <div>
                <h2 className="text-[14.5px] font-semibold text-ink">Zero-PII heartbeat telemetry</h2>
                <p className="mt-0.5 text-[12px] leading-relaxed text-muted">
                  Anonymous operational counts reported only when{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5 font-mono text-[11px] text-ink">
                    LICENSE_HEARTBEAT_URL
                  </code>{" "}
                  is configured (zero customer or revenue PII).
                </p>
              </div>

              {telemetryEntries.length > 0 ? (
                <dl className="grid grid-cols-2 gap-2.5">
                  {telemetryEntries.map(([k, v]) => (
                    <div key={k} className="rounded-xl border border-line bg-bg/40 px-3 py-2.5">
                      <dt className="truncate text-[11px] font-medium capitalize text-muted">
                        {k.replace(/_/g, " ")}
                      </dt>
                      <dd className="mt-0.5 truncate font-mono text-[12px] font-semibold tabular-nums text-ink">
                        {v === null || v === "" ? "—" : String(v)}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <div className="rounded-xl border border-line bg-bg/40 px-3.5 py-3 text-[12px] text-muted">
                  No heartbeat fields reported.
                </div>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-3">
                <button
                  type="button"
                  onClick={() => setShowRawJson((v) => !v)}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] font-medium text-muted transition hover:text-ink"
                >
                  <Code2 size={13} />
                  <span>{showRawJson ? "Hide raw JSON" : "Inspect raw JSON"}</span>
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
                  className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-[11.5px] font-medium text-ink transition hover:bg-surface-muted"
                >
                  {copiedJson ? <Check size={12} className="text-emerald-600" /> : <Copy size={12} />}
                  Copy JSON
                </button>
              </div>

              {showRawJson ? (
                <pre className="max-h-56 overflow-auto rounded-xl border border-line bg-bg p-3 font-mono text-[11px] leading-relaxed text-ink">
                  {JSON.stringify(heartbeat, null, 2)}
                </pre>
              ) : null}
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
