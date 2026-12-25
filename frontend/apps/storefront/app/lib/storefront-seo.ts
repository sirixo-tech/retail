import { headers } from "next/headers";

const INTERNAL_API_ORIGIN = (
  process.env.INTERNAL_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const CONFIGURED_STOREFRONT_DOMAIN =
  process.env.NEXT_PUBLIC_STOREFRONT_DOMAIN?.trim() ||
  process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim() ||
  "";

const PUBLIC_SITE_ORIGIN = (
  process.env.NEXT_PUBLIC_STOREFRONT_URL ||
  process.env.NEXT_PUBLIC_SITE_URL ||
  (CONFIGURED_STOREFRONT_DOMAIN
    ? /^https?:\/\//i.test(CONFIGURED_STOREFRONT_DOMAIN)
      ? CONFIGURED_STOREFRONT_DOMAIN
      : `https://${CONFIGURED_STOREFRONT_DOMAIN}`
    : process.env.NODE_ENV === "development"
      ? "http://localhost:3003"
      : "https://retail.sirixo.com")
).replace(/\/+$/, "");

const SEO_FETCH_TIMEOUT_MS = 2500;

export function getStorefrontOrigin(): string {
  return PUBLIC_SITE_ORIGIN;
}

async function resolveRequestSiteOrigin(): Promise<string> {
  try {
    const hdrs = await headers();
    const rawHost = (hdrs.get("x-forwarded-host") || hdrs.get("host") || "").split(",")[0]?.trim() || "";
    const hostOnly = rawHost.replace(/:\d+$/, "").toLowerCase();
    const isInternal =
      !hostOnly ||
      hostOnly === "localhost" ||
      hostOnly === "127.0.0.1" ||
      hostOnly === "0.0.0.0" ||
      hostOnly === "storefront" ||
      hostOnly.endsWith(".local");
    if (!isInternal) {
      const proto = (hdrs.get("x-forwarded-proto") || "https").split(",")[0]?.trim() || "https";
      return `${proto}://${rawHost}`.replace(/\/+$/, "");
    }
  } catch {
    // Static generation / non-request context
  }
  return PUBLIC_SITE_ORIGIN;
}

export function safeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export interface StoreSeoSummary {
  slug: string;
  name: string;
  description: string;
  title: string;
  ogImage: string | null;
  logoUrl: string | null;
  address: string | null;
  city: string | null;
  pincode: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  robotsIndex: boolean;
  canonicalUrl: string;
  structuredDataEnabled: boolean;
}

export interface ProductSeoSummary {
  id: string;
  slug: string;
  name: string;
  description: string;
  imageUrl: string | null;
  pricePaise: number | null;
  mrpPaise: number | null;
  sku: string | null;
  brandName: string | null;
  categoryName: string | null;
  inStock: boolean;
}

export interface OrgSeoSummary {
  slug: string;
  name: string;
  description: string;
  logoUrl: string | null;
  bannerUrl: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  canonicalUrl: string;
}

function absoluteMediaUrl(raw?: string | null, siteOrigin = PUBLIC_SITE_ORIGIN): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/")) return `${siteOrigin}${trimmed}`;
  return `${siteOrigin}/${trimmed}`;
}

