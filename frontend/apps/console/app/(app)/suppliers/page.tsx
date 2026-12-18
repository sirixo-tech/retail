import { redirect } from "next/navigation";

export default function LegacySuppliersRedirectPage() {
  redirect("/inventory/suppliers");
}
