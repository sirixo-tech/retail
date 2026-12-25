"use client";

import { Loader2 } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { WarehouseFormStudio, type WarehouseType } from "../warehouse-form-studio";

function NewWarehouseStudioInner() {
  const searchParams = useSearchParams();
  const rawType = searchParams.get("type");
  const initialType: WarehouseType = rawType === "in_store_hub" ? "in_store_hub" : "warehouse";

  return <WarehouseFormStudio mode="create" initialType={initialType} />;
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
