"use client";

import { Button, PageHeader, StatusBadge, StickySettingsSaveBar, notify } from "@selfx/ui";
import {
  Building2,
  CreditCard,
  ExternalLink,
  Globe,
  MapPin,
  Palette,
  RefreshCw,
  Settings,
  Shield,
  Store,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DomainAccessSettings } from "./domain-access-settings";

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

type MemberStoreItem = {
  id: string;
  name: string;
  slug: string;
  public_slug: string;
  city: string;
  status: string;
  visible_on_hub: boolean;
  plan_name: string;
  is_covered_by_org: boolean;
};

type OrgSettingsApi = {
  organization: {
    id: string;
    name: string;
    legal_name: string | null;
    org_type: string;
    slug: string;
    email: string;
    phone: string | null;
    gstin: string | null;
    billing_mode: "organization_pays" | "vendor_pays" | "hybrid";
    active_storefront_url?: string;
    plan_name: string | null;
  };
  storefront: {
    enabled: boolean;
    name: string;
    slug: string;
    tagline: string;
    description: string;
    logo_url: string | null;
    banner_url: string | null;
    banner_title: string;
    banner_subtitle: string;
    announcement_text: string;
    contact_email: string;
    contact_phone: string;
    address: string;
    city: string;
    lat: number | string | null;
    lng: number | string | null;
    directions_url: string;
    social_links: { instagram: string; facebook: string; whatsapp: string; website: string };
    seo_title: string;
    seo_description: string;
    store_visibility: Record<string, boolean>;
  };
  branding: {
    organization_logo_url: string | null;
    storefront_logo_url: string | null;
    cover_image_url: string | null;
    primary_color: string;
    secondary_color: string;
    accent_color: string;
    theme_mode: "light" | "dark" | "system";
  };
  billing: {
    mode: "organization_pays" | "vendor_pays" | "hybrid";
    allow_vendor_plan_switch: boolean;
    covered_tenant_ids: string[];
    covered_features: string[];
  };
  member_stores: MemberStoreItem[];
  available_features: { key: string; name: string }[];
};

const ORG_TYPES = [
  "Shopping Mall",
  "Retail Park",
  "Retail Chain",
  "University / Campus",
  "Commercial Complex",
  "Airport / Transit Hub",
  "Department Store",
  "Retail Hub",
];

