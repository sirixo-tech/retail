"use client";

import { Loader2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import { WarehouseFormStudio, type WarehouseType } from "../warehouse-form-studio";

function NewWarehouseStudioInner() {
  const searchParams = useSearchParams();
  const rawType = searchParams.get("type");
  const initialType: WarehouseType = rawType === "in_store_hub" ? "in_store_hub" : "warehouse";

  return (
    <div>
      <div className="mx-auto mb-2 flex max-w-6xl items-center justify-end">
        <InventoryFeatureGuideButton pageKey="warehouses" />
      </div>
      <WarehouseFormStudio mode="create" initialType={initialType} />
    </div>
  );
}

export default function NewWarehousePage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-6xl py-16 text-center">
          <Loader2 size={22} className="mx-auto animate-spin text-accent" />
        </div>
      }
    >
      <NewWarehouseStudioInner />
    </Suspense>
  );
}
