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

const BRAND_SHORT = process.env.NEXT_PUBLIC_BRAND_SHORT_NAME?.trim() || process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Retail";

export const metadata: Metadata = {
  title: `${BRAND_SHORT} Store Console`,
  description: "Store console and point of sale",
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
    <html lang="en" className={plusJakartaSans.variable} suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                var d = document.documentElement;
                var theme = localStorage.getItem('selfx-console-theme');
                if (theme === 'dark') { d.dataset.theme = 'dark'; d.classList.add('dark'); }
                var accent = localStorage.getItem('selfx-console-accent') || 'violet';
                d.dataset.accent = accent;
                var custom = localStorage.getItem('selfx-console-custom-color');
                if (custom && /^#[0-9a-fA-F]{6}$/.test(custom)) {
                  d.style.setProperty('--accent', custom);
                  d.style.setProperty('--accent-soft', 'color-mix(in srgb, ' + custom + ' 14%, transparent)');
                }
                var sb = localStorage.getItem('selfx-console-sidebar-v2') || 'large';
                d.dataset.sidebar = sb;
                if (localStorage.getItem('selfx-console-rtl') === 'true') d.dir = 'rtl';
                var lang = localStorage.getItem('selfx-console-lang');
                if (lang) d.lang = lang;
                if ('serviceWorker' in navigator && location.pathname !== '/pos' && !location.pathname.startsWith('/pos/')) {
                  navigator.serviceWorker.getRegistrations().then(function(regs) {
                    for (var i = 0; i < regs.length; i++) {
                      var scope = regs[i].scope;
                      if (scope.endsWith('/') && !scope.includes('/pos')) {
                        regs[i].unregister();
                      }
                    }
                  });
                }
                if ('caches' in window && (location.pathname === '/login' || !location.pathname.startsWith('/pos'))) {
                  caches.keys().then(function(keys) {
                    for (var j = 0; j < keys.length; j++) {
                      if (keys[j].indexOf('selfx-pos') !== -1 && keys[j] !== 'selfx-pos-v3') {
                        caches.delete(keys[j]);
                      }
                    }
                  });
                }
              } catch(e) {}
            `,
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
