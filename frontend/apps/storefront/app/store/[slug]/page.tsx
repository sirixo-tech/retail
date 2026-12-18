import type { Metadata } from "next";
import { LiveShop } from "../../live-shop";
import { fetchStoreSeo, safeJsonLd } from "../../lib/storefront-seo";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const seo = await fetchStoreSeo(slug);
  if (!seo) {
    return {
      title: `${slug} — Online Store`,
      description: "Browse live store products and order online.",
    };
  }

  return {
    title: seo.title,
    description: seo.description,
    alternates: {
      canonical: seo.canonicalUrl,
    },
    robots: seo.robotsIndex ? { index: true, follow: true } : { index: false, follow: false },
    openGraph: {
      type: "website",
      title: seo.title,
      description: seo.description,
      url: seo.canonicalUrl,
      siteName: seo.name,
      images: seo.ogImage ? [{ url: seo.ogImage, alt: seo.name }] : undefined,
    },
    twitter: {
      card: seo.ogImage ? "summary_large_image" : "summary",
      title: seo.title,
      description: seo.description,
      images: seo.ogImage ? [seo.ogImage] : undefined,
    },
  };
}

export default async function StoreSlugPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ from_org?: string }>;
}) {
  const { slug } = await params;
  const { from_org } = await searchParams;
  const cleanOrg = typeof from_org === "string" && /^[a-z0-9-]+$/i.test(from_org) ? from_org : null;
  const seo = await fetchStoreSeo(slug);

  const jsonLd =
    seo && seo.structuredDataEnabled
      ? {
          "@context": "https://schema.org",
          "@type": "Store",
          name: seo.name,
          description: seo.description,
          url: seo.canonicalUrl,
          image: seo.ogImage || seo.logoUrl || undefined,
          telephone: seo.phone || undefined,
          email: seo.email || undefined,
          address:
            seo.address || seo.city || seo.pincode
              ? {
                  "@type": "PostalAddress",
                  streetAddress: seo.address || undefined,
                  addressLocality: seo.city || undefined,
                  postalCode: seo.pincode || undefined,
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
      {cleanOrg ? (
        <div className="sticky top-0 z-50 flex items-center justify-between border-b border-slate-800 bg-slate-950 px-4 py-2 text-xs text-white">
          <a
            href={`/org/${encodeURIComponent(cleanOrg)}`}
            className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-white transition hover:text-orange-400"
          >
            <span>←</span>
            <span>Back to directory</span>
          </a>
          <span className="truncate text-[11px] text-slate-400">/{cleanOrg}</span>
        </div>
      ) : null}
      <LiveShop initialSlug={slug} />
    </>
  );
}
