import type { Metadata } from "next";
import {
  DM_Sans,
  Fredoka,
  Inter,
  Nunito,
  Plus_Jakarta_Sans,
  Space_Grotesk,
} from "next/font/google";
import type { ReactNode } from "react";
import { StorefrontPwaRegistrar } from "./components/storefront-pwa-registrar";
import { getStorefrontOrigin } from "./lib/storefront-seo";
import "./globals.css";

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-dm-sans",
  display: "swap",
  preload: true,
});

const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
  preload: true,
});

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
  preload: false,
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-outfit",
  display: "swap",
  preload: false,
});

const nunito = Nunito({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-nunito",
  display: "swap",
  preload: false,
});

const fredoka = Fredoka({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-fredoka",
  display: "swap",
  preload: false,
});

const BRAND_NAME = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Retail Store";

export const metadata: Metadata = {
  metadataBase: new URL(getStorefrontOrigin()),
  title: {
    default: `${BRAND_NAME} Online Storefront`,
    template: `%s | ${BRAND_NAME}`,
  },
  description: "Browse local stores, live catalogs, and order online for fast doorstep delivery.",
  manifest: "/api/v1/public/manifest.webmanifest",
  openGraph: {
    type: "website",
    siteName: `${BRAND_NAME} Online Storefront`,
    title: `${BRAND_NAME} Online Storefront`,
    description: "Browse local stores, live catalogs, and order online for fast doorstep delivery.",
  },
  twitter: {
    card: "summary_large_image",
    title: `${BRAND_NAME} Online Storefront`,
    description: "Browse local stores, live catalogs, and order online for fast doorstep delivery.",
  },
  icons: {
    icon: [
      { url: "/favicon.png", type: "image/png" },
      { url: "/favicon.ico" },
    ],
    shortcut: "/favicon.png",
    apple: "/favicon.png",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  const fontVars = [
    dmSans.variable,
    jakarta.variable,
    inter.variable,
    spaceGrotesk.variable,
    nunito.variable,
    fredoka.variable,
  ].join(" ");

  return (
    <html lang="en" className={fontVars} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{if(localStorage.getItem('selfx_storefront_dark_mode')==='1'){document.documentElement.dataset.storefrontTheme='dark';document.documentElement.classList.add('dark');}}catch(e){}",
          }}
        />
      </head>
      <body className={`${dmSans.className} min-h-screen bg-bg text-ink antialiased`}>
        <StorefrontPwaRegistrar />
        {children}
      </body>
    </html>
  );
}
