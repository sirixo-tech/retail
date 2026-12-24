"use client";

import { AccountSettings } from "@selfx/ui";
import { useEffect, useState } from "react";

type AuthMeResponse = {
  data?: {
    role?: string | null;
    permissions?: string[];
    is_super_admin?: boolean;
  };
};

export default function TenantAccountSettingsPage() {
  const [roleLabel, setRoleLabel] = useState<string>("Staff");
  const [canManageSettings, setCanManageSettings] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch("/api/v1/auth/me", {
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok || !active) return;
        const body = (await res.json()) as AuthMeResponse;
        const perms = Array.isArray(body?.data?.permissions) ? body.data.permissions : [];
        const rawRole = (body?.data?.role ?? "Staff").trim() || "Staff";
        const isOwner =
          perms.includes("*") ||
          body?.data?.is_super_admin === true ||
          rawRole.toLowerCase() === "owner";
        const canManage = isOwner || perms.includes("settings.manage");
        const prettyRole =
          rawRole.toLowerCase() === "warehouse_manager" ? "Warehouse Manager" : rawRole;
        if (active) {
          setRoleLabel(prettyRole);
          setCanManageSettings(canManage);
        }
      } catch {
        // Default safely to non-privileged logo view if /auth/me cannot be fetched
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <AccountSettings
      title="Account & Security"
      subtitle="Manage your personal profile, sign-in password, 4-digit POS PIN, two-factor authentication, and active sessions."
      roleLabel={roleLabel}
      accountKind="staff"
      canUploadLogo={canManageSettings}
      showPosPin
    />
  );
}