export function OrganizationSettingsWorkspace() {
  const [tab, setTab] = useState<"general" | "domains" | "branding" | "billing">("general");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<"logo" | "cover" | null>(null);
  const logoRef = useRef<HTMLInputElement | null>(null);
  const coverRef = useRef<HTMLInputElement | null>(null);

  const [payload, setPayload] = useState<OrgSettingsApi | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");

  // Form states cleanly hydrated from nested API contract
  const [name, setName] = useState("");
  const [legalName, setLegalName] = useState("");
  const [orgType, setOrgType] = useState("Retail Hub");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [gstin, setGstin] = useState("");

  const [sfEnabled, setSfEnabled] = useState(true);
  const [tagline, setTagline] = useState("");
  const [description, setDescription] = useState("");
  const [bannerTitle, setBannerTitle] = useState("");
  const [bannerSubtitle, setBannerSubtitle] = useState("");
  const [announcement, setAnnouncement] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [directionsUrl, setDirectionsUrl] = useState("");
  const [instagram, setInstagram] = useState("");
  const [facebook, setFacebook] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [website, setWebsite] = useState("");
  const [seoTitle, setSeoTitle] = useState("");
  const [seoDesc, setSeoDesc] = useState("");
  const [storeVisibility, setStoreVisibility] = useState<Record<string, boolean>>({});

  const [logoUrl, setLogoUrl] = useState("");
  const [coverUrl, setCoverUrl] = useState("");
  const [primaryColor, setPrimaryColor] = useState("#F26B21");
  const [accentColor, setAccentColor] = useState("#16A34A");
  const [themeMode, setThemeMode] = useState<"light" | "dark" | "system">("light");

  const [billingMode, setBillingMode] = useState<"organization_pays" | "vendor_pays" | "hybrid">("organization_pays");
  const [allowVendorSwitch, setAllowVendorSwitch] = useState(false);
  const [coveredTenantIds, setCoveredTenantIds] = useState<string[]>([]);
  const [coveredFeatures, setCoveredFeatures] = useState<string[]>([]);

  const hydrate = useCallback((d: OrgSettingsApi) => {
    setPayload(d);
    setName(d.organization.name || "");
    setLegalName(d.organization.legal_name || "");
    setOrgType(d.organization.org_type || "Retail Hub");
    setEmail(d.organization.email || "");
    setPhone(d.organization.phone || "");
    setGstin(d.organization.gstin || "");

    setSfEnabled(d.storefront.enabled !== false);
    setTagline(d.storefront.tagline || "");
    setDescription(d.storefront.description || "");
    setBannerTitle(d.storefront.banner_title || "");
    setBannerSubtitle(d.storefront.banner_subtitle || "");
    setAnnouncement(d.storefront.announcement_text || "");
    setAddress(d.storefront.address || "");
    setCity(d.storefront.city || "");
    setLat(d.storefront.lat != null ? String(d.storefront.lat) : "");
    setLng(d.storefront.lng != null ? String(d.storefront.lng) : "");
    setDirectionsUrl(d.storefront.directions_url || "");
    setInstagram(d.storefront.social_links?.instagram || "");
    setFacebook(d.storefront.social_links?.facebook || "");
    setWhatsapp(d.storefront.social_links?.whatsapp || "");
    setWebsite(d.storefront.social_links?.website || "");
    setSeoTitle(d.storefront.seo_title || "");
    setSeoDesc(d.storefront.seo_description || "");

    const vis: Record<string, boolean> = {};
    for (const ms of d.member_stores ?? []) {
      vis[ms.id] = ms.visible_on_hub;
    }
    setStoreVisibility(vis);

    setLogoUrl(d.branding.organization_logo_url || d.branding.storefront_logo_url || d.storefront.logo_url || "");
    setCoverUrl(d.branding.cover_image_url || d.storefront.banner_url || "");
    setPrimaryColor(d.branding.primary_color || "#F26B21");
    setAccentColor(d.branding.accent_color || "#16A34A");
    setThemeMode(d.branding.theme_mode || "light");

    setBillingMode(d.billing.mode || d.organization.billing_mode || "organization_pays");
    setAllowVendorSwitch(Boolean(d.billing.allow_vendor_plan_switch));
    setCoveredTenantIds(d.billing.covered_tenant_ids ?? []);
    setCoveredFeatures(d.billing.covered_features ?? []);

    setSavedSnapshot(
      JSON.stringify({
        name: d.organization.name || "",
        legalName: d.organization.legal_name || "",
        orgType: d.organization.org_type || "Retail Hub",
        email: d.organization.email || "",
        phone: d.organization.phone || "",
        gstin: d.organization.gstin || "",
        sfEnabled: d.storefront.enabled !== false,
        tagline: d.storefront.tagline || "",
        description: d.storefront.description || "",
        bannerTitle: d.storefront.banner_title || "",
        bannerSubtitle: d.storefront.banner_subtitle || "",
        announcement: d.storefront.announcement_text || "",
        address: d.storefront.address || "",
        city: d.storefront.city || "",
        lat: d.storefront.lat != null ? String(d.storefront.lat) : "",
        lng: d.storefront.lng != null ? String(d.storefront.lng) : "",
        directionsUrl: d.storefront.directions_url || "",
        instagram: d.storefront.social_links?.instagram || "",
        facebook: d.storefront.social_links?.facebook || "",
        whatsapp: d.storefront.social_links?.whatsapp || "",
        website: d.storefront.social_links?.website || "",
        seoTitle: d.storefront.seo_title || "",
        seoDesc: d.storefront.seo_description || "",
        storeVisibility: vis,
        logoUrl: d.branding.organization_logo_url || d.branding.storefront_logo_url || d.storefront.logo_url || "",
        coverUrl: d.branding.cover_image_url || d.storefront.banner_url || "",
        primaryColor: d.branding.primary_color || "#F26B21",
        accentColor: d.branding.accent_color || "#16A34A",
        themeMode: d.branding.theme_mode || "light",
        billingMode: d.billing.mode || d.organization.billing_mode || "organization_pays",
        allowVendorSwitch: Boolean(d.billing.allow_vendor_plan_switch),
        coveredTenantIds: d.billing.covered_tenant_ids ?? [],
        coveredFeatures: d.billing.covered_features ?? [],
      }),
    );
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ data: OrgSettingsApi }>("/api/v1/organization/settings");
      hydrate(res.data);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to load organization settings.");
    } finally {
      setLoading(false);
    }
  }, [hydrate]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleUpload(field: "logo" | "cover", file: File | null) {
    if (!file) return;
    setUploadingField(field);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("kind", field);
      const res = await fetch("/api/v1/organization/media", {
        method: "POST",
        credentials: "include",
        headers: { Accept: "application/json", "X-XSRF-TOKEN": xsrfToken() },
        body: fd,
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data?.url) {
        throw new Error(json?.error?.message || "Upload failed.");
      }
      if (field === "logo") setLogoUrl(json.data.url);
      else setCoverUrl(json.data.url);
      notify.success(`${field === "logo" ? "Logo" : "Cover photo"} uploaded. Click Save to publish.`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploadingField(null);
      if (logoRef.current) logoRef.current.value = "";
      if (coverRef.current) coverRef.current.value = "";
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      const res = await apiFetch<{ data: OrgSettingsApi }>("/api/v1/organization/settings", {
        method: "PUT",
        body: JSON.stringify({
          name: name.trim(),
          legal_name: legalName.trim(),
          org_type: orgType,
          email: email.trim(),
          phone: phone.trim() || null,
          gstin: gstin.trim() || null,
          billing_mode: billingMode,
          storefront: {
            enabled: sfEnabled,
            name: name.trim(),
            tagline: tagline.trim(),
            description: description.trim(),
            banner_title: bannerTitle.trim(),
            banner_subtitle: bannerSubtitle.trim(),
            announcement_text: announcement.trim(),
            contact_email: email.trim(),
            contact_phone: phone.trim(),
            address: address.trim(),
            city: city.trim(),
            lat: lat.trim() ? Number(lat) : null,
            lng: lng.trim() ? Number(lng) : null,
            directions_url: directionsUrl.trim(),
            social_links: {
              instagram: instagram.trim(),
              facebook: facebook.trim(),
              whatsapp: whatsapp.trim(),
              website: website.trim(),
            },
            seo_title: seoTitle.trim(),
            seo_description: seoDesc.trim(),
            store_visibility: storeVisibility,
          },
          branding: {
            organization_logo_url: logoUrl.trim() || null,
            storefront_logo_url: logoUrl.trim() || null,
            cover_image_url: coverUrl.trim() || null,
            primary_color: primaryColor,
            accent_color: accentColor,
            theme_mode: themeMode,
          },
          billing: {
            mode: billingMode,
            allow_vendor_plan_switch: allowVendorSwitch,
            covered_tenant_ids: coveredTenantIds,
            covered_features: coveredFeatures,
          },
        }),
      });
      hydrate(res.data);
      notify.success("Organization settings saved.");
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "Failed to save organization settings.");
    } finally {
      setSaving(false);
    }
  }

  const orgSlug = payload?.organization.slug || "";
  const directoryHref = orgSlug ? `/org/${encodeURIComponent(orgSlug)}` : "/store";
  const currentSnapshot = JSON.stringify({
    name,
    legalName,
    orgType,
    email,
    phone,
    gstin,
    sfEnabled,
    tagline,
    description,
    bannerTitle,
    bannerSubtitle,
    announcement,
    address,
    city,
    lat,
    lng,
    directionsUrl,
    instagram,
    facebook,
    whatsapp,
    website,
    seoTitle,
    seoDesc,
    storeVisibility,
    logoUrl,
    coverUrl,
    primaryColor,
    accentColor,
    themeMode,
    billingMode,
    allowVendorSwitch,
    coveredTenantIds,
    coveredFeatures,
  });
  const isDirty = savedSnapshot !== "" && currentSnapshot !== savedSnapshot;

  return (
    <div className="space-y-6 pb-8">
      <PageHeader
        icon={<Settings className="h-5 w-5" />}
        title="Organization settings"
        description="Configure your public retail directory, storefront domains, brand identity, and cross-store billing coverage."
        chips={
          payload
            ? [
                { label: payload.organization.org_type || "Retail Hub" },
                { label: sfEnabled ? "Directory live" : "Directory paused", tone: sfEnabled ? "success" : "warn" },
                { label: `${payload.member_stores.length} stores`, tone: "info" },
              ]
            : undefined
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/settings/account"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/40"
            >
              <Shield className="h-3.5 w-3.5 text-muted" />
              Account & 2FA
            </Link>
            <a
              href={directoryHref}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink transition hover:border-accent/40"
            >
              <ExternalLink className="h-3.5 w-3.5 text-muted" />
              Open directory
            </a>
          </div>
        }
      />

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-line bg-surface p-1.5 shadow-2xs">
        {(
          [
            ["general", "Directory & General", Building2],
            ["domains", "Domains", Globe],
            ["branding", "Branding & Media", Palette],
            ["billing", "Billing & Coverage", CreditCard],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
              tab === id ? "bg-accent text-white shadow-2xs" : "text-muted hover:bg-bg hover:text-ink"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-4 animate-pulse">
          <div className="h-40 rounded-2xl border border-line bg-surface" />
          <div className="h-40 rounded-2xl border border-line bg-surface" />
        </div>
      ) : null}

      {/* TAB 1: DIRECTORY & GENERAL */}
      {!loading && tab === "general" ? (
        <div className="space-y-5">
          <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex items-center justify-between border-b border-line pb-3.5">
              <div>
                <h2 className="text-sm font-bold text-ink">Organization Profile & Hub Details</h2>
                <p className="text-xs text-muted">Core legal details, contact address, and Directions link for your directory.</p>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                <input
                  type="checkbox"
                  checked={sfEnabled}
                  onChange={(e) => setSfEnabled(e.target.checked)}
                  className="h-4 w-4 cursor-pointer accent-accent"
                />
                Public directory enabled
              </label>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Organization Name *</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Legal Entity Name</label>
                <input
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder="Registered company / trust name"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Organization Type</label>
                <select
                  value={orgType}
                  onChange={(e) => setOrgType(e.target.value)}
                  className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                >
                  {ORG_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">GSTIN (for invoicing)</label>
                <input
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="29ABCDE1234F1Z5"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Contact Email</label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Contact Phone</label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-ink">Street Address (shown in directory hero)</label>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="e.g. C V Raman Avenue, Bengaluru"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">City</label>
                <input
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="Bengaluru"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Google Maps Directions URL (optional)</label>
                <input
                  value={directionsUrl}
                  onChange={(e) => setDirectionsUrl(e.target.value)}
                  placeholder="Auto-generated from address/coordinates if blank"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Latitude (optional)</label>
                <input
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  placeholder="12.9716"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Longitude (optional)</label>
                <input
                  value={lng}
                  onChange={(e) => setLng(e.target.value)}
                  placeholder="77.5946"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 font-mono text-sm text-ink outline-none focus:border-accent"
                />
              </div>
            </div>
          </section>

          {/* Storefront Messaging & Social / SEO */}
          <section className="space-y-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <h2 className="text-sm font-bold text-ink">Storefront Copy, Social & SEO</h2>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Hero Greeting Title</label>
                <input
                  value={bannerTitle}
                  onChange={(e) => setBannerTitle(e.target.value)}
                  placeholder={`Welcome to ${name || "your hub"}`}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Announcement Bar</label>
                <input
                  value={announcement}
                  onChange={(e) => setAnnouncement(e.target.value)}
                  placeholder="Optional top announcement text"
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-ink">Tagline / Subtitle</label>
                <input
                  value={tagline}
                  onChange={(e) => setTagline(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Instagram URL</label>
                <input
                  value={instagram}
                  onChange={(e) => setInstagram(e.target.value)}
                  placeholder="https://instagram.com/..."
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">WhatsApp Support Number / Link</label>
                <input
                  value={whatsapp}
                  onChange={(e) => setWhatsapp(e.target.value)}
                  placeholder="+919876543210 or https://wa.me/..."
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Facebook URL</label>
                <input
                  value={facebook}
                  onChange={(e) => setFacebook(e.target.value)}
                  placeholder="https://facebook.com/..."
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">Website URL</label>
                <input
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                  placeholder="https://..."
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">SEO Page Title</label>
                <input
                  value={seoTitle}
                  onChange={(e) => setSeoTitle(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-ink">SEO Meta Description</label>
                <input
                  value={seoDesc}
                  onChange={(e) => setSeoDesc(e.target.value)}
                  className="h-10 w-full rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
                />
              </div>
            </div>
          </section>

          {/* Participating Stores Visibility Quick Toggle */}
          <section className="space-y-3 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-ink">Participating Stores ({payload?.member_stores.length ?? 0})</h2>
                <p className="text-xs text-muted">Toggle which member stores appear on your public directory.</p>
              </div>
              <Link href="/organization/stores" className="text-xs font-semibold text-accent hover:underline">
                Manage placement & governance →
              </Link>
            </div>
            {(payload?.member_stores ?? []).length === 0 ? (
              <p className="text-xs text-muted">No member stores added yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {(payload?.member_stores ?? []).map((ms) => {
                  const vis = storeVisibility[ms.id] ?? ms.visible_on_hub;
                  return (
                    <label
                      key={ms.id}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-line bg-bg/50 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">{ms.name}</p>
                        <p className="truncate text-[11px] text-muted">{ms.city || `/${ms.slug}`}</p>
                      </div>
                      <input
                        type="checkbox"
                        checked={vis}
                        onChange={(e) => setStoreVisibility((prev) => ({ ...prev, [ms.id]: e.target.checked }))}
                        className="h-4 w-4 cursor-pointer accent-accent"
                      />
                    </label>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      ) : null}

      {/* TAB 2: DOMAINS (Subfolder / Subdomain / Custom Domain — Reference Images 1 & 2) */}
      {!loading && tab === "domains" ? (
        <DomainAccessSettings
          subjectLabel="organization directory"
          onSaved={() => void load()}
        />
      ) : null}

      {/* TAB 3: BRANDING & MEDIA */}
      {!loading && tab === "branding" ? (
        <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div>
            <h2 className="text-sm font-bold text-ink">Organization Logo, Architectural Hero Cover & Colors</h2>
            <p className="text-xs text-muted">
              Uploaded assets sync across your Organization Console sidebar and Public Storefront Directory.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
              <p className="text-xs font-bold text-ink">Organization Logo</p>
              <div className="flex items-center gap-4">
                <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl border border-line bg-surface">
                  {logoUrl ? (
                    <img src={logoUrl} alt="Org logo" className="h-full w-full object-contain p-1" />
                  ) : (
                    <Building2 className="h-6 w-6 text-muted" />
                  )}
                </div>
                <div className="flex-1 space-y-2">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={uploadingField === "logo"}
                    onClick={() => logoRef.current?.click()}
                    className="cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    {uploadingField === "logo" ? "Uploading..." : "Upload logo"}
                  </Button>
                  <input
                    value={logoUrl}
                    onChange={(e) => setLogoUrl(e.target.value)}
                    placeholder="Or paste logo image URL..."
                    className="h-9 w-full rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                  />
                  <input
                    ref={logoRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={(e) => void handleUpload("logo", e.target.files?.[0] ?? null)}
                    className="hidden"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-line bg-bg/40 p-4">
              <p className="text-xs font-bold text-ink">Directory Hero Cover Photo</p>
              {coverUrl ? (
                <div className="aspect-[16/5] overflow-hidden rounded-xl border border-line">
                  <img src={coverUrl} alt="Hero cover" className="h-full w-full object-cover" />
                </div>
              ) : null}
              <div className="flex gap-2">
                <input
                  value={coverUrl}
                  onChange={(e) => setCoverUrl(e.target.value)}
                  placeholder="Upload cover photo or paste URL..."
                  className="h-9 flex-1 rounded-xl border border-line bg-surface px-3 text-xs text-ink outline-none focus:border-accent"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={uploadingField === "cover"}
                  onClick={() => coverRef.current?.click()}
                  className="cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {uploadingField === "cover" ? "Uploading..." : "Upload"}
                </Button>
                <input
                  ref={coverRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => void handleUpload("cover", e.target.files?.[0] ?? null)}
                  className="hidden"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Directory Primary Accent</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="h-10 w-12 cursor-pointer rounded-xl border border-line bg-bg p-1"
                />
                <input
                  value={primaryColor}
                  onChange={(e) => setPrimaryColor(e.target.value)}
                  className="h-10 flex-1 rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Open Status / Secondary Accent</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="h-10 w-12 cursor-pointer rounded-xl border border-line bg-bg p-1"
                />
                <input
                  value={accentColor}
                  onChange={(e) => setAccentColor(e.target.value)}
                  className="h-10 flex-1 rounded-xl border border-line bg-bg px-3 font-mono text-xs text-ink"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-ink">Default Directory Theme</label>
              <select
                value={themeMode}
                onChange={(e) => setThemeMode(e.target.value as "light" | "dark" | "system")}
                className="h-10 w-full cursor-pointer rounded-xl border border-line bg-bg px-3 text-sm text-ink outline-none focus:border-accent"
              >
                <option value="light">Light mode</option>
                <option value="dark">Dark mode</option>
                <option value="system">Match customer system</option>
              </select>
            </div>
          </div>
        </section>
      ) : null}

      {/* TAB 4: BILLING & COVERAGE */}
      {!loading && tab === "billing" ? (
        <section className="space-y-5 rounded-2xl border border-line bg-surface p-5 shadow-2xs">
          <div>
            <h2 className="text-sm font-bold text-ink">Organization Billing Mode & Member Coverage Matrix</h2>
            <p className="text-xs text-muted">
              Control whether the parent organization covers all member store subscriptions, lets stores pay independently, or shares costs selectively.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {(
              [
                {
                  id: "organization_pays" as const,
                  title: "Organization pays",
                  desc: "One centralized organization plan covers every member store.",
                },
                {
                  id: "vendor_pays" as const,
                  title: "Stores pay individually",
                  desc: "Each member store manages and pays its own subscription.",
                },
                {
                  id: "hybrid" as const,
                  title: "Hybrid coverage",
                  desc: "Cover selected member stores or modules centrally; stores may upgrade on their own.",
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setBillingMode(opt.id)}
                className={`cursor-pointer rounded-2xl border p-4 text-left transition ${
                  billingMode === opt.id
                    ? "border-accent bg-accent-soft/40 ring-1 ring-accent/30"
                    : "border-line bg-bg/40 hover:border-accent/40"
                }`}
              >
                <p className="text-sm font-bold text-ink">{opt.title}</p>
                <p className="mt-1 text-xs text-muted">{opt.desc}</p>
              </button>
            ))}
          </div>

          {billingMode !== "organization_pays" ? (
            <label className="flex cursor-pointer items-center justify-between rounded-xl border border-line bg-bg/50 px-4 py-3">
              <div>
                <p className="text-xs font-semibold text-ink">Allow member stores to switch plans independently</p>
                <p className="text-[11px] text-muted">When disabled, only Super Admin or Organization Billing can change store plans.</p>
              </div>
              <input
                type="checkbox"
                checked={allowVendorSwitch}
                onChange={(e) => setAllowVendorSwitch(e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-accent"
              />
            </label>
          ) : null}

          {billingMode === "hybrid" && (payload?.member_stores ?? []).length > 0 ? (
            <div className="space-y-3 border-t border-line pt-4">
              <p className="text-xs font-bold uppercase tracking-wide text-muted">
                Covered Member Stores (leave all unchecked to cover every store)
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {(payload?.member_stores ?? []).map((ms) => {
                  const checked = coveredTenantIds.includes(ms.id);
                  return (
                    <label
                      key={ms.id}
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-line bg-bg/50 px-3 py-2.5 text-xs"
                    >
                      <span className="truncate font-semibold text-ink">{ms.name}</span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setCoveredTenantIds((prev) =>
                            checked ? prev.filter((id) => id !== ms.id) : [...prev, ms.id],
                          )
                        }
                        className="h-4 w-4 cursor-pointer accent-accent"
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {!loading && tab !== "domains" ? (
        <StickySettingsSaveBar
          saving={saving}
          isDirty={isDirty}
          dirtyLabel="You have unsaved organization settings"
          cleanLabel="Organization directory, branding & billing synced"
          saveLabel="Save Organization Settings"
          onSave={() => void handleSave()}
          onDiscard={isDirty && payload ? () => hydrate(payload) : undefined}
          unsavedGuardLabel="Organization Settings"
        />
      ) : null}
    </div>
  );
}
