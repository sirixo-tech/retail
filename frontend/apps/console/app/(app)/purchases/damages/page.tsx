import { redirect } from "next/navigation";

export default function LegacyDamagesRedirectPage() {
  redirect("/inventory/damages");
}
