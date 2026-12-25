"use client";

import Script from "next/script";

const GA4_ID_REGEX = /^G-[A-Z0-9]{4,20}$/;
const META_PIXEL_ID_REGEX = /^[0-9]{10,20}$/;
const GTM_ID_REGEX = /^GTM-[A-Z0-9]{4,16}$/;

export interface StorefrontAnalyticsIds {
  ga4Id?: string | null;
  metaPixelId?: string | null;
  gtmId?: string | null;
}

export function sanitizeGa4Id(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const normalized = raw.trim().toUpperCase();
  return GA4_ID_REGEX.test(normalized) ? normalized : null;
}

export function sanitizeMetaPixelId(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const normalized = raw.trim();
  return META_PIXEL_ID_REGEX.test(normalized) ? normalized : null;
}

export function sanitizeGtmId(raw?: string | null): string | null {
  if (!raw || typeof raw !== "string") return null;
  const normalized = raw.trim().toUpperCase();
  return GTM_ID_REGEX.test(normalized) ? normalized : null;
}

export function AnalyticsScripts({ ga4Id, metaPixelId, gtmId }: StorefrontAnalyticsIds) {
  const validGa4 = sanitizeGa4Id(ga4Id);
  const validMeta = sanitizeMetaPixelId(metaPixelId);
  const validGtm = sanitizeGtmId(gtmId);

  if (!validGa4 && !validMeta && !validGtm) {
    return null;
  }

  return (
    <>
      {validGtm ? (
        <Script id={`selfx-gtm-${validGtm}`} strategy="afterInteractive">
          {`(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer',${JSON.stringify(validGtm)});`}
        </Script>
      ) : null}

      {validGa4 ? (
        <>
          <Script
            id={`selfx-ga4-loader-${validGa4}`}
            src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(validGa4)}`}
            strategy="afterInteractive"
          />
          <Script id={`selfx-ga4-init-${validGa4}`} strategy="afterInteractive">
            {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config',${JSON.stringify(validGa4)});`}
          </Script>
        </>
      ) : null}

      {validMeta ? (
        <Script id={`selfx-meta-pixel-${validMeta}`} strategy="afterInteractive">
          {`!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init',${JSON.stringify(validMeta)});fbq('track','PageView');`}
        </Script>
      ) : null}
    </>
  );
}
