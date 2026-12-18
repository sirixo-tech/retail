import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { GlobalToastHost, TopProgress } from "@selfx/ui";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});

const ADMIN_BRAND = process.env.NEXT_PUBLIC_BRAND_SHORT_NAME?.trim() || process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Retail";

export const metadata: Metadata = {
  title: `${ADMIN_BRAND} Admin`,
  description: `Platform administration for ${ADMIN_BRAND}`,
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
  return (
    <html
      lang="en"
      className={plusJakartaSans.variable}
      suppressHydrationWarning
    >
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html:
              "try{var d=document.documentElement;if(localStorage.getItem('selfx-admin-theme')==='dark'){d.dataset.theme='dark';d.classList.add('dark')}d.dataset.accent=localStorage.getItem('selfx-admin-accent')||'orange';var c=localStorage.getItem('selfx-admin-custom-color');if(c&&/^#[0-9a-fA-F]{6}$/.test(c)){d.style.setProperty('--accent',c);d.style.setProperty('--accent-soft','color-mix(in srgb, '+c+' 14%, transparent)')}var sb=localStorage.getItem('selfx-admin-sidebar-v2')||'large';d.dataset.sidebar=sb;if(localStorage.getItem('selfx-admin-rtl')==='true')d.dir='rtl';var l=localStorage.getItem('selfx-admin-lang');if(l)d.lang=l}catch(e){}",
          }}
        />
      </head>
      <body suppressHydrationWarning className="min-h-screen bg-bg font-sans text-ink antialiased">
        <TopProgress />
        <GlobalToastHost />
        {children}
      </body>
    </html>
  );
}
