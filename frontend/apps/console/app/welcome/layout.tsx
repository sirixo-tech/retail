import type { Metadata } from "next";
import { DM_Mono, DM_Sans } from "next/font/google";
import type { ReactNode } from "react";

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-dm-sans",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
});

const BRAND_NAME = process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Retail Cloud";

export const metadata: Metadata = {
  title: `${BRAND_NAME} — Cloud POS, Inventory & Online Storefront Platform`,
  description:
    "Unified retail operating platform combining offline-first Counter POS, multi-branch FIFO inventory, GST & Tally accounting, hyperlocal online storefronts, and Driver PWA delivery dispatch.",
};

export default function WelcomeLayout({ children }: { children: ReactNode }) {
  return (
    <div
      className={`${dmSans.variable} ${dmMono.variable} min-h-screen bg-[#120e0b] text-[#101011] antialiased`}
      style={{
        fontFamily: "var(--font-dm-sans), ui-sans-serif, system-ui, sans-serif",
      }}
    >
      {children}
    </div>
  );
}
