"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";
import { SettingsWorkspace, type TenantSettingsSectionId } from "../settings-workspace";

export default function TenantSettingsSectionPage() {
  const params = useParams<{ section?: string }>();
  const router = useRouter();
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

  if (rawSection === "loyalty" || rawSection === "profile" || rawSection === "theme" || rawSection === "business") {
    return null;
  }
  return <SettingsWorkspace section={section} />;
}
