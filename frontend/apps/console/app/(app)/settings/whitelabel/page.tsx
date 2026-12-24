"use client";

import {
  DEFAULT_BRAND_CONFIG,
  StickySettingsSaveBar,
  notify,
  useBrandConfig,
} from "@selfx/ui";
import {
  ArrowRight,
  Check,
  Copy,
  ExternalLink,
  Globe,
  Info,
  Lock,
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Trash2,
  Wand2,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";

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

type AccessMethod = "subfolder" | "subdomain" | "custom_domain";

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

type DomainSettingsData = {
  entitled: boolean;
  tenant_kind?: "organization" | "single_store";
  slug: string;
  access_method: AccessMethod;
  effective_access_method?: AccessMethod;
  primary_domain: string;
  subdomain: string | null;
  custom_domain: string | null;
  verified: boolean;
  verified_at: string | null;
  verification_token: string | null;
  dns_instructions: DnsRecord[];
  subdomain_dns_hint?: string;
  subfolder_url?: string;
  subdomain_url?: string | null;
  custom_domain_url?: string | null;
  default_storefront_url: string;
  active_storefront_url: string;
  brand_config: Record<string, unknown>;
  synced_identity?: SyncedIdentity;
};

function dnsRecordCaption(type: string): string {
  const upper = type.toUpperCase();
  if (upper === "CNAME") return "Recommended for subdomains.";
  if (upper === "TXT") return "Proves ownership while CNAME is propagating.";
  if (upper === "A") return "Use when a CNAME is not possible (apex domains).";
  return "Required DNS record.";
}

export default function WhiteLabelSettingsPage() {
  const brand = useBrandConfig();
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<DomainSettingsData | null>(null);

  // Access method & routing controls (GET/PUT /api/v1/tenant/domains)
  const [method, setMethod] = useState<AccessMethod>("subfolder");
  const [slugInput, setSlugInput] = useState("");
  const [subdomainInput, setSubdomainInput] = useState("");
  const [savingAccess, setSavingAccess] = useState(false);

  // Custom domain controls (PUT /api/v1/tenant/custom-domain + POST .../verify)
  const [domainInput, setDomainInput] = useState("");
  const [savingDomain, setSavingDomain] = useState(false);
  const [removingDomain, setRemovingDomain] = useState(false);
  const [verifyingDns, setVerifyingDns] = useState(false);
  const [lastCheckedLabel, setLastCheckedLabel] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Domain-only preferences (PUT /api/v1/tenant/brand)
  const [shortName, setShortName] = useState("");
  const [faviconUrl, setFaviconUrl] = useState("");
  const [poweredByVisible, setPoweredByVisible] = useState(true);
  const [savingPrefs, setSavingPrefs] = useState(false);

  const hydrate = useCallback((d: DomainSettingsData) => {
    setData(d);
    setMethod(d.access_method || "subfolder");
    setSlugInput(d.slug || "");
    setSubdomainInput(d.subdomain || "");
    const bc = d.brand_config ?? {};
    setShortName(String(bc.short_name ?? ""));
    setFaviconUrl(String(bc.favicon_url ?? ""));
    setPoweredByVisible(bc.powered_by_visible !== false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api<{ data: DomainSettingsData }>("/api/v1/tenant/domains");
      hydrate(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Could not load domain settings");
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveAccessMethod(targetMethod: AccessMethod) {
    setSavingAccess(true);
    try {
      const res = await api<{ data: DomainSettingsData }>("/api/v1/tenant/domains", {
        method: "PUT",
        body: JSON.stringify({
          access_method: targetMethod,
          slug: slugInput.trim() || undefined,
          subdomain: subdomainInput.trim(),
          custom_domain: data?.custom_domain ?? "",
        }),
      });
      hydrate(res.data);
      notify.success("Storefront access method saved.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save storefront access method");
    } finally {
      setSavingAccess(false);
    }
  }

  async function addCustomDomain(e?: FormEvent) {
    if (e) e.preventDefault();
    const nextDomain = domainInput.trim();
    if (!nextDomain) return;
    setSavingDomain(true);
    try {
      const res = await api<{ data: DomainSettingsData }>("/api/v1/tenant/custom-domain", {
        method: "PUT",
        body: JSON.stringify({ custom_domain: nextDomain }),
      });
      hydrate(res.data);
      setDomainInput("");
      setLastCheckedLabel(null);
      notify.success(
        "Custom domain added. Create the DNS records at your domain provider, then click Check DNS.",
      );
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to add custom domain");
    } finally {
      setSavingDomain(false);
    }
  }

  async function removeCustomDomain() {
    setRemovingDomain(true);
    try {
      const res = await api<{ data: DomainSettingsData }>("/api/v1/tenant/custom-domain", {
        method: "PUT",
        body: JSON.stringify({ custom_domain: null }),
      });
      hydrate(res.data);
      setLastCheckedLabel(null);
      notify.success("Domain removed. Your storefront now serves from the default store address.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to remove custom domain");
    } finally {
      setRemovingDomain(false);
    }
  }

  async function verifyDns() {
    setVerifyingDns(true);
    try {
      await api("/api/v1/tenant/custom-domain/verify", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setLastCheckedLabel(new Date().toLocaleString());
      notify.success("Domain verified & active! Automatic HTTPS is now enabled.");
      await load();
    } catch (err) {
      setLastCheckedLabel(`Checked ${new Date().toLocaleTimeString()} · Pending`);
      notify.error(err instanceof Error ? err.message : "DNS verification pending");
    } finally {
      setVerifyingDns(false);
    }
  }

  async function savePreferences(e?: FormEvent) {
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

  const isOrg = data?.tenant_kind === "organization";
  const prefix = isOrg ? "org" : "store";
  const primaryDomain =
    data?.primary_domain ||
    (typeof window !== "undefined" && window.location?.host) ||
    brand.domain ||
    DEFAULT_BRAND_CONFIG.domain;

  const synced = data?.synced_identity;
  const previewStoreName = synced?.store_name || "Your Store";
  const previewLogo = synced?.logo_url || null;

  const currentAddressUrl =
    data?.active_storefront_url ||
    data?.default_storefront_url ||
    `https://${primaryDomain}/${prefix}/${slugInput || "store"}`;

  const previewAddress =
    data?.custom_domain
      ? `https://${data.custom_domain}`
      : domainInput.trim()
        ? `https://${domainInput.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "")}`
        : method === "subdomain" && (subdomainInput.trim() || data?.subdomain)
          ? `https://${(subdomainInput.trim() || data?.subdomain || "").toLowerCase()}.${primaryDomain}`
          : currentAddressUrl;

  const savedBc = data?.brand_config ?? {};
  const prefsDirty =
    shortName.trim() !== String(savedBc.short_name ?? "").trim() ||
    faviconUrl.trim() !== String(savedBc.favicon_url ?? "").trim() ||
    poweredByVisible !== (savedBc.powered_by_visible !== false);

  const verifiedDateText =
    data?.verified && data.verified_at
      ? `Verified on ${new Date(data.verified_at).toLocaleString()}`
      : lastCheckedLabel || "Not checked yet";

  return (
    <div className="min-w-0 max-w-full space-y-6 pb-20">
      {/* Calm Breadcrumb + Heading Header (Matches Reference Images 1–3) */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[12.5px] text-muted">
            <Link href="/settings" className="transition hover:text-ink">
              Settings
            </Link>
            <span className="text-faint">/</span>
            <span className="font-medium text-ink">Custom Domain</span>
          </nav>
          <h1 className="text-[22px] sm:text-[24px] font-semibold tracking-tight text-ink">
            Custom Domain
          </h1>
        </div>

        {data?.active_storefront_url ? (
          <a
            href={data.active_storefront_url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-4 text-[13px] font-medium text-ink shadow-2xs transition hover:bg-surface-muted"
          >
            <ExternalLink size={14} className="text-muted" />
            <span>Open Storefront</span>
          </a>
        ) : null}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          <div className="xl:col-span-8 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <div className="flex items-center gap-3 py-12 text-sm text-muted">
              <RefreshCw size={16} className="animate-spin text-accent" />
              Loading domain configuration...
            </div>
          </div>
          <div className="xl:col-span-4 rounded-2xl border border-line bg-surface p-6 shadow-2xs">
            <div className="h-44 animate-pulse rounded-xl bg-surface-muted/60" />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
          {/* LEFT COLUMN (xl:col-span-8) */}
          <div className="min-w-0 space-y-6 xl:col-span-8">
            {/* Card 1: Your domains (Exact Reference Images 1–3) */}
            <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
              {/* Card Header */}
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-[15.5px] font-semibold text-ink">Your domains</h2>
                <span className="text-[12.5px] font-medium text-muted tabular-nums">
                  {data?.custom_domain ? "1 domain" : "0 domains"}
                </span>
              </div>

              {/* Subtle Sky-Blue Info Banner */}
              <div className="flex items-start gap-2.5 rounded-xl border border-sky-200/80 bg-sky-50/75 px-4 py-3 text-[12.5px] leading-relaxed text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-100">
                <Info size={15} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <p>
                  Use your own domain for this workspace instead of the platform storefront address. Add the domain, create the DNS record at your domain provider, then check DNS.
                </p>
              </div>

              {/* Horizontal Current Address Split Bar */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface sm:flex-row sm:items-center">
                <div className="shrink-0 border-b border-line bg-surface-muted/45 px-4 py-2.5 text-[12.5px] font-medium text-muted sm:w-44 sm:border-b-0 sm:border-r">
                  Current address
                </div>
                <div className="flex min-w-0 flex-1 items-center justify-between gap-2 px-4 py-2.5">
                  <span className="truncate font-mono text-[13px] font-medium text-ink" title={currentAddressUrl}>
                    {currentAddressUrl}
                  </span>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => copyValue("current-address", currentAddressUrl)}
                      title="Copy storefront address"
                      aria-label="Copy storefront address"
                      className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-ink"
                    >
                      {copiedKey === "current-address" ? (
                        <Check size={14} className="text-emerald-600" />
                      ) : (
                        <Copy size={14} />
                      )}
                    </button>
                    <a
                      href={currentAddressUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Open storefront address"
                      aria-label="Open storefront address"
                      className="inline-flex size-7 items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-ink"
                    >
                      <ExternalLink size={14} />
                    </a>
                  </div>
                </div>
              </div>

              {/* Clean Compact Access Method Segmented Bar */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-ink">Access method</span>
                  <span className="text-[11.5px] text-muted">
                    Active:{" "}
                    <span className="font-medium text-ink">
                      {data?.access_method === "custom_domain"
                        ? "Custom domain"
                        : data?.access_method === "subdomain"
                          ? "Subdomain"
                          : "App subfolder"}
                    </span>
                  </span>
                </div>

                <div
                  role="tablist"
                  aria-label="Storefront access method"
                  className="grid grid-cols-1 gap-1 rounded-xl border border-line bg-surface-muted/45 p-1 sm:grid-cols-3"
                >
                  {(
                    [
                      { id: "subfolder" as const, label: "App subfolder", tag: "RECOMMENDED" },
                      { id: "subdomain" as const, label: "Subdomain", tag: null },
                      {
                        id: "custom_domain" as const,
                        label: "Custom domain",
                        tag: data?.entitled ? null : "PRO",
                      },
                    ] as const
                  ).map((opt) => {
                    const selected = method === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => setMethod(opt.id)}
                        className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition ${
                          selected
                            ? "bg-surface text-ink shadow-2xs ring-1 ring-line/80 font-semibold"
                            : "text-muted hover:text-ink"
                        }`}
                      >
                        <span>{opt.label}</span>
                        {opt.tag ? (
                          <span className="rounded bg-surface-muted px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-muted">
                            {opt.tag}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>

                {/* App subfolder inline editor */}
                {method === "subfolder" ? (
                  <div className="rounded-xl border border-line/80 bg-bg/40 p-4 space-y-2.5">
                    <label className="block text-[12px] font-semibold text-ink">
                      Storefront path slug
                    </label>
                    <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition focus-within:border-accent sm:flex-row">
                      <span className="flex items-center border-b border-line bg-surface-muted/45 px-3 py-2 font-mono text-[12px] text-muted sm:border-b-0 sm:border-r">
                        https://{primaryDomain}/{prefix}/
                      </span>
                      <input
                        type="text"
                        value={slugInput}
                        onChange={(e) =>
                          setSlugInput(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))
                        }
                        placeholder={data?.slug || "store"}
                        className="h-10 min-w-0 flex-1 bg-transparent px-3 font-mono text-[13px] text-ink outline-none"
                      />
                      <button
                        type="button"
                        disabled={savingAccess}
                        onClick={() => void saveAccessMethod("subfolder")}
                        className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center border-t border-line bg-surface-muted/45 px-4 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50 sm:border-l sm:border-t-0"
                      >
                        {savingAccess ? "Saving..." : "Save"}
                      </button>
                    </div>
                    <p className="text-[11.5px] text-muted">
                      Works immediately with zero DNS setup. Lowercase letters, numbers, and hyphens only.
                    </p>
                  </div>
                ) : null}

                {/* Subdomain inline editor */}
                {method === "subdomain" ? (
                  <div className="rounded-xl border border-line/80 bg-bg/40 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-[12px] font-semibold text-ink">Subdomain</label>
                      <button
                        type="button"
                        onClick={() => setSubdomainInput(slugInput || data?.slug || "")}
                        className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-accent hover:underline"
                      >
                        <Wand2 size={12} />
                        <span>Use {isOrg ? "organization" : "store"} slug</span>
                      </button>
                    </div>
                    <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface transition focus-within:border-accent sm:flex-row">
                      <input
                        type="text"
                        value={subdomainInput}
                        onChange={(e) =>
                          setSubdomainInput(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))
                        }
                        placeholder={data?.slug || "yourstore"}
                        className="h-10 min-w-0 flex-1 bg-transparent px-3.5 font-mono text-[13px] text-ink outline-none"
                      />
                      <span className="flex items-center border-y border-line bg-surface-muted/45 px-3 py-2 font-mono text-[12px] text-muted sm:border-y-0 sm:border-l">
                        .{primaryDomain}
                      </span>
                      <button
                        type="button"
                        disabled={savingAccess || !subdomainInput.trim()}
                        onClick={() => void saveAccessMethod("subdomain")}
                        className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center bg-surface-muted/45 px-4 text-[12.5px] font-semibold text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-50 sm:border-l sm:border-line"
                      >
                        {savingAccess ? "Saving..." : "Save"}
                      </button>
                    </div>
                    {data?.subdomain_dns_hint ? (
                      <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted">
                        <Info size={13} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
                        <span>{data.subdomain_dns_hint}</span>
                      </p>
                    ) : null}
                  </div>
                ) : null}

                {/* Custom domain activation hint when switching back to an existing custom domain */}
                {method === "custom_domain" &&
                data?.custom_domain &&
                data.access_method !== "custom_domain" ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg/40 px-4 py-3">
                    <p className="text-[12.5px] text-muted">
                      Set <span className="font-mono font-medium text-ink">{data.custom_domain}</span> as your primary storefront address.
                    </p>
                    <button
                      type="button"
                      disabled={savingAccess || !data.entitled}
                      onClick={() => void saveAccessMethod("custom_domain")}
                      className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-line bg-surface px-3 text-[12px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
                    >
                      {savingAccess ? "Activating..." : "Activate custom domain"}
                    </button>
                  </div>
                ) : null}
              </div>

              {/* Plan Notice when not entitled */}
              {!data?.entitled ? (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/75 px-4 py-3 text-[12.5px] leading-relaxed text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100">
                  <ShieldCheck size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div>
                    <p className="font-semibold">Custom domain white-labeling is not included on your current plan.</p>
                    <p className="mt-0.5 text-amber-900/80 dark:text-amber-200/80">
                      Upgrade to a plan with{" "}
                      <code className="rounded bg-surface/80 px-1 py-0.5 font-mono text-[11px]">
                        module.custom_domain
                      </code>{" "}
                      or contact your platform administrator to enable custom domains.
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Add domain joined input + button bar (Exact Images 1–3) */}
              <form onSubmit={(e) => void addCustomDomain(e)} className="space-y-1.5">
                <label htmlFor="custom-domain-input" className="block text-[12.5px] font-semibold text-ink">
                  Add domain
                </label>
                <div className="flex overflow-hidden rounded-xl border border-line bg-surface transition focus-within:border-accent">
                  <input
                    id="custom-domain-input"
                    type="text"
                    value={domainInput}
                    onChange={(e) => setDomainInput(e.target.value)}
                    placeholder="shop.example.com"
                    disabled={!data?.entitled || savingDomain}
                    className="h-10 min-w-0 flex-1 bg-transparent px-3.5 text-[13px] text-ink placeholder:text-faint outline-none disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={!data?.entitled || savingDomain || !domainInput.trim()}
                    className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-l border-line bg-surface-muted/45 px-4 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Plus size={14} />
                    <span>{savingDomain ? "Adding..." : "Add domain"}</span>
                  </button>
                </div>
                <p className="text-[12px] leading-relaxed text-muted">
                  Enter a subdomain such as <span className="font-mono text-ink/80">shop.example.com</span>. An apex domain (<span className="font-mono text-ink/80">example.com</span>) may require ALIAS/ANAME support at your DNS provider.
                </p>
              </form>

              {/* Domain Card (Images 1 & 2) OR Empty State (Image 3) */}
              {data?.custom_domain ? (
                <div className="rounded-xl border border-line bg-surface p-5 space-y-4">
                  {/* Top Header Row */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Globe size={15} className="shrink-0 text-muted" />
                        <span className="truncate text-[14px] font-semibold text-ink">
                          {data.custom_domain}
                        </span>
                        {data.verified ? (
                          <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300">
                            Verified &amp; Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300">
                            Pending verification
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-muted">
                        Last check: {verifiedDateText}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        disabled={verifyingDns}
                        onClick={() => void verifyDns()}
                        className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50"
                      >
                        <RefreshCw size={13} className={verifyingDns ? "animate-spin" : ""} />
                        <span>
                          {verifyingDns
                            ? "Checking..."
                            : data.verified
                              ? "Re-verify DNS"
                              : "Check DNS"}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={removingDomain}
                        onClick={() => void removeCustomDomain()}
                        className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-200 bg-surface px-3 text-[12.5px] font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/70 dark:text-rose-400 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 size={13} />
                        <span>{removingDomain ? "Deleting..." : "Delete"}</span>
                      </button>
                    </div>
                  </div>

                  {/* DNS Setup Block */}
                  {data.dns_instructions && data.dns_instructions.length > 0 ? (
                    <div className="space-y-3 border-t border-line/70 pt-4">
                      <div className="space-y-1">
                        <h3 className="text-[13px] font-semibold text-ink">DNS setup</h3>
                        <p className="text-[12px] leading-relaxed text-muted">
                          Create these records at your domain provider, then click Check DNS. Changes usually take a few minutes, and up to 48 hours, to propagate.
                        </p>
                      </div>

                      <div className="overflow-x-auto rounded-xl border border-line">
                        <table className="w-full text-left">
                          <thead>
                            <tr className="border-b border-line bg-surface-muted/50 text-[12px] font-semibold text-ink">
                              <th className="px-4 py-2.5 w-44">Type</th>
                              <th className="px-4 py-2.5">Host / Name</th>
                              <th className="px-4 py-2.5">Value / Points to</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line bg-surface text-[12.5px]">
                            {data.dns_instructions.map((rec, idx) => (
                              <tr key={`${rec.type}-${idx}`}>
                                <td className="px-4 py-3.5 align-top">
                                  <span className="inline-block rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-semibold text-ink">
                                    {rec.type}
                                  </span>
                                  <p className="mt-1.5 text-[11.5px] leading-snug text-muted">
                                    {dnsRecordCaption(rec.type)}
                                  </p>
                                </td>
                                <td className="px-4 py-3.5 align-top">
                                  <div className="flex items-start gap-1.5">
                                    <span className="break-all font-mono text-[12.5px] text-ink">
                                      {rec.host}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => copyValue(`host-${idx}`, rec.host)}
                                      title={`Copy ${rec.type} host`}
                                      aria-label={`Copy ${rec.type} host`}
                                      className="mt-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition hover:bg-surface-muted hover:text-ink"
                                    >
                                      {copiedKey === `host-${idx}` ? (
                                        <Check size={13} className="text-emerald-600" />
                                      ) : (
                                        <Copy size={13} />
                                      )}
                                    </button>
                                  </div>
                                </td>
                                <td className="px-4 py-3.5 align-top">
                                  <div className="flex items-start gap-1.5">
                                    <span className="break-all font-mono text-[12.5px] text-ink">
                                      {rec.value}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => copyValue(`val-${idx}`, rec.value)}
                                      title={`Copy ${rec.type} value`}
                                      aria-label={`Copy ${rec.type} value`}
                                      className="mt-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition hover:bg-surface-muted hover:text-ink"
                                    >
                                      {copiedKey === `val-${idx}` ? (
                                        <Check size={13} className="text-emerald-600" />
                                      ) : (
                                        <Copy size={13} />
                                      )}
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <p className="text-[11.5px] text-muted">
                        Cloudflare users: set the record to DNS only (grey cloud) until verification completes.
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="py-8 text-center">
                  <div className="mx-auto grid size-12 place-items-center rounded-2xl bg-surface-muted/80 text-muted">
                    <Globe size={22} strokeWidth={1.6} />
                  </div>
                  <p className="mt-3 text-[13px] font-medium text-ink">
                    No custom domain yet. Add one to get started.
                  </p>
                </div>
              )}

              {/* Bottom SSL Padlock Note */}
              <div className="flex items-start gap-2 border-t border-line/70 pt-4 text-[11.5px] leading-relaxed text-muted">
                <Lock size={13} className="mt-0.5 shrink-0" />
                <p>
                  After verification, automatic HTTPS is provisioned for your domain. The SSL badge turns active once DNS verification succeeds.
                </p>
              </div>
            </section>

            {/* Card 2: White-label preferences */}
            <section className="rounded-2xl border border-line bg-surface p-6 shadow-2xs space-y-5">
              <div>
                <h2 className="text-[15.5px] font-semibold text-ink">White-label preferences</h2>
                <p className="mt-0.5 text-[12.5px] text-muted">
                  Control attribution and browser tab metadata served on your custom domain.
                </p>
              </div>

              <form id="whitelabel-prefs-form" onSubmit={(e) => void savePreferences(e)} className="space-y-4">
                <div
                  className={`flex items-center justify-between gap-4 rounded-xl border p-4 transition ${
                    !poweredByVisible
                      ? "border-emerald-200 bg-emerald-50/45 dark:border-emerald-800/70 dark:bg-emerald-950/25"
                      : "border-line bg-bg/40"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-semibold text-ink">
                        Hide &ldquo;Powered by {brand.short_name}&rdquo; footer badge
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                          !poweredByVisible
                            ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-200"
                            : "border border-line bg-surface text-muted"
                        }`}
                      >
                        {!poweredByVisible ? "Full white-label" : "Badge shown"}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">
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

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-[12.5px] font-medium text-ink">
                      PWA Home-Screen Short Name (optional)
                    </label>
                    <input
                      type="text"
                      value={shortName}
                      onChange={(e) => setShortName(e.target.value)}
                      placeholder={previewStoreName}
                      className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent"
                    />
                    <p className="mt-1 text-[11.5px] text-muted">
                      Defaults to your Store Name when left blank.
                    </p>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12.5px] font-medium text-ink">
                      Custom Browser Favicon URL (optional)
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={faviconUrl}
                        onChange={(e) => setFaviconUrl(e.target.value)}
                        placeholder="https://.../favicon.png"
                        className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink outline-none transition focus:border-accent"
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

              {/* Subtle Bottom Divider Strip: Store Identity Auto-Synced */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line/70 pt-4">
                <div className="flex min-w-0 items-center gap-3">
                  {previewLogo ? (
                    <img
                      src={previewLogo}
                      alt={previewStoreName}
                      className="size-9 shrink-0 rounded-xl border border-line bg-surface p-1 object-contain"
                    />
                  ) : (
                    <span className="grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-surface-muted text-xs font-semibold text-ink">
                      {previewStoreName.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0">
                    <div className="text-[12.5px] font-semibold text-ink">
                      Store Identity Auto-Synced
                    </div>
                    <p className="truncate text-[12px] text-muted">
                      {previewStoreName}
                      {synced?.support_email ? ` · ${synced.support_email}` : ""} · Logos &amp; invoice footer inherit from Store Settings.
                    </p>
                  </div>
                </div>
                <Link
                  href="/settings"
                  className="inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink transition hover:bg-surface-muted"
                >
                  <Settings size={13} className="text-muted" />
                  <span>Edit in Store Settings</span>
                  <ArrowRight size={12} className="text-muted" />
                </Link>
              </div>
            </section>
          </div>

          {/* RIGHT STICKY COLUMN (xl:col-span-4) */}
          <div className="xl:col-span-4">
            <div className="sticky top-6 space-y-5">
              {/* Card A: How it works (Exact Reference Images 1–3) */}
              <aside className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
                <h2 className="text-[15px] font-semibold text-ink">How it works</h2>
                <ol className="space-y-3.5 text-[12.5px] leading-relaxed text-muted">
                  {[
                    <>
                      Add the domain you own, for example{" "}
                      <span className="font-mono text-ink/85">shop.example.com</span>.
                    </>,
                    "Sign in at your domain provider (GoDaddy, Namecheap, Cloudflare…) and create the DNS records shown.",
                    "Come back and click Check DNS. Once verified, your online store answers on that domain with automatic HTTPS.",
                    "Your default storefront link keeps working alongside the custom domain.",
                  ].map((stepText, idx) => (
                    <li key={idx} className="flex items-start gap-3">
                      <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-[11.5px] font-semibold text-muted">
                        {idx + 1}
                      </span>
                      <span className="min-w-0 flex-1">{stepText}</span>
                    </li>
                  ))}
                </ol>
              </aside>

              {/* Card B: Live storefront preview */}
              <aside className="rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-3.5">
                <div>
                  <h2 className="text-[14.5px] font-semibold text-ink">Live storefront preview</h2>
                  <p className="mt-0.5 text-[12px] text-muted">
                    How shoppers see your address bar, header, and footer.
                  </p>
                </div>

                <div className="overflow-hidden rounded-xl border border-line bg-bg">
                  {/* Browser Chrome */}
                  <div className="flex items-center gap-2 border-b border-line bg-surface-muted/70 px-3 py-2">
                    <div className="flex items-center gap-1">
                      <span className="size-2 rounded-full bg-rose-400/80" />
                      <span className="size-2 rounded-full bg-amber-400/80" />
                      <span className="size-2 rounded-full bg-emerald-400/80" />
                    </div>
                    <div className="ml-1 flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-line bg-surface px-2 py-0.5 text-[11px]">
                      <Lock
                        size={10}
                        className={data?.verified ? "shrink-0 text-emerald-600" : "shrink-0 text-amber-500"}
                      />
                      <span className="truncate font-mono text-ink">{previewAddress}</span>
                    </div>
                  </div>

                  {/* Mock Storefront Header */}
                  <div className="flex items-center justify-between gap-2 border-b border-line bg-surface px-3.5 py-3">
                    <div className="flex min-w-0 items-center gap-2">
                      {previewLogo ? (
                        <img
                          src={previewLogo}
                          alt={previewStoreName}
                          className="h-6 max-w-[96px] object-contain"
                        />
                      ) : (
                        <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent text-[11px] font-bold text-accent-ink">
                          {previewStoreName.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span className="truncate text-[12.5px] font-semibold text-ink">
                        {shortName.trim() || previewStoreName}
                      </span>
                    </div>
                    <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300">
                      Online Store
                    </span>
                  </div>

                  {/* Mock Storefront Body */}
                  <div className="space-y-2 p-3.5">
                    <div className="flex h-14 items-center justify-center rounded-lg border border-line/70 bg-surface-muted/40 text-[11.5px] font-medium text-ink">
                      {previewStoreName} Catalog
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {[1, 2, 3].map((n) => (
                        <div key={n} className="h-10 rounded-lg border border-line bg-surface" />
                      ))}
                    </div>
                  </div>

                  {/* Mock Footer */}
                  <div className="border-t border-line bg-surface px-3.5 py-2 text-center text-[10.5px] text-muted">
                    © {new Date().getFullYear()} {synced?.legal_name || previewStoreName}
                    {poweredByVisible ? (
                      <span className="ml-1.5 text-faint">· Powered by {brand.short_name}</span>
                    ) : (
                      <span className="ml-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                        · 100% White-Label
                      </span>
                    )}
                  </div>
                </div>
              </aside>
            </div>
          </div>
        </div>
      )}

      {!loading ? (
        <StickySettingsSaveBar
          title="Domain White-Label Preferences"
          icon={<Globe size={16} />}
          saving={savingPrefs}
          isDirty={prefsDirty}
          savingLabel="Saving domain preferences..."
          dirtyLabel="You have unsaved white-label preference changes"
          cleanLabel="Saves changes across your store workspace"
          saveLabel="Save Settings"
          formId="whitelabel-prefs-form"
          unsavedGuardLabel="Domain white-label preferences"
        />
      ) : null}
    </div>
  );
}
