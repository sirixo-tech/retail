"use client";

import { useParams } from "next/navigation";
import { WarehouseInventoryWorkspace } from "../warehouse-inventory-workspace";

export default function WarehouseInventoryDetailPage() {
  const params = useParams<{ id: string }>();
  const warehouseId = typeof params?.id === "string" ? params.id : "";

  return <WarehouseInventoryWorkspace fixedWarehouseId={warehouseId} guidePageKey="warehouses" />;
}