export async function fetchStoreSeo(slug: string): Promise<StoreSeoSummary | null> {
  if (!slug) return null;
  const siteOrigin = await resolveRequestSiteOrigin();
  try {
    const res = await fetch(`${INTERNAL_API_ORIGIN}/api/v1/public/stores/${encodeURIComponent(slug)}`, {
      headers: { Accept: "application/json" },
      next: { revalidate: 120 },
      signal: AbortSignal.timeout(SEO_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Record<string, any> };
    const d = json?.data;
    if (!d) return null;

    const online = d.online_store_settings ?? d.online_store ?? d.settings?.online_store ?? {};
    const basics = online.basics ?? {};
    const branding = online.branding ?? {};
    const contact = online.contact ?? {};
    const seo = online.seo ?? {};

    const name = String(basics.storeName || d.name || d.store?.name || slug).trim();
    const tagline = String(basics.storeTagline || branding.brandTagline || "").trim();
    const title = String(seo.metaTitle || `${name} — Order Online`).trim();
    const description = String(
      seo.metaDescription ||
        tagline ||
        `Browse live catalog and order online from ${name} for fast doorstep delivery.`,
    ).trim();

    const ogImage = absoluteMediaUrl(
      seo.ogImageUrl || online.hero?.bannerImageUrl || branding.logoUrl || d.logo_url || null,
      siteOrigin,
    );
    const logoUrl = absoluteMediaUrl(branding.logoUrl || d.logo_url || null, siteOrigin);
    const currency = String(
      basics.displayCurrency || basics.currency || d.currency?.code || "INR",
    ).toUpperCase();

    return {
      slug,
      name,
      title,
      description,
      ogImage,
      logoUrl,
      address: contact.storeAddress || d.address_line || d.store?.address_line || null,
      city: contact.city || d.city || d.store?.city || null,
      pincode: contact.pincode || contact.postalCode || d.pincode || d.store?.pincode || null,
      phone: contact.supportPhone || d.phone || null,
      email: contact.supportEmail || null,
      currency,
      robotsIndex: seo.robotsIndex !== false,
      canonicalUrl: String(seo.canonicalUrl || `${siteOrigin}/store/${encodeURIComponent(slug)}`),
      structuredDataEnabled: seo.structuredDataJsonLd !== false,
    };
  } catch {
    return null;
  }
}

export async function fetchStoreProductSeo(
  storeSlug: string,
  productSlug: string,
): Promise<ProductSeoSummary | null> {
  if (!storeSlug || !productSlug) return null;
  const siteOrigin = await resolveRequestSiteOrigin();
  try {
    const res = await fetch(
      `${INTERNAL_API_ORIGIN}/api/v1/public/stores/${encodeURIComponent(storeSlug)}/items`,
      {
        headers: { Accept: "application/json" },
        next: { revalidate: 120 },
        signal: AbortSignal.timeout(SEO_FETCH_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: Array<Record<string, any>> };
    const list = Array.isArray(json?.data) ? json.data : [];
    const found = list.find(
      (item) => item?.slug === productSlug || item?.id === productSlug,
    );
    if (!found) return null;

    const pricePaise =
      typeof found.selling_price_paise === "number" ? found.selling_price_paise : null;
    const mrpPaise = typeof found.mrp_paise === "number" ? found.mrp_paise : null;
    const inStock =
      found.is_available !== false &&
      found.in_stock !== false &&
      (typeof found.on_hand !== "number" || found.on_hand > 0);

    return {
      id: String(found.id || productSlug),
      slug: String(found.slug || productSlug),
      name: String(found.name || "Product").trim(),
      description: String(
        found.description ||
          `Buy ${found.name || "this product"} online with fast doorstep delivery.`,
      ).trim(),
      imageUrl: absoluteMediaUrl(found.image_url || found.image || null, siteOrigin),
      pricePaise,
      mrpPaise,
      sku: found.sku ? String(found.sku) : null,
      brandName: found.brand_name || found.brand || null,
      categoryName: found.category_name || found.category || null,
      inStock,
    };
  } catch {
    return null;
  }
}

export async function fetchOrgSeo(slug: string): Promise<OrgSeoSummary | null> {
  if (!slug) return null;
  const siteOrigin = await resolveRequestSiteOrigin();
  try {
    const res = await fetch(
      `${INTERNAL_API_ORIGIN}/api/v1/public/organizations/${encodeURIComponent(slug)}`,
      {
        headers: { Accept: "application/json" },
        next: { revalidate: 120 },
        signal: AbortSignal.timeout(SEO_FETCH_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: { organization?: Record<string, any> } };
    const org = json?.data?.organization;
    if (!org) return null;

    const name = String(org.name || slug).trim();
    return {
      slug,
      name,
      description: String(
        org.description ||
          org.tagline ||
          `Explore participating stores and shop online at ${name}.`,
      ).trim(),
      logoUrl: absoluteMediaUrl(org.logo_url || null, siteOrigin),
      bannerUrl: absoluteMediaUrl(org.banner_url || null, siteOrigin),
      address: org.address || null,
      city: org.city || null,
      phone: org.contact_phone || null,
      email: org.contact_email || null,
      canonicalUrl: `${siteOrigin}/org/${encodeURIComponent(slug)}`,
    };
  } catch {
    return null;
  }
}

export async function fetchPublicStoresForSitemap(): Promise<
  Array<{ slug: string; updatedAt?: string | null }>
> {
  try {
    const res = await fetch(`${INTERNAL_API_ORIGIN}/api/v1/public/stores`, {
      headers: { Accept: "application/json" },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(SEO_FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: Array<Record<string, any>> | { stores?: Array<Record<string, any>> } };
    const rawList = Array.isArray(json?.data)
      ? json.data
      : Array.isArray(json?.data?.stores)
        ? json.data.stores
        : [];
    return rawList
      .map((row) => ({
        slug: String(row.public_slug || row.slug || "").trim(),
        updatedAt: typeof row.updated_at === "string" ? row.updated_at : null,
      }))
      .filter((row) => row.slug.length > 0);
  } catch {
    return [];
  }
}
