"use client";

import { InventoryFeatureGuideButton } from "@/components/inventory-feature-guide";
import WarehousesClient from "../../warehouse/warehouses-client";

export default function InventoryWarehousesPage() {
  return (
    <div>
      <div className="mb-2 flex items-center justify-end">
        <InventoryFeatureGuideButton pageKey="warehouses" />
      </div>
      <WarehousesClient />
    </div>
  );
}
