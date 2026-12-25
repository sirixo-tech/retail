"use client";

import { useParams } from "next/navigation";
import { WarehouseFormStudio } from "../../warehouse-form-studio";

export default function EditWarehousePage() {
  const params = useParams<{ id: string }>();
  const warehouseId = typeof params?.id === "string" ? params.id : "";

  return <WarehouseFormStudio mode="edit" warehouseId={warehouseId} />;
}
