"use client";

import { Suspense } from "react";
import { FleetWorkspace } from "./fleet-workspace";

function FleetLoadingFallback() {
  return (
    <div className="space-y-4">
      <div className="h-14 animate-pulse rounded-2xl border border-line bg-surface" />
      <div className="grid gap-3.5 lg:grid-cols-[332px_minmax(0,1fr)]">
        <div className="h-[620px] animate-pulse rounded-2xl border border-line bg-surface" />
        <div className="h-[620px] animate-pulse rounded-2xl border border-line bg-surface" />
      </div>
    </div>
  );
}

export default function FleetPage() {
  return (
    <Suspense fallback={<FleetLoadingFallback />}>
      <FleetWorkspace />
    </Suspense>
  );
}
