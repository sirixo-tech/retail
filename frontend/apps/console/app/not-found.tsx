"use client";

import { NotFoundView } from "@selfx/ui";
import { Boxes, ShoppingBag, ShoppingCart } from "lucide-react";

export default function ConsoleNotFound() {
  return (
    <NotFoundView
      accent="violet"
      portalLabel="Store Console"
      title="We couldn’t find that workspace page"
      description="The screen you opened may have moved or been retired. Jump straight back to your store dashboard, POS counter, or catalog."
      homeHref="/"
      homeLabel="Back to Store Dashboard"
      quickLinks={[
        {
          label: "POS Terminal",
          description: "Fast counter billing, barcode scans, and shifts.",
          href: "/pos",
          icon: <ShoppingCart className="h-4 w-4" />,
        },
        {
          label: "Orders",
          description: "Track live online, pickup, and counter orders.",
          href: "/orders",
          icon: <ShoppingBag className="h-4 w-4" />,
        },
        {
          label: "All Products",
          description: "Browse SKUs, pricing, stock, and variants.",
          href: "/products",
          icon: <Boxes className="h-4 w-4" />,
        },
      ]}
    />
  );
}
