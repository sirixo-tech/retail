"use client";

import { DEFAULT_BRAND_CONFIG, notify, useBrandConfig } from "@selfx/ui";
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Info,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wand2,
} from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";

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

function dnsRecordCaption(type: string): string {
  const upper = type.toUpperCase();
  if (upper === "CNAME") return "Recommended for subdomains.";
  if (upper === "TXT") return "Proves ownership while CNAME is propagating.";
  if (upper === "A") return "Use when a CNAME is not possible (apex domains).";
  return "Required DNS record.";
}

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
  const [savingDomain, setSavingDomain] = useState(false);
  const [removingDomain, setRemovingDomain] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [lastCheckedLabel, setLastCheckedLabel] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [method, setMethod] = useState<AccessMethod>("subfolder");
  const [slug, setSlug] = useState("");
  const [subdomain, setSubdomain] = useState("");
  const [customDomainInput, setCustomDomainInput] = useState("");
  const [hidePoweredBy, setHidePoweredBy] = useState(false);

  const hydrate = useCallback((d: DomainPayload) => {
    setData(d);
    setMethod(d.access_method || "subfolder");
    setSlug(d.slug || "");
    setSubdomain(d.subdomain || "");
    setHidePoweredBy(d.brand_config?.powered_by_visible === false);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/domains");
      hydrate(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load domain settings.");
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  useEffect(() => {
    void load();
  }, [load]);

  async function copyText(key: string, text: string) {
    if (typeof navigator === "undefined" || !navigator.clipboard) return;
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    notify.success("Copied to clipboard.");
    setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1600);
  }

  async function handleSaveAccess(targetMethod: AccessMethod) {
    setSaving(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/domains", {
        method: "PUT",
        body: JSON.stringify({
          access_method: targetMethod,
          slug: slug.trim() || undefined,
          subdomain: subdomain.trim(),
          custom_domain: data?.custom_domain ?? "",
        }),
      });
      hydrate(res.data);
      onSaved?.(res.data);
      notify.success("Domain access method saved.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save domain settings.");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddCustomDomain(e?: FormEvent) {
    if (e) e.preventDefault();
    const nextDomain = customDomainInput.trim();
    if (!nextDomain) return;
    setSavingDomain(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/custom-domain", {
        method: "PUT",
        body: JSON.stringify({ custom_domain: nextDomain }),
      });
      hydrate(res.data);
      setCustomDomainInput("");
      setLastCheckedLabel(null);
      onSaved?.(res.data);
      notify.success("Custom domain added. Create the DNS records below, then click Check DNS.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to add custom domain.");
    } finally {
      setSavingDomain(false);
    }
  }

  async function handleRemoveCustomDomain() {
    setRemovingDomain(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/custom-domain", {
        method: "PUT",
        body: JSON.stringify({ custom_domain: null }),
      });
      hydrate(res.data);
      setLastCheckedLabel(null);
      onSaved?.(res.data);
      notify.success("Domain removed.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to remove custom domain.");
    } finally {
      setRemovingDomain(false);
    }
  }

  async function handleTogglePoweredBy(nextHide: boolean) {
    setHidePoweredBy(nextHide);
    try {
      await apiFetch("/api/v1/tenant/brand", {
        method: "PUT",
        body: JSON.stringify({ powered_by_visible: !nextHide }),
      });
      notify.success("Branding preference saved.");
    } catch (err) {
      setHidePoweredBy(!nextHide);
      notify.error(err instanceof Error ? err.message : "Failed to update branding visibility.");
    }
  }

  async function handleVerifyDns() {
    setVerifying(true);
    try {
      const res = await apiFetch<{ data: DomainPayload }>("/api/v1/tenant/custom-domain/verify", {
        method: "POST",
        body: JSON.stringify({}),
      });
      hydrate(res.data);
      setLastCheckedLabel(new Date().toLocaleString());
      onSaved?.(res.data);
      notify.success("Custom domain DNS verified and SSL activated.");
    } catch (err) {
      setLastCheckedLabel(`Checked ${new Date().toLocaleTimeString()} · Pending`);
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

  const currentAddressUrl =
    data.active_storefront_url || `https://${primaryDomain}/${prefix}/${slug || data.slug}`;

  const localPreviewHref = isOrg
    ? `/org/${encodeURIComponent(slug || data.slug)}`
    : `/store/${encodeURIComponent(slug || data.slug)}`;

  const verifiedDateText =
    data.verified && data.verified_at
      ? `Verified on ${new Date(data.verified_at).toLocaleString()}`
      : lastCheckedLabel || "Not checked yet";

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      <section className="space-y-5 rounded-2xl border border-line bg-surface p-6 shadow-2xs xl:col-span-8">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[15.5px] font-semibold text-ink">Your domains</h2>
          <span className="text-[12.5px] font-medium text-muted tabular-nums">
            {data.custom_domain ? "1 domain" : "0 domains"}
          </span>
        </div>

        <div className="flex items-start gap-2.5 rounded-xl border border-sky-200/80 bg-sky-50/75 px-4 py-3 text-[12.5px] leading-relaxed text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/30 dark:text-sky-100">
          <Info size={15} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
          <p>
            Use your own domain for this {targetText} instead of the platform address. Add the domain, create the DNS record at your domain provider, then check DNS.
          </p>
        </div>

        <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface sm:flex-row sm:items-center">
          <div className="shrink-0 border-b border-line bg-surface-muted/45 px-4 py-2.5 text-[12.5px] font-medium text-muted sm:w-44 sm:border-b-0 sm:border-r">
            Current address
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-between gap-2 px-4 py-2.5">
            <span className="truncate font-mono text-[13px] font-medium text-ink">
              {currentAddressUrl}
            </span>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => void copyText("primary", currentAddressUrl)}
                aria-label="Copy address"
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                {copiedKey === "primary" ? (
                  <Check size={14} className="text-emerald-600" />
                ) : (
                  <Copy size={14} />
                )}
              </button>
              <a
                href={localPreviewHref}
                target="_blank"
                rel="noreferrer"
                aria-label="Open address"
                className="inline-flex size-7 items-center justify-center rounded-lg text-muted transition hover:bg-surface-muted hover:text-ink"
              >
                <ExternalLink size={14} />
              </a>
            </div>
          </div>
        </div>

        {/* Compact Access Method Segmented Bar */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12.5px] font-semibold text-ink">Access method</span>
            <span className="text-[11.5px] text-muted">
              Active:{" "}
              <span className="font-medium text-ink">
                {data.access_method === "custom_domain"
                  ? "Custom domain"
                  : data.access_method === "subdomain"
                    ? "Subdomain"
                    : "App subfolder"}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-1 gap-1 rounded-xl border border-line bg-surface-muted/45 p-1 sm:grid-cols-3">
            {(
              [
                { id: "subfolder" as const, label: "App subfolder", tag: "RECOMMENDED" },
                { id: "subdomain" as const, label: "Subdomain", tag: null },
                {
                  id: "custom_domain" as const,
                  label: "Custom domain",
                  tag: data.entitled ? null : "PRO",
                },
              ] as const
            ).map((opt) => {
              const active = method === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setMethod(opt.id)}
                  className={`inline-flex h-9 cursor-pointer items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] font-medium transition ${
                    active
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

          {method === "subfolder" ? (
            <div className="space-y-2.5 rounded-xl border border-line/80 bg-bg/40 p-4">
              <label className="block text-[12px] font-semibold text-ink">Path slug</label>
              <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent sm:flex-row">
                <span className="flex items-center border-b border-line bg-surface-muted/45 px-3 py-2 font-mono text-[12px] text-muted sm:border-b-0 sm:border-r">
                  https://{primaryDomain}/{prefix}/
                </span>
                <input
                  value={slug}
                  onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))}
                  placeholder={data.slug}
                  className="h-10 min-w-0 flex-1 bg-transparent px-3 font-mono text-[13px] text-ink outline-none"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSaveAccess("subfolder")}
                  className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center border-t border-line bg-surface-muted/45 px-4 text-[12.5px] font-semibold text-ink hover:bg-surface-muted disabled:opacity-50 sm:border-l sm:border-t-0"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
              <p className="text-[11.5px] text-muted">
                Works immediately with zero DNS setup. Lowercase letters, numbers, and hyphens only.
              </p>
            </div>
          ) : null}

          {method === "subdomain" ? (
            <div className="space-y-2.5 rounded-xl border border-line/80 bg-bg/40 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[12px] font-semibold text-ink">Subdomain</label>
                <button
                  type="button"
                  onClick={() => setSubdomain(slug || data.slug)}
                  className="inline-flex cursor-pointer items-center gap-1 text-[12px] font-medium text-accent hover:underline"
                >
                  <Wand2 size={12} />
                  <span>Use {isOrg ? "organization" : "store"} slug</span>
                </button>
              </div>
              <div className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent sm:flex-row">
                <input
                  value={subdomain}
                  onChange={(e) =>
                    setSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))
                  }
                  placeholder={data.slug}
                  className="h-10 min-w-0 flex-1 bg-transparent px-3.5 font-mono text-[13px] text-ink outline-none"
                />
                <span className="flex items-center border-y border-line bg-surface-muted/45 px-3 py-2 font-mono text-[12px] text-muted sm:border-y-0 sm:border-l">
                  .{primaryDomain}
                </span>
                <button
                  type="button"
                  disabled={saving || !subdomain.trim()}
                  onClick={() => void handleSaveAccess("subdomain")}
                  className="inline-flex h-10 shrink-0 cursor-pointer items-center justify-center bg-surface-muted/45 px-4 text-[12.5px] font-semibold text-ink hover:bg-surface-muted disabled:opacity-50 sm:border-l sm:border-line"
                >
                  {saving ? "Saving..." : "Save"}
                </button>
              </div>
              <p className="flex items-start gap-1.5 text-[11.5px] leading-relaxed text-muted">
                <Info size={13} className="mt-0.5 shrink-0 text-sky-600 dark:text-sky-400" />
                <span>{data.subdomain_dns_hint}</span>
              </p>
            </div>
          ) : null}
        </div>

        {!data.entitled ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-200/80 bg-amber-50/75 px-4 py-3 text-[12.5px] text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/30 dark:text-amber-100">
            <ShieldCheck size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <p>
              Requires a plan with{" "}
              <code className="rounded bg-surface/80 px-1 py-0.5 font-mono text-[11px]">
                module.custom_domain
              </code>{" "}
              enabled.
            </p>
          </div>
        ) : null}

        <form onSubmit={(e) => void handleAddCustomDomain(e)} className="space-y-1.5">
          <label className="block text-[12.5px] font-semibold text-ink">Add domain</label>
          <div className="flex overflow-hidden rounded-xl border border-line bg-surface focus-within:border-accent">
            <input
              value={customDomainInput}
              onChange={(e) => setCustomDomainInput(e.target.value)}
              placeholder="shop.example.com"
              disabled={!data.entitled || savingDomain}
              className="h-10 min-w-0 flex-1 bg-transparent px-3.5 text-[13px] text-ink placeholder:text-faint outline-none disabled:opacity-50"
            />
            <button
              type="submit"
              disabled={!data.entitled || savingDomain || !customDomainInput.trim()}
              className="inline-flex h-10 shrink-0 cursor-pointer items-center gap-1.5 border-l border-line bg-surface-muted/45 px-4 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus size={14} />
              <span>{savingDomain ? "Adding..." : "Add domain"}</span>
            </button>
          </div>
          <p className="text-[12px] text-muted">
            Enter a subdomain such as <span className="font-mono text-ink/80">shop.example.com</span>. An apex domain (<span className="font-mono text-ink/80">example.com</span>) may require ALIAS/ANAME support at your DNS provider.
          </p>
        </form>

        {data.custom_domain ? (
          <div className="space-y-4 rounded-xl border border-line bg-surface p-5">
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
                <p className="text-[12px] text-muted">Last check: {verifiedDateText}</p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => void handleVerifyDns()}
                  className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-[12.5px] font-medium text-ink transition hover:bg-surface-muted disabled:opacity-50"
                >
                  <RefreshCw size={13} className={verifying ? "animate-spin" : ""} />
                  <span>{verifying ? "Checking..." : data.verified ? "Re-verify DNS" : "Check DNS"}</span>
                </button>
                <button
                  type="button"
                  disabled={removingDomain}
                  onClick={() => void handleRemoveCustomDomain()}
                  className="inline-flex h-8.5 cursor-pointer items-center gap-1.5 rounded-lg border border-rose-200 bg-surface px-3 text-[12.5px] font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:border-rose-900/70 dark:text-rose-400 dark:hover:bg-rose-950/40"
                >
                  <Trash2 size={13} />
                  <span>{removingDomain ? "Deleting..." : "Delete"}</span>
                </button>
              </div>
            </div>

            {data.dns_instructions.length > 0 ? (
              <div className="space-y-3 border-t border-line/70 pt-4">
                <div className="space-y-1">
                  <h3 className="text-[13px] font-semibold text-ink">DNS setup</h3>
                  <p className="text-[12px] text-muted">
                    Create these records at your domain provider, then click Check DNS. Changes usually take a few minutes, and up to 48 hours, to propagate.
                  </p>
                </div>

                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-line bg-surface-muted/50 text-[12px] font-semibold text-ink">
                        <th className="w-44 px-4 py-2.5">Type</th>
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
                                onClick={() => void copyText(`host-${idx}`, rec.host)}
                                className="mt-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-ink"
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
                                onClick={() => void copyText(`val-${idx}`, rec.value)}
                                className="mt-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted hover:bg-surface-muted hover:text-ink"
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

            {data.entitled ? (
              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-line bg-bg/40 px-4 py-3">
                <div>
                  <p className="text-[12.5px] font-semibold text-ink">
                    Hide &ldquo;Powered by {brand.short_name}&rdquo; badge
                  </p>
                  <p className="text-[11.5px] text-muted">
                    Pure white-label experience when accessed through your custom domain.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={hidePoweredBy}
                  onChange={(e) => void handleTogglePoweredBy(e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-accent"
                />
              </label>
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

        <div className="flex items-start gap-2 border-t border-line/70 pt-4 text-[11.5px] leading-relaxed text-muted">
          <Lock size={13} className="mt-0.5 shrink-0" />
          <p>
            After verification, automatic HTTPS is provisioned for your domain. The SSL badge turns active once DNS verification succeeds.
          </p>
        </div>
      </section>

      <aside className="xl:col-span-4">
        <div className="sticky top-6 rounded-2xl border border-line bg-surface p-5 shadow-2xs space-y-4">
          <h3 className="text-[15px] font-semibold text-ink">How it works</h3>
          <ol className="space-y-3.5 text-[12.5px] leading-relaxed text-muted">
            {[
              <>
                Add the domain you own, for example{" "}
                <span className="font-mono text-ink/85">shop.example.com</span>.
              </>,
              "Sign in at your domain provider (GoDaddy, Namecheap, Cloudflare…) and create the DNS records shown.",
              `Come back and click Check DNS. Once verified, your ${targetText} answers on that domain with automatic HTTPS.`,
              "Your default platform address keeps working alongside the custom domain.",
            ].map((stepText, idx) => (
              <li key={idx} className="flex items-start gap-3">
                <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-surface-muted text-[11.5px] font-semibold text-muted">
                  {idx + 1}
                </span>
                <span className="min-w-0 flex-1">{stepText}</span>
              </li>
            ))}
          </ol>
        </div>
      </aside>
    </div>
  );
}
