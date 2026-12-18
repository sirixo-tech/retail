"use client";

import { useEffect, useState } from "react";
import { LiveShop } from "./live-shop";
import EnterpriseLandingPage from "./welcome/page";

export default function RootPage() {
  const [landingEnabled, setLandingEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    fetch("/api/v1/public/landing-cms", { headers: { Accept: "application/json" } })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { landing_cms?: { enabled?: boolean } } } | null) => {
        setLandingEnabled(body?.data?.landing_cms?.enabled !== false);
      })
      .catch(() => {
        setLandingEnabled(true);
      });
  }, []);

  if (landingEnabled === null) {
    return <div className="min-h-screen bg-[#fc8019]" />;
  }

  if (landingEnabled) {
    return <EnterpriseLandingPage />;
  }

  return <LiveShop />;
}
