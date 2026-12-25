"use client";

import { useEffect, useState } from "react";
import { ProductWorkspace } from "../product-workspace";

export default function Page() {
  const [initialCategoryId, setInitialCategoryId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const catId = new URLSearchParams(window.location.search).get("category_id")?.trim();
    if (catId) {
      setInitialCategoryId(catId);
    }
  }, []);

  return <ProductWorkspace view="create" initialCategoryId={initialCategoryId} />;
}
