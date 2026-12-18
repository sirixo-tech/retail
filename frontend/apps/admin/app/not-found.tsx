"use client";

import { NotFoundView } from "@selfx/ui";
import { Package, Settings, Store } from "lucide-react";

export default function AdminNotFound() {
  return (
    <NotFoundView
      accent="orange"
      portalLabel="Platform Admin"
      title="This admin route doesn’t exist"
      description="The page you requested could not be found in the Platform Admin workspace. Check the address or jump to one of the core modules below."
      homeHref="/superadmin"
      homeLabel="Back to Platform Dashboard"
      quickLinks={[
        {
          label: "Stores",
          description: "Manage active stores, plans, and provisioning.",
          href: "/superadmin/tenants",
          icon: <Store className="h-4 w-4" />,
        },
        {
          label: "Orders",
          description: "Inspect cross-store POS and online orders.",
          href: "/superadmin/orders",
          icon: <Package className="h-4 w-4" />,
        },
        {
          label: "General Settings",
          description: "Platform configuration, auth, and integrations.",
          href: "/superadmin/general-settings",
          icon: <Settings className="h-4 w-4" />,
        },
      ]}
    />
  );
}
