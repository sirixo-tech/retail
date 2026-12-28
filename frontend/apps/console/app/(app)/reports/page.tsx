"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";

const LEGACY_TAB_REDIRECTS: Record<string, string> = {
  ai: "/reports/ai",
  sales: "/reports/sales",
  "staff-sales": "/reports/pos-sales",
  shifts: "/reports/pos-sales",
  "offline-sync": "/reports/pos-sales",
  payments: "/reports/payments/sales",
  "purchase-register": "/reports/payments/purchases",
  purchases: "/reports/payments/purchases",
  "cash-flow": "/reports/cash-flow",
  "profit-loss": "/reports/profit-loss",
  profit: "/reports/profit-loss",
  "category-sales": "/reports/profit/category",
  "balance-sheet": "/reports/profit-loss",
  stock: "/reports/stock",
  alerts: "/reports/stock",
  "item-ledger": "/reports/stock",
  "warehouse-ops": "/reports/stock",
  "inventory-aging": "/reports/expiry",
  "dead-stock": "/inventory/reports?tab=turnover",
  shrinkage: "/inventory/reports?tab=waste",
  gst: "/reports/gst",
  gstr1: "/reports/gst",
  gstr3b: "/reports/gst",
  tally: "/reports/gst",
  products: "/reports/products",
  "top-products": "/reports/products",
  "fast-moving": "/reports/products",
  "slow-moving": "/reports/products",
  attendance: "/reports/attendance",
  "loyalty-points": "/loyalty?tab=reports",
  loyalty: "/loyalty?tab=reports",
  settings: "/reports/settings",
  audit: "/settings/activity",
};

function LegacyReportsRedirect() {
  const router = useRouter();
  const params = useSearchParams();

  useEffect(() => {
    let active = true;
    void fetch("/api/v1/auth/staff/me", { credentials: "include", headers: { Accept: "application/json" } })
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { data?: { tenant?: { kind?: string } } } | null) => {
        if (!active) return;
        if (body?.data?.tenant?.kind === "organization") {
          router.replace("/organization/reports");
          return;
        }
        const tab = (params.get("tab") ?? "").toLowerCase();
        const target = LEGACY_TAB_REDIRECTS[tab] ?? "/reports/ai";
        router.replace(target);
      })
      .catch(() => {
        if (!active) return;
        const tab = (params.get("tab") ?? "").toLowerCase();
        router.replace(LEGACY_TAB_REDIRECTS[tab] ?? "/reports/ai");
      });

    return () => {
      active = false;
    };
  }, [params, router]);

  return (
    <div className="p-10 text-center text-xs text-muted">
      Redirecting to the Reports workspace...
    </div>
  );
}

export default function ReportsIndexRedirectPage() {
  return (
    <Suspense fallback={<div className="p-10 text-center text-xs text-muted">Loading reports...</div>}>
      <LegacyReportsRedirect />
    </Suspense>
  );
}
