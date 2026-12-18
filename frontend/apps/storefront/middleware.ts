import { NextResponse, type NextRequest } from "next/server";

function buildPrimaryHosts(): Set<string> {
  const hosts = new Set<string>(["localhost", "127.0.0.1"]);
  const baseDomain = process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim().toLowerCase();
  const storefrontDomain = process.env.NEXT_PUBLIC_STOREFRONT_DOMAIN?.trim().toLowerCase();
  if (baseDomain) {
    hosts.add(baseDomain);
    hosts.add(`www.${baseDomain}`);
    hosts.add(`admin.${baseDomain}`);
    hosts.add(`shop.${baseDomain}`);
  }
  if (storefrontDomain) {
    hosts.add(storefrontDomain);
  }
  const extra = process.env.PRIMARY_HOSTS?.split(",") ?? [];
  for (const h of extra) {
    const clean = h.trim().toLowerCase();
    if (clean) hosts.add(clean);
  }
  return hosts;
}

const PRIMARY_HOSTS = buildPrimaryHosts();

const INTERNAL_HOSTS = new Set(["localhost", "127.0.0.1", "0.0.0.0", "storefront"]);
const VALID_HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const API_ORIGIN = (process.env.INTERNAL_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const MAX_HOST_CACHE_ENTRIES = 500;
const RESOLVE_TIMEOUT_MS = 3000;

type BrandResolveResult = {
  tenant_id: string | null;
  tenant_slug: string | null;
  tenant_kind: "organization" | "single_store" | null;
  access_method: string;
  canonical_path: string | null;
};

type CacheEntry = { expiresAt: number; data: BrandResolveResult | null };

const hostCache = new Map<string, CacheEntry>();

function sweepExpiredEntries(now: number): void {
  for (const [key, entry] of hostCache.entries()) {
    if (entry.expiresAt <= now) {
      hostCache.delete(key);
    }
  }
}

function setHostCache(host: string, entry: CacheEntry, now: number): void {
  if (hostCache.has(host)) {
    hostCache.delete(host);
  } else if (hostCache.size >= MAX_HOST_CACHE_ENTRIES) {
    sweepExpiredEntries(now);
    while (hostCache.size >= MAX_HOST_CACHE_ENTRIES) {
      const oldestKey = hostCache.keys().next().value;
      if (oldestKey === undefined) break;
      hostCache.delete(oldestKey);
    }
  }
  hostCache.set(host, entry);
}

function normalizeHostHeader(raw: string | null): string {
  if (!raw) return "";
  const first = raw.split(",")[0]?.trim().toLowerCase() ?? "";
  const noPort = first.replace(/:\d+$/, "").trim();
  if (!noPort || noPort.length > 253 || !VALID_HOSTNAME_RE.test(noPort)) {
    return "";
  }
  return noPort;
}

function extractRequestHost(request: NextRequest): string {
  const directHost = normalizeHostHeader(request.headers.get("host"));
  const forwardedHost = normalizeHostHeader(request.headers.get("x-forwarded-host"));
  const trustForwarded =
    process.env.TRUST_FORWARDED_HOST === "true" ||
    !directHost ||
    INTERNAL_HOSTS.has(directHost);

  if (trustForwarded && forwardedHost) {
    return forwardedHost;
  }
  return directHost;
}

async function resolveHost(host: string): Promise<BrandResolveResult | null> {
  const now = Date.now();
  const cached = hostCache.get(host);
  if (cached) {
    if (cached.expiresAt > now) {
      // Refresh LRU position
      hostCache.delete(host);
      hostCache.set(host, cached);
      return cached.data;
    }
    hostCache.delete(host);
  }

  try {
    const res = await fetch(`${API_ORIGIN}/api/v1/public/brand?host=${encodeURIComponent(host)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(RESOLVE_TIMEOUT_MS),
    });
    if (!res.ok) {
      setHostCache(host, { expiresAt: now + 15_000, data: null }, now);
      return null;
    }
    const json = (await res.json()) as { data?: BrandResolveResult };
    const result = json?.data?.tenant_slug ? json.data : null;
    setHostCache(host, { expiresAt: now + 30_000, data: result }, now);
    return result;
  } catch {
    return null;
  }
}

function attachTenantContext(
  response: NextResponse,
  resolved: BrandResolveResult,
  host: string,
): NextResponse {
  if (resolved.tenant_slug) {
    response.headers.set("x-selfx-tenant-slug", resolved.tenant_slug);
    response.cookies.set("selfx_host_store_slug", resolved.tenant_slug, {
      path: "/",
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
  }
  if (resolved.tenant_kind) {
    response.headers.set("x-selfx-tenant-kind", resolved.tenant_kind);
  }
  response.headers.set("x-selfx-custom-host", host);
  return response;
}

/**
 * Dynamic Host-to-Tenant Routing Middleware (Subdomain + Custom Domain).
 *
 * When a customer visits a merchant subdomain or verified custom domain:
 *   - `/` or `/shop` -> transparently rewrites to `/org/{slug}` or `/store/{slug}`
 *   - `/product/{itemSlug}` -> rewrites to `/p/{itemSlug}?store={slug}`
 *   - Deep routes (`/cart`, `/account`, `/track`, `/p/...`) -> propagates `?store={slug}`
 *     plus request headers (`x-selfx-tenant-slug`) & host store cookie so SSR and client
 *     components always resolve the right tenant context.
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Never intercept Next internals, API proxy, static assets, SEO routes, or service worker
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/store/_next") ||
    pathname.startsWith("/api") ||
    pathname.startsWith("/media") ||
    pathname.startsWith("/branding") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/icon") ||
    pathname === "/sw.js" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname === "/manifest.webmanifest"
  ) {
    return NextResponse.next();
  }

  const rawHost = extractRequestHost(request);
  if (!rawHost || PRIMARY_HOSTS.has(rawHost)) {
    return NextResponse.next();
  }

  const resolved = await resolveHost(rawHost);
  if (!resolved || !resolved.tenant_slug) {
    return NextResponse.next();
  }

  const slug = resolved.tenant_slug;
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-selfx-tenant-slug", slug);
  requestHeaders.set("x-selfx-custom-host", rawHost);
  if (resolved.tenant_kind) {
    requestHeaders.set("x-selfx-tenant-kind", resolved.tenant_kind);
  }

  // Root or `/shop` -> canonical storefront or organization directory
  if (pathname === "/" || pathname === "" || pathname === "/shop" || pathname === "/shop/") {
    const url = request.nextUrl.clone();
    url.pathname =
      resolved.tenant_kind === "organization" ? `/org/${slug}` : `/store/${slug}`;
    const res = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
    return attachTenantContext(res, resolved, rawHost);
  }

  // Friendly `/product/{itemSlug}` alias -> `/p/{itemSlug}?store={slug}`
  if (pathname.startsWith("/product/")) {
    const itemSlug = pathname.slice("/product/".length).replace(/^\/+/, "");
    if (itemSlug) {
      const url = request.nextUrl.clone();
      url.pathname = `/p/${itemSlug}`;
      if (!url.searchParams.get("store")) {
        url.searchParams.set("store", slug);
      }
      const res = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
      return attachTenantContext(res, resolved, rawHost);
    }
  }

  // Propagate tenant slug to deep storefront routes when `?store=` is omitted
  const isDeepTenantRoute =
    pathname === "/cart" ||
    pathname.startsWith("/cart/") ||
    pathname === "/account" ||
    pathname.startsWith("/account/") ||
    pathname === "/track" ||
    pathname.startsWith("/track/") ||
    pathname.startsWith("/p/");

  if (isDeepTenantRoute && !request.nextUrl.searchParams.get("store")) {
    const url = request.nextUrl.clone();
    url.searchParams.set("store", slug);
    const res = NextResponse.rewrite(url, { request: { headers: requestHeaders } });
    return attachTenantContext(res, resolved, rawHost);
  }

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  return attachTenantContext(res, resolved, rawHost);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.png|sw\\.js|robots\\.txt|sitemap\\.xml).*)"],
};
