"use client";

import { HeaderKpiChips } from "@selfx/ui";
import {
  BarChart3,
  Building2,
  CreditCard,
  ExternalLink,
  Globe,
  LayoutGrid,
  Palette,
  QrCode,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { AdminPageHeader } from "../admin-ui";

const SECTIONS = [
  {
    id: "general",
    title: "Theme & SEO",
    description: "Visibility toggle, heading accent palette, brand logo, page title, meta tags & header labels.",
    icon: Palette,
    tileClass: "bg-accent text-accent-ink",
  },
  {
    id: "hero",
    title: "Hero Banner",
    description: "Main headline, badge text, primary & secondary CTAs, and hero showcase cards.",
    icon: Zap,
    tileClass: "bg-violet-600 text-white",
  },
  {
    id: "editorial",
    title: "Mission & Stats",
    description: "Editorial positioning statement and trust bar metrics.",
    icon: BarChart3,
    tileClass: "bg-sky-600 text-white",
  },
  {
    id: "showcase",
    title: "Feature Showcase",
    description: "Product feature cards, POS highlights, warehouse & storefront capabilities.",
    icon: LayoutGrid,
    tileClass: "bg-blue-600 text-white",
  },
  {
    id: "enterprise",
    title: "Enterprise Band",
    description: "Multi-branch organization callout, franchise governance & enterprise SLA highlights.",
    icon: Building2,
    tileClass: "bg-indigo-600 text-white",
  },
  {
    id: "pricing_faq",
    title: "Pricing & FAQ",
    description: "Plan display copy, single-store & organization tabs, and frequently asked questions.",
    icon: CreditCard,
    tileClass: "bg-emerald-600 text-white",
  },
  {
    id: "launch_footer",
    title: "Launch QR & Footer",
    description: "Final call-to-action strip, mobile QR block, footer links & social channels.",
    icon: QrCode,
    tileClass: "bg-slate-700 text-white",
  },
] as const;

export default function LandingCmsHubPage() {
  const [enabled, setEnabled] = useState(true);

  useEffect(() => {
    void api<{ data?: { landing_cms?: { enabled?: boolean } } }>("/api/v1/public/landing-cms")
      .then((res) => {
        if (res?.data?.landing_cms) setEnabled(res.data.landing_cms.enabled !== false);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="space-y-6 pb-12">
      <AdminPageHeader
        icon={Globe}
        iconClass="bg-accent text-accent-ink"
        title="CMS Landing Page"
        subtitle="Manage your SaaS landing page content section by section."
        pills={
          <HeaderKpiChips
            chips={[
              { label: "sections", value: SECTIONS.length, icon: <LayoutGrid size={12} /> },
              {
                label: enabled ? "Landing live" : "Redirecting to /login",
                value: enabled ? "LIVE" : "OFF",
                tone: enabled ? "ok" : "warn",
              },
            ]}
          />
        }
        actions={
          <>
            <Link
              href="/landing-cms/general"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-accent px-4 text-[13px] font-semibold text-accent-ink shadow-xs hover:opacity-95"
            >
              <Palette size={14} />
              Theme &amp; SEO
            </Link>
            <a
              href="/welcome"
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-[13px] font-medium text-ink shadow-2xs hover:bg-surface-muted"
            >
              <ExternalLink size={14} />
              Preview landing page
            </a>
          </>
        }
      />

      {/* 3-Column Section Hub Cards matching Image 1 in our theme */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {SECTIONS.map((sec) => {
          const Icon = sec.icon;
          return (
            <Link
              key={sec.id}
              href={`/landing-cms/${sec.id}`}
              className="group flex items-start gap-4 rounded-2xl border border-line bg-surface p-5 shadow-2xs transition hover:border-accent/50 hover:shadow-sm"
            >
              <div
                className={`grid size-11 shrink-0 place-items-center rounded-xl shadow-2xs ${sec.tileClass}`}
              >
                <Icon size={20} />
              </div>
              <div className="min-w-0">
                <h2 className="text-[15px] font-semibold text-ink transition group-hover:text-accent-strong">
                  {sec.title}
                </h2>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{sec.description}</p>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
