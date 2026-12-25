"use client";

import { useEffect, useState } from "react";

export type BrandConfig = {
  app_name: string;
  short_name: string;
  legal_name: string;
  domain: string;
  storefront_domain: string;
  cname_target?: string | null;
  support_email: string;
  support_url: string;
  default_city: string;
  accent_hex: string | null;
  admin_accent_hex: string | null;
  font_family: string;
  logo_light_url: string | null;
  logo_dark_url: string | null;
  favicon_url: string | null;
  invoice_footer: string;
  powered_by_visible: boolean;
  white_label: boolean;
  deployment_mode: "saas" | "licensed" | string;
  custom_domain: string | null;
  tenant_id: string | null;
  tenant_slug: string | null;
};

const ENV_APP_NAME = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Retail Cloud";
const ENV_SHORT_NAME = process.env.NEXT_PUBLIC_BRAND_SHORT_NAME?.trim() || ENV_APP_NAME;
const ENV_LEGAL_NAME = process.env.NEXT_PUBLIC_BRAND_LEGAL_NAME?.trim() || ENV_APP_NAME;
const ENV_DOMAIN = process.env.NEXT_PUBLIC_BRAND_DOMAIN?.trim() || "retail.sirixo.com";
const ENV_STOREFRONT_DOMAIN =
  process.env.NEXT_PUBLIC_STOREFRONT_DOMAIN?.trim() || ENV_DOMAIN;
const ENV_CNAME_TARGET =
  process.env.NEXT_PUBLIC_BRAND_CNAME_TARGET?.trim() || ENV_DOMAIN;
const ENV_SUPPORT_EMAIL =
  process.env.NEXT_PUBLIC_SUPPORT_EMAIL?.trim() ||
  (ENV_DOMAIN === "retail.sirixo.com" ? "support@sirixo.com" : `support@${ENV_DOMAIN}`);
const ENV_SUPPORT_URL =
  process.env.NEXT_PUBLIC_SUPPORT_URL?.trim() || `https://${ENV_DOMAIN}/support`;
const ENV_DEFAULT_CITY = process.env.NEXT_PUBLIC_DEFAULT_CITY?.trim() || "";
const ENV_POWERED_BY_VISIBLE = process.env.NEXT_PUBLIC_POWERED_BY_VISIBLE !== "false";

export const DEFAULT_BRAND_CONFIG: BrandConfig = {
  app_name: ENV_APP_NAME,
  short_name: ENV_SHORT_NAME,
  legal_name: ENV_LEGAL_NAME,
  domain: ENV_DOMAIN,
  storefront_domain: ENV_STOREFRONT_DOMAIN,
  cname_target: ENV_CNAME_TARGET,
  support_email: ENV_SUPPORT_EMAIL,
  support_url: ENV_SUPPORT_URL,
  default_city: ENV_DEFAULT_CITY,
  accent_hex: null,
  admin_accent_hex: null,
  font_family: "Plus Jakarta Sans",
  logo_light_url: null,
  logo_dark_url: null,
  favicon_url: null,
  invoice_footer: "Thank you for shopping with us.",
  powered_by_visible: ENV_POWERED_BY_VISIBLE,
  white_label: false,
  deployment_mode: "saas",
  custom_domain: null,
  tenant_id: null,
  tenant_slug: null,
};

export function resolveBrandOrigin(brand: Pick<BrandConfig, "domain"> = DEFAULT_BRAND_CONFIG): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin;
  }
  const host = brand.domain?.trim();
  if (!host) return "";
  return /^https?:\/\//i.test(host)
    ? host.replace(/\/+$/, "")
    : `https://${host.replace(/\/+$/, "")}`;
}

let cachedBrand: BrandConfig | null = null;

export async function fetchBrandConfig(apiBase = "/api/v1"): Promise<BrandConfig> {
  try {
    const res = await fetch(`${apiBase.replace(/\/$/, "")}/public/brand`, {
      credentials: "omit",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      return DEFAULT_BRAND_CONFIG;
    }
    const json = (await res.json()) as { data?: Partial<BrandConfig> };
    const merged: BrandConfig = {
      ...DEFAULT_BRAND_CONFIG,
      ...(json.data ?? {}),
    };
    cachedBrand = merged;
    return merged;
  } catch {
    return DEFAULT_BRAND_CONFIG;
  }
}

export function useBrandConfig(apiBase = "/api/v1"): BrandConfig {
  const [brand, setBrand] = useState<BrandConfig>(cachedBrand ?? DEFAULT_BRAND_CONFIG);

  useEffect(() => {
    let active = true;
    fetchBrandConfig(apiBase).then((resolved) => {
      if (active) {
        setBrand(resolved);
      }
    });
    return () => {
      active = false;
    };
  }, [apiBase]);

  return brand;
}
