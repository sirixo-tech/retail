import type { NextConfig } from "next";

const INTERNAL_API_URL = (process.env.INTERNAL_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
const INTERNAL_STOREFRONT_URL = (process.env.INTERNAL_STOREFRONT_URL || "http://127.0.0.1:3003").replace(/\/+$/, "");

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(self), microphone=(self), geolocation=(self), local-network-access=(self)",
  },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
];

const nextConfig: NextConfig = {
  transpilePackages: ["@selfx/ui", "@selfx/types"],
  images: {
    formats: ["image/avif", "image/webp"],
    unoptimized: false,
  },
  distDir: process.env.NEXT_DIST_DIR || ".next.nosync",
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  devIndicators: false,
  onDemandEntries: {
    maxInactiveAge: 60 * 1000,
    pagesBufferLength: 5,
  },
  experimental: {
    proxyTimeout: 30_000,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/store", destination: `${INTERNAL_STOREFRONT_URL}/store` },
        { source: "/store/:path*", destination: `${INTERNAL_STOREFRONT_URL}/store/:path*` },
        { source: "/track", destination: `${INTERNAL_STOREFRONT_URL}/track` },
        { source: "/track/:path*", destination: `${INTERNAL_STOREFRONT_URL}/track/:path*` },
        { source: "/org/:path*", destination: `${INTERNAL_STOREFRONT_URL}/org/:path*` },
        { source: "/global/:path*", destination: `${INTERNAL_STOREFRONT_URL}/global/:path*` },
        { source: "/cart", destination: `${INTERNAL_STOREFRONT_URL}/cart` },
        { source: "/cart/:path*", destination: `${INTERNAL_STOREFRONT_URL}/cart/:path*` },
        { source: "/account", destination: `${INTERNAL_STOREFRONT_URL}/account` },
        { source: "/account/:path*", destination: `${INTERNAL_STOREFRONT_URL}/account/:path*` },
      ],
      afterFiles: [
        { source: "/api/:path*", destination: `${INTERNAL_API_URL}/api/:path*` },
        { source: "/media/:path*", destination: `${INTERNAL_API_URL}/media/:path*` },
        { source: "/branding/:path*", destination: `${INTERNAL_API_URL}/branding/:path*` },
      ],
      fallback: [],
    };
  },
};

export default nextConfig;
