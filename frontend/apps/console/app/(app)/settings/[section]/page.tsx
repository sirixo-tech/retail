"use client";

import { Badge, notify } from "@selfx/ui";
import { Store } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SettingsWorkspace, type TenantSettingsSectionId } from "../settings-workspace";

function readXsrfToken(): string {
  if (typeof document === "undefined") return "";
  return decodeURIComponent(
    document.cookie
      .split("; ")
      .find((row) => row.startsWith("XSRF-TOKEN="))
      ?.slice("XSRF-TOKEN=".length) ?? "",
  );
}

function DirectStorePurchasingCard() {
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    fetch("/api/v1/tenant/operating-profile", {
      credentials: "include",
      headers: { Accept: "application/json" },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { data?: { direct_store_purchasing?: boolean } } | null) => {
        if (!active) return;
        setEnabled(Boolean(body?.data?.direct_store_purchasing));
      })
      .catch(() => {
        // non-fatal
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  async function handleToggle() {
    if (loading || saving) return;
    const prev = enabled;
    const next = !prev;
    setEnabled(next);
    setSaving(true);
    try {
      const res = await fetch("/api/v1/tenant/operating-profile", {
        method: "PATCH",
        credentials: "include",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-XSRF-TOKEN": readXsrfToken(),
        },
        body: JSON.stringify({ direct_store_purchasing: next }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          error?: { message?: string };
          message?: string;
        };
        setEnabled(prev);
        notify.error(
          body?.error?.message ?? body?.message ?? "Could not update Direct Store Purchasing setting.",
        );
        return;
      }
      notify.success(
        next
          ? "Direct Store Purchasing enabled — purchase orders can target Retail Stores directly."
          : "Direct Store Purchasing disabled — purchase orders route through Warehouses.",
      );
    } catch {
      setEnabled(prev);
      notify.error("Network error while updating Direct Store Purchasing.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex w-full flex-col gap-3 rounded-xl border border-line bg-surface p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-accent/25 bg-accent-soft text-accent">
          <Store size={18} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[14.5px] font-semibold text-ink">Allow Direct Store Purchasing</h3>
            <Badge tone="neutral">Procurement</Badge>
          </div>
          <p className="mt-0.5 text-[12.5px] leading-relaxed text-ink-3">
            Allow single-store retailers without a dedicated warehouse to create Purchase Orders and receive stock directly into a Retail Store. Leave off to enforce warehouse-first central procurement.
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-2.5 self-end sm:self-center">
        <span className="text-[12px] font-medium text-ink-3">
          {loading ? "Loading..." : saving ? "Saving..." : enabled ? "Enabled" : "Off"}
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Allow Direct Store Purchasing"
          disabled={loading || saving}
          onClick={() => void handleToggle()}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-60 ${
            enabled ? "bg-accent" : "bg-line"
          }`}
        >
          <span
            className={`inline-block size-4 transform rounded-full bg-surface shadow-xs transition-transform ${
              enabled ? "translate-x-6" : "translate-x-1"
            }`}
          />
        </button>
      </div>
    </div>
  );
}

export default function TenantSettingsSectionPage() {
  const params = useParams<{ section?: string }>();
  const router = useRouter();
  const containerRef = useRef<HTMLDivElement>(null);
  const [orderingPortalHost, setOrderingPortalHost] = useState<HTMLElement | null>(null);

  const rawSection = params?.section || "regional";
  const section = (
    rawSection === "profile" || rawSection === "theme" || rawSection === "business"
      ? "regional"
      : rawSection
  ) as TenantSettingsSectionId;

  useEffect(() => {
    if (rawSection === "loyalty") router.replace("/loyalty");
    if (rawSection === "profile") router.replace("/online-store/settings");
    if (rawSection === "theme" || rawSection === "business") router.replace("/settings");
  }, [rawSection, router]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const syncHost = () => {
      const routingSection = root.querySelector("#online-routing");
      const nextHost = routingSection?.parentElement ?? null;
      setOrderingPortalHost((prev) => (prev === nextHost ? prev : nextHost));
    };

    syncHost();
    const observer = new MutationObserver(syncHost);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [section]);

  if (rawSection === "loyalty" || rawSection === "profile" || rawSection === "theme" || rawSection === "business") {
    return null;
  }

  return (
    <div ref={containerRef}>
      <SettingsWorkspace section={section} />
      {orderingPortalHost ? createPortal(<DirectStorePurchasingCard />, orderingPortalHost) : null}
    </div>
  );
}
