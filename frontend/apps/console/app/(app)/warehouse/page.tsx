import { redirect } from "next/navigation";

export default function LegacyWarehouseRedirectPage() {
  redirect("/inventory/warehouses");
}
