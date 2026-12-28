"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

export default function LegacyActivityRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace("/settings/activity");
  }, [router]);

  return (
    <div className="p-10 text-center text-xs text-muted">
      Redirecting to Settings &rarr; Activity Log...
    </div>
  );
}
