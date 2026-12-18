import type { MetadataRoute } from "next";
import { getStorefrontOrigin } from "./lib/storefront-seo";

export default function robots(): MetadataRoute.Robots {
  const origin = getStorefrontOrigin();
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/store/", "/org/", "/p/"],
        disallow: ["/api/", "/cart", "/account", "/track", "/global/"],
      },
    ],
    sitemap: `${origin}/sitemap.xml`,
  };
}
