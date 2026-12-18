"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { LandingCmsEditor, type TabId } from "../cms-editor";

const VALID_TABS: Record<string, { id: TabId; label: string }> = {
  general: { id: "general", label: "Theme & SEO" },
  hero: { id: "hero", label: "Hero Banner" },
  editorial: { id: "editorial", label: "Mission & Stats" },
  showcase: { id: "showcase", label: "Feature Showcase" },
  enterprise: { id: "enterprise", label: "Enterprise Band" },
  pricing_faq: { id: "pricing_faq", label: "Pricing & FAQ" },
  launch_footer: { id: "launch_footer", label: "Launch QR & Footer" },
};

export default function LandingCmsSectionPage() {
  const params = useParams();
  const raw = String(params?.section ?? "general");
  const matched = VALID_TABS[raw] ?? VALID_TABS.general;

  return (
    <div className="space-y-4">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs font-medium text-muted">
        <Link href="/landing-cms" className="hover:text-ink transition">
          CMS
        </Link>
        <ChevronRight size={13} />
        <span className="font-semibold text-ink">{matched.label}</span>
      </nav>
      <LandingCmsEditor sectionId={matched.id} />
    </div>
  );
}
