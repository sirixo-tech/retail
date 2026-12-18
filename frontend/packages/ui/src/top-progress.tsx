"use client";

import { useEffect } from "react";

/** Thin bar at the top of the page while a click or navigation is in progress. */
export function TopProgress() {
  useEffect(() => {
    let hideTimer = 0;
    const start = () => {
      document.documentElement.dataset.nav = "loading";
      window.clearTimeout(hideTimer);
      hideTimer = window.setTimeout(() => {
        delete document.documentElement.dataset.nav;
      }, 760);
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const control = target.closest("a, button, [role='button'], [role='tab'], summary");
      if (!control) return;
      if (control instanceof HTMLButtonElement && control.disabled) return;
      if (control.getAttribute("aria-disabled") === "true") return;
      start();
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", start);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", start);
      window.clearTimeout(hideTimer);
    };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-[80] h-[3px]" aria-hidden>
      <div className="selfx-nav-progress h-full w-0 bg-accent shadow-[0_0_8px_var(--accent)]" />
    </div>
  );
}
