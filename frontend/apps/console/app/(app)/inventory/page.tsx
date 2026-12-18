import { redirect } from "next/navigation";

export default function LegacyInventoryRedirectPage() {
  redirect("/stock");
}
