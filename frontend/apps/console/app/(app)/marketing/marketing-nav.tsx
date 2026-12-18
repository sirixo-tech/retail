"use client";

import { Button, PageHeader } from "@selfx/ui";
import { Megaphone, Plus } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

export function MarketingNav({
  title = "Marketing & Campaigns",
  subtitle = "Reach repeat shoppers and run segmented WhatsApp, SMS, and Email promotions from one workspace.",
  actionButton,
}: {
  title?: string;
  subtitle?: string;
  actionButton?: ReactNode;
}) {
  return (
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
  );
}
