"use client";

import { NotFoundView } from "@selfx/ui";
import { ShoppingBag, Store } from "lucide-react";

export default function StorefrontNotFound() {
  return (
    <NotFoundView
      accent="violet"
      portalLabel="Online Store"
      title="This store or item isn’t here"
      description="The storefront URL or product link may be outdated. Return to the directory to explore active stores."
      homeHref="/"
      homeLabel="Explore Stores"
      quickLinks={[
        {
          label: "Browse Stores",
          description: "Discover active online retail stores near you.",
          href: "/",
          icon: <Store className="h-4 w-4" />,
        },
        {
          label: "My Orders",
          description: "Track order status and digital receipts.",
          href: "/account",
          icon: <ShoppingBag className="h-4 w-4" />,
        },
      ]}
    />
  );
}
