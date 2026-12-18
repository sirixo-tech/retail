"use client";

import { AccountSettings } from "@selfx/ui";

export default function PlatformProfilePage() {
  return (
    <AccountSettings
      title="Account Settings"
      subtitle="Manage your sign-in details, security, and platform access."
      roleLabel="Platform admin"
    />
  );
}
