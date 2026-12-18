import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";

const DRIVER_BRAND = process.env.NEXT_PUBLIC_BRAND_SHORT_NAME?.trim() || process.env.NEXT_PUBLIC_BRAND_NAME?.trim() || "Retail";

export const metadata: Metadata = {
  title: `${DRIVER_BRAND} Driver — Delivery Partner PWA`,
  description: "Real-time delivery partner dispatch, customer routes, notifications, and doorstep OTP verification.",
  manifest: "/manifest-driver.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: `${DRIVER_BRAND} Driver`,
  },
};

export const viewport: Viewport = {
  themeColor: "#2563eb",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
};

export default function DriverAppLayout({ children }: { children: ReactNode }) {
  return children;
}
