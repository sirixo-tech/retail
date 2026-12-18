"use client";

import { Button, DEFAULT_BRAND_CONFIG, StatusBadge, notify, useBrandConfig } from "@selfx/ui";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FolderTree,
  Globe,
  Info,
  Link2,
  RefreshCw,
  ShieldCheck,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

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

export type AccessMethod = "subfolder" | "subdomain" | "custom_domain";

type DnsRecord = { type: string; host: string; value: string };

type DomainPayload = {
  entitled: boolean;
  tenant_kind: "organization" | "single_store";
  slug: string;
  access_method: AccessMethod;
  effective_access_method: AccessMethod;
  primary_domain: string;
  subdomain: string | null;
  custom_domain: string | null;
  verified: boolean;
  verified_at: string | null;
  verification_token: string | null;
  dns_instructions: DnsRecord[];
  subdomain_dns_hint: string;
  subfolder_url: string;
  subdomain_url: string | null;
  custom_domain_url: string | null;
  active_storefront_url: string;
  brand_config?: Record<string, unknown>;
};

export function DomainAccessSettings({
  subjectLabel,
  onSaved,
}: {
  subjectLabel?: "organization directory" | "storefront";
  onSaved?: (payload: DomainPayload) => void;
}) {
  const brand = useBrandConfig();
  const [data, setData] = useState<DomainPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [method, setMethod] = useState<AccessMethod>("subfolder");
  const [slug, setSlug] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [customDomain, setCustomDomain] = useState("");
  const [hidePoweredBy, setHidePoweredBy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/domains");
      const d = res.data;
      setData(d);
      setMethod(d.access_method || "subfolder");
      setSlug(d.slug || "");
      setSubdomain(d.subdomain || "");
      setCustomDomain(d.custom_domain || "");
      setHidePoweredBy(d.brand_config?.powered_by_visible === false);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load domain settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function copyText(key: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    notify.success("Copied to clipboard.");
    setTimeout(() => setCopiedKey(null), 1600);
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/domains", {
        method: "PUT",
        body: JSON.stringify({
          access_method: method,
          slug: slug.trim() || undefined,
          subdomain: subdomain.trim(),
          custom_domain: customDomain.trim(),
        }),
      });
      setData(res.data);
      setMethod(res.data.access_method);
      setSlug(res.data.slug);
      setSubdomain(res.data.subdomain || "");
      setCustomDomain(res.data.custom_domain || "");
      onSaved?.(res.data);

      if (method === "custom_domain" && res.data.entitled) {
        try {
          await apiFetch("/api/v1/tenant/brand", {
            method: "PUT",
            body: JSON.stringify({ powered_by_visible: !hidePoweredBy }),
          });
        } catch (brandErr) {
          notify.error(
            brandErr instanceof Error
              ? `Domain saved, but branding update failed: ${brandErr.message}`
              : "Domain saved, but failed to update branding visibility.",
          );
          return;
        }
      }
      notify.success("Domain access method saved.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save domain settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handleVerifyDns() {
    setVerifying(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/custom-domain/verify", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setData(res.data);
      notify.success("Custom domain DNS verified and SSL activated.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "DNS verification failed.");
    } finally {
      setVerifying(false);
    }
  }

  if (loading || !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-28 rounded-2xl border border-line bg-surface" />
        <div className="h-44 rounded-2xl border border-line bg-surface" />
      </div>
    );
  }

  const isOrg = data.tenant_kind === "organization";
  const targetText = subjectLabel || (isOrg ? "organization directory" : "storefront");
  const primaryDomain =
    data.primary_domain ||
    (typeof window !== "undefined" && window.location?.host) ||
    brand.domain ||
    DEFAULT_BRAND_CONFIG.domain;
  const prefix = isOrg ? "org" : "store";
  const previewSubfolder = `https://${primaryDomain}/${prefix}/${slug || data.slug}`;
  const previewSubdomain = subdomain.trim()
    ? `https://${subdomain.trim().toLowerCase()}.${primaryDomain}/`
    : `https://${slug || data.slug}.${primaryDomain}/`;
  const previewCustom = customDomain.trim()
    ? `https://${customDomain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")}/`
    : "https://shop.yourbrand.com/";

  const primaryPreviewUrl =
    method === "subdomain"
      ? previewSubdomain
      : method === "custom_domain"
        ? previewCustom
        : previewSubfolder;

  const localPreviewHref = isOrg
    ? `/org/${encodeURIComponent(slug || data.slug)}`
    : `/store/${encodeURIComponent(slug || data.slug)}`;

  return (
    <div className="space-y-5">
      {/* Main Domains Card (Matching Attached Reference Images 1 & 2) */}
      <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex items-start gap-3">
            <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-bg text-ink">
              <Globe className="h-5 w-5" />
            </span>
            <div>
              <h2 className="text-base font-bold text-ink">Domains</h2>
              <p className="text-xs text-muted">
                Choose one public storefront link. Only the selected option is active for customers.
              </p>
            </div>
          </div>
          <Button variant="primary" onClick={() => void handleSave()} disabled={saving} className="cursor-pointer">
            {saving ? "Saving..." : "Save domain settings"}
          </Button>
        </div>

        {/* Customer Access Method: 3 Selectable Cards */}
        <div>
          <h3 className="text-sm font-bold text-ink">Customer access method</h3>
          <p className="mt-0.5 text-xs text-muted">
            Pick exactly one way customers should open your {targetText}. Other options stay saved but inactive.
          </p>

          <div className="mt-3.5 grid grid-cols-1 gap-3 md:grid-cols-3">
            {(
              [
                {
                  id: "subfolder" as const,
                  title: "App subfolder",
                  badge: "RECOMMENDED",
                  desc: "Default — use the standard path on your main app domain.",
                  icon: FolderTree,
                  iconClass: "bg-bg text-ink",
                },
                {
                  id: "subdomain" as const,
                  title: "Subdomain",
                  badge: null,
                  desc: "Branded link on your platform domain.",
                  icon: Globe,
                  iconClass: "bg-accent-soft text-accent",
                },
                {
                  id: "custom_domain" as const,
                  title: "Custom domain",
                  badge: data.entitled ? null : "PRO",
                  desc: "Use your own domain for the storefront.",
                  icon: Globe,
                  iconClass: "bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400",
                },
              ] as const
            ).map((opt) => {
              const active = method === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMethod(opt.id)}
                  className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-left transition ${
                    active
                      ? "border-accent bg-accent-soft/35 ring-1 ring-accent/30"
                      : "border-line bg-surface hover:border-accent/40"
                  }`}
                >
                  <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${opt.iconClass}`}>
                    <opt.icon className="h-4.5 w-4.5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-bold text-ink">{opt.title}</span>
                      {opt.badge ? (
                        <span className="rounded-full bg-bg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted">
                          {opt.badge}
                        </span>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-muted">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Primary Customer URL Banner */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-bg/60 p-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5">
              <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-sky-50 text-sky-600 dark:bg-sky-950/50 dark:text-sky-400">
                <Link2 className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-bold text-ink">Primary customer URL</p>
                <p className="text-[11px] text-muted">
                  {method === "subdomain"
                    ? "Subdomain on your platform domain."
                    : method === "custom_domain"
                      ? "White-label custom domain with automated TLS."
                      : "Standard path on your platform domain."}
                </p>
              </div>
            </div>
            <p className="mt-2.5 truncate font-mono text-sm font-medium text-ink">{primaryPreviewUrl}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void copyText("primary", primaryPreviewUrl)}
              className="cursor-pointer"
            >
              {copiedKey === "primary" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              Copy
            </Button>
            <a
              href={localPreviewHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-xl bg-accent px-3.5 text-xs font-semibold text-white shadow-2xs transition hover:opacity-95"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open
            </a>
          </div>
        </div>

        {/* Active Option Configuration Card */}
        <div className="space-y-4 rounded-2xl border border-line bg-surface p-5">
          {method === "subfolder" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-bg px-3 py-1 text-xs font-semibold text-ink">
                  App subfolder active
                </span>
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">Storefront path slug</label>
                <div className="flex overflow-hidden rounded-xl border border-line bg-bg focus-within:border-accent">
                  <span className="flex items-center border-r border-line bg-surface px-3 font-mono text-xs text-muted">
                    https://{primaryDomain}/{prefix}/
                  </span>
                  <input
                    value={slug}
                    onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                    placeholder={data.slug}
                    className="h-10 flex-1 bg-transparent px-3 font-mono text-sm text-ink outline-none"
                  />
                </div>
                <p className="mt-1.5 text-xs text-muted">
                  Works immediately with zero DNS setup. Lowercase letters, numbers, and hyphens only.
                </p>
              </div>
            </>
          ) : null}

          {method === "subdomain" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1 text-xs font-semibold text-accent">
                  Subdomain active
                </span>
                <button
                  type="button"
                  onClick={() => setSubdomain(slug || data.slug)}
                  className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-ink transition hover:text-accent"
                >
                  <Wand2 className="h-3.5 w-3.5 text-accent" />
                  Use {isOrg ? "organization" : "store"} slug
                </button>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">Subdomain</label>
                <div className="flex overflow-hidden rounded-xl border border-line bg-bg focus-within:border-accent">
                  <input
                    value={subdomain}
                    onChange={(e) => setSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                    placeholder={data.slug}
                    className="h-10 flex-1 bg-transparent px-3.5 font-mono text-sm text-ink outline-none"
                  />
                  <span className="flex items-center border-l border-line bg-surface px-3.5 font-mono text-xs text-muted">
                    .{primaryDomain}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-muted">
                  Customers can open your {targetText} at subdomain.{primaryDomain}. Lowercase letters, numbers, and hyphens only.
                </p>
              </div>

              <div className="space-y-2.5 rounded-xl border border-line bg-bg/60 p-3.5">
                <p className="truncate font-mono text-xs text-ink">{previewSubdomain}</p>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void copyText("sub", previewSubdomain)}
                    className="cursor-pointer"
                  >
                    {copiedKey === "sub" ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    Copy
                  </Button>
                  <a
                    href={localPreviewHref}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink hover:border-accent/40"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-muted" />
                    Open
                  </a>
                </div>
              </div>

              <div className="flex items-start gap-2.5 rounded-xl border border-sky-200/80 bg-sky-50/70 p-3.5 text-xs dark:border-sky-900/60 dark:bg-sky-950/30">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600 dark:text-sky-400" />
                <div>
                  <p className="font-semibold text-ink">Subdomain DNS</p>
                  <p className="mt-0.5 text-muted">{data.subdomain_dns_hint}</p>
                </div>
              </div>
            </>
          ) : null}

          {method === "custom_domain" ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-50 px-3 py-1 text-xs font-semibold text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                    Custom domain
                  </span>
                  {data.custom_domain ? (
                    <StatusBadge status={data.verified ? "verified" : "pending"} />
                  ) : null}
                </div>
                {!data.entitled ? (
                  <span className="text-xs font-semibold text-amber-700 dark:text-amber-300">
                    Requires plan with Custom Domain enabled
                  </span>
                ) : null}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-ink">Custom hostname</label>
                <input
                  value={customDomain}
                  onChange={(e) => setCustomDomain(e.target.value.trim().toLowerCase())}
                  placeholder="shop.yourbrand.com"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3.5 font-mono text-sm text-ink outline-none focus:border-accent"
                />
                <p className="mt-1.5 text-xs text-muted">
                  Enter your own external domain or subdomain (without https://). Save first to generate DNS verification records.
                </p>
              </div>

              {data.dns_instructions.length > 0 ? (
                <div className="space-y-3 rounded-xl border border-line bg-bg/50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-accent" />
                      <span className="text-xs font-bold text-ink">DNS Verification Records</span>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={verifying}
                      onClick={() => void handleVerifyDns()}
                      className="cursor-pointer"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${verifying ? "animate-spin" : ""}`} />
                      {verifying ? "Checking DNS..." : data.verified ? "Re-verify DNS" : "Verify DNS"}
                    </Button>
                  </div>
                  <div className="overflow-x-auto rounded-lg border border-line bg-surface">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-line bg-bg text-[10.5px] uppercase text-muted">
                        <tr>
                          <th className="px-3 py-2">Type</th>
                          <th className="px-3 py-2">Host</th>
                          <th className="px-3 py-2">Value</th>
                          <th className="px-3 py-2 text-right">Copy</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line font-mono text-[11.5px]">
                        {data.dns_instructions.map((rec) => (
                          <tr key={`${rec.type}-${rec.host}`}>
                            <td className="px-3 py-2 font-bold text-accent">{rec.type}</td>
                            <td className="px-3 py-2 text-ink">{rec.host}</td>
                            <td className="max-w-[260px] truncate px-3 py-2 text-muted">{rec.value}</td>
                            <td className="px-3 py-2 text-right">
                              <button
                                type="button"
                                onClick={() => void copyText(rec.host, rec.value)}
                                className="cursor-pointer rounded-md border border-line px-2 py-1 text-[10.5px] font-sans font-semibold text-ink hover:border-accent"
                              >
                                {copiedKey === rec.host ? "Copied" : "Copy"}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {data.verified ? (
                    <p className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="h-4 w-4" />
                      Verified and active on https://{data.custom_domain}/
                    </p>
                  ) : null}
                </div>
              ) : null}

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-line bg-bg/50 px-4 py-3">
                <div>
                  <p className="text-xs font-semibold text-ink">Hide &ldquo;Powered by {brand.short_name}&rdquo; badge</p>
                  <p className="text-[11px] text-muted">Pure white-label experience when accessed through your custom domain.</p>
                </div>
                <input
                  type="checkbox"
                  checked={hidePoweredBy}
                  onChange={(e) => setHidePoweredBy(e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-accent"
                />
              </label>
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}
