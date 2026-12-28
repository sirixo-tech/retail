import type { NextConfig } from "next";

const INTERNAL_API_URL = (process.env.INTERNAL_API_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");

const securityHeaders = [
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=()" },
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
  basePath: "/superadmin",
  distDir: process.env.NEXT_DIST_DIR || ".next.nosync",
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  devIndicators: false,
  onDemandEntries: {
    maxInactiveAge: 60 * 1000,
    pagesBufferLength: 5,
  },
  experimental: {
    proxyTimeout: 120_000,
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
  async redirects() {
    return [
      { source: "/", destination: "/superadmin", permanent: false, basePath: false },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/api/:path*",
          destination: `${INTERNAL_API_URL}/api/:path*`,
          basePath: false,
        },
        {
          source: "/media/:path*",
          destination: `${INTERNAL_API_URL}/media/:path*`,
          basePath: false,
        },
        {
          source: "/branding/:path*",
          destination: `${INTERNAL_API_URL}/branding/:path*`,
          basePath: false,
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};

export default nextConfig;
