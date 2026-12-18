import type { MetadataRoute } from "next";
import { fetchPublicStoresForSitemap, getStorefrontOrigin } from "./lib/storefront-seo";

export const revalidate = 300;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = getStorefrontOrigin();
  const now = new Date();
  const entries: MetadataRoute.Sitemap = [
    {
      url: origin,
      lastModified: now,
      changeFrequency: "daily",
      priority: 1,
    },
  ];

  const stores = await fetchPublicStoresForSitemap();
  for (const store of stores) {
    entries.push({
      url: `${origin}/store/${encodeURIComponent(store.slug)}`,
      lastModified: store.updatedAt ? new Date(store.updatedAt) : now,
      changeFrequency: "hourly",
      priority: 0.85,
    });
  }

  return entries;
}
