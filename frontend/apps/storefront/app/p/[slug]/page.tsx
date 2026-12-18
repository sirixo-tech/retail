import type { Metadata } from "next";
import { headers } from "next/headers";
import { ProductDetailClient } from "./product-detail-client";
import {
  fetchStoreProductSeo,
  fetchStoreSeo,
  getStorefrontOrigin,
  safeJsonLd,
} from "../../lib/storefront-seo";

async function resolveStoreSlug(searchParams: Promise<{ store?: string }>): Promise<string> {
  const sp = await searchParams;
  if (typeof sp?.store === "string" && sp.store.trim()) {
    return sp.store.trim();
  }
  const h = await headers();
  return (h.get("x-selfx-tenant-slug") || "").trim();
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ store?: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const storeSlug = await resolveStoreSlug(searchParams);
  if (!storeSlug) {
    return {
      title: "Product Details",
      description: "Browse products and order online.",
    };
  }

  const [product, store] = await Promise.all([
    fetchStoreProductSeo(storeSlug, slug),
    fetchStoreSeo(storeSlug),
  ]);

  if (!product) {
    return {
      title: store ? `${store.name} — Product` : "Product Details",
      description: store?.description || "Browse products and order online.",
    };
  }

  const title = store ? `${product.name} — ${store.name}` : product.name;
  const canonicalUrl = `${getStorefrontOrigin()}/p/${encodeURIComponent(product.slug)}?store=${encodeURIComponent(storeSlug)}`;

  return {
    title,
    description: product.description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      type: "website",
      title,
      description: product.description,
      url: canonicalUrl,
      siteName: store?.name || `${process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Online"} Storefront`,
      images: product.imageUrl ? [{ url: product.imageUrl, alt: product.name }] : undefined,
    },
    twitter: {
      card: product.imageUrl ? "summary_large_image" : "summary",
      title,
      description: product.description,
      images: product.imageUrl ? [product.imageUrl] : undefined,
    },
  };
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ store?: string }>;
}) {
  const { slug } = await params;
  const storeSlug = await resolveStoreSlug(searchParams);
  const [product, store] = storeSlug
    ? await Promise.all([fetchStoreProductSeo(storeSlug, slug), fetchStoreSeo(storeSlug)])
    : [null, null];

  const jsonLd = product
    ? {
        "@context": "https://schema.org",
        "@type": "Product",
        name: product.name,
        description: product.description,
        sku: product.sku || undefined,
        image: product.imageUrl ? [product.imageUrl] : undefined,
        brand: product.brandName
          ? { "@type": "Brand", name: product.brandName }
          : undefined,
        offers:
          typeof product.pricePaise === "number"
            ? {
                "@type": "Offer",
                priceCurrency: store?.currency || "INR",
                price: (product.pricePaise / 100).toFixed(2),
                availability: product.inStock
                  ? "https://schema.org/InStock"
                  : "https://schema.org/OutOfStock",
                url: `${getStorefrontOrigin()}/p/${encodeURIComponent(product.slug)}?store=${encodeURIComponent(storeSlug)}`,
              }
            : undefined,
      }
    : null;

  return (
    <>
      {jsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(jsonLd) }}
        />
      ) : null}
      <ProductDetailClient initialStoreSlug={storeSlug} />
    </>
  );
}
