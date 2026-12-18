import type { Metadata } from "next";
import OrganizationStorefrontPage from "./org-directory-client";
import { fetchOrgSeo, safeJsonLd } from "../../lib/storefront-seo";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const org = await fetchOrgSeo(slug);
  if (!org) {
    return {
      title: `${slug} — Store Directory`,
      description: "Explore participating stores and order online.",
    };
  }

  const title = `${org.name} — Store Directory`;
  const ogImage = org.bannerUrl || org.logoUrl;

  return {
    title,
    description: org.description,
    alternates: { canonical: org.canonicalUrl },
    openGraph: {
      type: "website",
      title,
      description: org.description,
      url: org.canonicalUrl,
      siteName: org.name,
      images: ogImage ? [{ url: ogImage, alt: org.name }] : undefined,
    },
    twitter: {
      card: ogImage ? "summary_large_image" : "summary",
      title,
      description: org.description,
      images: ogImage ? [ogImage] : undefined,
    },
  };
}

export default async function OrganizationDirectoryServerPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const org = await fetchOrgSeo(slug);

  const jsonLd = org
    ? {
        "@context": "https://schema.org",
        "@type": "Organization",
        name: org.name,
        description: org.description,
        url: org.canonicalUrl,
        logo: org.logoUrl || undefined,
        telephone: org.phone || undefined,
        email: org.email || undefined,
        address:
          org.address || org.city
            ? {
                "@type": "PostalAddress",
                streetAddress: org.address || undefined,
                addressLocality: org.city || undefined,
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
      <OrganizationStorefrontPage />
    </>
  );
}
