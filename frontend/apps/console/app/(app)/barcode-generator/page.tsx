import { redirect } from "next/navigation";

export default function BarcodeGeneratorRedirectPage() {
  redirect("/products/labels");
}
