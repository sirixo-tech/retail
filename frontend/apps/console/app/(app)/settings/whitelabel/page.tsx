"use client";

import {
  Button,
  PageHeader,
  StatusBadge,
  notify,
  useBrandConfig,
} from "@selfx/ui";
import { DomainAccessSettings } from "../../../../components/domain-access-settings";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  Lock,
  RefreshCw,
  Save,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";

function xsrfToken(): string {
  if (typeof document === "undefined") return "";
  const match = document.cookie.match(/(?:^|;\s*)XSRF-TOKEN=([^;]+)/);
  return match ? decodeURIComponent(match[1]) : "";
}

async function api<T = unknown>(url: string, init?: RequestInit): Promise<T> {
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

type DnsRecord = {
  type: string;
  host: string;
  value: string;
};

type SyncedIdentity = {
  store_name: string;
  legal_name: string;
  support_email: string;
  logo_url: string | null;
  invoice_footer: string | null;
};

type CustomDomainData = {
  entitled: boolean;
  custom_domain: string | null;
  verified: boolean;
  verified_at: string | null;
  verification_token: string | null;
  dns_instructions: DnsRecord[];
  default_storefront_url: string;
  active_storefront_url: string;
  brand_config: Record<string, unknown>;
  synced_identity?: SyncedIdentity;
};

export default function WhiteLabelSettingsPage() {
  const brand = useBrandConfig();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<CustomDomainData | null>(null);
  const [domainInput, setDomainInput] = useState("");
  const [savingDomain, setSavingDomain] = useState(false);
  const [verifyingDns, setVerifyingDns] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Domain-only preferences (Store Name, Logos, Email & Invoice Footer sync automatically from Store Settings)
  const [shortName, setShortName] = useState("");
  const [faviconUrl, setFaviconUrl] = useState("");
  const [poweredByVisible, setPoweredByVisible] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: CustomDomainData }>("/api/v1/tenant/custom-domain");
      const d = res.data;
      setData(d);
      setDomainInput(d.custom_domain ?? "");
      const bc = d.brand_config ?? {};
      setShortName(String(bc.short_name ?? ""));
      setFaviconUrl(String(bc.favicon_url ?? ""));
      setPoweredByVisible(bc.powered_by_visible !== false);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not load custom domain settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveDomain(override?: string) {
    setSavingDomain(true);
    try {
      const nextDomain = override !== undefined ? override : domainInput.trim();
      await api("/api/v1/tenant/custom-domain", {
        method: "PUT",
        body: JSON.stringify({ custom_domain: nextDomain || null }),
      });
      notify.success(
        nextDomain
          ? "Custom domain saved. Add the CNAME and TXT records at your DNS provider, then click Verify DNS."
          : "Custom domain removed. Your storefront now serves from the default store URL.",
      );
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save custom domain");
    } finally {
      setSavingDomain(false);
    }
  }

  async function verifyDns() {
    setVerifyingDns(true);
    try {
      await api("/api/v1/tenant/custom-domain/verify", {
        method: "POST",
        body: JSON.stringify({}),
      });
      notify.success("Domain verified & active! Automatic HTTPS is now enabled.");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "DNS verification pending");
    } finally {
      setVerifyingDns(false);
    }
  }

  async function savePreferences(e?: React.FormEvent) {
    if (e) e.preventDefault();
    setSavingPrefs(true);
    try {
      await api("/api/v1/tenant/brand", {
        method: "PUT",
        body: JSON.stringify({
          short_name: shortName.trim() || null,
          favicon_url: faviconUrl.trim() || null,
          powered_by_visible: poweredByVisible,
        }),
      });
      notify.success("Domain white-label preferences saved.");
      await load();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save preferences");
    } finally {
      setSavingPrefs(false);
    }
  }

  function copyValue(key: string, value: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    void navigator.clipboard.writeText(value);
    setCopiedKey(key);
    notify.success("Copied to clipboard");
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
  }

  const synced = data?.synced_identity;
  const previewStoreName = synced?.store_name || "Your Store";
  const previewLogo = synced?.logo_url || null;
  const previewDomain = data?.custom_domain || domainInput.trim() || "shop.yourbrand.com";
  const savedBc = data?.brand_config ?? {};
  const prefsDirty =
    shortName.trim() !== String(savedBc.short_name ?? "").trim() ||
    faviconUrl.trim() !== String(savedBc.favicon_url ?? "").trim() ||
    poweredByVisible !== (savedBc.powered_by_visible !== false);
  const stepDone = {
    domain: Boolean(data?.custom_domain),
    dns: Boolean(data?.verified),
    ssl: Boolean(data?.verified),
  };

  return (
    <div className="min-w-0 max-w-full space-y-6 pb-14">
      <PageHeader
        icon={<Globe size={20} />}
        title="Domains & White-Label"
        description="Choose how customers access your storefront (App subfolder, Subdomain, or Custom domain) with automatic HTTPS and synced store branding."
        chips={
          data
            ? [
                {
                  label: data.verified
                    ? "Domain verified & SSL live"
                    : data.custom_domain
                      ? "Awaiting DNS verification"
                      : "Default store URL",
                  tone: data.verified ? "success" : data.custom_domain ? "warn" : "neutral",
                },
                {
                  label: data.entitled ? "Custom domain enabled" : "Plan upgrade required",
                  tone: data.entitled ? "accent" : "warn",
                },
                {
                  label: poweredByVisible ? "Platform badge visible" : "Full white-label",
                  tone: poweredByVisible ? "neutral" : "success",
                },
              ]
            : undefined
        }
        actions={
          data?.active_storefront_url ? (
            <a
              href={data.active_storefront_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
            >
              <ExternalLink size={14} className="text-sky-600 dark:text-sky-400" />
              Open Storefront
            </a>
          ) : null
        }
      />

      {loading ? (
        <SectionCard>
          <div className="flex items-center gap-3 py-10 text-sm text-muted">
            <RefreshCw size={16} className="animate-spin text-accent" />
            Loading domain configuration...
          </div>
        </SectionCard>
      ) : (
        <div className="space-y-6">
          <DomainAccessSettings subjectLabel="storefront" onSaved={() => void load()} />

          <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <div className="min-w-0 space-y-6 xl:col-span-7">
            {/* 3-Step Visual Progress Banner */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {[
                {
                  step: "1",
                  title: "Add Hostname",
                  sub: data?.custom_domain ? data.custom_domain : "Enter custom domain",
                  done: stepDone.domain,
                  tone: "sky",
                },
                {
                  step: "2",
                  title: "Verify DNS Records",
                  sub: stepDone.dns ? "Ownership confirmed" : "Add CNAME + TXT",
                  done: stepDone.dns,
                  tone: "amber",
                },
                {
                  step: "3",
                  title: "Automatic HTTPS",
                  sub: stepDone.ssl ? "TLS certificate active" : "Provisions after DNS",
                  done: stepDone.ssl,
                  tone: "emerald",
                },
              ].map((s) => (
                <div
                  key={s.step}
                  className={`flex items-center gap-3 rounded-2xl border p-3.5 transition ${
                    s.done
                      ? "border-emerald-200 bg-emerald-50/55 dark:border-emerald-900/60 dark:bg-emerald-950/25"
                      : "border-line bg-surface"
                  }`}
                >
                  <span
                    className={`grid size-8 shrink-0 place-items-center rounded-xl text-xs font-bold ${
                      s.done
                        ? "bg-emerald-600 text-white"
                        : s.tone === "sky"
                          ? "bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800"
                          : s.tone === "amber"
                            ? "bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800"
                            : "bg-surface-muted text-muted border border-line"
                    }`}
                  >
                    {s.done ? <Check size={14} /> : s.step}
                  </span>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-ink">{s.title}</div>
                    <div className="truncate text-[11px] text-muted">{s.sub}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Card 1: Custom Domain & Automatic SSL */}
            <SectionCard
              icon={<Globe size={17} />}
              iconClass="border-sky-200 bg-sky-50 text-sky-600 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300"
              title="1. Custom Domain & Automatic SSL"
              description="Point your own hostname (e.g. shop.yourbrand.com) to our edge servers. TLS certificates provision automatically once DNS TXT ownership is verified."
              headerRight={
                data?.verified ? (
                  <StatusBadge status="active" label="Verified & Live" />
                ) : data?.custom_domain ? (
                  <StatusBadge status="pending" label="Awaiting DNS" />
                ) : (
                  <StatusBadge status="draft" label="Default URL" />
                )
              }
            >
              {!data?.entitled ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-[12.5px] text-ink dark:border-amber-800/70 dark:bg-amber-950/35">
                  <div className="flex items-start gap-2.5">
                    <ShieldCheck size={16} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <div>
                      <p className="font-semibold">Custom Domain White-Labeling is not included on your current plan.</p>
                      <p className="mt-0.5 text-muted">
                        Upgrade to a plan with <code className="rounded bg-surface px-1 py-0.5 text-[11px]">module.custom_domain</code> or contact your platform administrator to enable custom domains.
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto_auto]">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-semibold text-ink">
                      Custom Storefront Hostname
                    </label>
                    <input
                      type="text"
                      value={domainInput}
                      onChange={(e) => setDomainInput(e.target.value)}
                      placeholder="shop.yourbrand.com"
                      disabled={!data?.entitled || savingDomain}
                      className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 font-mono text-[13px] text-ink outline-none transition focus:border-sky-500 focus:bg-surface disabled:opacity-50"
                    />
                  </div>
                  <div className="flex items-end">
                    <Button
                      variant="primary"
                      onClick={() => void saveDomain()}
                      disabled={!data?.entitled || savingDomain || !domainInput.trim()}
                    >
                      {savingDomain ? "Saving..." : "Save Domain"}
                    </Button>
                  </div>
                  {data?.custom_domain ? (
                    <div className="flex items-end">
                      <Button
                        variant="secondary"
                        onClick={() => void saveDomain("")}
                        disabled={savingDomain}
                      >
                        Remove
                      </Button>
                    </div>
                  ) : null}
                </div>

                {/* Default vs Active URL Strip */}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  <div className="rounded-xl border border-line bg-bg/60 p-3">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                      Default Store URL
                    </div>
                    <div className="mt-1 truncate font-mono text-xs font-semibold text-ink">
                      {data?.default_storefront_url}
                    </div>
                  </div>
                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/45 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-300">
                      Active Storefront URL
                    </div>
                    <div className="mt-1 truncate font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-200">
                      {data?.active_storefront_url}
                    </div>
                  </div>
                </div>

                {data?.dns_instructions && data.dns_instructions.length > 0 ? (
                  <div className="space-y-3 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-[12px] font-bold uppercase tracking-wider text-muted">
                        Required DNS Records
                      </h4>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => void verifyDns()}
                        disabled={verifyingDns}
                      >
                        <ShieldCheck size={14} className="text-emerald-600 dark:text-emerald-400" />
                        {verifyingDns ? "Checking DNS..." : data.verified ? "Re-verify DNS" : "Verify DNS Now"}
                      </Button>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-line">
                      <table className="w-full text-left text-[12px]">
                        <thead className="border-b border-line bg-surface-muted/70 text-[10.5px] font-semibold uppercase tracking-wider text-muted">
                          <tr>
                            <th className="px-3 py-2">Type</th>
                            <th className="px-3 py-2">Host / Name</th>
                            <th className="px-3 py-2">Value / Target</th>
                            <th className="px-3 py-2 text-right">Copy</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-line bg-surface">
                          {data.dns_instructions.map((rec, idx) => (
                            <tr key={`${rec.type}-${idx}`}>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`rounded-md px-2 py-0.5 font-mono text-[10.5px] font-bold ${
                                    rec.type === "CNAME"
                                      ? "bg-sky-50 text-sky-700 border border-sky-200 dark:bg-sky-950/50 dark:text-sky-300 dark:border-sky-800"
                                      : "bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800"
                                  }`}
                                >
                                  {rec.type}
                                </span>
                              </td>
                              <td className="px-3 py-2.5 font-mono text-ink">{rec.host}</td>
                              <td className="max-w-[220px] truncate px-3 py-2.5 font-mono text-muted" title={rec.value}>
                                {rec.value}
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => copyValue(`${rec.type}-${idx}`, rec.value)}
                                  className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
                                >
                                  {copiedKey === `${rec.type}-${idx}` ? (
                                    <Check size={12} className="text-emerald-600" />
                                  ) : (
                                    <Copy size={12} />
                                  )}
                                  Copy
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : null}
              </div>
            </SectionCard>

            {/* Card 2: Domain-Specific White-Label Preferences (ZERO duplicate Store Name/Logo/Email fields!) */}
            <SectionCard
              icon={<SlidersHorizontal size={17} />}
              iconClass="border-emerald-200 bg-emerald-50 text-emerald-600 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300"
              title="2. Domain White-Label Preferences"
              description="Control attribution and browser tab metadata served on your custom domain."
            >
              <form id="whitelabel-prefs-form" onSubmit={(e) => void savePreferences(e)} className="space-y-4">
                {/* Accessible Switch Toggle for Attribution */}
                <div
                  className={`flex items-center justify-between gap-4 rounded-xl border p-4 transition ${
                    !poweredByVisible
                      ? "border-emerald-300 bg-emerald-50/55 dark:border-emerald-800/70 dark:bg-emerald-950/25"
                      : "border-line bg-bg/50"
                  }`}
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold text-ink">
                        Hide &ldquo;Powered by {brand.short_name}&rdquo; footer badge
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          !poweredByVisible
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200"
                            : "bg-surface text-muted border border-line"
                        }`}
                      >
                        {!poweredByVisible ? "Full white-label" : "Badge shown"}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-muted">
                      Removes platform attribution from your custom-domain storefront footer and customer emails.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={!poweredByVisible}
                    aria-label={`Hide Powered by ${brand.short_name} footer badge`}
                    onClick={() => setPoweredByVisible((v) => !v)}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                      !poweredByVisible ? "bg-emerald-600" : "bg-slate-300 dark:bg-slate-700"
                    }`}
                  >
                    <span
                      className={`inline-block size-4.5 rounded-full bg-white shadow-xs transition-transform ${
                        !poweredByVisible ? "translate-x-5.5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                {/* Only the 2 browser/PWA fields that do not live in Store Settings */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-semibold text-ink">
                      PWA Home-Screen Short Name (optional)
                    </label>
                    <input
                      type="text"
                      value={shortName}
                      onChange={(e) => setShortName(e.target.value)}
                      placeholder={previewStoreName}
                      className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                    />
                    <p className="mt-1 text-[11px] text-muted">
                      Defaults to your Store Name when left blank.
                    </p>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12px] font-semibold text-ink">
                      Custom Browser Favicon URL (optional)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={faviconUrl}
                        onChange={(e) => setFaviconUrl(e.target.value)}
                        placeholder="https://.../favicon.png"
                        className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-[13px] text-ink outline-none focus:border-accent focus:bg-surface"
                      />
                      {faviconUrl || previewLogo ? (
                        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl border border-line bg-surface p-1.5">
                          <img
                            src={faviconUrl || previewLogo || ""}
                            alt="Favicon preview"
                            className="h-full w-full object-contain"
                          />
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>

              </form>
            </SectionCard>

            {/* Synced Store Identity Callout (Points to Store Settings as single source of truth) */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-sky-200/80 bg-sky-50/45 p-4 dark:border-sky-900/60 dark:bg-sky-950/20">
              <div className="flex items-center gap-3.5 min-w-0">
                {previewLogo ? (
                  <img
                    src={previewLogo}
                    alt={previewStoreName}
                    className="h-11 w-11 shrink-0 rounded-xl border border-line bg-surface p-1.5 object-contain"
                  />
                ) : (
                  <span className="grid size-11 shrink-0 place-items-center rounded-xl border border-sky-200 bg-surface text-sm font-bold text-sky-700 dark:border-sky-800 dark:text-sky-300">
                    {previewStoreName.slice(0, 2).toUpperCase()}
                  </span>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-semibold text-ink">
                      Store Identity Auto-Synced
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                      <CheckCircle2 size={10} /> Single source of truth
                    </span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted">
                    <strong className="text-ink">{previewStoreName}</strong>
                    {synced?.support_email ? ` · ${synced.support_email}` : ""} · Logos &amp; invoice footer inherit automatically from Store Settings.
                  </p>
                </div>
              </div>
              <Link
                href="/settings"
                className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold text-ink shadow-2xs transition hover:bg-surface-muted"
              >
                <Settings size={13} className="text-sky-600 dark:text-sky-400" />
                Edit in Store Settings
                <ArrowRight size={13} />
              </Link>
            </div>
          </div>

          {/* Right Sticky Live Browser Preview */}
          <div className="xl:col-span-5">
            <div className="sticky top-16 space-y-5">
              <SectionCard
                title="Live Custom Domain Preview"
                description="How shoppers see your storefront address bar, header, and footer."
              >
                <div className="overflow-hidden rounded-2xl border border-line bg-bg shadow-sm">
                  {/* Browser Chrome */}
                  <div className="flex items-center gap-2 border-b border-line bg-surface-muted/80 px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <span className="size-2.5 rounded-full bg-rose-400/80" />
                      <span className="size-2.5 rounded-full bg-amber-400/80" />
                      <span className="size-2.5 rounded-full bg-emerald-400/80" />
                    </div>
                    <div className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px]">
                      <Lock
                        size={11}
                        className={data?.verified ? "text-emerald-600 shrink-0" : "text-amber-500 shrink-0"}
                      />
                      <span className="truncate font-mono font-medium text-ink">
                        https://{previewDomain}
                      </span>
                    </div>
                  </div>

                  {/* Mock Storefront Header */}
                  <div className="border-b border-line bg-surface px-4 py-3.5 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {previewLogo ? (
                        <img
                          src={previewLogo}
                          alt={previewStoreName}
                          className="h-7 max-w-[110px] object-contain"
                        />
                      ) : (
                        <span className="grid size-7 place-items-center rounded-lg bg-accent text-xs font-bold text-accent-ink">
                          {previewStoreName.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span className="truncate text-[13px] font-semibold text-ink">
                        {shortName.trim() || previewStoreName}
                      </span>
                    </div>
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                      Online Store
                    </span>
                  </div>

                  {/* Mock Storefront Body */}
                  <div className="p-4 space-y-2.5">
                    <div className="h-16 rounded-xl bg-gradient-to-r from-sky-500/15 via-accent/15 to-emerald-500/15 border border-line/60 flex items-center justify-center text-xs font-semibold text-ink">
                      {previewStoreName} Catalog
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[1, 2, 3].map((n) => (
                        <div key={n} className="h-12 rounded-lg border border-line bg-surface" />
                      ))}
                    </div>
                  </div>

                  {/* Mock Footer */}
                  <div className="border-t border-line bg-surface px-4 py-2.5 text-center text-[10.5px] text-muted">
                    © {new Date().getFullYear()} {synced?.legal_name || previewStoreName}
                    {poweredByVisible ? (
                      <span className="ml-1.5 text-faint">· Powered by {brand.short_name}</span>
                    ) : (
                      <span className="ml-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                        · 100% White-Label
                      </span>
                    )}
                  </div>
                </div>
              </SectionCard>
            </div>
          </div>
        </div>

          {/* Sticky Bottom Save Action Bar (100% Light & Dark Mode Safe) */}
          <div className="sticky bottom-4 z-20 mt-6 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-line bg-surface/95 px-5 py-3.5 shadow-lg backdrop-blur-md">
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
                <Globe size={16} />
              </span>
              <div>
                <div className="text-[13.5px] font-semibold text-ink">
                  Domain White-Label Preferences
                </div>
                <div
                  className={`flex items-center gap-1.5 text-[12px] ${
                    prefsDirty
                      ? "text-amber-600 dark:text-amber-400"
                      : "text-emerald-600 dark:text-emerald-400"
                  }`}
                >
                  <CheckCircle2 size={13} />
                  <span>
                    {savingPrefs
                      ? "Saving domain preferences..."
                      : prefsDirty
                        ? "You have unsaved white-label preference changes"
                        : "Saves changes across your store workspace"}
                  </span>
                </div>
              </div>
            </div>
            <button
              type="submit"
              form="whitelabel-prefs-form"
              disabled={savingPrefs}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl bg-accent px-5 text-[13.5px] font-semibold text-white shadow-xs transition hover:bg-accent-hover disabled:opacity-60"
            >
              {savingPrefs ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
              <span>{savingPrefs ? "Saving..." : "Save Settings"}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
