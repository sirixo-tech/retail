import { redirect } from "next/navigation";

export default function LegacyPurchasesRedirectPage() {
  redirect("/inventory/purchase-orders");
}
