"use client";

import { Button, PageHeader } from "@selfx/ui";
import {
  BarChart3,
  Bell,
  LayoutDashboard,
  Mail,
  Megaphone,
  MessageSquare,
  Plus,
  Send,
  Settings,
  Smartphone,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const MARKETING_TABS = [
  { href: "/marketing", label: "Overview", icon: LayoutDashboard, exact: true },
  { href: "/marketing/campaigns", label: "Campaigns", icon: Send },
  { href: "/marketing/push", label: "Push Notifications", icon: Bell },
  { href: "/marketing/segments", label: "Segments", icon: Users },
  { href: "/marketing/whatsapp-templates", label: "WhatsApp", icon: Smartphone },
  { href: "/marketing/sms-templates", label: "SMS", icon: MessageSquare },
  { href: "/marketing/email-templates", label: "Email", icon: Mail },
  { href: "/marketing/reports", label: "Analytics", icon: BarChart3 },
  { href: "/marketing/settings", label: "Settings", icon: Settings },
] as const;

export function MarketingNav({
  title = "Marketing & Campaigns",
  subtitle = "Reach repeat shoppers and run segmented WhatsApp, SMS, Email, and Push promotions from one workspace.",
  actionButton,
}: {
  title?: string;
  subtitle?: string;
  actionButton?: ReactNode;
}) {
  const pathname = usePathname();

  return (
    <div className="space-y-4">
      <PageHeader
        icon={<Megaphone className="h-5 w-5" />}
        title={title}
        description={subtitle}
        actions={
          actionButton ?? (
            <Link href="/marketing/campaigns?new=true" className="cursor-pointer">
              <Button variant="primary" size="md">
                <Plus className="h-4 w-4" />
                <span>Create Campaign</span>
              </Button>
            </Link>
          )
        }
      />

      <nav
        aria-label="Marketing workspace sections"
        className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-line bg-surface p-1.5 shadow-2xs"
      >
        {MARKETING_TABS.map((tab) => {
          const Icon = tab.icon;
          const active =
            "exact" in tab && tab.exact
              ? pathname === tab.href
              : pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              className={`inline-flex h-8.5 shrink-0 items-center gap-1.5 rounded-xl px-3 text-[12.5px] font-semibold transition ${
                active
                  ? "bg-accent text-accent-ink shadow-2xs"
                  : "text-muted hover:bg-bg hover:text-ink"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
